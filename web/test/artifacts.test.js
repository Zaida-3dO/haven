/**
 * The artifacts page: what it shows for a route, and how search, type, section
 * and sort narrow it. Every title and path here is invented.
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { filterItems, formatSize, groupBySection } from '../src/pages/artifacts/model.js';
import { artifactsPage, resetState } from '../src/pages/artifacts/page.js';
import { createFakeDocument } from './helpers/fake-dom.js';

const item = (id, title, section, kind, extra = {}) => ({
  id,
  title,
  section,
  kind,
  description: '',
  tags: [],
  folder: `${section}/${title}`,
  created: '2026-01-01T00:00:00.000Z',
  size: 10,
  thumbnail: null,
  files: [{ path: `a.${kind}`, label: 'a', kind, size: 10, url: `/api/artifacts/${id}/files/a` }],
  ...extra,
});

const ITEMS = [
  item('a', 'Alpha report', 'Research', 'page', { created: '2026-03-01T00:00:00.000Z' }),
  item('b', 'Beta clip', 'Videos', 'video', { size: 900, tags: ['launch'] }),
  item('c', 'Gamma chart', 'Research', 'image', { created: '2026-02-01T00:00:00.000Z' }),
];

const titles = (items) => items.map((i) => i.title);

describe('the rules', () => {
  test('search, type and section narrow the list', () => {
    const cases = [
      [{ query: 'report' }, ['Alpha report']],
      [{ query: 'LAUNCH' }, ['Beta clip']],
      [{ query: 'research gamma' }, ['Gamma chart']],
      [{ query: 'a.video' }, ['Beta clip']],
      [{ kind: 'image' }, ['Gamma chart']],
      [{ section: 'Research' }, ['Alpha report', 'Gamma chart']],
      [{ query: 'nothing like it' }, []],
    ];
    for (const [filters, expected] of cases) {
      assert.deepEqual(titles(filterItems(ITEMS, filters)), expected, JSON.stringify(filters));
    }
  });

  test('sections follow the sort', () => {
    const shape = (sort) =>
      groupBySection(ITEMS, sort).map((g) => [g.section, titles(g.items).join(', ')]);

    assert.deepEqual(shape('newest'), [
      ['Research', 'Alpha report, Gamma chart'],
      ['Videos', 'Beta clip'],
    ]);
    assert.deepEqual(shape('size')[0], ['Videos', 'Beta clip']);
    assert.equal(formatSize(1536), '1.5 KB');
  });
});

describe('the page', () => {
  let doc;
  let body;

  beforeEach(() => {
    resetState();
    doc = createFakeDocument();
    body = doc.createElement('div');
  });

  const ctx = (rest, extra = {}) => ({ documentRef: doc, route: { rest }, ...extra });
  const byClass = (name) => body.querySelectorAll(`.${name}`);
  const byTag = (tag) => body.querySelectorAll(tag);

  test('lists cards linking to each artifact', () => {
    artifactsPage.render(body, ctx([]));
    assert.match(byClass('art-note')[0].textContent, /Loading/);

    artifactsPage.render(body, ctx([], { data: { configured: true, items: ITEMS } }));
    assert.deepEqual(
      byClass('art-card').map((a) => a.getAttribute('href')),
      ['/artifacts/a', '/artifacts/c', '/artifacts/b']
    );
  });

  test('a page gets a button that opens a new tab, a video gets a player', () => {
    artifactsPage.render(body, ctx([]));
    artifactsPage.render(body, ctx([], { data: { configured: true, items: ITEMS } }));

    artifactsPage.update(body, ctx(['a']));
    const open = byClass('art-button')[0];
    assert.equal(open.getAttribute('target'), '_blank');
    assert.equal(open.getAttribute('href'), '/api/artifacts/a/files/a');
    assert.equal(byTag('iframe').length, 0);

    artifactsPage.update(body, ctx(['b']));
    assert.equal(byTag('video').length, 1);

    artifactsPage.update(body, ctx(['nope']));
    assert.match(byClass('art-note')[0].textContent, /no artefact/);
  });

  test('a load that lands late does not undo a move to one artifact', () => {
    const start = ctx([]);
    artifactsPage.render(body, start);
    artifactsPage.update(body, ctx(['b']));
    artifactsPage.render(body, { ...start, data: { configured: true, items: ITEMS } });

    assert.equal(byClass('art-title')[0].textContent, 'Beta clip');
  });

  test('coming back after a failed load tries again', async (t) => {
    const real = globalThis.fetch;
    t.after(() => (globalThis.fetch = real));
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ configured: true, items: ITEMS }),
    });

    artifactsPage.render(body, ctx([]));
    artifactsPage.render(body, ctx([], { error: new Error('offline') }));
    artifactsPage.update(body, ctx([]));
    await new Promise((done) => setTimeout(done, 0));

    assert.equal(byClass('art-card').length, ITEMS.length);
  });
});
