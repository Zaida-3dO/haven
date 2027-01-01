/**
 * The artifacts on disk.
 *
 * An artifact is a folder that holds an `artifact.json`. Everything else under
 * the root is just files: drafts, sources and scratch output can sit beside the
 * artifacts without ever being listed or served. Adding one is adding a folder,
 * so there is no central registry for two writers to fight over.
 *
 * The folder is scanned on demand and the result kept for a few seconds, so a
 * newly added artifact shows up without a restart. The one thing written back
 * is an artifact's list of categories, into its own manifest.
 *
 * See docs/ARTIFACTS.md for the manifest format.
 */

import { randomUUID } from 'node:crypto';
import {
  chmod,
  chown,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';

export const MANIFEST = 'artifact.json';

/** How long a scan is reused. Short: it only absorbs one page load's requests. */
export const SCAN_TTL_MS = 10_000;

export const MAX_CATEGORIES = 30;
export const MAX_CATEGORY_LENGTH = 40;

const MAX_DEPTH = 6;
const MAX_MANIFEST_BYTES = 256 * 1024;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const KINDS = Object.freeze({
  image: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg'],
  video: ['.mp4', '.webm', '.mov', '.m4v'],
  audio: ['.mp3', '.wav', '.ogg', '.m4a'],
  page: ['.html', '.htm'],
  pdf: ['.pdf'],
});

export function kindOf(path) {
  const ext = extname(path).toLowerCase();
  return Object.keys(KINDS).find((kind) => KINDS[kind].includes(ext)) ?? 'file';
}

/**
 * A relative path from a URL or a manifest, as segments — or null.
 *
 * Refused: anything that could step outside its folder, and any segment that
 * starts with `.` or `_`. The underscore is how an artifact keeps material for
 * later editing (`_source/`) without publishing it.
 */
export function safeSegments(relative) {
  if (typeof relative !== 'string' || relative === '') return null;
  if (relative.includes('\\') || relative.includes('\0') || relative.includes(':')) return null;
  const segments = relative.split('/');
  const bad = (s) => s === '' || s.startsWith('.') || s.startsWith('_');
  return segments.some(bad) ? null : segments;
}

/**
 * The real path of a file inside an artifact folder, or null. Symlinks are
 * followed and must still land inside the folder.
 */
export async function resolveInside(folder, relative) {
  const segments = safeSegments(relative);
  if (!segments) return null;
  try {
    const base = await realpath(folder);
    const file = await realpath(join(base, ...segments));
    if (!file.startsWith(base + sep)) return null;
    return (await stat(file)).isFile() ? { base, file } : null;
  } catch {
    return null;
  }
}

const text = (value) => (typeof value === 'string' ? value.trim() : '');

/** Category names, tidied, each once whatever its capitals. */
export function cleanCategories(list) {
  const seen = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    const name = text(entry).replace(/\s+/g, ' ').slice(0, MAX_CATEGORY_LENGTH);
    if (name && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()].slice(0, MAX_CATEGORIES);
}

/**
 * The categories a manifest asks for, or null when it says nothing. `section`
 * and `tags` are how older manifests said it.
 */
export function categoriesOf(manifest) {
  const { categories, section, tags } = manifest ?? {};
  if (Array.isArray(categories)) return cleanCategories(categories);
  const older = [section, ...(Array.isArray(tags) ? tags : [])].filter(Boolean);
  return older.length ? cleanCategories(older) : null;
}

const readManifest = async (path) =>
  JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));

async function fileSize(folder, relative) {
  const found = await resolveInside(folder, relative);
  return found ? (await stat(found.file)).size : null;
}

/** One manifest, validated. Returns `{ artifact }` or `{ problem }`. */
async function readArtifact(folder, relativeFolder) {
  const path = join(folder, MANIFEST);
  let manifest;
  try {
    if ((await stat(path)).size > MAX_MANIFEST_BYTES) return { problem: 'manifest is too large' };
    manifest = await readManifest(path);
  } catch {
    return { problem: 'manifest is not readable JSON' };
  }

  if (!ID.test(text(manifest?.id))) return { problem: 'id must be a UUID' };
  const title = text(manifest.title);
  if (!title) return { problem: 'title is missing' };

  const files = [];
  for (const entry of Array.isArray(manifest.files) ? manifest.files : []) {
    const relative = text(typeof entry === 'string' ? entry : entry?.path);
    const size = await fileSize(folder, relative);
    if (size === null) continue;
    const label = text(entry?.label) || relative.slice(relative.lastIndexOf('/') + 1);
    let preview = text(entry?.preview);
    if (!preview || (await fileSize(folder, preview)) === null) preview = null;
    files.push({ path: relative, label, kind: kindOf(relative), size, preview });
  }
  if (files.length === 0) return { problem: 'none of the listed files exist' };

  let thumbnail = text(manifest.thumbnail);
  if (!thumbnail || (await fileSize(folder, thumbnail)) === null) thumbnail = null;

  let created = Date.parse(text(manifest.created));
  if (Number.isNaN(created)) created = (await stat(path)).mtimeMs;

  // An artefact can say which one it is an alternative version of. It then stays
  // off the all-artefacts listing and only shows at the bottom of that one.
  const altOf = ID.test(text(manifest.altOf)) ? text(manifest.altOf).toLowerCase() : null;

  return {
    artifact: {
      id: manifest.id.toLowerCase(),
      title,
      description: text(manifest.description),
      categories: categoriesOf(manifest) ?? [],
      altOf,
      created: new Date(created).toISOString(),
      folder: relativeFolder,
      kind: files[0].kind,
      size: files.reduce((total, file) => total + file.size, 0),
      thumbnail,
      files,
      dir: folder,
    },
  };
}

