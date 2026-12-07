/**
 * The guide's content: scan the folder, build the tree, keep it fresh.
 *
 * The folder (`HAVEN_GUIDE_DIR`, default `./config/guide`) is a tree of
 * Obsidian notes: folders are sections, `.md` files are items, and the folder
 * hierarchy is the URL hierarchy. The scan turns it into one index held in
 * memory: the public tree the API returns, plus a private map from guide path
 * to the real file behind it. The browser only ever names slugs; this map is
 * the only thing that turns a slug into a file.
 *
 * Freshness without a timer: on a request, if five seconds have passed since
 * the last look, a cheap `stat` walk compares every mtime and size under the
 * folder with the last one. Only a difference triggers a full rebuild. A
 * publish (which swaps the whole folder) therefore shows up on the next
 * request after it, with no restart and no watcher.
 *
 * Nothing here throws for bad content. A note that is too big, a slug that
 * collides, a key that is not allowed: each is skipped or blanked and
 * reported as a notice, and the rest of the guide still serves.
 *
 * The contract is docs/GUIDE-CONTENT.md §4.1 and §4.5.
 */

import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  countGaps,
  mapFrontMatter,
  NODE_FIELDS,
  parseYamlSafely,
  ROOT_ONLY_FIELDS,
  splitFrontMatter,
} from './front-matter.js';
import {
  FILE_NAME_RE,
  FILE_TYPES,
  isHiddenName,
  MAX_DEPTH,
  RESERVED_TOP_LEVEL,
  resolveInside,
  SLUG_RE,
  slugify,
} from './paths.js';

/** A note bigger than this is skipped: a guide page is a page, not a book. */
export const MAX_NOTE_BYTES = 256 * 1024;

/** The whole guide, every section and item. */
export const MAX_NODES = 2000;

/** One image from `_files/`. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** `_checks.yaml` is a list of ids, not a database. */
const MAX_CHECKS_BYTES = 64 * 1024;

/** How often, at most, the folder is stat-walked for changes. */
export const STAT_INTERVAL_MS = 5000;

/** Past this many notices, one more says "and more". */
const MAX_NOTICES = 200;

/** A bound on the stat walk itself, so a runaway folder cannot stall a request. */
const MAX_WALK_ENTRIES = 10000;

export const ROOT_NOTE = 'Start here.md';
export const CHECKS_FILE = '_checks.yaml';
export const FILES_DIR = '_files';

const DEFAULT_ORDER = 100;

/** Status codes an `http` check counts as up when the file does not say. */
export const DEFAULT_UP_WHEN = Object.freeze([
  [200, 399],
  [401, 401],
  [403, 403],
]);

const ENTITY_RE = /^[a-z_][a-z0-9_]*\.[a-z0-9_]+$/;

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Build the content reader.
 *
 * @param {object} opts
 * @param {string} opts.dir the content folder (resolved against the cwd)
 * @param {() => number} [opts.now] clock, for the walk interval
 * @param {object} [opts.logger]
 * @param {number} [opts.statIntervalMs]
 */
