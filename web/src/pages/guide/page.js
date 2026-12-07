/**
 * The Haven guide, as a page.
 *
 * This file is the engine's front door and is deliberately small: it is
 * imported by the shell at boot, so everything heavy — the parser, the model,
 * the views — is loaded with `import()` the first time someone opens the guide.
 * A dashboard that never visits the guide never downloads any of it.
 *
 * ## Where things happen
 *
 * - `load(ctx)` asks the server for what the route needs (`api.js`, the only
 *   module here that calls `fetch`) and returns plain data.
 * - `render(body, ctx)` is called twice by the router: once at once with no
 *   data (a loading line), once with the result. It draws through the views.
 * - `update(body, ctx)` is called instead of a full re-render when only the
 *   sub-path changed (`/guide/house` → `/guide/house/bills`). It fetches, then
 *   swaps the view inside `transition(from, to, apply)` when the views supply
 *   one, so a design can animate between levels with the old DOM still there.
 *
 * ## The seam for the designed views
 *
 * `loadViews` below is the one line that says which views are drawn. The plain
 * set ships first; the designed set replaces it by changing that import. The
 * contract the views meet is written at the top of `views/plain.js`.
 */

import { el } from '../page-dom.js';

export const GUIDE_PAGE_ID = 'guide';

/** The index is re-read when it is older than this, so a publish shows up. */
const INDEX_MAX_AGE_MS = 5 * 60_000;

/** How often the live states are re-read while the guide is open. */
const LIVE_INTERVAL_MS = 60_000;

/** The one place the view set is chosen. `views/plain.js` stays as the fallback. */
const loadViews = () => import('./views/designed.js');

/** Kept for the life of the tab: the tree, and the last live states. */
const state = { index: null, indexAt: 0, live: null };

let mods = null;
/** The view on screen, so a live poll can refresh it. */
let current = null;
/** Bumped by every `update`, so a slow answer cannot overwrite a newer one. */
let updateToken = 0;

async function modules() {
  if (!mods) {
    const [{ createGuideApi }, { createGuideModel }, views] = await Promise.all([
      import('./api.js'),
      import('./guide-model.js'),
      loadViews(),
    ]);
    mods = {
      api: createGuideApi(),
      createGuideModel,
      views: views.views,
      transition: views.transition ?? null,
      onLive: views.onLive ?? null,
    };
  }
  return mods;
}

/** The most emergency pages whose first steps one page will fetch. */
const EMERGENCY_BODIES_MAX = 30;

/**
 * The text of each emergency page, by path, for the emergency view to show the
 * first steps inline. A page that fails to load is simply left out: the page
 * still lists it, with its link.
 */
async function emergencyBodies(m, index) {
  const wanted = m
    .createGuideModel({ index })
    .emergencyNodes()
    .filter((node) => !node.steps?.length)
    .slice(0, EMERGENCY_BODIES_MAX);
  const pages = await Promise.all(wanted.map((node) => m.api.page(node.path).catch(() => null)));
  const bodies = {};
  wanted.forEach((node, i) => {
    if (typeof pages[i]?.body === 'string') bodies[node.path] = pages[i].body;
  });
  return bodies;
}

/** Everything a route needs, as plain data: `{ view, index, page }`. */
async function resolve(route) {
  const m = await modules();

  const stale = !state.index || Date.now() - state.indexAt > INDEX_MAX_AGE_MS;
  const index = stale ? await m.api.index() : state.index;
  if (stale) {
    state.index = index;
    state.indexAt = Date.now();
  }
  // The live marks are decoration: the page draws without them and they fill
  // in through `onLive` when they land, so a cold server never holds the first
  // paint (it can spend several seconds probing).
  void refreshLive();

  if (index?.configured === false) return { view: 'notConfigured', index, page: null };

  const rest = route.rest ?? [];
  const first = rest[0] ?? '';
  if (first === 'emergency') {
    return { view: first, index, page: null, bodies: await emergencyBodies(m, index) };
  }
  if (first === 'map' || first === 'gaps') {
    return { view: first, index, page: null };
  }
  if (rest.length === 0) return { view: 'landing', index, page: null };

  const page = await m.api.page(rest.join('/'));
  return page ? { view: 'node', index, page } : { view: 'missing', index, page: null };
}

