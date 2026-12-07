import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import Database from 'better-sqlite3';
import { migrate } from '../src/db/migrate.js';
import { buildServer } from '../src/server.js';
import { countGaps, parseYamlSafely, splitFrontMatter } from '../src/guide/front-matter.js';
import { parseGuidePath, slugify } from '../src/guide/paths.js';

/**
 * The guide's content API: `/api/guide` and `/api/guide/page`.
 *
 * Every fixture is built here, in a temp folder, from fictional names: no
 * test depends on `config/guide.example/`, and nothing here describes a real
 * home. The secret-looking values are made up and exist only to prove they
 * never come back out.
 */

const NEVER_SHOWN = 'fixture-value-that-must-never-be-served';

function writeTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'haven-guide-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

const note = (frontMatter, body = '') => `---\n${frontMatter}\n---\n${body}`;

const BASIC = {
  'Start here.md': note(
    [
      'title: How the example home runs',
      'subtitle: Start here',
      'icon: home',
      'glossary:',
      '  - term: Storage box',
      '    means: The box that keeps the files.',
      '    see: house/bills',
      '  - term: Broken entry',
      'map-nodes:',
      '  - id: storage',
      '    label: Storage box',
      '    connects: [desk]',
      '  - id: desk',
      '    label: Desk computer',
      '    subtitle: Where the assistant runs',
      '  - id: Not A Slug',
      '    label: Dropped',
    ].join('\n'),
    'Welcome. ==Owner to fill: a short intro==\n'
  ),
  'House/House.md': note('title: The house\norder: 1', 'Everything about the building.\n'),
  'House/Bills/Water.md': note(
    [
      'title: Water',
      'subtitle: Example Water Co',
      'provider: Example Water Co',
      'link: https://water.example.invalid/account',
      'links:',
      '  - label: Pay a bill',
      '    url: https://water.example.invalid/pay',
      '  - label: Bad',
      '    url: javascript:alert(1)',
      'money-from: Example joint account',
      'money-to: Example savings pot',
      'amount: about 40 a month',
      'admin-only: true',
      'steps: [Find the stopcock under the sink, Turn it clockwise]',
      'login-lives-in: The password manager, under Example Water',
      'automatic: Monthly direct debit',
      'cadence: monthly',
      'owner: Both of us',
      'scope: flat',
      'emergency: true',
      'keywords: [tap, leak]',
      'live-check: water-meter',
      'expect: up',
      'last-checked: 2026-12-01',
      'review-every: 6 months',
      'flow: [Example Bank, Example Water Co]',
      `password: ${NEVER_SHOWN}`,
      'pasword: typo-key',
    ].join('\n'),
    [
      '## What to do',
      '',
      'Pay it. ==Owner to fill: rough amount== and ==a normal highlight==.',
      '==STILL TO FILL: meter location==',
      '```',
      '==Owner to fill: inside code, not a gap==',
      '```',
    ].join('\n')
  ),
  'House/Bills/Electricity & Gas.md': note(
    [
      'link: http://insecure.example.invalid/',
      'last-checked: 2026-02-30',
      'scope: somewhere',
      'glossary: []',
      'owner: a name far longer than forty characters goes here',
    ].join('\n'),
    'Body.\n'
  ),
  'Money/Alpha.md': note('slug: beta\ntitle: Alpha'),
  'Money/Beta.md': note('title: Beta'),
  'Money/Trading 212.md': note('subtitle: "Example shares: come here"\norder: 5'),
  'Money/Bad slug.md': note('slug: Bad_Slug'),
  'Map.md': note('title: Clashes with the map view'),
  'House/Map.md': note('title: A map inside a section is fine'),
  '!!!.md': 'No usable slug.\n',
  '_drafts/Hidden.md': 'hidden draft\n',
  '_checks.yaml': 'water-meter: { kind: http, url: http://meter.example.invalid/ }\n',
  '.obsidian/app.json': '{"hidden": true}\n',
  'notes.yaml': 'not: content\n',
  'data.json': '{"not":"content"}\n',
  'secrets.env': `EXAMPLE=${NEVER_SHOWN}\n`,
  'Tags.md': note('title: !!binary aGk='),
  'Aliases.md': note('base: &b x\ntitle: *b'),
  'Duplicates.md': note('title: One\ntitle: Two'),
};