export function createGuideContent({
  dir,
  now = () => Date.now(),
  logger,
  statIntervalMs = STAT_INTERVAL_MS,
}) {
  let state = null;
  let signature = null;
  let lastWalk = -Infinity;
  let inflight = null;

  async function refresh() {
    lastWalk = now();

    let rootReal;
    try {
      rootReal = await realpath(resolve(dir));
      if (!(await stat(rootReal)).isDirectory()) throw new Error('not a directory');
    } catch {
      // Not configured is a normal state (a fresh install), not an error.
      state = null;
      signature = null;
      return null;
    }

    const walked = await walk(rootReal);
    const next = `${rootReal}\n${walked.signature}`;
    if (state && next === signature) return state;

    try {
      state = await build(rootReal, walked.newest);
      signature = next;
    } catch (error) {
      // A bug in the scanner must not take the guide down: keep serving the
      // last good index. The path is the server's own config, not content.
      logger?.warn?.({ err: error }, 'guide index rebuild failed');
    }
    return state;
  }

  /** The current index, or `null` when there is no content folder. */
  async function current() {
    if (inflight) return inflight;
    if (now() - lastWalk < statIntervalMs) return state;
    inflight = refresh().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return {
    /** The index state: `{ tree, notices, updatedAt, byPath, checks, links }`, or `null`. */
    index: current,

    /**
     * One page: the index entry for `segments` and the markdown body.
     * `null` for anything that is not a page, so the route answers one 404.
     */
    async page(segments) {
      const current_ = await current();
      if (!current_) return null;

      const entry = current_.byPath.get(segments.join('/'));
      if (!entry) return null;

      let body = '';
      if (entry.file) {
        const real = await resolveInside(current_.rootReal, entry.file);
        if (!real || !/\.md$/i.test(real)) return null;
        try {
          const info = await stat(real);
          if (!info.isFile() || info.size > MAX_NOTE_BYTES) return null;
          body = splitFrontMatter(await readFile(real, 'utf8')).body;
        } catch {
          return null;
        }
      }

      return { index: current_, entry, body };
    },

    /**
     * One image from `_files/`, by exact name. The requested name is only
     * compared with what `readdir` returned; the path that is opened is built
     * from the directory listing, never from the request.
     */
    async file(name) {
      if (typeof name !== 'string' || !FILE_NAME_RE.test(name)) return null;

      const current_ = await current();
      if (!current_) return null;

      const filesReal = await resolveInside(current_.rootReal, join(current_.rootReal, FILES_DIR));
      if (!filesReal) return null;

      let entries;
      try {
        entries = await readdir(filesReal, { withFileTypes: true });
      } catch {
        return null;
      }
      const match = entries.find((entry) => entry.name === name);
      if (!match) return null;

      const real = await resolveInside(filesReal, join(filesReal, match.name));
      if (!real) return null;

      try {
        const info = await stat(real);
        if (!info.isFile() || info.size > MAX_IMAGE_BYTES) return null;
      } catch {
        return null;
      }

      const ext = match.name.slice(match.name.lastIndexOf('.') + 1);
      return { path: real, type: FILE_TYPES[ext] };
    },
  };
}

/**
 * The change detector: every entry's path, mtime and size, as one string.
 *
 * Dot-names are skipped entirely (`.obsidian` can hold thousands of files and
 * nothing in it is content). `_files/` is stat'd but not entered: an image
 * changing does not change the index.
 */
async function walk(rootReal) {
  const parts = [];
  let newest = 0;
  let seen = 0;

  async function visit(dirAbs, rel, depth) {
    let entries;
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort(byName);

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      seen += 1;
      if (seen > MAX_WALK_ENTRIES) return;

      const abs = join(dirAbs, entry.name);
      if (entry.isSymbolicLink() && !(await resolveInside(rootReal, abs))) continue;

      let info;
      try {
        info = await stat(abs);
      } catch {
        continue;
      }

      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      parts.push(`${relPath}\t${info.mtimeMs}\t${info.size}`);
      newest = Math.max(newest, info.mtimeMs);

      if (info.isDirectory() && entry.name !== FILES_DIR && depth <= MAX_DEPTH) {
        await visit(abs, relPath, depth + 1);
      }
    }
  }

  try {
    const info = await stat(rootReal);
    parts.push(`\t${info.mtimeMs}`);
    newest = info.mtimeMs;
  } catch {
    // Vanished between the realpath and here; the next walk will notice.
  }
  await visit(rootReal, '', 1);

  return { signature: parts.join('\n'), newest };
}

/**
 * Resolve a path to what it really is. Always realpath'd, so a symlink is
 * followed only when it lands inside the content folder, and a name that
 * resolves outside it is treated as if it were not there.
 */
async function classify(rootReal, abs) {
  const real = await resolveInside(rootReal, abs);
  if (!real) return null;
  try {
    const info = await stat(real);
    if (info.isDirectory()) return { kind: 'dir', real, size: 0 };
    if (info.isFile()) return { kind: 'file', real, size: info.size };
  } catch {
    // Gone since the readdir: skip it.
  }
  return null;
}

