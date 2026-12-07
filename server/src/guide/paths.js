/**
 * Guide path handling: slugs, request-path validation and containment.
 *
 * The guide is served from a folder of notes, and every request names a note
 * by a path the BROWSER chose. That makes this file the boundary between "a
 * string from the internet" and "a file on the NAS", so the rule is simple and
 * strict: user input is only ever compared against names the scanner already
 * found. It is never joined onto the filesystem. A path that passes
 * `parseGuidePath` is a list of slugs, and a slug is looked up in the scanned
 * tree; only the tree knows real file names.
 *
 * `resolveInside` is the second wall: even a path the scanner produced is
 * realpath'd and checked to sit inside the realpath of the content folder, so
 * a symlink in the content cannot point the server at `/etc` or `/data`.
 *
 * See docs/GUIDE-CONTENT.md §4.1 and docs/SECURITY.md.
 */

import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';

/** A URL segment, a check id, a map node id: one rule for all of them. */
export const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Deepest a node may sit below the root (`a/b/c/d/e/f`). */
export const MAX_DEPTH = 6;

/** Top-level slugs that are views in the client, not content. */
export const RESERVED_TOP_LEVEL = Object.freeze(['map', 'emergency', 'gaps']);

/**
 * The longest request path worth looking at: six slugs of 64 characters and
 * their separators. Anything longer cannot be valid, so it is refused before
 * it is split.
 */
const MAX_PATH_LENGTH = MAX_DEPTH * 65;

/**
 * Turn a file or folder name into a URL segment.
 *
 * NFKD then drop combining marks, so `Café` becomes `cafe` rather than
 * `caf-`. `&` reads as "and" and apostrophes vanish (`Owner's` → `owners`), so the
 * common cases come out as a person would type them. Anything else that is
 * not `[a-z0-9]` collapses to one dash.
 *
 * Longer than 64 characters is cut at 64, then trailing dashes trimmed: a long
 * note title should still get a page, and cutting is kinder than skipping.
 * Returns `''` when nothing usable is left; the caller treats that as invalid.
 */
export function slugify(name) {
  if (typeof name !== 'string') return '';
  const slug = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['‘’ʼ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return SLUG_RE.test(slug) ? slug : '';
}

/**
 * Validate a guide path from a request and split it into slugs.
 *
 * Returns the slug list (`[]` for the root) or `null` for anything that is not
 * plainly a list of valid slugs. Fastify has already decoded the query string
 * once; a `%` still present means something was encoded twice (`%252e`), and
 * is refused rather than decoded again.
 *
 * The slug rule does most of the work on its own (no dots, no slashes, no
 * uppercase, no `_` prefix), but the explicit checks stay: they say what is
 * being defended against, and they keep holding if the slug rule is ever
 * loosened.
 */
export function parseGuidePath(raw) {
  if (raw === undefined || raw === null || raw === '') return [];
  if (typeof raw !== 'string') return null;
  if (raw.length > MAX_PATH_LENGTH) return null;
  if (/[\0\\%]/.test(raw)) return null;

  const segments = raw.split('/');
  if (segments.length > MAX_DEPTH) return null;

  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return null;
    if (!SLUG_RE.test(segment)) return null;
  }

  return segments;
}

/** True for names the guide never lists or serves (`_checks.yaml`, `.obsidian`). */
export function isHiddenName(name) {
  return name.startsWith('_') || name.startsWith('.');
}

/**
 * Realpath `candidate` and return it only if it sits inside `rootReal`.
 *
 * `rootReal` must itself be a realpath. Returns `null` when the file is gone
 * or resolves outside the folder: callers turn both into the same 404.
 */
export async function resolveInside(rootReal, candidate) {
  let real;
  try {
    real = await realpath(candidate);
  } catch {
    return null;
  }
  return isInside(rootReal, real) ? real : null;
}

/** Whether `real` is `rootReal` or below it. Both must be realpaths. */
export function isInside(rootReal, real) {
  if (real === rootReal) return true;
  const rel = relative(rootReal, real);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * The image names the files route will look up.
 *
 * Raster formats only. SVG is refused for the same reason the icon upload
 * refuses it (see `routes/apps.js`): an SVG is a document that can carry
 * script, served from the origin that holds every /api route.
 */
export const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,120}\.(png|jpe?g|webp)$/;

export const FILE_TYPES = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
});
