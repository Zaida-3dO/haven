/**
 * The review-fix pass on the designed guide: question search, flow chains,
 * emergency steps, neutral icons, glossary placement, money fields, the map's
 * Back link, notices on the gaps page and the scroll hand-over on Back.
 *
 * Fictional content throughout; the fake DOM stands in for the browser.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createFakeDocument, FakeElement } from './helpers/fake-dom.js';
import { createGuideModel, firstSteps } from '../src/pages/guide/guide-model.js';
import { views, transition, searchGuide } from '../src/pages/guide/views/designed.js';
import { flowChains, flowSteps, iconOf } from '../src/pages/guide/views/parts.js';
import { machineState, builtState, summaryMark } from '../src/pages/guide/live-badges.js';
import { queryWords, searchGlossary, stem } from '../src/pages/guide/search.js';
import { ICONS, ICON_ALIASES, iconFor } from '../src/pages/guide/art/icons.js';
import { SCENES, sceneFor } from '../src/pages/guide/art/scenes.js';
import { drawIcon, drawScene, hueForArea } from '../src/pages/guide/art/draw.js';
import { resetMotion } from '../src/pages/guide/motion.js';

const doc = createFakeDocument();

const item = (path, extra = {}) => ({
  path,
  slug: path.split('/').at(-1),
  name: path.split('/').at(-1),
  source: `${path}.md`,
  type: 'item',
  title: path.split('/').at(-1),
  subtitle: null,
  gaps: 0,
  children: [],
  ...extra,
});

const water = item('house/bills/water', {
  title: 'Water',
  subtitle: 'Example Water Co',
  provider: 'Example Water Co',
  icon: 'water',
  amount: '£40',
  cadence: 'monthly',
  moneyFrom: 'Joint account',
  moneyTo: 'Example Water Co',
  link: 'https://water.example.invalid/',
  flow: [
    { from: 'Joint account', to: 'Example Water Co', label: 'Direct debit' },
    { from: 'Savings pot', to: 'Joint account' },
  ],
});
const lights = item('smart-home/lights', {
  title: 'Lights',
  subtitle: 'Hallway and store lights',
  keywords: ['bulb', 'switch'],
  emergency: true,
  links: [{ label: 'Call the electrician', url: 'tel:+000000000' }],
});
const boiler = item('house/boiler', {
  title: 'Boiler',
  icon: 'flame',
  emergency: true,
  steps: ['Check the pressure gauge', 'Press the reset button once'],
});
const bins = item('house/bins', {
  title: 'Bins',
  subtitle: 'Which bin goes out when',
  keywords: ['rubbish', 'collection', 'day'],
});
const nas = item('nas-and-apps/nas', {
  title: 'The NAS (Example)',
  subtitle: 'Our files in a box',
  runsOn: 'nas',
  link: 'https://admin.example.invalid/',
  adminOnly: true,
});
const photos = item('nas-and-apps/photos', {
  title: 'Photos',
  runsOn: 'nas',
  liveCheck: 'photos',
});
const apps = item('nas-and-apps/apps', { title: 'Apps', runsOn: 'nas', liveCheck: 'apps' });
const plain = item('money/plain', { title: 'Plain item' });

const index = {
  configured: true,
  notices: [
    { code: 'FRONT_MATTER_INVALID', source: 'House/Broken note.md', detail: null },
    { code: 'UNKNOWN_KEY', source: 'House/Odd note.md', detail: 'pasword' },
  ],
  root: {
    path: '',
    name: 'Start here',
    type: 'section',
    title: 'How the Example household runs',
    glossary: [
      { term: 'NAS', means: 'The storage box in the cupboard.', see: 'nas-and-apps/nas' },
      { term: 'Router', means: 'The box that brings the internet in.' },
      { term: 'Backup', means: 'A second copy kept somewhere else.' },
    ],
    mapNodes: [
      { id: 'nas', label: 'The NAS', icon: 'nas', connects: ['outside'] },
      { id: 'outside', label: 'The internet', icon: 'globe', connects: ['nas'] },
    ],
    children: [
      {
        ...item('house', { type: 'section', title: 'The house', icon: 'house' }),
        children: [
          { ...item('house/bills', { type: 'section', title: 'Bills' }), children: [water] },
          boiler,
          bins,
        ],
      },
      { ...item('money', { type: 'section', title: 'Money', icon: 'coins' }), children: [plain] },
      {
        ...item('smart-home', { type: 'section', title: 'Smart home', icon: 'laptop' }),
        children: [lights],
      },
      {
        ...item('nas-and-apps', { type: 'section', title: 'NAS and apps', icon: 'chip' }),
        children: [nas, photos, apps],
      },
    ],
  },
};

const ctxFor = (rest, extra = {}) => ({
  documentRef: doc,
  route: { name: 'page', pageId: 'guide', rest, path: `/guide/${rest.join('/')}` },
  reducedMotion: false,
  navigate: () => true,
  ...extra,
});

function draw(view, rest, { live = null, page = null, bodies = null, ctx = {} } = {}) {
  const model = createGuideModel({ index, page, live, bodies });
  const target = new FakeElement('div');
  views[view](target, model, ctxFor(rest, ctx));
  return { target, model };
}

function all(node, matches) {
  const found = [];
  const walk = (n) => {
    if (matches(n)) found.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(node);
  return found;
}

const pageFor = (node, body = 'Some words.') => ({
  path: node.path,
  node: { ...node, children: undefined },
  children: [],
  breadcrumbs: [],
  body,
});

// ── M1: search ───────────────────────────────────────────────────────────

test('search understands a question: little words and endings do not matter', () => {
  const model = createGuideModel({ index });
  const titles = (q) => searchGuide(model, q).map((n) => n.title);

  assert.equal(titles('pay water')[0], 'Water');
  assert.equal(titles('how do I pay the water bill')[0], 'Water');
  assert.equal(titles('lights not working')[0], 'Lights');
  assert.equal(titles("lights won't work")[0], 'Lights');
  assert.equal(titles('lights won’t work')[0], 'Lights', 'a curly apostrophe is the same word');
  assert.equal(titles('bin day')[0], 'Bins');
  assert.deepEqual(searchGuide(model, ''), []);
  assert.deepEqual(searchGuide(model, 'how do i'), [], 'nothing left to look for finds nothing');
});

test('search shows a partial match rather than nothing, best first', () => {
  const model = createGuideModel({ index });
  const found = searchGuide(model, 'water boiler pressure').map((n) => n.title);
  // Water holds one of the three words and Boiler holds the other two in its page.
  assert.ok(found.includes('Water'), 'a page holding only part of the question still shows');
  assert.equal(searchGuide(model, 'water')[0].title, 'Water');
});

test('a title hit comes before a hit anywhere else', () => {
  const model = createGuideModel({ index });
  const first = searchGuide(model, 'photos')[0];
  assert.equal(first.title, 'Photos');
});

test('the glossary is searched too: "what is the NAS" shows its meaning', () => {
  const model = createGuideModel({ index });
  const entries = searchGlossary(model, 'what is the NAS');
  assert.equal(entries[0].term, 'NAS');
  assert.equal(entries[0].see, 'nas-and-apps/nas');
  assert.deepEqual(searchGlossary(model, 'water'), []);
  assert.deepEqual(searchGlossary(model, ''), []);
});

test('the search box lists glossary answers first and gives question-style examples', () => {
  const { target } = draw('landing', []);
  const input = target.querySelector('.guide-search__input');
  assert.match(input.getAttribute('placeholder'), /lights not working/);
  assert.ok(input.getAttribute('placeholder').length <= 33, 'short enough for a phone');

  input.value = 'what is the NAS';
  input.dispatchEvent({ type: 'input' });
  const results = target.querySelector('.guide-search__results');
  assert.ok(results.children[0].className.includes('guide-term-result'));
  assert.match(results.children[0].textContent, /storage box/);
  assert.match(results.children[0].textContent, /See The NAS/);
});

test('words are boiled down the same way on both sides', () => {
  assert.equal(stem('lights'), 'light');
  assert.equal(stem('leaking'), 'leak');
  assert.equal(stem('bills'), 'bill');
  assert.equal(stem('boxes'), 'box');
  assert.equal(stem('glass'), 'glass');
  assert.equal(stem('nas'), 'nas');
  assert.deepEqual(queryWords('How do I pay the water bill?'), ['water']);
  assert.deepEqual(queryWords('bills'), ['bill'], 'only little words: they are what was asked for');
});

// ── M2: flows ────────────────────────────────────────────────────────────

test('a flow starts a new chain whenever an edge does not join the one before', () => {
  const chains = flowChains([
    { from: 'Bills', to: 'Everyday', label: 'monthly' },
    { from: 'Everyday', to: 'Savings' },
    { from: 'Salary', to: 'Everyday' },
  ]);
  assert.equal(chains.length, 2);
  assert.deepEqual(
    chains[0].map((s) => s.name),
    ['Bills', 'Everyday', 'Savings']
  );
  assert.equal(chains[0][1].via, 'monthly');
  assert.deepEqual(
    chains[1].map((s) => s.name),
    ['Salary', 'Everyday']
  );
  assert.deepEqual(
    flowSteps([
      { from: 'A', to: 'B' },
      { from: 'C', to: 'D' },
    ]).map((s) => s.name),
    ['A', 'B'],
    'flowSteps is the first chain'
  );
});

test('a whole edge written as text reads the same, with no doubled arrows', () => {
  const chains = flowChains(['Bills → Everyday', 'Everyday -> Savings', 'Salary → Everyday']);
  assert.equal(chains.length, 2);
  assert.deepEqual(
    chains[0].map((s) => s.name),
    ['Bills', 'Everyday', 'Savings']
  );
  for (const step of chains.flat()) assert.doesNotMatch(step.name, /→|->/);

  // Plain names are one journey, as before.
  assert.deepEqual(
    flowChains(['A', 'B', 'C'])[0].map((s) => s.name),
    ['A', 'B', 'C']
  );
  assert.deepEqual(flowChains([{ from: 'A' }, null, 7, 'Solo']), []);
});

test('each chain is its own strip, and a step that names a page links to it', () => {
  const node = item('house/bills/flowing', {
    type: 'section',
    title: 'Flowing',
    flow: [
      { from: 'Joint account', to: 'Water' },
      { from: 'Savings pot', to: 'Joint account' },
    ],
  });
  const { target } = draw('node', ['house', 'bills', 'flowing'], { page: pageFor(node) });
  const strips = all(target, (n) => n.className?.includes?.('guide-flow') && n.tagName === 'OL');
  assert.equal(strips.length, 2);
  const links = all(target, (n) => n.className?.includes?.('guide-flow__open'));
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute('href'), '/guide/house/bills/water');
});

// ── M3: the emergency page ───────────────────────────────────────────────

test('firstSteps takes the text up to the first heading or callout', () => {
  assert.equal(
    firstSteps(
      'Heating is driven by the schedule.\n\n1. Check the target\n2. Check the valve\n\n## More\nLater'
    ),
    'Heating is driven by the schedule.\n\n1. Check the target\n2. Check the valve'
  );
  assert.equal(
    firstSteps('## What to do\n\n1. Turn it off\n\n> [!warning] Careful\n> Hot'),
    '1. Turn it off'
  );
  assert.equal(
    firstSteps(
      '> [!emergency] Turn off the stopcock\n> It is under the sink\n\nAfter text\n## Heading'
    ),
    '> [!emergency] Turn off the stopcock\n> It is under the sink'
  );
  assert.equal(firstSteps('Intro\n> [!tip] Later'), 'Intro');
  assert.equal(firstSteps('Line one\r\nLine two\r\n'), 'Line one\nLine two');
  assert.equal(firstSteps('```\n# not a heading\n```\nafter'), '```\n# not a heading\n```\nafter');
  assert.equal(firstSteps(null), '');
  assert.ok(firstSteps('x\n'.repeat(200)).split('\n').length <= 40, 'a long page is capped');
});

test('the emergency page writes out the first steps, and the numbers to call', () => {
  const { target } = draw('emergency', ['emergency'], {
    bodies: {
      'smart-home/lights': '1. Check the fuse board\n2. Flip the tripped switch\n\n## Later\nNo.',
    },
  });
  const text = target.textContent;
  assert.match(text, /Check the fuse board/, 'from the page text');
  assert.match(text, /Press the reset button once/, 'from its own steps list');
  assert.doesNotMatch(text, /No\./, 'only the start of the page');
  const calls = all(target, (n) => n.className === 'guide-button guide-call');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].getAttribute('href'), 'tel:+000000000');
  assert.match(calls[0].textContent, /Call the electrician/);
});

test('the emergency page never clamps a subtitle', () => {
  const css = readFileSync(new URL('../src/styles/guide.css', import.meta.url), 'utf8');
  assert.match(css, /\.guide--emergency \.guide-row__subtitle\s*\{[^}]*display:\s*block/);
  // The print block shows everything: no clamped lines, no dashboard.
  const print = css.slice(css.indexOf('@media print'));
  for (const selector of ['.haven-header', '.haven-sidebar', '.grid-stack', '[hidden]']) {
    assert.ok(print.includes(selector), `print hides ${selector}`);
  }
  assert.match(print, /display:\s*none\s*!important/);
});

// ── M4: glossary ─────────────────────────────────────────────────────────

test('a glossary meaning opens under the row of the chip that was tapped', () => {
  const scrolled = [];
  const keep = FakeElement.prototype.scrollIntoView;
  FakeElement.prototype.scrollIntoView = function scrollIntoView(options) {
    scrolled.push([this, options]);
  };
  try {
    const { target } = draw('landing', []);
    const holder = target.querySelector('.guide-terms__chips');
    const chips = holder.children.filter((c) => c.className === 'guide-term');
    assert.equal(chips.length, 3);
    // Two chips on the first row, one on the second.
    chips[0].offsetTop = 0;
    chips[1].offsetTop = 0;
    chips[2].offsetTop = 44;

    chips[0].dispatchEvent({ type: 'click' });
    const panel = holder.children.find((c) => c.className.includes('guide-terms__panel'));
    assert.equal(panel.hidden, false);
    assert.equal(holder.children.indexOf(panel), 2, 'right after the last chip of the first row');
    assert.match(panel.textContent, /storage box/);
    assert.equal(scrolled.at(-1)[0], panel);
    assert.equal(scrolled.at(-1)[1].block, 'nearest');

    chips[2].dispatchEvent({ type: 'click' });
    assert.equal(holder.children.indexOf(panel), holder.children.length - 1, 'under its own row');
    assert.match(panel.textContent, /second copy/);

    chips[2].dispatchEvent({ type: 'click' });
    assert.equal(panel.hidden, true, 'tapping again closes it');
  } finally {
    if (keep) FakeElement.prototype.scrollIntoView = keep;
    else delete FakeElement.prototype.scrollIntoView;
  }
});

// ── M5 and minor 1: marks ────────────────────────────────────────────────

test('"nothing listed yet" is plain words with no dot', () => {
  const model = createGuideModel({ index });
  const mark = summaryMark(doc, machineState(model, 'outside'), 'guide-machine-state', 'outside');
  assert.match(mark.textContent, /Nothing listed yet/);
  assert.equal(all(mark, (n) => n.className === 'guide-dot').length, 0);
  assert.ok(mark.className.includes('guide-chip--none'));

  const state = summaryMark(doc, machineState(model, 'nas'), 'guide-machine-state', 'nas');
  assert.equal(all(state, (n) => n.className === 'guide-dot').length, 1, 'a state keeps its dot');
});

test('a count says what was found, not a fraction that reads like an outage', () => {
  const live = (checks) => createGuideModel({ index, live: { checks, links: {} } });
  const some = live({ photos: { state: 'up' } });
  assert.equal(machineState(some, 'nas').text, '1 running · 1 not checked');
  assert.equal(builtState(some).text, '1 running · 1 not checked');
  const broken = live({ photos: { state: 'up' }, apps: { state: 'down' } });
  assert.equal(machineState(broken, 'nas').text, '1 running · 1 down');
  assert.equal(machineState(live({}), 'nas').text, 'Not checked yet');
  const fine = live({ photos: { state: 'up' }, apps: { state: 'up' } });
  assert.equal(machineState(fine, 'nas').text, 'All running');
});

// ── M6 and code review 2: icons ──────────────────────────────────────────

test('an icon or scene key that is a property of Object cannot throw or draw a function', () => {
  for (const key of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
    assert.equal(iconFor(key), null, key);
    assert.equal(sceneFor(key), null, key);
    assert.doesNotThrow(() => drawScene(doc, key), key);
    assert.doesNotThrow(() => drawIcon(doc, key), key);
    assert.ok(HUES_OK(hueForArea({ icon: key }, 1)), `hue for ${key}`);
  }
  const art = drawIcon(doc, 'constructor');
  assert.doesNotMatch(art.children[0].getAttribute('d'), /function/);
});

function HUES_OK(hue) {
  return ['clay', 'green', 'violet', 'blue', 'teal', 'rose'].includes(hue);
}

test('the vendored icons are all there, are single paths, and are documented', () => {
  const added = [
    'trending-up',
    'bot',
    'message',
    'ship-wheel',
    'brain',
    'gauge',
    'cloud',
    'pie-chart',
    'plug',
    'wrench',
    'washing-machine',
    'apartment',
    'check-circle',
    'clock',
  ];
  for (const key of added) {
    assert.ok(ICONS[key], key);
    assert.match(ICONS[key], /^M[-\d. a-zA-Z]+$/, `${key} is path data`);
    assert.ok(!/NaN|undefined/.test(ICONS[key]), key);
  }
  // Every icon key and alias the guide knows is listed for the people writing notes.
  const docs = readFileSync(new URL('../../docs/GUIDE-CONTENT.md', import.meta.url), 'utf8');
  for (const key of [...Object.keys(ICONS), ...Object.keys(ICON_ALIASES), ...Object.keys(SCENES)]) {
    assert.ok(docs.includes(`\`${key}\``), `docs/GUIDE-CONTENT.md lists the icon key ${key}`);
  }
  assert.ok(
    readFileSync(
      new URL('../src/pages/guide/art/LICENSE-lucide.txt', import.meta.url),
      'utf8'
    ).includes('ISC')
  );
});

test('an item with no icon of its own gets a plain page, not its area’s picture', () => {
  const model = createGuideModel({ index });
  assert.equal(iconOf(model, plain), 'note', 'not coins');
  assert.equal(iconOf(model, nas), 'note', 'not the area chip');
  assert.equal(iconOf(model, water), 'water');
  assert.equal(iconOf(model, index.root.children[3]), 'chip', 'an area keeps its own');
});

// ── M8, minors 5 and 10, 11: cards and facts ─────────────────────────────

test('an amount sits beside its cadence on the card and in the facts', () => {
  const { target } = draw('node', ['house', 'bills'], {
    page: pageFor({ ...index.root.children[0].children[0], children: [water] }),
  });
  const figure = target.querySelector('.guide-figure');
  assert.match(figure.textContent, /£40/);
  assert.match(figure.textContent, /monthly/);

  const item = draw('node', ['house', 'bills', 'water'], { page: pageFor(water) }).target;
  const facts = item.querySelector('.guide-glance__list').textContent;
  assert.match(facts, /Amount/);
  assert.match(facts, /£40/);
  assert.match(item.querySelector('.guide-glance__figure').textContent, /monthly/);
  assert.doesNotMatch(facts, /How often/, 'the cadence is beside the amount, not twice');
});

test('money going out says "Money goes to", and money coming in still says "Paid from"', () => {
  const facts = draw('node', ['house', 'bills', 'water'], {
    page: pageFor(water),
  }).target.querySelector('.guide-glance__list').textContent;
  assert.match(facts, /Paid from/);
  assert.match(facts, /Money goes to/);
});

test('a page does not say it runs on itself, and an admin link is quiet text', () => {
  const { target } = draw('node', ['nas-and-apps', 'nas'], { page: pageFor(nas) });
  assert.doesNotMatch(target.textContent, /Runs on/);
  assert.equal(all(target, (n) => n.className === 'guide-button').length, 0, 'no button');
  const quiet = all(target, (n) => n.className === 'guide-inline-link' && n.tagName === 'A');
  assert.equal(quiet.length, 1);
  assert.equal(quiet[0].getAttribute('href'), 'https://admin.example.invalid/');
  assert.equal(quiet[0].getAttribute('rel'), 'noopener noreferrer');

  // A service that runs on the machine still says so.
  const photosPage = draw('node', ['nas-and-apps', 'photos'], { page: pageFor(photos) }).target;
  assert.match(photosPage.textContent, /Runs on/);
});

test('siblings do not repeat the breadcrumb, search results keep it', () => {
  const { target } = draw('node', ['house', 'boiler'], { page: pageFor(boiler) });
  const also = target.querySelector('.guide-also');
  assert.ok(also, 'a siblings list is drawn');
  assert.equal(all(also, (n) => n.className === 'guide-row__trail').length, 0);

  const landing = draw('landing', []).target;
  const input = landing.querySelector('.guide-search__input');
  input.value = 'water';
  input.dispatchEvent({ type: 'input' });
  const results = landing.querySelector('.guide-search__results');
  assert.ok(all(results, (n) => n.className === 'guide-row__trail').length >= 1);
});

// ── M7: notices ──────────────────────────────────────────────────────────

test('the gaps page lists notes the guide could not read, by file and never by value', () => {
  const { target } = draw('gaps', ['gaps']);
  const notices = target.querySelector('.guide-notices');
  assert.ok(notices);
  assert.match(notices.textContent, /House\/Broken note\.md/);
  assert.match(notices.textContent, /could not be read/);
  assert.match(notices.textContent, /House\/Odd note\.md/);
  assert.match(notices.textContent, /pasword/, 'a key name is fine');
});

// ── minor 2: the map's Back link ─────────────────────────────────────────

test('"All machines" goes Back when the map is the entry before', () => {
  const run = (previous) => {
    let back = 0;
    let prevented = false;
    const { target } = draw('map', ['map', 'nas'], {
      ctx: { previousPath: () => previous, back: () => (back += 1) },
    });
    const link = target.querySelector('.guide-machine__back');
    assert.equal(link.getAttribute('href'), '/guide/map');
    target.dispatchEvent({
      type: 'click',
      button: 0,
      target: link,
      preventDefault: () => (prevented = true),
    });
    return { back, prevented };
  };
  assert.deepEqual(run('/guide/map'), { back: 1, prevented: true });
  assert.deepEqual(run('/guide/house'), { back: 0, prevented: false }, 'a normal link push');
  assert.deepEqual(run(null), { back: 0, prevented: false });
});

// ── code review 4 and minor 4: motion ────────────────────────────────────

test('Back and Forward put the reader where they were; a new place starts at the top', () => {
  for (const [navigation, restores] of [
    ['pop', 1],
    ['push', 0],
  ]) {
    resetMotion();
    let restored = 0;
    const column = { id: 'haven-chrome', scrollTop: 300, scrollHeight: 2000, clientHeight: 800 };
    const body = new FakeElement('div');
    body.parentNode = { ...column, parentNode: null };
    transition(
      { view: 'node', route: { rest: ['house', 'bills', 'water'] } },
      { view: 'node', route: { rest: ['house', 'bills'] } },
      () => {},
      {
        documentRef: {},
        reducedMotion: true,
        body,
        navigation,
        restoreScroll: () => (restored += 1),
      }
    );
    assert.equal(restored, restores, navigation);
  }
});

test('the Haven bar is named for the length of a zoom, so it does not cross-fade', () => {
  resetMotion();
  const header = new FakeElement('div');
  const seen = [];
  const vtDoc = {
    documentElement: new FakeElement('html'),
    querySelector: (selector) => (selector === '.haven-header' ? header : null),
    startViewTransition(callback) {
      seen.push(header.style.viewTransitionName);
      callback();
      return { finished: Promise.resolve() };
    },
  };
  transition(
    { view: 'landing', route: { rest: [] } },
    { view: 'node', route: { rest: ['house'] } },
    () => {},
    { documentRef: vtDoc, reducedMotion: false, body: new FakeElement('div') }
  );
  assert.deepEqual(seen, ['haven-header']);
  return Promise.resolve().then(() => {
    assert.equal(header.style.viewTransitionName, '', 'cleared afterwards');
  });
});

// ── Final fix round ──────────────────────────────────────────────────────

const withRoot = (patch) => ({ ...index, root: { ...index.root, ...patch } });
const withHouseIcon = (icon) =>
  withRoot({
    children: index.root.children.map((child) =>
      child.path === 'house'
        ? {
            ...child,
            icon,
            children: child.children.map((n) => (n === boiler ? { ...n, room: 'Kitchen' } : n)),
          }
        : child
    ),
  });

function drawIn(idx, view, rest, extra = {}) {
  const model = createGuideModel({ index: idx, ...extra });
  const target = new FakeElement('div');
  views[view](target, model, ctxFor(rest));
  return target;
}

test('the house cut-away follows the house section, whatever its icon is', () => {
  const houseNode = (idx) => idx.root.children.find((child) => child.path === 'house');
  for (const icon of ['apartment', 'house', 'bulb', undefined]) {
    const idx = withHouseIcon(icon);
    const target = drawIn(idx, 'node', ['house'], { page: pageFor(houseNode(idx)) });
    assert.ok(target.querySelector('.guide-house'), `cut-away drawn with icon ${icon}`);
  }
});

test('a section that is not the house gets no cut-away, even with a house icon', () => {
  const idx = withRoot({
    children: index.root.children.map((child) =>
      child.path === 'money' ? { ...child, icon: 'house' } : child
    ),
  });
  const money = idx.root.children.find((child) => child.path === 'money');
  const target = drawIn(idx, 'node', ['money'], { page: pageFor(money) });
  assert.equal(target.querySelector('.guide-house'), null);
});

test('a call button shows its number as text, so paper carries it', () => {
  const idx = withRoot({
    children: index.root.children.map((child) =>
      child.path === 'smart-home'
        ? {
            ...child,
            children: [
              {
                ...lights,
                links: [
                  { label: 'Leak line', url: 'tel:020 7946 0123' },
                  { label: 'Ring 0161 496 0000 now', url: 'tel:0161 496 0000' },
                ],
              },
            ],
          }
        : child
    ),
  });
  const target = drawIn(idx, 'emergency', ['emergency']);
  const calls = all(target, (n) => n.className === 'guide-button guide-call');
  assert.equal(calls.length, 2);
  assert.match(calls[0].textContent, /Leak line.*020 7946 0123/);
  const numbers = all(target, (n) => n.className === 'guide-call__number');
  assert.equal(numbers.length, 1, 'a label that already says the number is not doubled');
});

test('a glossary hit on the start of a word does not outrank the page that was asked for', () => {
  const idx = withRoot({
    glossary: [
      ...index.root.glossary,
      { term: 'Daytime stage', means: 'The part of the day the house runs bright.' },
    ],
  });
  const target = drawIn(idx, 'landing', []);
  const input = target.querySelector('.guide-search__input');
  input.value = 'bin day';
  input.dispatchEvent({ type: 'input' });
  const results = target.querySelector('.guide-search__results').children;
  assert.match(results[0].textContent, /Bins/);
  assert.ok(results.at(-1).className.includes('guide-term-result'), 'the weak hit comes last');
});

test('the phone styles: chains apart, area subtitles whole, links 44 px, a figure that stacks', () => {
  const css = readFileSync(new URL('../src/styles/guide.css', import.meta.url), 'utf8');
  assert.match(
    css,
    /@media \(max-width: 719px\)\s*\{\s*\.guide-flow-box \.guide-flow \+ \.guide-flow\s*\{[^}]*border-top/
  );
  assert.match(
    css,
    /@media \(max-width: 520px\)\s*\{\s*\.guide-card--area \.guide-card__subtitle\s*\{[^}]*line-clamp:\s*4/
  );
  assert.match(css, /\.guide-glance__row dd a,\s*\.guide-table td a\s*\{[^}]*min-height:\s*44px/);
  assert.match(css, /container-type:\s*inline-size/);
  assert.match(
    css,
    /@container \(max-width: \d+px\)\s*\{[^@]*\.guide-figure\s*\{[^}]*flex:\s*1 0 100%/
  );
});
