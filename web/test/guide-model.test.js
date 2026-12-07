import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createGuideModel,
  drift,
  freshness,
  liveState,
  reviewMonths,
} from '../src/pages/guide/guide-model.js';

const node = (path, extra = {}) => ({
  path,
  slug: path.split('/').pop(),
  name: extra.name ?? (path.split('/').pop() || 'Start here'),
  title: extra.title ?? (path || 'Start'),
  type: 'section',
  children: [],
  ...extra,
});

const index = {
  configured: true,
  root: node('', {
    title: 'Home',
    glossary: [],
    mapNodes: [],
    children: [
      node('house', {
        name: 'House',
        title: 'The house',
        children: [
          node('house/bills', {
            name: 'Bills',
            title: 'Bills',
            children: [
              node('house/bills/water', {
                name: 'Water',
                title: 'Water',
                type: 'item',
                provider: 'Example Water Co',
                keywords: ['meter'],
                liveCheck: 'water-check',
                lastChecked: '2026-12-01',
                gaps: 2,
                runsOn: 'nas',
                emergency: true,
              }),
            ],
          }),
        ],
      }),
      node('smart-home', { name: 'Smart home', title: 'Smart home', gaps: 1 }),
    ],
  }),
};

const NOW = Date.parse('2026-12-07T10:00:00Z');

test('nodeByPath finds nodes, tolerating slashes, and the root', () => {
  const model = createGuideModel({ index, now: NOW });
  assert.equal(model.nodeByPath('house/bills/water').title, 'Water');
  assert.equal(model.nodeByPath('/house/bills/').title, 'Bills');
  assert.equal(model.nodeByPath('').title, 'Home');
  assert.equal(model.nodeByPath('nope'), null);
  assert.equal(model.nodeByPath('house/../x'), null);
});

test('nodeByName is case-insensitive, and "Start here" is the root', () => {
  const model = createGuideModel({ index, now: NOW });
  assert.equal(model.nodeByName('water').path, 'house/bills/water');
  assert.equal(model.nodeByName('  SMART HOME ').path, 'smart-home');
  assert.equal(model.nodeByName('Start here').path, '');
  assert.equal(model.nodeByName('nobody'), null);
});

test('breadcrumbs run from the root to the node', () => {
  const model = createGuideModel({ index, now: NOW });
  assert.deepEqual(
    model.breadcrumbs('house/bills/water').map((c) => c.title),
    ['Home', 'The house', 'Bills', 'Water']
  );
  assert.deepEqual(model.breadcrumbs('nope'), []);
});

test('freshness: fresh, due and undated, honouring review-every', () => {
  assert.equal(freshness({ lastChecked: '2026-12-01' }, NOW), 'fresh');
  assert.equal(freshness({ lastChecked: '2025-12-06' }, NOW), 'due', 'older than the default year');
  assert.equal(freshness({ lastChecked: '2025-12-08' }, NOW), 'fresh');
  assert.equal(freshness({ lastChecked: '2026-05-01', reviewEvery: '6 months' }, NOW), 'due');
  assert.equal(freshness({ lastChecked: '2026-07-01', reviewEvery: '6 months' }, NOW), 'fresh');
  assert.equal(freshness({ lastChecked: null }, NOW), 'undated');
  assert.equal(freshness({ lastChecked: 'yesterday' }, NOW), 'undated');
  assert.equal(freshness({}, NOW), 'undated');
});

test('reviewMonths reads "N months" and falls back to a year', () => {
  assert.equal(reviewMonths('6 months'), 6);
  assert.equal(reviewMonths('1 month'), 1);
  assert.equal(reviewMonths(3), 3);
  assert.equal(reviewMonths('soon'), 12);
  assert.equal(reviewMonths(undefined), 12);
});

const live = (state, value) => ({
  checks: { 'water-check': { state, ...(value ? { value } : {}) } },
  links: {},
});

test('liveState reads the check, and an absent answer is unknown', () => {
  const item = { liveCheck: 'water-check' };
  assert.equal(liveState(item, live('up')).state, 'up');
  assert.equal(liveState(item, live('down')).state, 'down');
  assert.equal(liveState(item, null).state, 'unknown');
  assert.equal(liveState(item, { checks: {} }).state, 'unknown');
  assert.equal(liveState({}, live('up')), null, 'no check, no state');
  assert.equal(liveState(item, live('up', 'on')).value, 'on');
});

test('drift: down against the expectation, broken link, unknown, none', () => {
  const item = { path: 'a', liveCheck: 'water-check', expect: 'up' };
  assert.equal(drift(item, live('up')), 'none');
  assert.equal(drift(item, live('down')), 'down');
  assert.equal(drift(item, null), 'unknown');
  assert.equal(
    drift({ ...item, expect: null }, live('down')),
    'down',
    'the default expectation is up'
  );
  assert.equal(drift({ ...item, expect: 'down' }, live('down')), 'none');
  assert.equal(drift({ ...item, expect: 'down' }, live('up')), 'down');
  assert.equal(drift({ ...item, expect: 'on' }, live('up', 'off')), 'down');
  assert.equal(drift({ ...item, expect: 'on' }, live('up', 'on')), 'none');

  const withLink = { path: 'house/bills/water' };
  const broken = { checks: {}, links: { 'house/bills/water': { state: 'broken' } } };
  assert.equal(drift(withLink, broken), 'link-broken');
  assert.equal(
    drift(withLink, { checks: {}, links: { 'house/bills/water': { state: 'ok' } } }),
    'none'
  );
  assert.equal(drift({ path: 'x' }, null), 'none', 'a node with nothing to check never drifts');
});

test('a down service outranks a broken link', () => {
  const both = { path: 'p', liveCheck: 'water-check' };
  const data = { checks: { 'water-check': { state: 'down' } }, links: { p: { state: 'broken' } } };
  assert.equal(drift(both, data), 'down');
});

test('the model answers the questions the views ask', () => {
  const model = createGuideModel({ index, live: live('down'), now: NOW });
  assert.equal(model.servicesOn('nas').length, 1);
  assert.equal(model.emergencyNodes().length, 1);
  assert.deepEqual(
    model.gapNodes().map((n) => n.path),
    ['house/bills/water', 'smart-home']
  );
  assert.equal(model.totalGaps(), 3);
  assert.equal(model.drift(model.nodeByPath('house/bills/water')), 'down');
  assert.equal(model.configured, true);
});

test('searchEntries: one per node, with the breadcrumb as the subtitle', () => {
  const entries = createGuideModel({ index, now: NOW }).searchEntries();
  assert.equal(entries.length, 4, 'the root is not a result');
  const water = entries.find((e) => e.id === 'guide:house/bills/water');
  assert.equal(water.title, 'Water');
  assert.equal(water.subtitle, 'The house › Bills');
  assert.equal(water.url, '/guide/house/bills/water');
  assert.ok(water.keywords.includes('Example Water Co'));
  assert.ok(water.keywords.includes('meter'));
});

test('a server with no guide gives a model that is not configured', () => {
  const model = createGuideModel({ index: { configured: false, hint: 'x' } });
  assert.equal(model.configured, false);
  assert.equal(model.root, null);
  assert.equal(model.nodeByPath(''), null);
  assert.deepEqual(model.searchEntries(), []);
});