async function guideServer(t, dir, guide = {}) {
  const db = new Database(':memory:');
  migrate(db);
  const app = await buildServer({
    logger: false,
    db,
    seedPath: join(tmpdir(), 'haven-no-such-seed.json'),
    webDir: join(tmpdir(), 'haven-web-does-not-exist'),
    guide: {
      dir,
      // No test reaches the network: any probe that escapes says so.
      transport: async () => {
        throw new Error('no network in tests');
      },
      haConnector: { fetchStates: async () => ({ status: 'not_configured' }) },
      ...guide,
    },
  });
  t.after(async () => {
    await app.close();
    db.close();
  });
  return app;
}

const getIndex = async (app) => (await app.inject({ method: 'GET', url: '/api/guide' })).json();

const pageOf = (app, path) =>
  app.inject({ method: 'GET', url: '/api/guide/page', query: path === undefined ? {} : { path } });

function flatten(node, out = []) {
  out.push(node);
  for (const child of node.children ?? []) flatten(child, out);
  return out;
}

const byPath = (index, path) => flatten(index.root).find((n) => n.path === path);

describe('slugs and request paths', () => {
  test('slugify follows the contract', () => {
    assert.equal(slugify('Smart home'), 'smart-home');
    assert.equal(slugify('Trading 212'), 'trading-212');
    assert.equal(slugify('Electricity & Gas'), 'electricity-and-gas');
    assert.equal(slugify("Owner's notes"), 'owners-notes');
    assert.equal(slugify('Café  —  Crème'), 'cafe-creme');
    assert.equal(slugify('  -Leading and trailing-  '), 'leading-and-trailing');
    assert.equal(slugify('!!!'), '');
    assert.equal(slugify('x'.repeat(100)).length, 64);
    assert.equal(slugify(`${'a'.repeat(63)} b`), 'a'.repeat(63));
  });

  test('parseGuidePath accepts slug lists and refuses everything else', () => {
    assert.deepEqual(parseGuidePath(''), []);
    assert.deepEqual(parseGuidePath(undefined), []);
    assert.deepEqual(parseGuidePath('house/bills/water'), ['house', 'bills', 'water']);
    for (const bad of [
      '..',
      '.',
      'house/../money',
      '/house',
      'house/',
      'house//bills',
      'house\\bills',
      'House',
      'house\0',
      '%2e%2e',
      '_checks',
      '.obsidian',
      'water.md',
      'a/b/c/d/e/f/g',
      'x'.repeat(65),
      ['house'],
    ]) {
      assert.equal(parseGuidePath(bad), null, `should refuse ${JSON.stringify(bad)}`);
    }
  });
});

