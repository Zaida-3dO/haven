/**
 * The designed guide views, drawn on the fake DOM from a fixture model.
 *
 * What these pin: every route draws; a state is said in words, never only in
 * colour; reduced motion never starts a View Transition; the live poll
 * patches marks in place (and rings only on a change); the illustrations are
 * built from data with `createElementNS`; and the small pure helpers (rooms,
 * search, flows, directions) answer what the views rely on.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createFakeDocument, FakeElement } from './helpers/fake-dom.js';
import { createGuideModel } from '../src/pages/guide/guide-model.js';
import { views, transition, onLive, searchGuide } from '../src/pages/guide/views/designed.js';
import { roomOf } from '../src/pages/guide/views/house.js';
import { edgesOf, gridLayout, ringLayout } from '../src/pages/guide/views/map.js';
import { flowSteps } from '../src/pages/guide/views/parts.js';
import { directionOf, armZoom, resetMotion } from '../src/pages/guide/motion.js';
import { machineState, builtState } from '../src/pages/guide/live-badges.js';
import { SCENES, sceneFor } from '../src/pages/guide/art/scenes.js';
import { ICONS, iconFor } from '../src/pages/guide/art/icons.js';
import { drawIcon, drawScene, hueForArea } from '../src/pages/guide/art/draw.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const doc = createFakeDocument();

const item = (path, extra = {}) => ({
  path,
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
  subtitle: 'Example Water Co, paid monthly',
  icon: 'water-drop',
  provider: 'Example Water Co',
  link: 'https://water.example.invalid/',
  links: [{ label: 'Pay a bill', url: 'https://water.example.invalid/pay' }],
  moneyFrom: 'Joint account',
  loginLivesIn: 'Password manager',
  owner: 'both',
  room: 'Kitchen / bathroom',
  scope: 'flat',
  liveCheck: 'water-check',
  lastChecked: '2026-12-01',
  flow: [{ from: 'Joint account', to: 'Example Water Co', label: 'Direct debit' }],
  gaps: 2,
});
const lights = item('smart-home/lights', {
  title: 'Lights',
  icon: 'bulb',
  emergency: true,
  room: 'Hallway / store',
});
const photos = item('nas-and-apps/photos', {
  title: 'Photos',
  icon: 'camera',
  runsOn: 'nas',
  liveCheck: 'photos',
});
const broker = item('money/broker', {
  title: 'Example Broker',
  subtitle: 'Work shares: come here',
});

const index = {
  configured: true,
  root: {
    path: '',
    name: 'Start here',
    type: 'section',
    title: 'How the Example household runs',
    subtitle: 'Everything in one place',
    icon: 'home',
    gaps: 1,
    glossary: [{ term: 'NAS', means: 'The storage box.', see: 'nas-and-apps' }],
    mapNodes: [
      {
        id: 'nas',
        label: 'The NAS',
        subtitle: 'Runs the apps',
        icon: 'nas',
        connects: ['outside'],
      },
      { id: 'outside', label: 'The internet', icon: 'globe', connects: ['nas'] },
    ],
    children: [
      {
        ...item('house', { type: 'section', title: 'The house', icon: 'house' }),
        children: [
          { ...item('house/bills', { type: 'section', title: 'Bills' }), children: [water] },
        ],
      },
      {
        ...item('money', {
          type: 'section',
          title: 'Money',
          icon: 'coins',
          flow: ['Broker', 'Current account'],
        }),
        children: [broker],
      },
      {
        ...item('smart-home', { type: 'section', title: 'Smart home', icon: 'laptop' }),
        children: [lights],
      },
      {
        ...item('nas-and-apps', { type: 'section', title: 'NAS and apps', icon: 'nas' }),
        children: [photos],
      },
    ],
  },
};

function ctxFor(rest, extra = {}) {
  return {
    documentRef: doc,
    route: { name: 'page', pageId: 'guide', rest, path: `/guide/${rest.join('/')}` },
    reducedMotion: false,
    navigate: () => true,
    ...extra,
  };
}

function draw(view, rest, { live = null, page = null } = {}) {
  const model = createGuideModel({ index, page, live, now: Date.parse('2026-12-07T00:00:00Z') });
  const target = new FakeElement('div');
  views[view](target, model, ctxFor(rest));
  return { target, model };
}

function all(node, test) {
  const found = [];
  const walk = (n) => {
    if (test(n)) found.push(n);
    for (const c of n.children ?? []) walk(c);
  };
  walk(node);
  return found;
}

const pageFor = (node) => ({
  path: node.path,
  node: { ...node, children: undefined },
  children: [],
  breadcrumbs: [],
  body: 'Some words.',
});

test('every route draws, and says what it is in words', () => {
  assert.match(draw('landing', []).target.textContent, /How the Example household runs/);
  assert.match(draw('landing', []).target.textContent, /Something wrong right now\?/);
  assert.match(
    draw('node', ['house'], { page: pageFor(index.root.children[0]) }).target.textContent,
    /Bills/
  );
  assert.match(
    draw('node', ['house', 'bills', 'water'], { page: pageFor(water) }).target.textContent,
    /Open Example Water Co/
  );
  assert.match(draw('map', ['map']).target.textContent, /How it's built/);
  assert.match(draw('map', ['map', 'nas']).target.textContent, /Photos/);
  assert.match(draw('emergency', ['emergency']).target.textContent, /Lights/);
  assert.match(draw('gaps', ['gaps']).target.textContent, /2 to fill in/);
  assert.match(draw('missing', ['nope']).target.textContent, /isn't in the guide/);
  assert.match(draw('notConfigured', []).target.textContent, /not set up yet/);
});

test('areas, cards and rows are real links with real paths', () => {
  const { target } = draw('landing', []);
  const links = all(target, (n) => n.tagName === 'A').map((a) => a.getAttribute('href'));
  for (const href of [
    '/guide/house',
    '/guide/money',
    '/guide/emergency',
    '/guide/map',
    '/guide/gaps',
    '/',
  ]) {
    assert.ok(links.includes(href), `landing links to ${href}`);
  }
});

test('an item page leads with its facts and buttons, and the buttons open a new tab safely', () => {
  const { target } = draw('node', ['house', 'bills', 'water'], { page: pageFor(water) });
  const text = target.textContent;
  for (const words of [
    'Paid from',
    'Joint account',
    'Login lives in',
    'Who handles it',
    'Both of you',
    'Checked Dec 2026',
    'This flat only',
  ]) {
    assert.match(text, new RegExp(words), words);
  }
  const buttons = all(target, (n) => n.className === 'guide-button');
  assert.equal(buttons.length, 2);
  for (const b of buttons) {
    assert.equal(b.getAttribute('target'), '_blank');
    assert.equal(b.getAttribute('rel'), 'noopener noreferrer');
  }
  assert.match(text, /How the money moves/);
});

test('a down check says "Down" in words, not only with a colour', () => {
  const live = { checks: { 'water-check': { state: 'down' } }, links: {} };
  const { target } = draw('node', ['house', 'bills', 'water'], { page: pageFor(water), live });
  const chip = all(target, (n) => n.className?.includes?.('guide-chip--down'))[0];
  assert.ok(chip, 'a down chip is drawn');
  assert.match(chip.textContent, /Down/);
  assert.match(target.textContent, /Expected running · down now/);
});

test('the house area shows the cut-away, with things placed by room and a list for the keyboard', () => {
  const { target } = draw('node', ['house'], { page: pageFor(index.root.children[0]) });
  assert.ok(target.querySelector('.guide-house'), 'house view drawn');
  assert.equal(all(target, (n) => n.className === 'guide-pin').length, 2);
  for (const pin of all(target, (n) => n.className === 'guide-pin')) {
    assert.equal(
      pin.getAttribute('aria-hidden'),
      'true',
      'pins repeat the list, so they are hidden from AT'
    );
    assert.equal(pin.getAttribute('tabindex'), '-1');
  }
  assert.match(target.querySelector('.guide-house__groups').textContent, /Kitchen.*Water/);
});

test('rooms are matched from free text to the earliest generic room named', () => {
  assert.equal(roomOf('Kitchen / bathroom').id, 'kitchen');
  assert.equal(roomOf('Hallway and kitchen').id, 'hall');
  assert.equal(roomOf('Living room / Home office / Bedroom').id, 'living');
  assert.equal(roomOf('Everywhere'), null);
});

test('reduced motion never starts a View Transition, and still swaps', () => {
  resetMotion();
  let started = 0;
  let applied = 0;
  const vtDoc = { startViewTransition: () => (started += 1) };
  const from = { view: 'landing', route: { rest: [] } };
  const to = { view: 'node', route: { rest: ['house'] } };
  transition(from, to, () => (applied += 1), {
    documentRef: vtDoc,
    reducedMotion: true,
    body: null,
  });
  assert.equal(started, 0);
  assert.equal(applied, 1);
});

test('with motion allowed, moving between levels uses a View Transition; the map moves its own camera', () => {
  resetMotion();
  const calls = [];
  const vtDoc = {
    documentElement: new FakeElement('html'),
    startViewTransition(cb) {
      calls.push('vt');
      cb();
      return { finished: Promise.resolve() };
    },
  };
  let applied = 0;
  const apply = () => (applied += 1);
  transition(
    { view: 'landing', route: { rest: [] } },
    { view: 'node', route: { rest: ['house'] } },
    apply,
    {
      documentRef: vtDoc,
      reducedMotion: false,
    }
  );
  assert.deepEqual(calls, ['vt']);
  transition(
    { view: 'map', route: { rest: ['map'] } },
    { view: 'map', route: { rest: ['map', 'nas'] } },
    apply,
    {
      documentRef: vtDoc,
      reducedMotion: false,
    }
  );
  assert.deepEqual(calls, ['vt'], 'map to map is not a page transition');
  assert.equal(applied, 2);
});

test('a click on a card is left to the router when motion is reduced', () => {
  resetMotion();
  const body = new FakeElement('div');
  const vtDoc = { startViewTransition: () => assert.fail('no transition under reduced motion') };
  armZoom(body, {
    documentRef: vtDoc,
    reducedMotion: true,
    route: { rest: [] },
    navigate: () => assert.fail(),
  });
  const card = new FakeElement('a');
  card.className = 'guide-card guide-zoom';
  card.setAttribute('href', '/guide/house');
  body.appendChild(card);
  let prevented = false;
  body.dispatchEvent({
    type: 'click',
    button: 0,
    target: card,
    preventDefault: () => (prevented = true),
  });
  assert.equal(prevented, false);
});

test('direction: in when deeper, out when shallower, side otherwise', () => {
  assert.equal(directionOf('', 'house'), 'in');
  assert.equal(directionOf('house', 'house/bills'), 'in');
  assert.equal(directionOf('house/bills/water', 'house'), 'out');
  assert.equal(directionOf('house/bills', ''), 'out');
  assert.equal(directionOf('house', 'money'), 'side');
  assert.equal(directionOf('map', 'map'), 'side');
});

test('a live poll patches the marks in place and rings only the ones that changed', () => {
  const page = pageFor(water);
  const first = createGuideModel({
    index,
    page,
    live: { checks: { 'water-check': { state: 'up' } }, links: {} },
  });
  const target = new FakeElement('div');
  views.node(target, first, ctxFor(['house', 'bills', 'water']));
  const row = target.querySelector('.guide-chips');
  assert.match(row.textContent, /Running/);

  onLive(
    target,
    createGuideModel({ index, page, live: { checks: { 'water-check': { state: 'up' } } } }),
    ctxFor([])
  );
  assert.ok(!row.className.includes('guide-chips--changed'), 'no ring without a change');

  onLive(
    target,
    createGuideModel({ index, page, live: { checks: { 'water-check': { state: 'down' } } } }),
    ctxFor([])
  );
  assert.match(row.textContent, /Down/);
  assert.ok(row.className.includes('guide-chips--changed'), 'one ring on the change');
});

test('machines add up their services in words', () => {
  const model = (state) =>
    createGuideModel({ index, live: state ? { checks: { photos: { state } } } : null });
  assert.equal(machineState(model('up'), 'nas').text, 'All running');
  assert.equal(machineState(model('down'), 'nas').text, '1 down');
  assert.equal(machineState(model(null), 'nas').text, 'Not checked yet');
  assert.equal(machineState(model('up'), 'outside').text, 'Nothing listed yet');
  assert.equal(builtState(model('up')).text, 'All running');
});

test('the map: every node placed, every connection once, zoomed view lists what runs there', () => {
  assert.equal(ringLayout(5).length, 5);
  assert.equal(gridLayout(5).length, 5);
  assert.deepEqual(edgesOf(index.root.mapNodes), [['nas', 'outside']]);
  const { target } = draw('map', ['map', 'nas']);
  const detail = target.querySelector('.guide-machine');
  assert.ok(detail);
  assert.match(detail.textContent, /The NAS/);
  assert.match(detail.textContent, /Photos/);
  assert.equal(target.querySelector('.guide-map__stage').hidden, true);
});

test('search finds a thing by its subtitle and shows where it sits', () => {
  const model = createGuideModel({ index });
  const found = searchGuide(model, 'work shares');
  assert.equal(found[0].title, 'Example Broker');
  assert.deepEqual(searchGuide(model, ''), []);
});

test('a flow reads as steps, with the labels between them', () => {
  assert.deepEqual(flowSteps(['A', 'B']), [
    { name: 'A', via: null },
    { name: 'B', via: null },
  ]);
  assert.deepEqual(
    flowSteps([
      { from: 'A', to: 'B', label: 'monthly' },
      { from: 'B', to: 'C' },
    ]),
    [
      { name: 'A', via: null },
      { name: 'B', via: 'monthly' },
      { name: 'C', via: null },
    ]
  );
});

test('illustrations are data drawn with createElementNS, and unknown keys fall back', () => {
  for (const [key, scene] of Object.entries(SCENES)) {
    assert.ok(scene.layers.length > 3, key);
    for (const layer of scene.layers)
      assert.match(layer.d, /^M[-\d. LZAaczsvhl]+$/i, `${key} path`);
    assert.ok(!scene.layers.some((l) => /NaN|undefined/.test(l.d)), key);
  }
  for (const [key, d] of Object.entries(ICONS)) assert.ok(!/NaN|undefined/.test(d), key);
  assert.equal(sceneFor('wifi'), SCENES.router);
  assert.equal(iconFor('water-drop'), ICONS.water);

  const art = drawScene(doc, 'no-such-thing');
  assert.equal(art.namespaceURI, SVG_NS);
  assert.equal(art.getAttribute('aria-hidden'), 'true');
  assert.equal(
    art.children.length,
    SCENES.book.layers.length,
    'unknown scene falls back to the book'
  );
  assert.equal(drawIcon(doc, 'nope').children[0].getAttribute('d'), ICONS.note);
});

test('at most six hues, and an area keeps its hue by what it is', () => {
  assert.equal(hueForArea({ icon: 'coins' }), 'green');
  assert.equal(hueForArea({ icon: 'house' }), 'clay');
  const hues = new Set(Array.from({ length: 12 }, (_, i) => hueForArea({ icon: 'unknown' }, i)));
  assert.ok(hues.size <= 6);
});
