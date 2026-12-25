/**
 * Page routing.
 *
 * Routes are paths (`/guide/house`, `/page/<id>`); the fragment is left to
 * `#widget-id` deep links, apart from the legacy `#/page/<id>` form, which is
 * rewritten in place. The rules most worth pinning are the ones that keep those
 * apart, because `grid.js` owns the fragment half.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createFakeDocument, FakeElement } from './helpers/fake-dom.js';
import {
  ROUTE,
  createRouter,
  isRouteChange,
  isRoutablePath,
  parseRoute,
} from '../src/shell/router.js';
import { PageRegistry, routeFor } from '../src/pages/registry.js';

const GUIDE = {
  id: 'guide',
  title: 'Guide',
  path: 'guide',
  header: false,
  layout: 'full',
  render: (target, ctx) => {
    const h = ctx.documentRef.createElement('h1');
    h.className = 'guide-h1';
    h.dataset.routeFocus = '';
    h.textContent = `guide:${ctx.route.rest.join('/')}`;
    target.replaceChildren(h);
  },
};

const LIBRARY = {
  id: 'library-analytics',
  title: 'Library Analytics',
  summary: 'Items and watch time.',
  render: (target, ctx) => {
    const p = ctx.documentRef.createElement('p');
    p.className = 'built-by-page';
    p.textContent = 'page content';
    target.replaceChildren(p);
  },
};

const registry = (...definitions) => {
  const pages = new PageRegistry();
  for (const definition of definitions) pages.register(definition);
  return pages;
};

// ── parsing ──────────────────────────────────────────────────────────────

test('/page/<id> resolves to that page', () => {
  assert.deepEqual(parseRoute('/page/library-analytics'), {
    name: ROUTE.PAGE,
    pageId: 'library-analytics',
    rest: [],
    path: '/page/library-analytics',
  });
});

test('a claimed path resolves to its page with the rest of the segments', () => {
  const pages = registry(GUIDE);
  const route = parseRoute({ pathname: '/guide/house/bills/water', hash: '' }, { pages });
  assert.equal(route.name, ROUTE.PAGE);
  assert.equal(route.pageId, 'guide');
  assert.deepEqual(route.rest, ['house', 'bills', 'water']);
  assert.equal(parseRoute('/guide', { pages }).rest.length, 0);
  assert.equal(parseRoute('/guide/', { pages }).path, '/guide');
});

test('a path nobody claimed is the dashboard, not a blank screen', () => {
  assert.equal(parseRoute('/guide/house').name, ROUTE.DASHBOARD);
  assert.equal(parseRoute('/nonsense/thing').name, ROUTE.DASHBOARD);
  assert.equal(parseRoute('/page').name, ROUTE.DASHBOARD);
  assert.equal(parseRoute('').name, ROUTE.DASHBOARD);
  assert.equal(parseRoute(undefined).name, ROUTE.DASHBOARD);
});

test('a #widget-id deep link is NOT a route', () => {
  assert.equal(parseRoute({ pathname: '/', hash: '#torrents' }).name, ROUTE.DASHBOARD);
  assert.equal(parseRoute({ pathname: '/', hash: '#page' }).name, ROUTE.DASHBOARD);
  assert.equal(
    parseRoute({ pathname: '/', hash: '#page/library-analytics' }).name,
    ROUTE.DASHBOARD
  );
  assert.equal(parseRoute('#clock-local').name, ROUTE.DASHBOARD);
});

test('the legacy #/page/<id> form is a route, flagged so it can be replaced', () => {
  const route = parseRoute({ pathname: '/', hash: '#/page/library-analytics' });
  assert.equal(route.name, ROUTE.PAGE);
  assert.equal(route.pageId, 'library-analytics');
  assert.equal(route.path, '/page/library-analytics');
  assert.equal(route.legacy, true);
  // Only at the root: a fragment on some other path is just a fragment.
  const elsewhere = parseRoute(
    { pathname: '/guide', hash: '#/page/x' },
    { pages: registry(GUIDE) }
  );
  assert.equal(elsewhere.legacy, undefined);
});

test('routeFor and parseRoute round-trip', () => {
  const pages = registry(LIBRARY, GUIDE);
  assert.equal(
    parseRoute(routeFor('library-analytics', pages), { pages }).pageId,
    'library-analytics'
  );
  assert.equal(parseRoute(routeFor('guide', pages), { pages }).pageId, 'guide');
});

test('isRouteChange ignores a deep-link change', () => {
  // Clicking a widget search result must not tear the dashboard down.
  assert.equal(isRouteChange('#clock-local', '#torrents'), false);
  assert.equal(isRouteChange('/', '/page/library-analytics'), true);
  assert.equal(isRouteChange('/page/a', '/page/b'), true);
});

test('isRoutablePath accepts only same-origin dashboard and page paths', () => {
  const pages = registry(GUIDE, LIBRARY);
  for (const ok of ['/', '/guide', '/guide/house/bills', '/page/library-analytics']) {
    assert.equal(isRoutablePath(ok, pages), true, ok);
  }
  for (const no of [
    '//evil.invalid/guide',
    'https://x.invalid/guide',
    '/api/health',
    '/assets/app.js',
    '/guide#frag',
    '/some/other',
    '\\guide',
    '',
    undefined,
  ]) {
    assert.equal(isRoutablePath(no, pages), false, String(no));
  }
});

// ── rendering ────────────────────────────────────────────────────────────

function harness({ url = '/', pages: definitions = [], scheduler = null } = {}) {
  const documentRef = createFakeDocument();
  const pages = registry(...definitions);

  const gridRoot = new FakeElement('div');
  const pageRoot = new FakeElement('div');
  const layoutRoot = new FakeElement('div');

  const listeners = new Map();
  const [pathname, hash = ''] = url.split('#');
  const move = (next) => {
    const at = new URL(next, 'http://dashboard.invalid');
    Object.assign(target.location, { pathname: at.pathname, search: at.search, hash: '' });
  };
  const target = {
    location: { pathname, search: '', hash: hash ? `#${hash}` : '' },
    history: {
      calls: [],
      pushState(_s, _t, next) {
        this.calls.push(['push', next]);
        move(next);
      },
      replaceState(_s, _t, next) {
        this.calls.push(['replace', next]);
        move(next);
      },
    },
    scrolled: 0,
    scrollTo() {
      target.scrolled += 1;
    },
    matchMedia: () => ({ matches: target.reduced === true }),
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type) => listeners.delete(type),
    fire: (type) => listeners.get(type)?.(),
  };

  const router = createRouter({
    pages,
    gridRoot,
    pageRoot,
    layoutRoot,
    scheduler,
    target,
    documentRef,
  });
  return { router, gridRoot, pageRoot, layoutRoot, target, pages, documentRef };
}

test('the dashboard route shows the grid and hides the page container', () => {
  const { gridRoot, pageRoot } = harness({ pages: [LIBRARY] });
  assert.equal(gridRoot.hidden, false);
  assert.equal(pageRoot.hidden, true);
});

test('a page route hides the grid and renders the page with the shell chrome', () => {
  const { router, gridRoot, pageRoot } = harness({
    url: '/page/library-analytics',
    pages: [LIBRARY],
  });

  assert.equal(gridRoot.hidden, true);
  assert.equal(pageRoot.hidden, false);
  assert.equal(router.renderedPage(), 'library-analytics');
  assert.equal(pageRoot.querySelector('.page__title').textContent, 'Library Analytics');
  // The way back is a real link to the dashboard, not a bare fragment.
  assert.equal(pageRoot.querySelector('.page__back').getAttribute('href'), '/');
  assert.equal(pageRoot.querySelector('.built-by-page').textContent, 'page content');
});

test('a page with header:false draws no router header', () => {
  const { pageRoot, layoutRoot } = harness({ url: '/guide/house/bills', pages: [GUIDE] });
  assert.equal(pageRoot.querySelector('.page__header'), null);
  assert.equal(pageRoot.querySelector('.guide-h1').textContent, 'guide:house/bills');
  assert.ok(
    layoutRoot.classList.contains('haven-layout--page-full'),
    'layout: full hides the sidebar'
  );
});

test('navigating back to the dashboard restores the grid and the sidebar', () => {
  const { router, gridRoot, pageRoot, layoutRoot } = harness({ url: '/guide', pages: [GUIDE] });

  router.navigate('/');

  assert.equal(gridRoot.hidden, false);
  assert.equal(pageRoot.hidden, true);
  assert.equal(router.renderedPage(), null);
  assert.equal(layoutRoot.classList.contains('haven-layout--page-full'), false);
});

test('navigate pushes a path, applies it and scrolls to the top', () => {
  const { router, target, pageRoot } = harness({ pages: [GUIDE, LIBRARY] });

  assert.equal(router.navigate('/guide/money'), true);
  assert.deepEqual(target.history.calls.at(-1), ['push', '/guide/money']);
  assert.equal(pageRoot.querySelector('.guide-h1').textContent, 'guide:money');
  assert.equal(target.scrolled, 1);

  router.navigate('/page/library-analytics', { replace: true });
  assert.deepEqual(target.history.calls.at(-1), ['replace', '/page/library-analytics']);
});

test('navigate refuses anything off-origin', () => {
  const { router, target } = harness({ pages: [GUIDE] });
  for (const bad of ['//evil.invalid', 'https://evil.invalid', 'javascript:alert(1)', '\\evil']) {
    assert.equal(router.navigate(bad), false, bad);
  }
  assert.equal(target.history.calls.length, 0);
});

test('a hashchange to the legacy form is replaced in place with the path', () => {
  const { router, target, pageRoot } = harness({ pages: [LIBRARY] });

  target.location.hash = '#/page/library-analytics';
  target.fire('hashchange');

  assert.deepEqual(target.history.calls.at(-1), ['replace', '/page/library-analytics']);
  assert.equal(router.current().name, ROUTE.PAGE);
  assert.ok(pageRoot.querySelector('.built-by-page'));
});

test('the legacy form on first load is replaced too', () => {
  const { target, router } = harness({ url: '/#/page/library-analytics', pages: [LIBRARY] });
  assert.deepEqual(target.history.calls[0], ['replace', '/page/library-analytics']);
  assert.equal(router.renderedPage(), 'library-analytics');
});

test('a #widget-id hashchange leaves the dashboard alone', () => {
  const { target, gridRoot, pageRoot } = harness({ pages: [LIBRARY] });
  const rendersBefore = pageRoot.children.length;

  target.location.hash = '#torrents';
  target.fire('hashchange');

  assert.equal(gridRoot.hidden, false);
  assert.equal(target.history.calls.length, 0);
  assert.equal(pageRoot.children.length, rendersBefore);
});

test('popstate re-applies the route (Back and Forward)', () => {
  const { router, target, gridRoot } = harness({ pages: [LIBRARY] });

  target.location.pathname = '/page/library-analytics';
  target.fire('popstate');

  assert.equal(router.current().name, ROUTE.PAGE);
  assert.equal(gridRoot.hidden, true);
});

test('an unknown page renders a legible fallback, not a crash', () => {
  const { pageRoot, router } = harness({ url: '/page/gone', pages: [LIBRARY] });

  const missing = pageRoot.querySelector('.page__missing');
  assert.ok(missing, 'expected a fallback for a stale bookmark');
  assert.match(missing.textContent, /gone/);
  assert.equal(router.renderedPage(), null);
});

test('a page that throws renders an error box instead of blanking the shell', () => {
  const exploding = {
    id: 'broken',
    title: 'Broken',
    render: () => {
      throw new Error('page blew up');
    },
  };
  const { pageRoot } = harness({ url: '/page/broken', pages: [exploding] });

  assert.match(pageRoot.querySelector('.page__error').textContent, /page blew up/);
  assert.ok(pageRoot.querySelector('.page__back'));
});

test('document.title follows the page and resets on the dashboard', () => {
  const { router, documentRef } = harness({ url: '/page/library-analytics', pages: [LIBRARY] });
  assert.equal(documentRef.title, 'Library Analytics · Haven');
  router.navigate('/');
  assert.equal(documentRef.title, 'Haven');
});

test('ctx.setTitle changes the title only while that page is showing', () => {
  let saved;
  const titled = {
    id: 'titled',
    title: 'Titled',
    render: (target, ctx) => {
      saved = ctx;
      ctx.setTitle('Deeper');
    },
  };
  const { router, documentRef } = harness({ url: '/page/titled', pages: [titled] });
  assert.equal(documentRef.title, 'Deeper · Haven');
  router.navigate('/');
  saved.setTitle('Too late');
  assert.equal(documentRef.title, 'Haven');
});

// ── a page's filters ─────────────────────────────────────────────────────

test('a page reads its query and keeps its filters in the address', () => {
  const seen = [];
  let latest;
  const page = {
    ...GUIDE,
    update: (_body, ctx) => {
      latest = ctx;
      seen.push(ctx.search);
    },
    render: (_body, ctx) => {
      latest = ctx;
      seen.push(ctx.search);
    },
  };
  const { router, target } = harness({ url: '/guide', pages: [page] });

  router.navigate('/guide?group=type');
  latest.setSearch('?q=a', { replace: true });
  latest.setSearch('?q=ab');

  // Drawn once per navigation, never for a change the page made itself.
  assert.deepEqual(seen, ['', '?group=type']);
  assert.equal(target.location.search, '?q=ab');
  assert.deepEqual(target.history.calls.slice(1), [
    ['replace', '/guide?q=a'],
    ['push', '/guide?q=ab'],
  ]);

  // A page that has been left cannot move the address.
  const stale = latest;
  router.navigate('/guide/house');
  stale.setSearch('?q=old');
  assert.equal(target.location.pathname, '/guide/house');
  assert.equal(target.location.search, '');
});

// ── same page, new sub-path ──────────────────────────────────────────────

test('same page and a new sub-path calls update with the body it already has', () => {
  const calls = [];
  const page = {
    ...GUIDE,
    update: (body, ctx) => calls.push({ body, rest: ctx.route.rest.join('/') }),
  };
  const { router, pageRoot } = harness({ url: '/guide', pages: [page] });
  const body = pageRoot.children[0];

  router.navigate('/guide/house');
  router.navigate('/guide/house/bills');

  assert.deepEqual(
    calls.map((c) => c.rest),
    ['house', 'house/bills']
  );
  assert.equal(calls[0].body, body, 'the old DOM must still be there for the page to animate');
});

test('a page without update is rendered afresh on a sub-path change', () => {
  const { router, pageRoot } = harness({ url: '/guide', pages: [{ ...GUIDE }] });
  router.navigate('/guide/house');
  assert.equal(pageRoot.querySelector('.guide-h1').textContent, 'guide:house');
});

test('an update that throws shows the error box in the body', () => {
  const page = {
    ...GUIDE,
    update: () => {
      throw new Error('update blew up');
    },
  };
  const { router, pageRoot } = harness({ url: '/guide', pages: [page] });
  router.navigate('/guide/x');
  assert.match(pageRoot.querySelector('.page__error').textContent, /update blew up/);
});

// ── load, context, polling ───────────────────────────────────────────────

test('a slow load is dropped once the user has moved on', async () => {
  let release;
  const slow = {
    id: 'slow',
    title: 'Slow',
    load: () => new Promise((resolve) => (release = resolve)),
    render: (target, ctx) => {
      const p = ctx.documentRef.createElement('p');
      p.className = 'out';
      p.textContent = ctx.data ? `data:${ctx.data}` : 'loading';
      target.replaceChildren(p);
    },
  };
  const { router, pageRoot } = harness({ url: '/page/slow', pages: [slow, LIBRARY] });
  assert.equal(pageRoot.querySelector('.out').textContent, 'loading');

  // The loader runs on a microtask, so give it a turn before moving on.
  await new Promise((resolve) => setTimeout(resolve, 0));
  router.navigate('/page/library-analytics');
  release('late');
  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(pageRoot.querySelector('.out'), null, 'a slow load must not paint over a new page');
  assert.ok(pageRoot.querySelector('.built-by-page'));
});

test('ctx.reducedMotion is live, not a snapshot', () => {
  let seen;
  const page = { id: 'rm', title: 'RM', render: (t, ctx) => (seen = ctx) };
  const { target } = harness({ url: '/page/rm', pages: [page] });
  assert.equal(seen.reducedMotion, false);
  target.reduced = true;
  assert.equal(seen.reducedMotion, true);
});

function fakeScheduler() {
  const tasks = new Map();
  return {
    tasks,
    add: (id, task) => tasks.set(id, task),
    remove: (id) => tasks.delete(id),
  };
}

test('ctx.poll registers a scheduler task and leaving the page removes it', () => {
  const scheduler = fakeScheduler();
  const page = {
    id: 'live',
    title: 'Live',
    render: (target, ctx) => {
      ctx.poll({ key: 'tick', intervalMs: 60_000, run: () => {} });
    },
  };
  const { router } = harness({ url: '/page/live', pages: [page, LIBRARY], scheduler });

  assert.equal(scheduler.tasks.size, 1);
  const task = scheduler.tasks.get('page:live:tick');
  assert.equal(task.intervalMs, 60_000);
  // The first run is one interval after registration, not at once.
  assert.equal(task.requiresUpdate(1_000), false);
  assert.equal(task.requiresUpdate(61_000), true);

  router.navigate('/');
  assert.equal(scheduler.tasks.size, 0, 'leaving the page must cancel its polls');
});

test('ctx.poll is idempotent per key and a no-op without a scheduler', () => {
  const scheduler = fakeScheduler();
  const page = {
    id: 'live',
    title: 'Live',
    render: (t, ctx) => {
      ctx.poll({ key: 'a', intervalMs: 1000, run: () => {} });
      ctx.poll({ key: 'a', intervalMs: 1000, run: () => {} });
    },
  };
  harness({ url: '/page/live', pages: [page], scheduler });
  assert.equal(scheduler.tasks.size, 1);

  const bare = harness({ url: '/page/live', pages: [page] });
  assert.equal(bare.router.renderedPage(), 'live');
});

// ── clicks and focus ─────────────────────────────────────────────────────

function anchor(doc, href, attrs = {}) {
  const a = doc.createElement('a');
  a.setAttribute('href', href);
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v);
  return a;
}

function click(doc, node, extra = {}) {
  const event = { type: 'click', button: 0, target: node, defaultPrevented: false, ...extra };
  event.preventDefault = () => {
    event.defaultPrevented = true;
  };
  doc.dispatchEvent(event);
  return event;
}

test('a plain click on a same-origin page link navigates in place', () => {
  const { documentRef, router, target } = harness({ pages: [GUIDE] });
  const event = click(documentRef, anchor(documentRef, '/guide/house'));

  assert.equal(event.defaultPrevented, true);
  assert.equal(router.current().pageId, 'guide');
  assert.deepEqual(target.history.calls.at(-1), ['push', '/guide/house']);
});

test('clicks the router must not take over are left to the browser', () => {
  const { documentRef, target } = harness({ pages: [GUIDE] });
  const cases = [
    ['ctrl', anchor(documentRef, '/guide'), { ctrlKey: true }],
    ['shift', anchor(documentRef, '/guide'), { shiftKey: true }],
    ['meta', anchor(documentRef, '/guide'), { metaKey: true }],
    ['middle button', anchor(documentRef, '/guide'), { button: 1 }],
    ['target=_blank', anchor(documentRef, '/guide', { target: '_blank' }), {}],
    ['download', anchor(documentRef, '/guide', { download: '' }), {}],
    ['another origin', anchor(documentRef, 'https://other.invalid/guide'), {}],
    ['an API path', anchor(documentRef, '/api/health'), {}],
    ['already handled', anchor(documentRef, '/guide'), { defaultPrevented: true }],
    ['an unclaimed path', anchor(documentRef, '/nothing/here'), {}],
  ];
  for (const [label, node, extra] of cases) {
    const event = click(documentRef, node, extra);
    assert.equal(event.defaultPrevented, extra.defaultPrevented ?? false, label);
  }
  assert.equal(target.history.calls.length, 0);
});

test('a link inside a shadow root is found through composedPath', () => {
  const { documentRef, router } = harness({ pages: [GUIDE] });
  const inner = anchor(documentRef, '/guide');
  const retargeted = documentRef.createElement('div');
  const event = click(documentRef, retargeted, { composedPath: () => [inner, retargeted] });

  assert.equal(event.defaultPrevented, true);
  assert.equal(router.current().pageId, 'guide');
});

test('focus moves to the page heading after a navigation, but not on first load', () => {
  const { documentRef, router, pageRoot } = harness({ url: '/guide', pages: [GUIDE] });
  assert.equal(documentRef.activeElement, null, 'first load must not steal focus');

  router.navigate('/guide/house');

  const heading = pageRoot.querySelector('[data-route-focus]');
  assert.equal(documentRef.activeElement, heading);
  assert.equal(heading.getAttribute('tabindex'), '-1');
});

test('an async page asks for focus itself, once its view is on screen', async () => {
  let focus;
  const page = {
    ...GUIDE,
    id: 'asyncpage',
    path: 'later',
    load: async () => 'x',
    render: (target, ctx) => {
      const h = ctx.documentRef.createElement('h1');
      h.dataset.routeFocus = '';
      target.replaceChildren(h);
      focus = ctx.focusRoute;
    },
  };
  const { documentRef, router, pageRoot } = harness({ pages: [page] });
  router.navigate('/later');
  assert.equal(documentRef.activeElement, null, 'the router must not focus a page still loading');
  await new Promise((resolve) => setTimeout(resolve, 0));
  focus();
  assert.equal(documentRef.activeElement, pageRoot.querySelector('[data-route-focus]'));
});

test('destroy removes every listener and clears the container', () => {
  const { router, target, documentRef, pageRoot } = harness({
    url: '/page/library-analytics',
    pages: [LIBRARY],
  });

  router.destroy();

  assert.equal(pageRoot.children.length, 0);
  target.fire('popstate');
  target.fire('hashchange');
  assert.equal(pageRoot.children.length, 0);
  assert.equal(documentRef.listeners.get('click')?.length ?? 0, 0);
});
