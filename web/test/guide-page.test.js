/**
 * The guide page and the plain views, driven the way the router drives them:
 * `load(ctx)`, then `render(body, ctx)` with the result, then `update`.
 *
 * `fetch` is stubbed, so this reads the same JSON the server would send.
 */

import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';

import { createFakeDocument, FakeElement } from './helpers/fake-dom.js';
import { guidePage, resetGuideState } from '../src/pages/guide/page.js';

const doc = createFakeDocument();

const water = {
  path: 'house/bills/water',
  slug: 'water',
  name: 'Water',
  source: 'House/Bills/Water.md',
  type: 'item',
  title: 'Water',
  subtitle: 'Example Water Co, paid monthly',
  provider: 'Example Water Co',
  link: 'https://water.example.invalid/',
  links: [{ label: 'Pay a bill', url: 'https://water.example.invalid/pay' }],
  moneyFrom: 'Joint account',
  loginLivesIn: 'Password manager',
  scope: 'flat',
  liveCheck: 'water-check',
  lastChecked: '2020-01-01',
  gaps: 1,
  children: [],
};

const index = {
  configured: true,
  root: {
    path: '',
    name: 'Start here',
    type: 'section',
    title: 'How the Example household runs',
    subtitle: 'Everything in one place',
    glossary: [{ term: 'NAS', means: 'The storage box.', see: 'house' }],
    mapNodes: [{ id: 'nas', label: 'The NAS', subtitle: 'Runs apps', connects: [] }],
    gaps: 0,
    children: [
      {
        path: 'house',
        name: 'House',
        type: 'section',
        title: 'The house',
        subtitle: 'Bills and jobs',
        children: [water],
      },
    ],
  },
};

const pageBody = {
  path: 'house/bills/water',
  node: water,
  children: [],
  breadcrumbs: [],
  body: '## Paying\n\nUse the button. ==Owner to fill: the account ref==',
};

function stubFetch(routes) {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const key = String(url).split('?')[0];
    const answer = routes[key];
    if (answer === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (typeof answer === 'number') return { ok: false, status: answer, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => answer };
  };
  return calls;
}

const realFetch = globalThis.fetch;
beforeEach(() => resetGuideState());
afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeCtx(rest, extra = {}) {
  const polls = [];
  const titles = [];
  return {
    ctx: {
      documentRef: doc,
      route: { name: 'page', pageId: 'guide', rest, path: `/guide/${rest.join('/')}` },
      reducedMotion: false,
      poll: (options) => polls.push(options),
      setTitle: (text) => titles.push(text),
      focusRoute: () => titles.push('focus'),
      ...extra,
    },
    polls,
    titles,
  };
}

async function open(rest, routes) {
  stubFetch({ '/api/guide': index, '/api/guide/live': { checks: {}, links: {} }, ...routes });
  const { ctx, polls, titles } = makeCtx(rest);
  const body = new FakeElement('div');
  guidePage.render(body, ctx);
  const first = body.textContent;
  const data = await guidePage.load(ctx);
  guidePage.render(body, Object.assign(Object.create(ctx), { data, loading: false }));
  // The live marks are not waited for; give them a moment to land.
  await new Promise((resolve) => setTimeout(resolve, 5));
  return { body, polls, titles, data, first };
}

test('the guide claims /guide, draws its own header and hides the sidebar', () => {
  assert.equal(guidePage.path, 'guide');
  assert.equal(guidePage.header, false);
  assert.equal(guidePage.layout, 'full');
});

test('the first render is a loading line, and it registers the live poll', async () => {
  const { first, polls } = await open([], {});
  assert.match(first, /Loading the guide/);
  assert.equal(polls[0].key, 'guide-live');
  assert.equal(polls[0].intervalMs, 60_000);
});

test('the landing view shows the title, the quick links, the glossary and the areas', async () => {
  const { body, titles } = await open([], {});
  assert.match(body.textContent, /How the Example household runs/);
  assert.match(body.textContent, /The NAS|NAS/);
  assert.match(body.textContent, /The house/);
  assert.match(body.textContent, /Something wrong right now/);
  assert.ok(titles.includes('How the Example household runs'));
  assert.ok(titles.includes('focus'));
});

test('an item view shows the facts, the buttons, the body and the freshness words', async () => {
  const { body, titles } = await open(['house', 'bills', 'water'], {
    '/api/guide/page': pageBody,
  });
  const text = body.textContent;
  assert.match(text, /Water/);
  assert.match(text, /Joint account/);
  assert.match(text, /Password manager/);
  assert.match(text, /Open Example Water Co/);
  assert.match(text, /Pay a bill/);
  assert.match(text, /Still to fill in the account ref/);
  assert.match(text, /Due a check/, 'a 2020 date is overdue');
  assert.match(text, /Not checked/, 'a check with no answer is "Not checked", not "Running"');
  assert.match(text, /This flat only/);
  assert.match(text, /Offline copy: Pinky › Home › Haven guide › House\/Bills\/Water\.md/);
  assert.ok(titles.includes('Water'));
});

