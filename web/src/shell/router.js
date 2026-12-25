/**
 * Page routing.
 *
 * Haven is one page with a grid on it. A custom page (DESIGN §6.9) needs its
 * own route, with the shell's chrome still around it — and the Haven guide
 * needs a whole tree of them (`/guide/house/bills/water`). This is the smallest
 * thing that provides both.
 *
 * ## Paths, and why not hash routes any more
 *
 * This file used to drive everything from `location.hash` and defended it:
 * a path route needs the server and the reverse proxy to hand the shell to
 * every unknown path, and a hash route needs no server cooperation at all.
 * That was true when it was written. It stopped being true when the guide
 * arrived: its pages are shared and bookmarked, and `/guide/house/bills/water`
 * is a better thing to share than `/#/guide/house/bills/water`. The server
 * already falls back to `index.html` (see `serve-web.test.js`) and the proxy
 * was checked and passes deep paths, so the reason for avoiding paths is gone
 * (DESIGN §6.9, reversed 7 Dec 2026).
 *
 * ## What is still in the fragment
 *
 * - `#widget-id` deep links on `/`. `grid.js` owns them; the router never
 *   touches a fragment that is not a route.
 * - Legacy `#/page/<id>` links, which old bookmarks and an app-registry entry
 *   may still hold. They are recognised and replaced IN PLACE with the path
 *   (`history.replaceState`), so the address bar ends up clean and Back does
 *   not bounce through the old form.
 */

export const ROUTE = Object.freeze({
  DASHBOARD: 'dashboard',
  PAGE: 'page',
});

/**
 * Normalise anything that can describe a location into `{ pathname, hash }`.
 *
 * A bare string is accepted for the callers (and tests) that have only a path
 * or only a fragment: `#…` is a fragment on `/`, anything else a path.
 */