describe('front matter parsing', () => {
  test('splits only a block that starts on the first line', () => {
    assert.deepEqual(splitFrontMatter('---\na: 1\n---\nbody'), { raw: 'a: 1', body: 'body' });
    assert.deepEqual(splitFrontMatter('﻿---\r\na: 1\r\n---\r\nbody'), {
      raw: 'a: 1',
      body: 'body',
    });
    assert.equal(splitFrontMatter('text\n---\na: 1\n---\n').raw, null);
    assert.equal(splitFrontMatter('---\nno close').raw, null);
  });

  test('tags, aliases and anchors are refused, duplicate keys are invalid', () => {
    assert.equal(parseYamlSafely('a: !!binary aGk=').error, 'FRONT_MATTER_REFUSED');
    assert.equal(parseYamlSafely('a: !custom x').error, 'FRONT_MATTER_REFUSED');
    assert.equal(parseYamlSafely('a: &x 1\nb: *x').error, 'FRONT_MATTER_REFUSED');
    assert.equal(parseYamlSafely('a: 1\na: 2').error, 'FRONT_MATTER_INVALID');
    assert.equal(parseYamlSafely('- a list').error, 'FRONT_MATTER_INVALID');
    assert.deepEqual(parseYamlSafely('a: 2026-12-01').data, { a: '2026-12-01' });
    assert.deepEqual(parseYamlSafely('').data, {});
  });

  test('a note saved with Windows line endings parses, even when the last key is a list', () => {
    // Regression: a lone carriage return after a closing bracket on the last
    // line made the YAML parser report a stray scalar, so the whole block was
    // refused and the note lost its subtitle, icon and emergency flag.
    const lists = ['keywords: [one, two, three]', 'keywords:\r\n  - one\r\n  - two', 'room: Hall'];
    for (const last of lists) {
      const text = `---\r\ntitle: "A note"\r\nemergency: true\r\n${last}\r\n---\r\nBody\r\n`;
      const { raw, body } = splitFrontMatter(text);
      const parsed = parseYamlSafely(raw);
      assert.equal(parsed.error, undefined, JSON.stringify(last));
      assert.equal(parsed.data.title, 'A note');
      assert.equal(parsed.data.emergency, true);
      assert.equal(body, 'Body\r\n');
    }
  });

  test('gaps count every highlight that says "to fill", outside code', () => {
    assert.equal(countGaps('==Owner to fill: x== and ==To Fill later== and ==plain=='), 2);
    assert.equal(countGaps('```\n==to fill==\n```\n==to fill=='), 1);
    assert.equal(countGaps('==to fill\nacross lines=='), 0);
  });
});

