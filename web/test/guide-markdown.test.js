/**
 * The guide's Markdown: every construct in the subset, and the ways a hostile
 * or careless note could try to turn text into markup.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeDocument } from './helpers/fake-dom.js';
import { parseInline, parseMarkdown, safeHref } from '../src/pages/guide/markdown.js';
import { renderMarkdown } from '../src/pages/guide/render-markdown.js';

const doc = createFakeDocument();

/** Every element in a rendered tree, depth first. */
function all(node, out = []) {
  out.push(node);
  for (const child of node.children ?? []) all(child, out);
  return out;
}

const tags = (root) => all(root).map((n) => n.tagName);
const find = (root, tag) => all(root).filter((n) => n.tagName === tag.toUpperCase());
const render = (source, model = null) => renderMarkdown(source, { doc, model });

// ── blocks ───────────────────────────────────────────────────────────────

test('headings: a body # is drawn as h2, and nothing goes deeper than h3', () => {
  const blocks = parseMarkdown('# One\n## Two\n### Three\n#### Four\n####### Seven');
  assert.deepEqual(
    blocks.map((b) => [b.type, b.level]),
    [
      ['heading', 2],
      ['heading', 2],
      ['heading', 3],
      ['heading', 3],
      ['paragraph', undefined],
    ]
  );
});

test('paragraphs, rules, line breaks and fenced code', () => {
  const blocks = parseMarkdown('one\ntwo\n\n---\n\n```\n<b>not bold</b>\n```');
  assert.equal(blocks[0].type, 'paragraph');
  assert.ok(blocks[0].children.some((n) => n.type === 'break'));
  assert.equal(blocks[1].type, 'rule');
  assert.deepEqual(blocks[2], { type: 'code', text: '<b>not bold</b>' });
});

test('lists: bullets, numbers, nesting by indentation, and task ticks', () => {
  const blocks = parseMarkdown('- a\n  - a1\n  - a2\n- b\n\n1. x\n2. y\n\n- [ ] todo\n- [x] done');
  const [bullets, numbers, tasks] = blocks;
  assert.equal(bullets.items.length, 2);
  assert.equal(bullets.items[0].blocks[0].type, 'list');
  assert.equal(bullets.items[0].blocks[0].items.length, 2);
  assert.equal(numbers.ordered, true);
  assert.deepEqual(
    tasks.items.map((i) => i.checked),
    [false, true]
  );
});

test('task lists draw read-only ticks with words for a screen reader', () => {
  const root = render('- [ ] open\n- [x] closed');
  const ticks = all(root).filter((n) => n.className === 'guide-tick');
  assert.deepEqual(
    ticks.map((n) => n.textContent),
    ['☐', '☑']
  );
  assert.ok(ticks.every((n) => n.getAttribute('aria-hidden') === 'true'));
  const words = all(root).filter((n) => n.className === 'guide-sr');
  assert.deepEqual(
    words.map((n) => n.textContent),
    ['To do: ', 'Done: ']
  );
  assert.equal(find(root, 'input').length, 0, 'ticks are read-only, never form controls');
});

test('callouts: kinds, aliases, an optional title, and plain quotes', () => {
  const blocks = parseMarkdown(
    '> [!tip] A title\n> body\n\n> [!emergency]\n> now\n\n> [!unknown-kind]\n> x\n\n> just a quote'
  );
  assert.deepEqual(
    blocks.map((b) => [b.type, b.kind ?? null, b.title ?? null]),
    [
      ['callout', 'tip', 'A title'],
      ['callout', 'danger', null],
      ['callout', 'note', null],
      ['quote', null, null],
    ]
  );
});

test('a callout renders with its title, kind class and role', () => {
  const root = render('> [!warning] Careful\n> mind the step');
  const aside = find(root, 'aside')[0];
  assert.match(aside.className, /guide-callout--warning/);
  assert.equal(aside.getAttribute('role'), 'note');
  assert.equal(aside.querySelector('.guide-callout__title').textContent, 'Careful');
});

test('pipe tables become a real table', () => {
  const root = render('| A | B |\n| --- | :-: |\n| 1 | **2** |\n| 3 | 4 |');
  assert.equal(find(root, 'th').length, 2);
  assert.equal(find(root, 'td').length, 4);
  assert.equal(find(root, 'strong').length, 1);
});

// ── inline ───────────────────────────────────────────────────────────────

test('bold, emphasis, code and escapes', () => {
  const nodes = parseInline('**b** *e* _u_ `c` \\*literal\\*');
  assert.deepEqual(
    nodes.filter((n) => n.type !== 'text').map((n) => n.type),
    ['strong', 'em', 'em', 'code']
  );
  assert.ok(nodes.some((n) => n.type === 'text' && n.value.includes('*literal*')));
});

test('snake_case and a lone star are not emphasis', () => {
  assert.deepEqual(parseInline('a_b_c and 2 * 3 * 4'), [
    { type: 'text', value: 'a_b_c and 2 * 3 * 4' },
  ]);
});

test('==highlight== and gaps: a gap says what is still to be filled in', () => {
  const [plain, gap] = parseInline('==note== ==Owner to fill: the meter number==').filter(
    (n) => n.type === 'highlight'
  );
  assert.equal(plain.gap, false);
  assert.equal(gap.gap, true);

  const root = render('Meter: ==Owner to fill: the meter number==');
  const chip = all(root).find((n) => n.className === 'guide-gap');
  assert.ok(chip);
  assert.match(chip.textContent, /^Still to fill in the meter number$/);
});