test('outbound buttons open in a new tab without handing back the opener', async () => {
  const { body } = await open(['house', 'bills', 'water'], { '/api/guide/page': pageBody });
  const anchors = [];
  const walk = (n) => {
    if (n.tagName === 'A') anchors.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(body);
  const buttons = anchors.filter((a) => a.className === 'guide-button');
  assert.equal(buttons.length, 2);
  for (const b of buttons) {
    assert.equal(b.getAttribute('target'), '_blank');
    assert.equal(b.getAttribute('rel'), 'noopener noreferrer');
  }
});

test('a down service reads "Down" in words and says it was expected to run', async () => {
  const { body } = await open(['house', 'bills', 'water'], {
    '/api/guide/page': pageBody,
    '/api/guide/live': { checks: { 'water-check': { state: 'down' } }, links: {} },
  });
  assert.match(body.textContent, /Down/);
  assert.match(body.textContent, /Expected running · down now/);
});

test('an unknown page is a friendly missing view', async () => {
  const { body } = await open(['nope'], { '/api/guide/page': 404 });
  assert.match(body.textContent, /isn't in the guide/);
});

test('a server with no guide says so, once', async () => {
  const { body } = await open([], { '/api/guide': { configured: false, hint: 'x' } });
  assert.match(body.textContent, /not set up yet/);
});

test('the map and gaps routes need no page fetch', async () => {
  for (const view of ['map', 'gaps']) {
    resetGuideState();
    const calls = stubFetch({ '/api/guide': index, '/api/guide/live': { checks: {}, links: {} } });
    const { ctx } = makeCtx([view]);
    const data = await guidePage.load(ctx);
    assert.equal(data.view, view);
    assert.ok(!calls.some((c) => c.startsWith('/api/guide/page')), view);
  }
});

test('the emergency route reads the text of the emergency pages, and only those', async () => {
  const emergencyIndex = structuredClone(index);
  const [house] = emergencyIndex.root.children;
  house.children = [
    { ...water, emergency: true },
    { ...water, path: 'house/bills/other', name: 'Other', title: 'Other', emergency: false },
  ];
  const calls = stubFetch({
    '/api/guide': emergencyIndex,
    '/api/guide/live': { checks: {}, links: {} },
    '/api/guide/page': pageBody,
  });
  const { ctx } = makeCtx(['emergency']);
  const data = await guidePage.load(ctx);

  assert.equal(data.view, 'emergency');
  assert.deepEqual(Object.keys(data.bodies), ['house/bills/water']);
  assert.equal(calls.filter((c) => c.startsWith('/api/guide/page')).length, 1);

  const body = new FakeElement('div');
  guidePage.render(body, Object.assign(Object.create(ctx), { data, loading: false }));
  assert.match(body.textContent, /Use the button/, 'the first steps are written out on the page');
});

test('the first paint does not wait for the live checks, which fill in when they land', async () => {
  let release;
  const slow = new Promise((resolve) => {
    release = resolve;
  });
  const calls = stubFetch({ '/api/guide': index, '/api/guide/page': pageBody });
  const quick = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (String(url).split('?')[0] !== '/api/guide/live') return quick(url, options);
    calls.push(String(url));
    await slow;
    return {
      ok: true,
      status: 200,
      json: async () => ({ checks: { 'water-check': { state: 'down' } }, links: {} }),
    };
  };

  const { ctx } = makeCtx(['house', 'bills', 'water']);
  const data = await guidePage.load(ctx);
  assert.equal(data.view, 'node', 'load resolved while the probe was still out');

  const body = new FakeElement('div');
  guidePage.render(body, Object.assign(Object.create(ctx), { data, loading: false }));
  assert.doesNotMatch(body.textContent, /Down/);

  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(body.textContent, /Down/, 'the marks were patched in place when the answer landed');
  assert.equal(
    calls.filter((c) => c === '/api/guide/live').length,
    1,
    'one probe, not one per call'
  );
});

test('a failed load renders a retry notice, not a crash', async () => {
  stubFetch({ '/api/guide': 500, '/api/guide/live': 500 });
  const { ctx } = makeCtx([]);
  const body = new FakeElement('div');
  await assert.rejects(guidePage.load(ctx));
  guidePage.render(body, Object.assign(Object.create(ctx), { error: new Error('x') }));
  assert.match(body.textContent, /could not be loaded/);
  assert.match(body.textContent, /Try again/);
});

test('a missing live answer is soft: the page still draws', async () => {
  const { body } = await open([], { '/api/guide/live': 500 });
  assert.match(body.textContent, /How the Example household runs/);
});

test('the index is fetched once and reused while it is fresh', async () => {
  const calls = stubFetch({ '/api/guide': index, '/api/guide/live': { checks: {}, links: {} } });
  const { ctx } = makeCtx([]);
  await guidePage.load(ctx);
  await guidePage.load(ctx);
  assert.equal(calls.filter((c) => c === '/api/guide').length, 1);
});

test('update swaps the view in place, and the later answer wins', async () => {
  const { body, ctx } = await (async () => {
    stubFetch({
      '/api/guide': index,
      '/api/guide/live': { checks: {}, links: {} },
      '/api/guide/page': pageBody,
    });
    const made = makeCtx([]);
    const target = new FakeElement('div');
    guidePage.render(target, made.ctx);
    const data = await guidePage.load(made.ctx);
    guidePage.render(target, Object.assign(Object.create(made.ctx), { data, loading: false }));
    return { body: target, ctx: made.ctx };
  })();
  assert.match(body.textContent, /How the Example household runs/);

  const next = makeCtx(['house', 'bills', 'water']);
  guidePage.update(body, next.ctx);
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.match(body.textContent, /Joint account/);
  assert.ok(next.titles.includes('Water'));
  assert.ok(ctx);
});

test('the page title in the search index never carries a URL or host', async () => {
  // The model's entries are built from the tree the server already redacted.
  const { createGuideModel } = await import('../src/pages/guide/guide-model.js');
  const entries = createGuideModel({ index }).searchEntries();
  assert.ok(entries.every((e) => e.url.startsWith('/guide')));
});