describe('the guide index', () => {
  test('not configured when the folder does not exist', async (t) => {
    const app = await guideServer(t, join(tmpdir(), 'haven-guide-does-not-exist'));

    const res = await app.inject({ method: 'GET', url: '/api/guide' });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), {
      configured: false,
      hint: 'Set HAVEN_GUIDE_DIR or create config/guide/',
    });
    assert.equal((await pageOf(app, '')).statusCode, 404);
  });

  test('builds the tree from folders and notes', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const index = await getIndex(app);

    assert.equal(index.configured, true);
    assert.ok(!Number.isNaN(Date.parse(index.updatedAt)));

    const { root } = index;
    assert.equal(root.path, '');
    assert.equal(root.slug, '');
    assert.equal(root.name, 'Start here');
    assert.equal(root.source, 'Start here.md');
    assert.equal(root.type, 'section');
    assert.equal(root.title, 'How the example home runs');
    assert.equal(root.gaps, 1);

    // A folder's own note is its page, not a child of it.
    const house = byPath(index, 'house');
    assert.equal(house.title, 'The house');
    assert.equal(house.source, 'House/House.md');
    assert.equal(house.type, 'section');
    assert.ok(!house.children.some((c) => c.name === 'House'));
    assert.ok(byPath(index, 'house/map'), 'a reserved slug is fine below the top level');

    // A folder with no own note gets a page made from its name.
    const money = byPath(index, 'money');
    assert.equal(money.title, 'Money');
    assert.equal(money.source, 'Money');
    assert.equal(money.type, 'section');

    // Children sort by order, then title.
    assert.deepEqual(
      root.children.map((c) => c.slug),
      ['house', 'aliases', 'duplicates', 'money', 'tags']
    );
    assert.equal(money.children[0].slug, 'trading-212');
  });

  test('maps the allowlisted front matter to camelCase, absent as null', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const water = byPath(await getIndex(app), 'house/bills/water');

    assert.deepEqual(water, {
      path: 'house/bills/water',
      slug: 'water',
      name: 'Water',
      source: 'House/Bills/Water.md',
      type: 'item',
      title: 'Water',
      subtitle: 'Example Water Co',
      icon: null,
      order: null,
      provider: 'Example Water Co',
      link: 'https://water.example.invalid/account',
      links: [{ label: 'Pay a bill', url: 'https://water.example.invalid/pay' }],
      adminOnly: true,
      moneyFrom: 'Example joint account',
      moneyTo: 'Example savings pot',
      amount: 'about 40 a month',
      steps: ['Find the stopcock under the sink', 'Turn it clockwise'],
      loginLivesIn: 'The password manager, under Example Water',
      automatic: 'Monthly direct debit',
      cadence: 'monthly',
      owner: 'Both of us',
      scope: 'flat',
      runsOn: null,
      room: null,
      emergency: true,
      keywords: ['tap', 'leak'],
      liveCheck: 'water-meter',
      expect: 'up',
      lastChecked: '2026-12-01',
      reviewEvery: '6 months',
      flow: ['Example Bank', 'Example Water Co'],
      gaps: 2,
    });
  });

  test('the root carries the glossary and map nodes, with bad entries dropped', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const { root, notices } = await getIndex(app);

    assert.deepEqual(root.glossary, [
      { term: 'Storage box', means: 'The box that keeps the files.', see: 'house/bills' },
    ]);
    assert.deepEqual(root.mapNodes, [
      { id: 'storage', label: 'Storage box', subtitle: null, icon: null, connects: ['desk'] },
      {
        id: 'desk',
        label: 'Desk computer',
        subtitle: 'Where the assistant runs',
        icon: null,
        connects: [],
      },
    ]);
    assert.ok(
      notices.some(
        (n) => n.code === 'INVALID_VALUE' && n.source === 'Start here.md' && n.detail === 'glossary'
      )
    );
    assert.ok(
      notices.some(
        (n) =>
          n.code === 'ROOT_ONLY_KEY' &&
          n.source === 'House/Bills/Electricity & Gas.md' &&
          n.detail === 'glossary'
      )
    );
  });

  test('a key outside the allowlist is dropped and named, never its value', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const res = await app.inject({ method: 'GET', url: '/api/guide' });
    const { notices } = res.json();

    assert.ok(!res.body.includes(NEVER_SHOWN));
    assert.ok(!res.body.includes('typo-key'));
    assert.deepEqual(
      notices.filter((n) => n.code === 'UNKNOWN_KEY' && n.source === 'House/Bills/Water.md'),
      [
        { code: 'UNKNOWN_KEY', source: 'House/Bills/Water.md', detail: 'password' },
        { code: 'UNKNOWN_KEY', source: 'House/Bills/Water.md', detail: 'pasword' },
      ]
    );

    const page = await pageOf(app, 'house/bills/water');
    assert.equal(page.statusCode, 200);
    assert.ok(!page.body.includes(NEVER_SHOWN));
    assert.ok(!page.body.includes('"password"'));
  });

  test('a bad value becomes null with a notice naming the key', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const res = await app.inject({ method: 'GET', url: '/api/guide' });
    const index = res.json();
    const power = byPath(index, 'house/bills/electricity-and-gas');

    assert.equal(power.link, null, 'only https links');
    assert.equal(power.lastChecked, null, 'not a real date');
    assert.equal(power.scope, null);
    assert.ok(power.owner.length <= 40, 'strings are capped');
    assert.ok(!res.body.includes('insecure.example.invalid'));

    const details = index.notices
      .filter((n) => n.source === 'House/Bills/Electricity & Gas.md' && n.code === 'INVALID_VALUE')
      .map((n) => n.detail)
      .sort();
    assert.deepEqual(details, ['last-checked', 'link', 'scope']);

    // A dropped entry in a list is reported once, against the key.
    assert.ok(
      index.notices.some(
        (n) =>
          n.code === 'INVALID_VALUE' && n.source === 'House/Bills/Water.md' && n.detail === 'links'
      )
    );
    assert.ok(!res.body.includes('javascript:'));
  });

  test('YAML tags, aliases and duplicate keys void that note’s front matter only', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const index = await getIndex(app);

    for (const [path, name, code] of [
      ['tags', 'Tags', 'FRONT_MATTER_REFUSED'],
      ['aliases', 'Aliases', 'FRONT_MATTER_REFUSED'],
      ['duplicates', 'Duplicates', 'FRONT_MATTER_INVALID'],
    ]) {
      const node = byPath(index, path);
      assert.equal(node.title, name, `${path} falls back to its name`);
      assert.ok(index.notices.some((n) => n.code === code && n.source === `${name}.md`));
    }
  });

  test('a note with Windows line endings keeps its front matter, whatever its last key', async (t) => {
    // Regression: these notes were refused whole (FRONT_MATTER_INVALID) because a
    // lone carriage return after a closing bracket on the last line reads as a
    // stray scalar. They lost their subtitle, icon and emergency flag.
    const crlf = (text) => text.replace(/\n/g, '\r\n');
    const dir = writeTree({
      'Start here.md': note('title: Home'),
      'Hall/Hall.md': note('title: The hall'),
      'Hall/Draught.md': crlf(
        note(
          [
            'title: "A draught"',
            'subtitle: "Cold air by the door: check the seal first"',
            'icon: flame',
            'room: Hall / store',
            'emergency: true',
            'keywords: [draught, door, cold]',
          ].join('\n'),
          'Check the seal.\n'
        )
      ),
      'Hall/Letterbox.md': crlf(note('title: Letterbox\nkeywords:\n  - post\n  - mail', 'x\n')),
    });
    const app = await guideServer(t, dir);
    const index = await getIndex(app);

    const draught = byPath(index, 'hall/draught');
    assert.equal(draught.title, 'A draught');
    assert.equal(draught.subtitle, 'Cold air by the door: check the seal first');
    assert.equal(draught.icon, 'flame');
    assert.equal(draught.emergency, true);
    assert.deepEqual(draught.keywords, ['draught', 'door', 'cold']);
    assert.deepEqual(byPath(index, 'hall/letterbox').keywords, ['post', 'mail']);
    assert.ok(
      !index.notices.some((n) => n.code.startsWith('FRONT_MATTER')),
      'no front matter notice for either note'
    );
  });

  test('slug collisions, reserved slugs and unusable names are skipped with notices', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const index = await getIndex(app);

    // `Alpha.md` claims `beta` first by name; `Beta.md` loses.
    assert.equal(byPath(index, 'money/beta').name, 'Alpha');
    assert.ok(
      index.notices.some(
        (n) => n.code === 'SLUG_COLLISION' && n.source === 'Money/Beta.md' && n.detail === 'beta'
      )
    );

    assert.equal(byPath(index, 'map'), undefined);
    assert.ok(index.notices.some((n) => n.code === 'RESERVED_SLUG' && n.source === 'Map.md'));

    assert.ok(index.notices.some((n) => n.code === 'INVALID_SLUG' && n.source === '!!!.md'));

    // An invalid `slug:` falls back to the name.
    assert.ok(byPath(index, 'money/bad-slug'));
    assert.ok(
      index.notices.some(
        (n) => n.code === 'INVALID_VALUE' && n.source === 'Money/Bad slug.md' && n.detail === 'slug'
      )
    );
  });

  test('hidden names, non-markdown files and host paths never appear', async (t) => {
    const dir = writeTree(BASIC);
    const app = await guideServer(t, dir);
    const res = await app.inject({ method: 'GET', url: '/api/guide' });

    for (const absent of [
      'Hidden',
      '_drafts',
      '_checks',
      'meter.example.invalid',
      '.obsidian',
      'notes.yaml',
      'data.json',
      'secrets.env',
      NEVER_SHOWN,
      dir,
      dir.replace(/\\/g, '/'),
      tmpdir(),
    ]) {
      assert.ok(!res.body.includes(absent), `index must not contain ${absent}`);
    }

    for (const node of flatten(res.json().root)) {
      if (node.source === null) continue;
      assert.ok(!node.source.startsWith('/') && !node.source.includes('\\'), node.source);
    }
  });

  test('size, depth and node caps', async (t) => {
    const files = {
      'Start here.md': 'root\n',
      'Huge.md': `${'x'.repeat(256 * 1024)}y`,
      'Just right.md': 'x'.repeat(1000),
      'A/B/C/D/E/F/Six deep.md': 'ok\n',
      'A/B/C/D/E/F/G/Seven deep.md': 'too deep\n',
    };
    const app = await guideServer(t, writeTree(files));
    const index = await getIndex(app);

    assert.equal(byPath(index, 'huge'), undefined);
    assert.ok(index.notices.some((n) => n.code === 'TOO_LARGE' && n.source === 'Huge.md'));
    assert.ok(byPath(index, 'just-right'));

    assert.ok(byPath(index, 'a/b/c/d/e/f'));
    assert.equal(byPath(index, 'a/b/c/d/e/f/g'), undefined);
    assert.ok(index.notices.some((n) => n.code === 'TOO_DEEP' && n.source === 'A/B/C/D/E/F'));
  });

  test('stops at 2000 nodes', async (t) => {
    const files = { 'Start here.md': 'root\n' };
    for (let i = 0; i < 2005; i += 1) files[`Many/Note ${String(i).padStart(4, '0')}.md`] = '';
    const app = await guideServer(t, writeTree(files));
    const index = await getIndex(app);

    const count = flatten(index.root).length - 1; // the root is not a node of its own
    assert.equal(count, 2000);
    assert.ok(index.notices.some((n) => n.code === 'TOO_MANY_NODES'));
  });

  test('a published change shows up without a restart, at most every five seconds', async (t) => {
    let clock = Date.parse('2026-12-07T10:00:00Z');
    const dir = writeTree({ 'Start here.md': 'root\n', 'First.md': 'one\n' });
    const app = await guideServer(t, dir, { now: () => clock });

    assert.deepEqual(
      (await getIndex(app)).root.children.map((c) => c.slug),
      ['first']
    );

    writeFileSync(join(dir, 'Second.md'), 'two\n');
    clock += 1000;
    assert.equal((await getIndex(app)).root.children.length, 1, 'no re-walk inside 5 s');

    clock += 5000;
    assert.deepEqual(
      (await getIndex(app)).root.children.map((c) => c.slug),
      ['first', 'second']
    );

    // An edit inside a note (same names, new size) is picked up too.
    writeFileSync(join(dir, 'First.md'), note('title: First, renamed'));
    clock += 5000;
    assert.equal(byPath(await getIndex(app), 'first').title, 'First, renamed');
  });
});