function locationParts(input) {
  if (typeof input === 'string') {
    if (input.startsWith('#')) return { pathname: '/', hash: input };
    return { pathname: input.split(/[?#]/)[0] || '/', hash: '' };
  }
  return { pathname: input?.pathname || '/', hash: input?.hash || '' };
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Parse a location into a route.
 *
 * Anything that is not a recognised route — an empty path, a bare `#widget-id`
 * deep link, an unknown top-level path — is the dashboard, so an unknown route
 * never strands the user on a blank screen.
 *
 * `pages` is how a claimed path (`/guide`) is told apart from an unknown one;
 * without it only `/page/<id>` is recognised.
 *
 * @returns {{ name: string, pageId?: string, rest: string[], path: string, legacy?: true }}
 */
export function parseRoute(input, { pages = null } = {}) {
  const { pathname, hash } = locationParts(input);

  // A route in the fragment is the legacy form, honoured only at the root: it
  // is what `#/page/x` was, and nothing else ever put a `#/` there.
  const legacy = (pathname === '/' || pathname === '') && hash.startsWith('#/');
  const source = legacy ? hash.slice(1).split(/[?#]/)[0] : pathname;

  const segments = source
    .split('/')
    .filter((segment) => segment !== '')
    .map(safeDecode);
  const path = segments.length === 0 ? '/' : `/${segments.map(encodeURIComponent).join('/')}`;

  const found = (pageId, rest) => ({
    name: ROUTE.PAGE,
    pageId,
    rest,
    path,
    ...(legacy ? { legacy: true } : {}),
  });

  if (segments[0] === 'page' && segments[1]) {
    // A page id is restricted to alphanumerics and dashes at registration, so
    // decoding can only ever undo an encoding a browser applied.
    return found(segments[1], segments.slice(2));
  }

  const claimed = segments[0] ? pages?.getByPath?.(segments[0]) : null;
  if (claimed) return found(claimed.id, segments.slice(1));

  return { name: ROUTE.DASHBOARD, rest: [], path };
}

/** Whether two routes are the same place (a fragment on the dashboard is not a place). */
function sameRoute(a, b) {
  return a.name === b.name && a.pageId === b.pageId && a.path === b.path;
}

/**
 * Whether moving between two locations is a route change or just a deep link.
 *
 * Used so that following a `#widget-id` link does not tear the dashboard down
 * and rebuild it.
 */
export function isRouteChange(before, after, options) {
  return !sameRoute(parseRoute(before, options), parseRoute(after, options));
}

/**
 * Whether an href is something the router can open in place: a same-origin
 * path that is the dashboard, a page, or a claimed section. Anything else
 * (an API path, an asset, another origin) is left to the browser.
 */
export function isRoutablePath(href, pages) {
  if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) return false;
  // A fragment or a backslash trick is not worth being clever about.
  if (href.includes('#') || href.includes('\\')) return false;
  const route = parseRoute(href, { pages });
  if (route.name === ROUTE.PAGE) return true;
  return route.path === '/';
}

/**
 * Drive the view from the URL.
 *
 * The router owns *which* view is showing and nothing else: it shows or hides
 * the grid, and it asks the page registry to render into a container. It never
 * touches widgets, and the dashboard is deliberately left mounted underneath a
 * page rather than destroyed — tearing down every widget to look at an
 * analytics page, then rebuilding them all on the way back, would reload every
 * iframe on the board. Which is, precisely, the thing the iframe widget exists
 * to avoid.
 *
 * @param {object} options
 * @param {object} options.pages     the page registry
 * @param {HTMLElement} options.gridRoot  the dashboard, hidden behind a page
 * @param {HTMLElement} options.pageRoot  where pages render
 * @param {HTMLElement} [options.layoutRoot]  gets `haven-layout--page-full` for `layout: 'full'`
 * @param {object} [options.scheduler]  the dashboard's scheduler, for `ctx.poll`
 * @returns {{ current, navigate, go, refresh, destroy, renderedPage }}
 */
export function createRouter({
  pages,
  gridRoot,
  pageRoot,
  layoutRoot = null,
  scheduler = null,
  target = globalThis,
  documentRef = globalThis.document,
  onRoute = null,
} = {}) {
  if (!pages) throw new Error('createRouter: a page registry is required');
  if (!pageRoot) throw new Error('createRouter: a page container is required');

  let route = { name: ROUTE.DASHBOARD, rest: [], path: '/' };
  let rendered = null;
  let currentBody = null;

  /**
   * Bumped on every view change, so an in-flight page load can tell whether
   * its result is still wanted. See `loadInto`.
   */
  let renderToken = 0;

  /** Whether the route being applied came from a navigation, not the first load. */
  let announcing = false;

  /** The scheduler tasks the current page registered, so leaving can cancel them. */
  const polls = new Map();

  // ── Scroll ───────────────────────────────────────────────────────────────
  // Above 1024px the page does not scroll: `#haven-chrome` does. Below it, the
  // window does. Both are read, reset and restored together, so a move to a new
  // view starts at the top and Back/Forward return to where the reader was.

  /** Each history entry's scroll offsets, keyed by the id the router gave it. */
  const scrolls = new Map();
  let entryCounter = 0;
  /** The entry on screen. The first one has no state, hence no id of its own. */
  let entryId = target.history?.state?.id ?? 'start';
  let navigationKind = 'load';

  const scroller = () =>
    pageRoot.closest?.('#haven-chrome') ?? documentRef?.getElementById?.('haven-chrome') ?? null;

  const readScroll = () => ({ y: target.scrollY ?? 0, chrome: scroller()?.scrollTop ?? 0 });

  const writeScroll = ({ y, chrome }) => {
    target.scrollTo?.(0, y);
    const column = scroller();
    if (column) column.scrollTop = chrome;
  };

  const scrollToTop = () => writeScroll({ y: 0, chrome: 0 });

  const onScroll = () => scrolls.set(entryId, readScroll());

  /**
   * Where Back or Forward is returning to, read when the move starts: the
   * swap that follows shrinks the page, and the browser's clamping of the
   * offset would otherwise overwrite what was saved before it is used.
   */
  let returnTo = null;

  if (target.history && 'scrollRestoration' in target.history) {
    // The browser restores before the page has drawn; the router does it after.
    target.history.scrollRestoration = 'manual';
  }

  const cancelPolls = () => {
    for (const cancel of [...polls.values()]) cancel();
    polls.clear();
  };

  const prefersReducedMotion = () =>
    Boolean(target.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

  const setDocumentTitle = (text) => {
    if (documentRef) documentRef.title = text ? `${text} · Haven` : 'Haven';
  };

  const setFullLayout = (full) => {
    if (!layoutRoot) return;
    if (full) layoutRoot.classList?.add('haven-layout--page-full');
    else layoutRoot.classList?.remove('haven-layout--page-full');
  };

  /**
   * A task on the dashboard's own scheduler, scoped to the page being shown.
   *
   * A page must not run its own `setInterval` for the reason a widget must not:
   * the scheduler pauses a hidden tab and backs off a failing endpoint, and a
   * private timer does neither. The first run is one interval after
   * registration — the page's `load()` already fetched, so running at once
   * would just fetch twice.
   */
  const poll = (pageId, { key, intervalMs, run } = {}) => {
    if (!scheduler || typeof run !== 'function' || !key || !(intervalMs > 0)) return () => {};

    const id = `page:${pageId}:${key}`;
    polls.get(id)?.();

    let baseline = null;
    let ran = false;
    scheduler.add(id, {
      intervalMs,
      requiresUpdate: (now) => {
        if (ran) return true;
        baseline ??= now;
        return now - baseline >= intervalMs;
      },
      update: async (taskCtx) => {
        ran = true;
        await run(taskCtx);
      },
    });

    const cancel = () => {
      scheduler.remove(id);
      polls.delete(id);
    };
    polls.set(id, cancel);
    return cancel;
  };

  /**
   * The context a page's `render`, `load` and `update` see.
   *
   * `reducedMotion` is a getter so a page reads the user's CURRENT setting,
   * not the one at the moment the context was built. That is also why later
   * contexts are made with `Object.create` rather than by spreading: a spread
   * evaluates the getter once and freezes the answer.
   */
  const makeContext = (page, pageRoute) => {
    const announce = announcing;
    const ctx = {
      documentRef,
      route: pageRoute,
      navigate: (to, options) => navigate(to, options),
      /** The query of the address this view was opened with. */
      search: target.location?.search ?? '',
      /**
       * Keep a page's filters in the address without drawing it again. Replace
       * for typing; push for a choice, so Back undoes it.
       */
      setSearch: (search, { replace = false } = {}) => {
        if (route !== pageRoute) return;
        writeUrl(`${pageRoute.path}${search}`, replace);
        scrolls.set(entryId, readScroll());
      },
      /** 'load' (first paint), 'push' (a link) or 'pop' (Back and Forward). */
      navigation: navigationKind,
      restoreScroll: () => {
        if (returnTo && route === pageRoute) writeScroll(returnTo);
      },
      /** The path of the entry before this one, when the router made this entry. */
      previousPath: () => target.history?.state?.prev ?? null,
      back: () => target.history?.back?.(),
      // A page that loads or updates asynchronously calls this once its new view
      // is on screen: focus belongs on the NEW heading, not the one about to be
      // replaced. It does nothing on the first load.
      focusRoute: () => {
        if (announce && route === pageRoute) moveFocus();
      },
      poll: (options) => poll(page.id, options),
      setTitle: (text) => {
        if (route.pageId === page.id) setDocumentTitle(text);
      },
    };
    Object.defineProperty(ctx, 'reducedMotion', {
      get: prefersReducedMotion,
      enumerable: true,
    });
    return ctx;
  };

  const extendContext = (ctx, extra) => Object.assign(Object.create(ctx), extra);

  const showDashboard = () => {
    // Invalidate any pending load before detaching the body it would write to.
    renderToken += 1;
    cancelPolls();
    setFullLayout(false);
    pageRoot.hidden = true;
    pageRoot.replaceChildren?.();
    rendered = null;
    currentBody = null;
    if (gridRoot) gridRoot.hidden = false;
    setDocumentTitle(null);
  };

  const showPage = (pageRoute, previous) => {
    const page = pages.get(pageRoute.pageId);

    if (!page) {
      // An unknown page is a stale bookmark or a removed page, not a crash.
      // It renders a legible fallback rather than silently bouncing to the
      // dashboard, so the URL that failed is still visible in the bar.
      renderMissing(pageRoute.pageId);
      return;
    }

    if (gridRoot) gridRoot.hidden = true;
    pageRoot.hidden = false;
    setFullLayout(page.layout === 'full');

    const ctx = makeContext(page, pageRoute);

    // Same page, new sub-path: a page that can `update` is handed the body it
    // already has, so it can animate from the old level to the new one with the
    // old DOM still in place. A page that cannot is rendered afresh below.
    if (
      typeof page.update === 'function' &&
      rendered === page.id &&
      currentBody &&
      previous.pageId === page.id
    ) {
      try {
        page.update(currentBody, ctx);
      } catch (error) {
        currentBody.replaceChildren?.(errorBox(error, documentRef));
      }
      return;
    }

    // A fresh render: whatever the last page was polling is no longer wanted.
    cancelPolls();

    const body = documentRef.createElement('div');
    body.className = 'page__body';
    currentBody = body;

    setDocumentTitle(page.title);

    // A page that throws must not blank the shell — the same error-boundary
    // rule `WidgetHost` applies to widgets, applied to pages.
    try {
      page.render(body, ctx);
    } catch (error) {
      body.replaceChildren?.(errorBox(error, documentRef));
    }

    if (page.header === false) pageRoot.replaceChildren?.(body);
    else pageRoot.replaceChildren?.(header(page, documentRef), body);
    rendered = page.id;

    // A page that needs data declares a `load()`; the router fetches it and
    // re-renders. This is the page equivalent of a widget's `dataSource`, and
    // it lives here for the same reason that lives in the host: the shell
    // fetches, the view renders. A page calling `fetch` itself would be the
    // mistake `pages/registry.js` and the widget contract both warn about.
    //
    // The first render above already happened, so a page with a `load()`
    // paints its loading state immediately rather than showing nothing until
    // the request lands.
    if (typeof page.load === 'function') loadInto(page, body, ctx);
  };

  /**
   * Run a page's loader and re-render with the result.
   *
   * The `token` guard is what stops a slow response from painting over a page
   * the user has since navigated away from: by the time a request resolves the
   * route may have changed twice, and writing into a detached (or worse, a
   * reused) body would resurrect a stale view. Every render bumps the token;
   * a resolution whose token no longer matches is dropped on the floor.
   */
  const loadInto = (page, body, ctx) => {
    const token = (renderToken += 1);

    Promise.resolve()
      .then(() => page.load(ctx))
      .then(
        (data) => ({ data }),
        // A failed load is the page's problem to render, not an exception to
        // throw at the console: it gets an `error` in ctx and decides what to
        // say. This is the notice-vs-error split from docs/WIDGET-CONTRACT.md.
        (error) => ({ error })
      )
      .then((result) => {
        if (token !== renderToken) return;
        try {
          page.render(body, extendContext(ctx, { ...result, loading: false }));
        } catch (error) {
          body.replaceChildren?.(errorBox(error, documentRef));
        }
      });
  };

  const header = (page, doc) => {
    const el = doc.createElement('header');
    el.className = 'page__header';

    const title = doc.createElement('h1');
    title.className = 'page__title';
    title.textContent = page.title;

    const back = doc.createElement('a');
    back.className = 'page__back';
    back.textContent = 'Back to the dashboard';
    // An anchor, not a button: it is a navigation, so it should be
    // middle-clickable and copyable like one. The click handler below turns a
    // plain click into an in-place navigation.
    back.setAttribute('href', '/');

    el.append?.(back, title) ?? el.appendChild(back);
    if (page.summary) {
      const summary = doc.createElement('p');
      summary.className = 'page__summary';
      summary.textContent = page.summary;
      el.appendChild(summary);
    }
    return el;
  };

  const renderMissing = (pageId) => {
    // Same invalidation as the dashboard: whatever was loading is not wanted.
    renderToken += 1;
    cancelPolls();
    setFullLayout(false);
    if (gridRoot) gridRoot.hidden = true;
    pageRoot.hidden = false;

    const box = documentRef.createElement('div');
    box.className = 'page__missing';

    const heading = documentRef.createElement('strong');
    heading.textContent = 'No such page';

    const detail = documentRef.createElement('p');
    // textContent, never innerHTML — this string came out of the URL bar.
    detail.textContent = `"${pageId}" is not a page on this dashboard.`;

    const back = documentRef.createElement('a');
    back.className = 'page__back';
    back.textContent = 'Back to the dashboard';
    back.setAttribute('href', '/');

    box.append?.(heading, detail, back);
    pageRoot.replaceChildren?.(box);
    rendered = null;
    currentBody = null;
    setDocumentTitle('Not found');
  };

  /**
   * After a navigation — never the first load — move focus to the new view.
   *
   * Without this a keyboard or screen-reader user clicks a link and is left
   * focused on a control that no longer exists. A page marks its own target
   * with `data-route-focus`; otherwise the heading. `tabindex=-1` makes a
   * heading focusable without putting it in the tab order.
   */
  const moveFocus = () => {
    const root = route.name === ROUTE.PAGE ? pageRoot : null;
    const node = root?.querySelector?.('[data-route-focus]') ?? root?.querySelector?.('h1');
    if (!node) return;
    if (!node.hasAttribute?.('tabindex')) node.setAttribute?.('tabindex', '-1');
    node.focus?.({ preventScroll: true });
  };

  const writeUrl = (url, replace) => {
    const history = target.history;
    if (history?.pushState) {
      const prev = `${target.location?.pathname ?? '/'}`;
      if (replace) {
        history.replaceState({ id: entryId, prev: history.state?.prev ?? null }, '', url);
      } else {
        entryCounter += 1;
        entryId = `e${entryCounter}`;
        history.pushState({ id: entryId, prev }, '', url);
      }
    } else if (target.location) {
      // A bare location (a test, a `file://` preview): the best available.
      target.location.pathname = url;
      target.location.hash = '';
    }
  };

  const apply = ({ announce = false, kind = 'load' } = {}) => {
    navigationKind = kind;
    returnTo = kind === 'pop' ? (scrolls.get(entryId) ?? null) : null;
    let next = parseRoute(target.location, { pages });

    if (next.legacy) {
      // `#/page/x` → `/page/x`, in place: no extra history entry, no bounce.
      writeUrl(next.path, true);
      next = { ...next };
      delete next.legacy;
    }

    const previous = route;
    route = next;
    announcing = announce;

    if (route.name === ROUTE.PAGE) showPage(route, previous);
    else showDashboard();
    onRoute?.(route);

    // A page with a `load` or an `update` draws its real view later, so it asks
    // for focus itself (`ctx.focusRoute`); every other page is already complete.
    const page = route.name === ROUTE.PAGE ? pages.get(route.pageId) : null;
    const asynchronous =
      page && (typeof page.load === 'function' || typeof page.update === 'function');
    if (announce && !asynchronous) moveFocus();
    // A page that draws later calls `ctx.restoreScroll` once it has.
    if (returnTo) writeScroll(returnTo);
  };

  /**
   * Go somewhere in place.
   *
   * Accepts a path (`/guide/house`), `''` or `/` for the dashboard, or a legacy
   * `#/page/x`. Anything else — another origin, a protocol-relative URL — is
   * refused, because the router must never become an open redirect.
   *
   * @returns {boolean} whether it navigated
   */
  const navigate = (to, { replace = false } = {}) => {
    let url = typeof to === 'string' ? to.trim() : '';
    if (url === '') url = '/';
    if (url.startsWith('#/')) url = url.slice(1);
    if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\')) return false;

    const here = `${target.location?.pathname ?? '/'}${target.location?.search ?? ''}`;
    writeUrl(url, replace || url === here);
    apply({ announce: true, kind: 'push' });
    // A forward navigation starts at the top of the new view, on the element
    // that scrolls (the column on a desktop, the window on a phone). Back and
    // Forward restore what that entry had instead (`restoreScroll`).
    if (!replace) scrollToTop();
    return true;
  };

  const onPopState = () => {
    entryId = target.history?.state?.id ?? 'start';
    apply({ announce: true, kind: 'pop' });
  };

  const onHashChange = () => {
    const next = parseRoute(target.location, { pages });
    // `#widget-id` deep links are the grid's, and a hash change that leaves the
    // route where it is must not tear the dashboard down and rebuild it.
    if (next.legacy || !sameRoute(next, route)) apply({ announce: true });
  };

  /**
   * Same-origin links navigate in place.
   *
   * One handler on the document rather than one per link, so a link a widget
   * or a page draws later is covered without anyone remembering to wire it.
   * The anchors keep real `href`s, so middle-click, copy-link and open-in-new-
   * tab behave exactly as for any link; only a plain primary-button click is
   * taken over.
   *
   * `composedPath()` rather than `event.target`: widgets render in shadow
   * roots, where the event's target is retargeted to the shadow host and the
   * anchor would never be seen.
   */
  const onClick = (event) => {
    if (event.defaultPrevented) return;
    if (event.button !== undefined && event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const path = event.composedPath?.() ?? ancestors(event.target);
    const anchor = path.find((node) => node?.tagName === 'A' && node.hasAttribute?.('href'));
    if (!anchor) return;

    const targetAttr = anchor.getAttribute('target');
    if (targetAttr && targetAttr !== '_self') return;
    if (anchor.hasAttribute('download')) return;

    const href = anchor.getAttribute('href');
    if (!isRoutablePath(href, pages)) return;

    event.preventDefault();
    navigate(href);
  };

  // Scroll events do not bubble, so one capture listener sees the window and
  // the column alike.
  documentRef?.addEventListener?.('scroll', onScroll, true);
  target.addEventListener?.('popstate', onPopState);
  target.addEventListener?.('hashchange', onHashChange);
  documentRef?.addEventListener?.('click', onClick);
  apply();

  return {
    current: () => route,
    /** The page currently rendered, or null on the dashboard. */
    renderedPage: () => rendered,
    navigate,
    /** Older name for `navigate`, kept for callers that pass a hash. */
    go: (to) => navigate(to),
    refresh: () => apply(),
    destroy() {
      // Nothing in flight should render into a torn-down router.
      renderToken += 1;
      cancelPolls();
      documentRef?.removeEventListener?.('scroll', onScroll, true);
      target.removeEventListener?.('popstate', onPopState);
      target.removeEventListener?.('hashchange', onHashChange);
      documentRef?.removeEventListener?.('click', onClick);
      setFullLayout(false);
      pageRoot.replaceChildren?.();
    },
  };
}

/** The element and its ancestors, nearest first — `composedPath` for a test double. */
function ancestors(node) {
  const out = [];
  for (let n = node; n; n = n.parentNode) out.push(n);
  return out;
}

function errorBox(error, doc) {
  const box = doc.createElement('div');
  box.className = 'page__error';

  const heading = doc.createElement('strong');
  heading.textContent = 'This page failed to render';

  const detail = doc.createElement('p');
  detail.textContent = error instanceof Error ? error.message : String(error);

  box.append?.(heading, detail);
  return box;
}