/** Build the whole index from scratch. */
async function build(rootReal, newest) {
  const notices = [];
  const byPath = new Map();
  const links = new Map();
  const visitedDirs = new Set([rootReal]);
  let nodeCount = 0;
  let tooMany = false;

  const notice = (code, source, detail = null) => {
    if (notices.length < MAX_NOTICES) notices.push({ code, source, detail });
    else if (notices.length === MAX_NOTICES) {
      notices.push({ code: 'TOO_MANY_NOTICES', source: null, detail: null });
    }
  };

  /**
   * Read one note: front matter through the allowlist, gaps counted.
   * Returns `null` (with a notice) when the note cannot be used at all.
   */
  async function loadNote(real, size, source, isRoot) {
    if (size > MAX_NOTE_BYTES) {
      notice('TOO_LARGE', source);
      return null;
    }

    let text;
    try {
      text = await readFile(real, 'utf8');
    } catch {
      return null;
    }
    // It may have grown between the stat and the read.
    if (Buffer.byteLength(text) > MAX_NOTE_BYTES) {
      notice('TOO_LARGE', source);
      return null;
    }

    const { raw, body } = splitFrontMatter(text);
    const parsed = parseYamlSafely(raw);
    let fields = {};
    if (parsed.error) {
      notice(parsed.error, source);
    } else {
      const mapped = mapFrontMatter(parsed.data, { source, isRoot });
      fields = mapped.fields;
      for (const n of mapped.notices) notice(n.code, n.source, n.detail);
    }

    return { fields, gaps: countGaps(body), file: real, source };
  }

  function makeNode({ segments, slug, name, source, type, note, isRoot = false }) {
    const fields = note?.fields ?? {};
    const node = {
      path: segments.join('/'),
      slug,
      name,
      source,
      type,
    };
    for (const [key, empty] of NODE_FIELDS) {
      const value = fields[key];
      node[key] =
        value === undefined || value === null ? (Array.isArray(empty) ? [] : null) : value;
    }
    node.title = node.title ?? name;
    node.gaps = note?.gaps ?? 0;
    if (isRoot) {
      for (const [key] of ROOT_ONLY_FIELDS) node[key] = fields[key] ?? [];
    }
    if (type === 'section') node.children = [];
    return node;
  }

  function register(node, file) {
    byPath.set(node.path, { node, file: file ?? null });
    if (node.link) links.set(node.path, node.link);
  }

  /** Fill `node.children` from the folder at `dirReal`. */
  async function fillChildren(node, dirReal, segments, relDir, ownPage) {
    let dirents;
    try {
      dirents = await readdir(dirReal, { withFileTypes: true });
    } catch {
      return;
    }
    dirents.sort(byName);

    const taken = new Set();
    let reportedDepth = false;

    for (const dirent of dirents) {
      if (isHiddenName(dirent.name) || dirent.name === ownPage) continue;

      const relPath = relDir ? `${relDir}/${dirent.name}` : dirent.name;
      const entry = await classify(rootReal, join(dirReal, dirent.name));
      if (!entry) continue;

      const isMarkdown = entry.kind === 'file' && /\.md$/i.test(dirent.name);
      if (entry.kind === 'file' && !isMarkdown) continue;

      if (segments.length + 1 > MAX_DEPTH) {
        if (!reportedDepth) notice('TOO_DEEP', relDir || null);
        reportedDepth = true;
        continue;
      }

      if (nodeCount >= MAX_NODES) {
        if (!tooMany) notice('TOO_MANY_NODES', null);
        tooMany = true;
        return;
      }

      let name;
      let note;
      let sourcePath;
      let pageName = null;

      if (entry.kind === 'dir') {
        if (visitedDirs.has(entry.real)) continue;
        name = dirent.name;
        pageName = `${dirent.name}.md`;
        const page = await classify(rootReal, join(entry.real, pageName));
        sourcePath = relPath;
        if (page?.kind === 'file') {
          const pageSource = `${relPath}/${pageName}`;
          note = await loadNote(page.real, page.size, pageSource, false);
          if (note) sourcePath = pageSource;
        }
      } else {
        name = dirent.name.replace(/\.md$/i, '');
        note = await loadNote(entry.real, entry.size, relPath, false);
        if (!note) continue;
        sourcePath = relPath;
      }

      const slug = note?.fields.slug ?? slugify(name);
      if (!slug || !SLUG_RE.test(slug)) {
        notice('INVALID_SLUG', relPath);
        continue;
      }
      if (segments.length === 0 && RESERVED_TOP_LEVEL.includes(slug)) {
        notice('RESERVED_SLUG', relPath, slug);
        continue;
      }
      if (taken.has(slug)) {
        notice('SLUG_COLLISION', relPath, slug);
        continue;
      }
      taken.add(slug);
      nodeCount += 1;

      const childSegments = [...segments, slug];
      const child = makeNode({
        segments: childSegments,
        slug,
        name,
        source: sourcePath,
        type: entry.kind === 'dir' ? 'section' : 'item',
        note,
      });
      register(child, note?.file);
      node.children.push(child);

      if (entry.kind === 'dir') {
        visitedDirs.add(entry.real);
        await fillChildren(child, entry.real, childSegments, relPath, pageName);
      }
    }

    node.children.sort(bySiblingOrder);
  }

  // The root: `Start here.md` is its page and the only note allowed the
  // landing-only keys (glossary, map nodes).
  let rootNote = null;
  const rootPage = await classify(rootReal, join(rootReal, ROOT_NOTE));
  if (rootPage?.kind === 'file') {
    rootNote = await loadNote(rootPage.real, rootPage.size, ROOT_NOTE, true);
  }

  const root = makeNode({
    segments: [],
    slug: '',
    name: ROOT_NOTE.replace(/\.md$/, ''),
    source: rootNote ? ROOT_NOTE : null,
    type: 'section',
    note: rootNote,
    isRoot: true,
  });
  register(root, rootNote?.file);
  await fillChildren(root, rootReal, [], '', ROOT_NOTE);

  const checks = await loadChecks(rootReal, notice);

  return {
    rootReal,
    updatedAt: new Date(newest || Date.now()).toISOString(),
    notices,
    tree: root,
    byPath,
    checks,
    links,
  };
}

