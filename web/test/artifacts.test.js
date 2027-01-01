/**
 * The artifacts page: what the address says it shows, how that groups and
 * narrows the list, and editing categories. Every title and path is invented.
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import {
  filterItems,
  formatSize,
  groupItems,
  parseView,
  viewSearch,
} from '../src/pages/artifacts/model.js';
import { artifactsPage, resetState } from '../src/pages/artifacts/page.js';
import { createFakeDocument } from './helpers/fake-dom.js';

const item = (id, title, categories, kind, extra = {}) => ({
  id,
  title,
  categories,
  kind,
  description: '',
  folder: `Things/${title}`,
  created: '2026-01-01T00:00:00.000Z',
  size: 10,
  thumbnail: null,
  files: [{ path: `a.${kind}`, label: 'a', kind, size: 10, url: `/files/${id}/a`, preview: null }],
  ...extra,
});

const items = () => [
  item('a', 'Alpha report', ['Research', 'Charts'], 'page', {
    created: '2026-03-01T00:00:00.000Z',
    files: [
      {
        path: 'a.html',
        label: 'a',
        kind: 'page',
        size: 10,
        url: '/files/a/a',
        preview: '/files/a/preview-1.jpg',
      },
    ],
  }),
  item('b', 'Beta clip', ['Launch'], 'video', { size: 900 }),
  item('c', 'Gamma chart', ['Charts'], 'image', { created: '2026-02-01T00:00:00.000Z' }),
  item('d', 'Delta loose', [], 'image', { created: '2025-01-01T00:00:00.000Z' }),
];

const titles = (list) => list.map((i) => i.title);
const shape = (view) =>
  groupItems(filterItems(items(), view), view).map(
    (g) => `${g.name}: ${titles(g.items).join(', ')}`
  );

describe('the rules', () => {
  test('search, categories and types narrow the list', () => {
    const cases = [
      [{ query: 'report' }, ['Alpha report']],
      [{ query: 'LAUNCH' }, ['Beta clip']],
      [{ query: 'charts gamma' }, ['Gamma chart']],
      [{ query: 'a.video' }, ['Beta clip']],
      [{ types: ['image'] }, ['Gamma chart', 'Delta loose']],
      [{ types: ['video', 'page'] }, ['Alpha report', 'Beta clip']],
      [{ categories: ['Charts'] }, ['Alpha report', 'Gamma chart']],
      [{ categories: ['Charts', 'Launch'] }, ['Alpha report', 'Beta clip', 'Gamma chart']],
      [{ categories: ['Charts'], types: ['image'] }, ['Gamma chart']],
      [{ query: 'nothing like it' }, []],
    ];
    for (const [filters, expected] of cases) {
      assert.deepEqual(titles(filterItems(items(), filters)), expected, JSON.stringify(filters));
    }
  });

  test('groups by category or type, in the order of the sort', () => {
    assert.deepEqual(shape({}), [
      'Research: Alpha report',
      'Charts: Alpha report, Gamma chart',
      'Launch: Beta clip',
      'Uncategorised: Delta loose',
    ]);
    // Only the chosen categories get a heading.
    assert.deepEqual(shape({ categories: ['Charts'] }), ['Charts: Alpha report, Gamma chart']);
    assert.deepEqual(shape({ group: 'type', sort: 'oldest' }), [
      'Images: Delta loose, Gamma chart',
      'Videos: Beta clip',
      'Web pages: Alpha report',
    ]);
    assert.equal(shape({ sort: 'size' })[0], 'Launch: Beta clip');
    assert.equal(formatSize(1536), '1.5 KB');
  });

  test('the address holds only what differs from the default', () => {
    const cases = [
      ['', ''],
      ['?group=category&sort=newest&q=', ''],
      ['?group=nonsense&sort=toString&type=nonsense', ''],
      ['?q=two+words&group=type&sort=name', '?q=two+words&group=type&sort=name'],
      ['?category=A%26B&category=C&type=video', '?category=A%26B&category=C&type=video'],
    ];
    for (const [from, to] of cases) assert.equal(viewSearch(parseView(from)), to, from);
    assert.deepEqual(parseView('?category=A%26B&category=A%26B').categories, ['A&B']);
  });
});

describe('the page', () => {
  let doc;
  let body;
  let addresses;

  beforeEach(() => {
    resetState();
    doc = createFakeDocument();
    body = doc.createElement('div');
    addresses = [];
  });

  const ctx = (rest, extra = {}) => ({
    documentRef: doc,
    route: { rest },
    search: '',
    setSearch: (search, { replace = false } = {}) => addresses.push([search, replace]),
    ...extra,
  });
  const byClass = (name) => body.querySelectorAll(`.${name}`);
  const byTag = (tag) => body.querySelectorAll(tag);
  const labelled = (label) =>
    byTag('button').find((b) => b.getAttribute('aria-label') === label || b.textContent === label);
  const click = (label) => labelled(label).dispatchEvent({ type: 'click' });
  const headings = () => byTag('h2').map((h) => h.textContent);
  const hrefs = () => byClass('art-card').map((a) => a.getAttribute('href'));
  const settle = () => new Promise((done) => setTimeout(done, 0));

  const open = (rest = [], search = '') => {
    artifactsPage.render(body, ctx(rest, { search }));
    artifactsPage.render(body, ctx(rest, { search, data: { configured: true, items: items() } }));
  };

  test('lists cards under each of their categories', () => {
    artifactsPage.render(body, ctx([]));
    assert.match(byClass('art-note')[0].textContent, /Loading/);

    open();
    assert.deepEqual(headings(), ['Research', 'Charts', 'Launch', 'Uncategorised']);
    assert.deepEqual(hrefs(), [
      '/artifacts/a',
      '/artifacts/a',
      '/artifacts/c',
      '/artifacts/b',
      '/artifacts/d',
    ]);
    assert.equal(byClass('art-back')[0].getAttribute('href'), '/');
  });

  test('a saved address brings back its view, and links carry it', () => {
    open([], '?group=type&type=image&category=Gone');

    assert.deepEqual(headings(), []);
    assert.equal(labelled('Type').getAttribute('aria-pressed'), 'true');
    assert.equal(labelled('Images').getAttribute('aria-pressed'), 'true');
    // A category nothing has any more can still be switched off.
    click('Gone');
    assert.deepEqual(headings(), ['Images']);
    assert.deepEqual(hrefs(), [
      '/artifacts/c?group=type&type=image',
      '/artifacts/d?group=type&type=image',
    ]);
  });

  test('every choice goes into the address', () => {
    open();
    const search = byTag('input')[0];
    search.value = 'chart';
    search.dispatchEvent({ type: 'input' });
    click('Type');
    click('Images');
    const sort = byTag('select')[0];
    sort.value = 'name';
    sort.dispatchEvent({ type: 'change' });
    click('Clear');

    assert.deepEqual(addresses, [
      ['?q=chart', true],
      ['?q=chart&group=type', false],
      ['?q=chart&group=type&type=image', false],
      ['?q=chart&group=type&sort=name&type=image', false],
      ['?group=type&sort=name', false],
    ]);
    // The controls are the same ones, not redrawn copies.
    assert.equal(byTag('input')[0], search);
    assert.equal(search.value, '');
  });

  test('a page shows its picture under a button for a new tab, a video a player', async () => {
    open();

    artifactsPage.update(body, ctx(['a'], { search: '?group=type' }));
    const button = byClass('art-button')[0];
    assert.equal(button.getAttribute('target'), '_blank');
    assert.equal(button.getAttribute('href'), '/files/a/a');
    assert.equal(byTag('img')[0].getAttribute('src'), '/files/a/preview-1.jpg');
    assert.equal(byTag('iframe').length, 0);
    assert.equal(byClass('art-back')[0].getAttribute('href'), '/artifacts?group=type');

    artifactsPage.update(body, ctx(['b']));
    assert.equal(byTag('video').length, 1);

    artifactsPage.update(body, ctx(['nope']));
    // The address is not in the list, so the page asks for it one by one and
    // only then says there is no artefact at this address.
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.match(byClass('art-note')[0].textContent, /no artefact/);
  });

  test('categories are added and removed, and put back if saving fails', async (t) => {
    const real = globalThis.fetch;
    t.after(() => (globalThis.fetch = real));
    const sent = [];
    let ok = true;
    globalThis.fetch = async (url, options) => {
      sent.push([url, options.method, JSON.parse(options.body).categories]);
      return { ok, status: 503, json: async () => ({ ...JSON.parse(options.body) }) };
    };
    const tags = () => byClass('art-tag').map((t) => t.children[0].textContent);

    open(['c']);
    click('+ Category');
    click('+ Launch');
    const input = byTag('input')[0];
    input.value = '  research ';
    byTag('form')[0].dispatchEvent({ type: 'submit' });
    click('Remove Charts');
    await settle();

    assert.deepEqual(tags(), ['Launch', 'Research']);
    assert.deepEqual(sent.at(-1), ['/api/artifacts/c/categories', 'PUT', ['Launch', 'Research']]);

    // A failure overtaken by a later choice leaves that choice alone.
    const answer = globalThis.fetch;
    const answers = [false, true];
    globalThis.fetch = (url, options) => {
      ok = answers.shift();
      return answer(url, options);
    };
    click('+ Charts');
    click('Remove Launch');
    await settle();
    assert.deepEqual(tags(), ['Research', 'Charts']);
    assert.doesNotMatch(byClass('art-categories')[0].textContent, /did not save/);

    globalThis.fetch = answer;
    ok = false;
    click('Remove Research');
    assert.deepEqual(tags(), ['Charts']);
    await settle();
    assert.deepEqual(tags(), ['Research', 'Charts']);
    assert.match(byClass('art-categories')[0].textContent, /did not save/);
  });

  test('a load that lands late does not undo a move to one artifact', () => {
    const start = ctx([]);
    artifactsPage.render(body, start);
    artifactsPage.update(body, ctx(['b']));
    artifactsPage.render(body, { ...start, data: { configured: true, items: items() } });

    assert.equal(byClass('art-title')[0].textContent, 'Beta clip');
  });

  test('coming back after a failed load tries again', async (t) => {
    const real = globalThis.fetch;
    t.after(() => (globalThis.fetch = real));
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({ configured: true, items: items() }),
    });

    artifactsPage.render(body, ctx([]));
    artifactsPage.render(body, ctx([], { error: new Error('offline') }));
    artifactsPage.update(body, ctx([]));
    await settle();

    assert.equal(byClass('art-card').length, 5);
  });
});