test('links: https, autolinks and same-origin guide paths draw as anchors', () => {
  const root = render('[a](https://x.invalid/p) <https://y.invalid> [g](/guide/house)');
  const anchors = find(root, 'a');
  assert.deepEqual(
    anchors.map((a) => a.getAttribute('href')),
    ['https://x.invalid/p', 'https://y.invalid', '/guide/house']
  );
  // External links never hand the opened page a way back; internal ones stay in the tab.
  assert.equal(anchors[0].getAttribute('target'), '_blank');
  assert.equal(anchors[0].getAttribute('rel'), 'noopener noreferrer');
  assert.equal(anchors[2].getAttribute('target'), null);
});

test('wikilinks resolve through the model, and a missing note is plain text', () => {
  const model = {
    nodeByName: (name) => (name.toLowerCase() === 'water' ? { path: 'house/bills/water' } : null),
  };
  const root = render('[[Water]] [[Water|the bill]] [[Nowhere]] [[Water#Heading]]', model);
  const anchors = find(root, 'a');
  assert.deepEqual(
    anchors.map((a) => [a.getAttribute('href'), a.textContent]),
    [
      ['/guide/house/bills/water', 'Water'],
      ['/guide/house/bills/water', 'the bill'],
      ['/guide/house/bills/water', 'Water'],
    ]
  );
  assert.match(root.textContent, /Nowhere/);
});

test('an image embed draws one img from the files route, and nothing else does', () => {
  const root = render('![[plan.png]] ![alt](https://tracker.invalid/p.png)');
  const imgs = find(root, 'img');
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].getAttribute('src'), '/api/guide/files/plan.png');
  // The remote "image" is a link: opening the guide never makes a third-party request.
  const link = find(root, 'a')[0];
  assert.equal(link.getAttribute('href'), 'https://tracker.invalid/p.png');
});

test('embed names that could traverse are drawn as text, never as an img', () => {
  for (const name of ['../../secret.png', 'a/b.png', '..%2f..%2fx.png', 'x.svg', '.hidden.png']) {
    const root = render(`![[${name}]]`);
    assert.equal(find(root, 'img').length, 0, name);
  }
});

// ── the XSS corpus ───────────────────────────────────────────────────────

const HOSTILE_LINKS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(1)',
  ' javascript:alert(1)',
  '\tjavascript:alert(1)',
  'java\nscript:alert(1)',
  'java\tscript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  '&#106;avascript:alert(1)',
  '&#x6A;avascript:alert(1)',
  'javascript&colon;alert(1)',
  '//evil.invalid/x',
  '\\\\evil.invalid\\x',
  'file:///etc/passwd',
  'relative/path',
  '#fragment',
  '/api/guide',
  '/guidex',
];

test('safeHref passes only the allowlist', () => {
  for (const url of HOSTILE_LINKS) assert.equal(safeHref(url), null, JSON.stringify(url));
  for (const ok of [
    'https://a.invalid/x?y=1#z',
    'http://a.invalid',
    'mailto:someone@example.invalid',
    'tel:+441234567890',
    '/guide',
    '/guide/house/bills',
  ]) {
    assert.equal(safeHref(ok), ok, ok);
  }
});

test('a link with a hostile href is drawn as its text, not an anchor', () => {
  for (const url of HOSTILE_LINKS.filter((u) => !u.includes('\n') && !u.includes(')'))) {
    const root = render(`[click me](${url})`);
    assert.equal(find(root, 'a').length, 0, url);
    assert.match(root.textContent, /click me/);
  }
});

test('raw HTML is drawn as literal text, never as elements', () => {
  const root = render(
    '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<b>bold</b> <a href="javascript:x">y</a>'
  );
  const bad = tags(root).filter((t) => ['SCRIPT', 'IMG', 'B', 'IFRAME', 'STYLE'].includes(t));
  assert.deepEqual(bad, []);
  assert.equal(find(root, 'a').length, 0);
  assert.match(root.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(root.textContent, /<img src=x onerror=alert\(1\)>/);
});

test('attributes can never be injected through text or link labels', () => {
  const root = render('[x" onmouseover="alert(1)](https://a.invalid) "><svg onload=alert(1)>');
  for (const node of all(root)) {
    for (const name of node.attributes?.keys() ?? []) {
      assert.ok(!name.startsWith('on'), `an event-handler attribute appeared: ${name}`);
    }
  }
  assert.equal(find(root, 'svg').length, 0);
});

// ── cost ─────────────────────────────────────────────────────────────────

test('100 KB of ordinary prose renders well inside 200 ms', () => {
  const para = 'Some **bold** words, a [link](https://a.invalid), `code` and ==a highlight==.\n';
  const source = para.repeat(Math.ceil(100_000 / para.length));
  const start = performance.now();
  render(source);
  assert.ok(performance.now() - start < 200, 'ordinary prose is slow');
});

test('hostile inputs stay linear: unmatched openers cannot rescan the text', () => {
  const size = 100_000;
  const inputs = {
    stars: '*'.repeat(size),
    doubleStars: '**'.repeat(size / 2),
    underscores: '_a '.repeat(size / 3),
    backticks: '`'.repeat(size),
    brackets: '['.repeat(size),
    openLinks: '[a](b '.repeat(size / 6),
    wikis: '[[a'.repeat(size / 3),
    highlights: '== '.repeat(size / 3),
    angle: '<'.repeat(size),
    nestedQuotes: '> '.repeat(size / 2),
    nestedLists: Array.from({ length: 2000 }, (_, i) => `${' '.repeat(i % 40)}- x`).join('\n'),
    tableLike: '|'.repeat(size),
    deepEmphasis: '*a **b _c ==d== c_ b** a*'.repeat(4000),
  };
  for (const [label, source] of Object.entries(inputs)) {
    const start = performance.now();
    parseMarkdown(source);
    const took = performance.now() - start;
    assert.ok(took < 1000, `${label} took ${Math.round(took)} ms`);
  }
});
