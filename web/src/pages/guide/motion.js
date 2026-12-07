/**
 * The guide's motion. There are four movements and each one says something:
 *
 *  1. **Zoom** between levels: the card you clicked grows into the page it
 *     opens, and shrinks back into its card when you go up. It shows where you
 *     are and what sits inside what. (View Transitions; `zoomTo` below.)
 *  2. **Live ring**: one soft ring on a status that changed while you watched
 *     (`live-badges.js` + CSS). Never a pulse at rest.
 *  3. **Flow draw**: a money or data flow draws once, in its direction, the
 *     first time it comes into view (`drawWhenSeen`).
 *  4. **Lift**: a clickable card rises 3px under the pointer or focus (CSS).
 *
 * The camera move inside the map is the same idea as 1, done by hand
 * (`views/map.js`), because it zooms within one picture rather than between
 * two pages.
 *
 * `prefers-reduced-motion: reduce` turns all of it off: every navigation is an
 * instant swap. The stylesheet mirrors that, so a transition started by the
 * browser itself is cut short too.
 */

/** Names the browser morphs between the old view and the new one. */
const ART = 'guide-focus';
const TITLE = 'guide-focus-title';

/** Longest a click waits for the next view before the zoom gives up and swaps. */
const PENDING_MAX_MS = 1500;

/** A click-started zoom waiting for its new view: `{ release }`. */
let pending = null;
/** Elements carrying a transition name, so they can be cleared afterwards. */
let named = [];

const restOf = (route) => (route?.rest ?? []).join('/');

/**
 * `in` when the new place sits inside the old one, `out` when it contains it,
 * `side` otherwise. Paths are the guide's own (`house/bills`), `''` for home.
 */
export function directionOf(fromPath, toPath) {
  const from = String(fromPath ?? '');
  const to = String(toPath ?? '');
  if (from === to) return 'side';
  if (from === '' || to.startsWith(`${from}/`)) return 'in';
  if (to === '' || from.startsWith(`${to}/`)) return 'out';
  return 'side';
}

function setName(node, name) {
  if (!node?.style) return;
  node.style.viewTransitionName = name;
  named.push(node);
}

function clearNames() {
  for (const node of named) if (node.style) node.style.viewTransitionName = '';
  named = [];
}

/**
 * The card under `root` that leads to `path`, or the nearest one on the way to
 * it (a search jump from the landing to an item zooms from its area's card).
 */
export function cardToward(root, path) {
  let best = null;
  let bestLength = -1;
  for (const card of root?.querySelectorAll?.('.guide-zoom') ?? []) {
    // The trail at the top is a way out, never what a page grew from.
    if (card.classList?.contains('guide-crumb')) continue;
    const own = card.getAttribute('data-guide-card') ?? '';
    const leads = own === path || path.startsWith(`${own}/`);
    if (leads && own.length > bestLength) {
      best = card;
      bestLength = own.length;
    }
  }
  return best;
}

function nameCard(card) {
  if (!card) return;
  setName(card.querySelector('.guide-zoom__art'), ART);
  setName(card.querySelector('.guide-zoom__title'), TITLE);
}

function nameHead(root) {
  setName(root?.querySelector?.('.guide-head__art'), ART);
  setName(root?.querySelector?.('.guide-head__title'), TITLE);
}

/** The element that scrolls the guide: the column on a desktop, the page on a phone. */
function scrollerOf(node, doc) {
  for (let at = node?.parentNode; at && at !== doc; at = at.parentNode) {
    if (at.id === 'haven-chrome' && at.scrollHeight > at.clientHeight) return at;
  }
  return doc?.scrollingElement ?? null;
}

function toTop(body, doc) {
  const scroller = scrollerOf(body, doc);
  if (scroller) scroller.scrollTop = 0;
}

/**
 * A new place starts at the top. Back and Forward go back to where the reader
 * was instead: the router kept that, and hands it over once the view is drawn.
 */
function resetScroll(ctx, body, doc) {
  if (ctx?.navigation === 'pop' && ctx.restoreScroll) ctx.restoreScroll();
  else toTop(body, doc);
}

/** The Haven bar keeps its own name, so it stays still while the page zooms. */
function nameChrome(doc) {
  setName(doc?.querySelector?.('.haven-header'), 'haven-header');
}

function markDirection(doc, dir) {
  const root = doc?.documentElement;
  if (root?.setAttribute) root.setAttribute('data-guide-dir', dir);
  nameChrome(doc);
}