async function scan(root, logger) {
  const byId = new Map();

  async function walk(folder, segments) {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch (error) {
      logger?.warn?.({ err: error, folder }, 'could not read an artifacts folder');
      return;
    }

    if (entries.some((e) => e.name === MANIFEST && !e.isDirectory())) {
      const relative = segments.join('/');
      const { artifact, problem } = await readArtifact(folder, relative);
      if (problem) logger?.warn?.({ folder: relative, problem }, 'artifact skipped');
      else if (byId.has(artifact.id)) {
        logger?.warn?.({ folder: relative }, 'artifact skipped: its id is already used');
      } else byId.set(artifact.id, artifact);
      // What is below an artifact belongs to it.
      return;
    }

    if (segments.length >= MAX_DEPTH) return;
    const folders = entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('_'))
      .map((e) => e.name)
      .sort();
    for (const name of folders) await walk(join(folder, name), [...segments, name]);
  }

  await walk(root, []);
  return byId;
}

/**
 * Replace one manifest without ever leaving half of it on disk. The folder is
 * also reached over a file share, so the new file keeps the old one's owner and
 * permissions where the system allows.
 */
async function rewriteManifest(folder, change) {
  const path = join(folder, MANIFEST);
  const next = change(await readManifest(path));
  const before = await stat(path);
  const draft = join(folder, `.${MANIFEST}.${randomUUID()}`);
  try {
    await writeFile(draft, `${JSON.stringify(next, null, 2)}\n`);
    // Only root may give a file away. Failing that, at least keep its group, so
    // whoever wrote it can still read and change it.
    await chown(draft, before.uid, before.gid)
      .catch(() => chown(draft, -1, before.gid))
      .catch(() => {});
    await chmod(draft, before.mode & 0o777);
    await rename(draft, path);
  } finally {
    await rm(draft, { force: true });
  }
}

/**
 * @param {object} opts
 * @param {string} [opts.dir] the artifacts root
 * @param {() => number} [opts.now]
 * @param {number} [opts.ttlMs]
 * @param {object} [opts.logger]
 */
export function createArtifactStore({ dir, now = Date.now, ttlMs = SCAN_TTL_MS, logger } = {}) {
  let pending = null;
  let scannedAt = -Infinity;

  /** Every artifact by id, or null when there is no artifacts folder. */
  async function all() {
    if (!dir) return null;
    const root = resolve(dir);
    try {
      if (!(await stat(root)).isDirectory()) return null;
    } catch {
      return null;
    }
    if (!pending || now() - scannedAt >= ttlMs) {
      scannedAt = now();
      pending = scan(root, logger);
    }
    return pending;
  }

  const get = async (id) => (await all())?.get(String(id).toLowerCase()) ?? null;

  async function save(id, categories) {
    const artifact = await get(id);
    if (!artifact) return null;
    // One spelling per category across the library.
    const known = new Map();
    for (const other of (await all()).values()) {
      if (other.id === artifact.id) continue;
      for (const name of other.categories) known.set(name.toLowerCase(), name);
    }
    const next = cleanCategories(categories).map((name) => known.get(name.toLowerCase()) ?? name);
    // The older spellings go, or they would outlive an emptied list.
    await rewriteManifest(artifact.dir, ({ section: _section, tags: _tags, ...manifest }) => ({
      ...manifest,
      categories: next,
    }));
    pending = null;
    return get(id);
  }

  // One write at a time, so two edits cannot read the same manifest.
  let writes = Promise.resolve();

  return {
    all,
    get,
    /** The artifact with its new categories, or null when there is no such one. */
    setCategories(id, categories) {
      const run = writes.then(() => save(id, categories));
      writes = run.catch(() => {});
      return run;
    },
  };
}
