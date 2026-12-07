/**
 * What the guide's views read: the index, the page, the live state, and the
 * questions every view asks of them. Pure — no DOM, no fetch.
 *
 * The server sends a tree (`/api/guide`), one page body (`/api/guide/page`) and
 * a flat map of live states (`/api/guide/live`). Views want answers instead:
 * "which node is this path?", "what are its ancestors?", "is this one overdue
 * for a check?", "does the live state disagree with what we expect?". They live
 * here once so the plain views and the designed ones cannot answer differently.
 */

const DEFAULT_REVIEW_MONTHS = 12;

/** Every node in the tree, depth first, root included. */
function walk(node, visit) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

function normalisePath(path) {
  return String(path ?? '')
    .split('/')
    .filter(Boolean)
    .join('/');
}

/** The number of months in a `review-every` value (`"6 months"`, `6`), or the default. */
export function reviewMonths(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  const match = /^\s*(\d{1,3})\s*months?\s*$/i.exec(typeof value === 'string' ? value : '');
  return match ? Number(match[1]) : DEFAULT_REVIEW_MONTHS;
}

/** `YYYY-MM-DD` as a UTC timestamp, or null. */
function parseDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const at = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(at) ? at : null;
}

/**
 * Is a node's information current?
 *
 * `fresh` — checked within its review period. `due` — older than that. `undated`
 * — nobody recorded when it was checked, which the guide says plainly rather
 * than assuming either way.
 *
 * @returns {'fresh'|'due'|'undated'}
 */
export function freshness(node, now = Date.now()) {
  const checked = parseDay(node?.lastChecked);
  if (checked === null) return 'undated';

  const due = new Date(checked);
  due.setUTCMonth(due.getUTCMonth() + reviewMonths(node.reviewEvery));
  return now > due.getTime() ? 'due' : 'fresh';
}

/**
 * The live state of a node's service check, if it has one.
 *
 * @returns {{ id: string, state: 'up'|'down'|'unknown', value: string|null }|null}
 */
export function liveState(node, live) {
  if (!node?.liveCheck) return null;
  const check = live?.checks?.[node.liveCheck];
  const state = check?.state === 'up' || check?.state === 'down' ? check.state : 'unknown';
  return {
    id: node.liveCheck,
    state,
    value: typeof check?.value === 'string' ? check.value : null,
  };
}

/**
 * Where reality and the guide disagree, in order of how much it matters.
 *
 * - `down` — the check answers differently from what the guide expects (by
 *   default the guide expects `up`).
 * - `link-broken` — the provider link no longer answers.
 * - `unknown` — there is a check but no answer yet.
 * - `none` — nothing to report, including nodes with no checks at all.
 *
 * @returns {'none'|'down'|'link-broken'|'unknown'}
 */
export function drift(node, live) {
  const service = liveState(node, live);
  if (service && service.state !== 'unknown') {
    const expect = node.expect ?? 'up';
    const agrees =
      expect === 'up' || expect === 'down'
        ? service.state === expect
        : service.value === null || service.value === expect;
    if (!agrees) return 'down';
  }

  if (node?.path !== undefined && live?.links?.[node.path]?.state === 'broken')
    return 'link-broken';
  if (service && service.state === 'unknown') return 'unknown';
  return 'none';
}

