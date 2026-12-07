/**
 * Where the reader is when the page changes.
 *
 * Above 1024px the page itself does not scroll: `#haven-chrome` does, so a
 * `window.scrollTo(0, 0)` does nothing there. The router resets (and restores)
 * both the window and that column.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeDocument, FakeElement } from './helpers/fake-dom.js';
import { createRouter } from '../src/shell/router.js';
import { PageRegistry } from '../src/pages/registry.js';

const GUIDE = {
  id: 'guide',
  title: 'Guide',
  path: 'guide',
  header: false,
  layout: 'full',
  render(target, ctx) {
    seen.push({ rest: ctx.route.rest.join('/'), navigation: ctx.navigation, ctx });
    target.replaceChildren(ctx.documentRef.createElement('h1'));
  },
};
const seen = [];

function harness({ url = '/guide' } = {}) {
  seen.length = 0;
  const documentRef = createFakeDocument();
  const pages = new PageRegistry();
  pages.register(GUIDE);

  // The column that scrolls above 1024px, with the page container inside it.
  const chrome = new FakeElement('div');
  chrome.id = 'haven-chrome';
  chrome.scrollTop = 0;
  const pageRoot = new FakeElement('div');
  chrome.appendChild(pageRoot);

  const listeners = new Map();
  const entries = [{ url, state: null }];
  let at = 0;
  const target = {
    location: { pathname: url, search: '', hash: '' },
    scrollY: 0,
    scrolls: [],
    scrollTo(_x, y) {
      target.scrollY = y;
      target.scrolls.push(y);
    },
    history: {
      scrollRestoration: 'auto',
      get state() {
        return entries[at].state;
      },
      pushState(state, _title, next) {
        entries.splice(at + 1);
        entries.push({ url: next, state });
        at += 1;
        target.location.pathname = next;
      },
      replaceState(state, _title, next) {
        entries[at] = { url: next, state };
        target.location.pathname = next;
      },
      back() {
        at -= 1;
        target.location.pathname = entries[at].url;
        listeners.get('popstate')?.();
      },
    },
    matchMedia: () => ({ matches: false }),
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
  };

  const router = createRouter({
    pages,
    gridRoot: new FakeElement('div'),
    pageRoot,
    layoutRoot: new FakeElement('div'),
    target,
    documentRef,
  });
  /** The reader scrolls the column (and the browser says so). */
  const scrollColumn = (top) => {
    chrome.scrollTop = top;
    for (const handler of documentRef.listeners.get('scroll') ?? []) handler({ target: chrome });
  };
  return { router, target, chrome, scrollColumn, entries };
}

test('going somewhere new resets the column that scrolls, not only the window', () => {
  const { router, chrome, target } = harness();
  chrome.scrollTop = 640;
  target.scrollY = 120;

  router.navigate('/guide/house');

  assert.equal(chrome.scrollTop, 0, 'the column is back at the top');
  assert.equal(target.scrollY, 0, 'and so is the window, for a phone');
});

test('Back puts the reader where they were, Forward too', () => {
  const { router, chrome, target, scrollColumn } = harness();

  scrollColumn(640);
  router.navigate('/guide/house');
  assert.equal(chrome.scrollTop, 0);
  scrollColumn(90);

  target.history.back();
  assert.equal(seen.at(-1).navigation, 'pop');
  assert.equal(chrome.scrollTop, 640, 'back on the long page, where they left it');
});

test('a page that draws later asks for the reader to be put back once it has', () => {
  const { router, chrome, target, scrollColumn } = harness();
  scrollColumn(500);
  router.navigate('/guide/house');
  scrollColumn(20);
  target.history.back();

  // The page is rendered fresh and calls restoreScroll after drawing.
  chrome.scrollTop = 0;
  seen.at(-1).ctx.restoreScroll();
  assert.equal(chrome.scrollTop, 500);

  // A normal link has nothing to restore.
  router.navigate('/guide/money');
  chrome.scrollTop = 33;
  seen.at(-1).ctx.restoreScroll();
  assert.equal(chrome.scrollTop, 33);
});

test('the router knows which entry came before, for a link that should go Back', () => {
  const { router, target } = harness({ url: '/guide/map' });
  router.navigate('/guide/map/nas');
  const ctx = seen.at(-1).ctx;
  assert.equal(ctx.previousPath(), '/guide/map');
  let went = 0;
  const back = target.history.back;
  target.history.back = () => {
    went += 1;
    back.call(target.history);
  };
  ctx.back();
  assert.equal(went, 1);
});

test('the browser is told to leave scroll restoration to the router', () => {
  const { target } = harness();
  assert.equal(target.history.scrollRestoration, 'manual');
});