/**
 * Siblings sort by `order` (default 100), then title, then file name, so the
 * order is stable even when two notes share a title.
 */
function bySiblingOrder(a, b) {
  const oa = a.order ?? DEFAULT_ORDER;
  const ob = b.order ?? DEFAULT_ORDER;
  if (oa !== ob) return oa - ob;
  const byTitle = a.title.localeCompare(b.title, 'en', { sensitivity: 'base' });
  if (byTitle !== 0) return byTitle;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

/**
 * Read `_checks.yaml`: the server-only list of live checks.
 *
 * This file is the one place internal addresses live, so it is read here and
 * nowhere else, never listed, never served. A bad entry is skipped with a
 * notice naming its id (ids are public: the browser sees them in
 * `/api/guide/live`); nothing from inside the entry is ever repeated.
 */
async function loadChecks(rootReal, notice) {
  const checks = new Map();

  const file = await classify(rootReal, join(rootReal, CHECKS_FILE));
  if (!file || file.kind !== 'file') return checks;
  if (file.size > MAX_CHECKS_BYTES) {
    notice('TOO_LARGE', CHECKS_FILE);
    return checks;
  }

  let text;
  try {
    text = await readFile(file.real, 'utf8');
  } catch {
    return checks;
  }

  const parsed = parseYamlSafely(text);
  if (parsed.error) {
    notice(parsed.error, CHECKS_FILE);
    return checks;
  }

  for (const [id, raw] of Object.entries(parsed.data)) {
    if (!SLUG_RE.test(id)) {
      notice('CHECK_INVALID', CHECKS_FILE);
      continue;
    }
    const def = parseCheck(raw);
    if (!def) {
      notice('CHECK_INVALID', CHECKS_FILE, id);
      continue;
    }
    checks.set(id, def);
  }

  return checks;
}

function parseCheck(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

  switch (raw.kind) {
    case 'app':
      return typeof raw.app === 'string' && raw.app.trim() !== '' && raw.app.length <= 100
        ? { kind: 'app', app: raw.app.trim() }
        : null;

    case 'http': {
      const url = httpUrl(raw.url);
      if (!url) return null;
      const upWhen = raw['up-when'] === undefined ? DEFAULT_UP_WHEN : statusRanges(raw['up-when']);
      return upWhen ? { kind: 'http', url, upWhen } : null;
    }

    case 'ha':
      if (typeof raw.entity !== 'string' || !ENTITY_RE.test(raw.entity)) return null;
      if (raw['show-value'] !== undefined && typeof raw['show-value'] !== 'boolean') return null;
      return { kind: 'ha', entity: raw.entity, showValue: raw['show-value'] === true };

    default:
      return null;
  }
}

function httpUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** `[200-399, 401, 403]` → `[[200, 399], [401, 401], [403, 403]]`, or `null`. */
function statusRanges(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 20) return null;
  const out = [];
  for (const item of value) {
    let low;
    let high;
    if (typeof item === 'number') {
      low = item;
      high = item;
    } else if (typeof item === 'string') {
      const match = /^\s*(\d{3})\s*(?:-\s*(\d{3}))?\s*$/.exec(item);
      if (!match) return null;
      low = Number(match[1]);
      high = Number(match[2] ?? match[1]);
    } else {
      return null;
    }
    if (
      !Number.isInteger(low) ||
      !Number.isInteger(high) ||
      low < 100 ||
      high > 599 ||
      low > high
    ) {
      return null;
    }
    out.push([low, high]);
  }
  return out;
}