function unmarkDirection(doc) {
  doc?.documentElement?.removeAttribute?.('data-guide-dir');
}

/**
 * The page's `transition(from, to, apply, ctx)` hook.
 *
 * - Map to map: the map view moves its own camera; just apply.
 * - Reduced motion, or no View Transitions in this browser: apply at once.
 * - A zoom a click already started (`armZoom`): finish it with this view.
 * - Otherwise (Back, Forward, search): start one here, by direction.
 */
export function transition(from, to, apply, ctx) {
  const doc = ctx?.documentRef ?? globalThis.document;
  const body = ctx?.body ?? null;
  const swap = (dir) => {
    apply();
    if (to.view !== 'map' || from.view !== 'map') resetScroll(ctx, body ?? doc?.body, doc);
    const root = body ?? doc;
    if (dir === 'in') nameHead(root);
    if (dir === 'out') nameCard(cardToward(root, restOf(from.route)));
  };

  if (pending) {
    const { release, dir } = pending;
    swap(dir);
    release();
    return;
  }

  const animated =
    !ctx?.reducedMotion &&
    typeof doc?.startViewTransition === 'function' &&
    !(from.view === 'map' && to.view === 'map');
  if (!animated) {
    apply();
    if (!(from.view === 'map' && to.view === 'map')) resetScroll(ctx, body ?? doc?.body, doc);
    return;
  }

  const dir = directionOf(restOf(from.route), restOf(to.route));
  const root = body ?? doc;
  if (dir === 'in') nameCard(cardToward(root, restOf(to.route)));
  if (dir === 'out') nameHead(root);
  markDirection(doc, dir);
  const vt = doc.startViewTransition(() => swap(dir));
  vt.finished.finally(() => {
    clearNames();
    unmarkDirection(doc);
  });
}

/**
 * Start the zoom at the moment of the click, before the router moves.
 *
 * Why not wait for `transition()`: the router scrolls to the top as soon as it
 * navigates, and the next view arrives a network round trip later, so by then
 * the card that was clicked has scrolled away and the zoom would start from
 * the wrong place. Starting the View Transition here captures the page as the
 * reader saw it; the navigation then happens inside the transition, and
 * `transition()` finishes it when the new view is drawn.
 *
 * Only links marked `.guide-zoom` take part; everything else is the router's.
 * Modified clicks, other buttons and new-tab links are left alone.
 */
export function armZoom(body, ctx) {
  if (!body || body.guideZoomArmed) {
    if (body) body.guideZoomCtx = ctx;
    return;
  }
  body.guideZoomArmed = true;
  body.guideZoomCtx = ctx;

  body.addEventListener('click', (event) => {
    const live = body.guideZoomCtx;
    const doc = live?.documentRef ?? globalThis.document;
    if (event.defaultPrevented || pending) return;
    if (event.button !== undefined && event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (live?.reducedMotion || typeof doc?.startViewTransition !== 'function') return;

    const card = event.target?.closest?.('.guide-zoom');
    const href = card?.getAttribute?.('href');
    if (!href || !href.startsWith('/guide') || card.getAttribute('target')) return;

    const toPath = href.replace(/^\/guide\/?/, '');
    const dir = directionOf(restOf(live.route), toPath);
    event.preventDefault();

    if (dir === 'in') nameCard(card);
    if (dir === 'out') nameHead(body);
    markDirection(doc, dir);

    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    pending = { release, dir };
    const vt = doc.startViewTransition(() => {
      live.navigate(href);
      return Promise.race([ready, new Promise((r) => setTimeout(r, PENDING_MAX_MS))]);
    });
    vt.finished.finally(() => {
      pending = null;
      clearNames();
      unmarkDirection(doc);
    });
  });
}

/**
 * Draw a flow line once, the first time it is on screen. With reduced motion,
 * or without IntersectionObserver, it is simply drawn.
 */
export function drawWhenSeen(node, ctx) {
  const win = ctx?.documentRef?.defaultView ?? globalThis.window;
  if (ctx?.reducedMotion || typeof win?.IntersectionObserver !== 'function') {
    node.classList.add('guide-flow--drawn');
    return;
  }
  node.classList.add('guide-flow--waiting');
  const seen = new win.IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      node.classList.add('guide-flow--drawn');
      node.classList.remove('guide-flow--waiting');
      seen.disconnect();
    },
    { threshold: 0.4 }
  );
  seen.observe(node);
}

/** Test seam. */
export function resetMotion() {
  pending = null;
  named = [];
}