describe('the page route', () => {
  test('returns the node, one level of children, breadcrumbs and the body', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));

    const res = await pageOf(app, 'house/bills/water');
    assert.equal(res.statusCode, 200);
    const page = res.json();

    assert.equal(page.path, 'house/bills/water');
    assert.equal(page.node.title, 'Water');
    assert.equal(page.node.children, undefined);
    assert.deepEqual(page.children, []);
    assert.deepEqual(page.breadcrumbs, [
      { path: '', title: 'How the example home runs' },
      { path: 'house', title: 'The house' },
      { path: 'house/bills', title: 'Bills' },
      { path: 'house/bills/water', title: 'Water' },
    ]);
    assert.match(page.body, /^## What to do/);
    assert.ok(!page.body.includes('provider:'), 'front matter is not part of the body');
  });

  test('a section lists its children without grandchildren', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));
    const page = (await pageOf(app, 'house')).json();

    assert.equal(page.body, 'Everything about the building.\n');
    assert.deepEqual(
      page.children.map((c) => c.slug),
      ['map', 'bills']
    );
    assert.ok(page.children.every((c) => c.children === undefined));
  });

  test('the root is the empty path, and a made-up section has an empty body', async (t) => {
    const app = await guideServer(t, writeTree(BASIC));

    for (const res of [await pageOf(app, ''), await pageOf(app, undefined)]) {
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().path, '');
      assert.match(res.json().body, /Welcome/);
    }
    assert.equal((await pageOf(app, 'money')).json().body, '');
  });
});