const HEADING_RE = /^\s{0,3}#{1,6}\s/;
const CALLOUT_RE = /^\s*>\s*\[!/;
const QUOTED_RE = /^\s*>/;
const FENCE_RE = /^\s*(```|~~~)/;
const STEPS_MAX_LINES = 40;

/**
 * The first things to do on a page, as Markdown: its text up to the first
 * heading or the first callout. A page that opens with a callout gives that
 * callout, and one that opens with a heading gives what sits under it.
 */
export function firstSteps(body) {
  const lines = String(body ?? '')
    .replace(/\r/g, '')
    .split('\n');

  let at = 0;
  while (at < lines.length && !lines[at].trim()) at += 1;
  if (HEADING_RE.test(lines[at] ?? '')) at += 1;

  const out = [];
  let fenced = false;
  let callout = false;
  for (; at < lines.length && out.length < STEPS_MAX_LINES; at += 1) {
    const line = lines[at];
    if (FENCE_RE.test(line)) fenced = !fenced;
    if (!fenced) {
      if (HEADING_RE.test(line)) break;
      if (CALLOUT_RE.test(line)) {
        if (out.some((l) => l.trim())) break;
        callout = true;
      } else if (callout && !QUOTED_RE.test(line)) {
        // A callout we opened with ends at the first line that is not quoted.
        break;
      }
    }
    out.push(line);
  }
  return out.join('\n').trim();
}

/** The text a search result shows under a title: where in the guide it sits. */
function trail(titles) {
  return titles.join(' › ');
}

/**
 * Build the model for one render.
 *
 * @param {{ index: object, page?: object|null, live?: object|null, now?: number }} input
 */
export function createGuideModel({
  index,
  page = null,
  live = null,
  bodies = null,
  now = Date.now(),
}) {
  const root = index?.root ?? null;
  const byPath = new Map();
  const byName = new Map();
  const parentOf = new Map();
  const nodes = [];

  if (root) {
    walk(root, (node) => {
      byPath.set(node.path, node);
      nodes.push(node);
      for (const child of node.children ?? []) parentOf.set(child, node);
      // First by depth wins: a name is looked up by what a person typed in a
      // wikilink, and the shallower note is the one they meant.
      const key = String(node.name ?? '').toLowerCase();
      const known = byName.get(key);
      if (key && (!known || known.path.split('/').length > node.path.split('/').length)) {
        byName.set(key, node);
      }
    });
    // The root is always findable as "Start here", whatever it is called.
    byName.set('start here', root);
  }

  const nodeByPath = (path) => byPath.get(normalisePath(path)) ?? null;

  const ancestors = (path) => {
    const chain = [];
    for (let node = nodeByPath(path); node; node = parentOf.get(node)) chain.unshift(node);
    return chain;
  };

  return {
    index,
    page,
    live,
    now,
    root,
    configured: index?.configured !== false && root !== null,

    nodeByPath,
    nodeByName: (name) =>
      byName.get(
        String(name ?? '')
          .trim()
          .toLowerCase()
      ) ?? null,

    /** Root first, ending with the node itself. */
    breadcrumbs: (path) => ancestors(path).map((node) => ({ path: node.path, title: node.title })),

    children: (path) => nodeByPath(path)?.children ?? [],
    freshness: (node, at = now) => freshness(node, at),
    drift: (node) => drift(node, live),
    liveState: (node) => liveState(node, live),
    reviewMonths,

    /** The loaded Markdown of a page, when the route asked for it (the emergency list). */
    bodyOf: (path) => (bodies && Object.hasOwn(bodies, path) ? bodies[path] : null),

    /** Every node that runs on a given map node, in tree order. */
    servicesOn: (mapNodeId) => nodes.filter((node) => node.runsOn === mapNodeId),
    emergencyNodes: () => nodes.filter((node) => node.emergency),
    gapNodes: () => nodes.filter((node) => node.gaps > 0),
    totalGaps: () => nodes.reduce((sum, node) => sum + (node.gaps ?? 0), 0),
    allNodes: () => nodes,

    /** Search entries for the global palette: one per node, never persisted. */
    searchEntries: () =>
      nodes
        .filter((node) => node !== root)
        .map((node) => ({
          id: `guide:${node.path}`,
          title: node.title,
          subtitle: trail(
            ancestors(node.path)
              .slice(1, -1)
              .map((a) => a.title)
          ),
          url: node.path ? `/guide/${node.path}` : '/guide',
          keywords: ['guide', node.provider, ...(node.keywords ?? [])].filter(Boolean),
        })),
  };
}