const TITLES = {
  map: "How it's built",
  emergency: 'Something wrong right now?',
  gaps: 'Still to fill in',
  missing: 'Not found',
  notConfigured: 'Haven guide',
};

function titleFor(data) {
  if (data.view === 'node') return data.page.node.title;
  if (data.view === 'landing') return data.index.root?.title ?? 'Haven guide';
  return TITLES[data.view];
}

function show(body, ctx, data) {
  const model = mods.createGuideModel({
    index: data.index,
    page: data.page,
    bodies: data.bodies,
    live: state.live,
  });
  current = { body, ctx, data, model };
  mods.views[data.view](body, model, ctx);
  ctx.setTitle(titleFor(data));
}

function drawNotice(body, ctx, text, { retry = false } = {}) {
  const doc = ctx.documentRef;
  body.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--notice',
        attrs: { role: retry ? 'alert' : 'status' },
        children: [
          el('p', { text }, doc),
          retry ? el('a', { text: 'Try again', attrs: { href: ctx.route.path } }, doc) : null,
        ],
      },
      doc
    )
  );
}

/** A comparable summary of live data without its timestamps. */
function liveSignature(live) {
  const states = (group) =>
    Object.entries(group ?? {})
      .map(([key, entry]) => `${key}=${entry?.state}:${entry?.value ?? ''}`)
      .sort()
      .join(',');
  return `${states(live?.checks)}|${states(live?.links)}`;
}

/** One read at a time: a route change while a probe is out reuses it. */
let liveRead = null;

/**
 * Re-read the live states; when one changed, patch what is on screen. Also the
 * first read after a route resolves, which has nothing on screen to patch yet.
 */
async function refreshLive() {
  if (!mods) return;
  liveRead ??= mods.api.live().finally(() => {
    liveRead = null;
  });
  const live = await liveRead;
  if (!live || liveSignature(live) === liveSignature(state.live)) return;

  state.live = live;
  if (!current) return;
  const { body, ctx, data } = current;
  const model = mods.createGuideModel({
    index: data.index,
    page: data.page,
    bodies: data.bodies,
    live,
  });
  current = { body, ctx, data, model };
  if (mods.onLive) mods.onLive(body, model, ctx);
  else mods.views[data.view](body, model, ctx);
}

/** Test seam: forget the cached tree, live states and loaded modules. */
export function resetGuideState() {
  state.index = null;
  state.indexAt = 0;
  state.live = null;
  current = null;
  liveRead = null;
  updateToken = 0;
  mods = null;
}

export const guidePage = {
  id: GUIDE_PAGE_ID,
  title: 'Haven guide',
  summary: 'How the house, the money, the smart home and the machines run.',
  keywords: ['guide', 'help', 'docs', 'handbook', 'handover'],
  path: 'guide',
  header: false,
  layout: 'full',

  load: (ctx) => resolve(ctx.route),

  render(body, ctx) {
    // Live states are refreshed on the dashboard's own schedule, and only while
    // the guide is the page being shown.
    ctx.poll({ key: 'guide-live', intervalMs: LIVE_INTERVAL_MS, run: refreshLive });

    if (ctx.error) {
      drawNotice(body, ctx, 'The guide could not be loaded just now.', { retry: true });
      return;
    }
    if (!ctx.data) {
      drawNotice(body, ctx, 'Loading the guide…');
      return;
    }
    show(body, ctx, ctx.data);
    ctx.focusRoute?.();
    // Back and Forward: the page is drawn, so the reader can be put back.
    ctx.restoreScroll?.();
  },

  update(body, ctx) {
    const token = (updateToken += 1);
    resolve(ctx.route).then(
      (data) => {
        if (token !== updateToken) return;
        const apply = () => {
          show(body, ctx, data);
          ctx.focusRoute?.();
        };
        // The transition decides for itself what reduced motion means (an
        // instant swap that still resets the scroll), so it is always asked.
        // It also gets the context and the body, to find what to morph.
        if (mods.transition) {
          mods.transition(
            { view: current?.data.view ?? null, route: current?.ctx.route ?? null },
            { view: data.view, route: ctx.route },
            apply,
            Object.assign(Object.create(ctx), { body })
          );
        } else {
          apply();
        }
      },
      () => {
        if (token === updateToken) {
          drawNotice(body, ctx, 'The guide could not be loaded just now.', { retry: true });
        }
      }
    );
  },
};

export default guidePage;
