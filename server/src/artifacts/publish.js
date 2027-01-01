/**
 * Writing an artifact: copy the files into a folder under the artifacts root
 * and write its manifest.
 *
 * An HTML file usually points at images beside it, or in a neighbouring
 * folder. Those are found and copied too, keeping their relative positions, so
 * the page still works from its new home. Only the page's own folder travels
 * unless a wider one is named: a page can mention any path on the machine, and
 * what is copied here is served to anyone on the network.
 *
 * Publishing to a folder that already holds an artifact updates it in place and
 * keeps its id, so a link someone saved carries on working. Its categories are
 * kept too: they are edited on the page, and a republish must not undo that.
 */

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { categoriesOf, cleanCategories, MANIFEST, kindOf, safeSegments } from './store.js';

const REFERENCE =
  /["'(]((?:\.\.?\/)*[^"'()<>\n?#]{1,240}?\.(?:png|jpe?g|gif|webp|avif|svg|mp4|webm|mov|m4v|mp3|wav|ogg|m4a|css|js|json|html?|pdf|woff2?))(?:[?#][^"'()<>\n]*)?["')]/gi;

/** How far above the first file a reference may reach. */
const MAX_CLIMB = 3;

const isFile = async (path) => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

/** The local files an HTML (or CSS) file points at. */
export async function referencesOf(path) {
  const text = (await readFile(path, 'utf8')).replaceAll('\\/', '/');
  const found = new Set();
  for (const [, raw] of text.matchAll(REFERENCE)) {
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      // Not URL-encoded after all.
    }
    // Checked after decoding, so `%2F` cannot smuggle in an absolute path.
    if (/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(name)) continue;
    const target = resolve(dirname(path), name);
    if (target !== resolve(path) && (await isFile(target))) found.add(target);
  }
  return [...found];
}

/** The named files and everything they need. */
async function closure(paths) {
  const all = new Set(paths);
  for (const path of all) {
    if (/\.(html?|css)$/i.test(path)) {
      for (const reference of await referencesOf(path)) all.add(reference);
    }
  }
  return [...all];
}

function commonFolder(paths) {
  const split = paths.map((path) => dirname(path).split(sep));
  const shared = [];
  for (let i = 0; split.every((parts) => i < parts.length); i += 1) {
    if (!split.every((parts) => parts[i] === split[0][i])) break;
    shared.push(split[0][i]);
  }
  return shared.join(sep) || sep;
}

const slashed = (path) => path.split(sep).join('/');

function isWithin(folder, path) {
  const rest = relative(folder, path);
  return rest !== '' && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

/** Refuse a page that pulls in files from outside its own folder. */
async function refuseStrays(needed, listed, reach) {
  const homes = listed.filter((path) => /\.(html?|css)$/i.test(path)).map((path) => dirname(path));
  if (reach) homes.push(resolve(reach));
  const allowed = await Promise.all(homes.map((home) => realpath(home)));
  const strays = [];
  for (const path of needed) {
    if (listed.includes(path)) continue;
    const real = await realpath(path);
    if (!allowed.some((home) => isWithin(home, real))) strays.push(path);
  }
  if (!strays.length) return;
  const more = strays.length > 5 ? ` and ${strays.length - 5} more` : '';
  throw new Error(
    `a page points outside its own folder, at ${strays.slice(0, 5).join(', ')}${more}. ` +
      'Pass --reach <folder> if those belong to it.'
  );
}

/** An artifact is a leaf: one inside another is never listed. */
async function refuseNesting(root, segments) {
  for (let i = 1; i < segments.length; i += 1) {
    const above = segments.slice(0, i);
    if (await isFile(join(root, ...above, MANIFEST))) {
      throw new Error(`"${above.join('/')}" is already an artifact: nothing inside it is listed`);
    }
  }
  const destination = join(root, ...segments);
  if (await isFile(join(destination, MANIFEST))) return;
  let entries = [];
  try {
    entries = await readdir(destination, { recursive: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const buried = entries.find((entry) => {
    const parts = entry.split(sep);
    return parts.at(-1) === MANIFEST && !parts.some((part) => /^[._]/.test(part));
  });
  if (buried) {
    throw new Error(
      `"${segments.join('/')}" holds other artifacts (${slashed(dirname(buried))}), which would disappear`
    );
  }
}

/** A small picture for the card, when ffmpeg is on the machine. */
export function makeThumbnail(source, target, run = spawnSync) {
  const kind = kindOf(source);
  if (kind !== 'image' && kind !== 'video') return false;
  const seek = kind === 'video' ? ['-ss', '2'] : [];
  const result = run(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      ...seek,
      '-i',
      source,
      '-frames:v',
      '1',
      '-vf',
      // Cropped from the top: the top of a tall infographic is its headline.
      "scale=640:-2,crop=640:'min(ih,400)':0:0",
      '-q:v',
      '4',
      target,
    ],
    { windowsHide: true }
  );
  return result.status === 0;
}

const SHOT = Object.freeze({ width: 1280, short: 800, tall: 1600 });

/**
 * A large picture of each page, for its view on the dashboard. Needs a browser
 * (Playwright, and a Chromium, Edge or Chrome it can drive); without one the
 * pages are simply published without previews.
 *
 * @param {Array<{ source: string, target: string }>} pages
 * @returns {Promise<Set<string>>} the targets that were written
 */
export async function shootPages(pages) {
  const made = new Set();
  let chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch {
    return made;
  }
  let browser = null;
  for (const channel of [undefined, 'msedge', 'chrome']) {
    browser = await chromium.launch({ channel }).catch(() => null);
    if (browser) break;
  }
  if (!browser) return made;
  try {
    for (const { source, target } of pages) {
      const page = await browser.newPage({
        viewport: { width: SHOT.width, height: SHOT.short },
      });
      try {
        await page.goto(pathToFileURL(source).href, { waitUntil: 'load', timeout: 90_000 });
        const full = await page.evaluate('document.documentElement.scrollHeight');
        const height = Math.min(SHOT.tall, Math.max(SHOT.short, full));
        await page.setViewportSize({ width: SHOT.width, height });
        await page.waitForTimeout(1500);
        await page.screenshot({ path: target, type: 'jpeg', quality: 80 });
        made.add(target);
      } catch {
        // A page that will not load has no preview; it is still published.
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
  return made;
}

async function readExisting(folder) {
  try {
    return JSON.parse(await readFile(join(folder, MANIFEST), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/**
 * @param {object} opts
 * @param {string} opts.root the artifacts root
 * @param {string} opts.folder where under the root, e.g. `Videos/launch-clip`
 * @param {string} opts.title
 * @param {Array<{ path: string, label?: string }>} opts.files
 * @param {string} [opts.description]
 * @param {string[]} [opts.categories] used when the artifact is new
 * @param {string} [opts.created] ISO date
 * @param {string} [opts.thumbnail] an image to use for the card
 * @param {string[]} [opts.sources] kept in `_source/`: never listed or served
 * @param {string} [opts.reach] a folder whose files a page may also pull in
 * @param {string} [opts.altOf] the id of the artefact this is an alternative version of
 * @param {typeof spawnSync} [opts.run]
 * @param {typeof shootPages} [opts.shoot]
 */
export async function publishArtifact(opts) {
  const { root, folder, title, files, sources = [] } = opts;
  if (!root || !folder || !title) throw new Error('root, folder and title are all needed');
  if (!files?.length) throw new Error('at least one file is needed');
  if (!safeSegments(folder)) throw new Error(`"${folder}" is not a usable folder name`);

  const listed = files.map((file) => ({ ...file, path: resolve(file.path) }));
  for (const { path } of listed) {
    if (!(await isFile(path))) throw new Error(`no such file: ${path}`);
  }

  const paths = listed.map((file) => file.path);
  const needed = await closure(paths);
  await refuseStrays(needed, paths, opts.reach);
  const base = commonFolder(needed);
  if (slashed(relative(base, dirname(listed[0].path))).split('/').length > MAX_CLIMB) {
    throw new Error(`the files reach too far apart to copy together (common folder: ${base})`);
  }

  const place = (path) => slashed(relative(base, path));
  const unservable = needed.map(place).filter((path) => !safeSegments(path));
  if (unservable.length) {
    throw new Error(`these would never be served (leading . or _): ${unservable.join(', ')}`);
  }

  await refuseNesting(resolve(root), folder.split('/'));
  const destination = join(resolve(root), ...folder.split('/'));
  const existing = await readExisting(destination);

  const copy = async (from, to) => {
    await mkdir(dirname(to), { recursive: true });
    if (resolve(from) !== resolve(to)) await copyFile(from, to);
  };
  for (const path of needed) await copy(path, join(destination, ...place(path).split('/')));
  for (const path of sources) {
    await copy(resolve(path), join(destination, '_source', basename(path)));
  }

  // The card's picture must not land on top of a published file of that name.
  const taken = new Set(needed.map((path) => place(path).toLowerCase()));
  const cardName = (extension) => {
    let name = 'thumb';
    while (taken.has(`${name}${extension}`)) name += '-card';
    return `${name}${extension}`;
  };

  // A preview for every page, taken from the copy so it shows what is served.
  const pages = listed.flatMap(({ path }, index) => {
    if (kindOf(path) !== 'page') return [];
    let name = `preview-${index + 1}.jpg`;
    while (taken.has(name)) name = `card-${name}`;
    const source = join(destination, ...place(path).split('/'));
    return [{ index, name, source, target: join(destination, name) }];
  });
  const shot = pages.length ? await (opts.shoot ?? shootPages)(pages) : new Set();
  const previews = new Map(pages.filter((p) => shot.has(p.target)).map((p) => [p.index, p.name]));
  // With no new picture (no browser here, say) a page keeps the one it had.
  const claimed = new Set(previews.values());
  const older = new Map((existing?.files ?? []).map((file) => [file?.path, file?.preview]));
  const previewOf = (index, path) => {
    if (previews.has(index)) return previews.get(index);
    const name = older.get(path);
    return name && !claimed.has(name) ? name : null;
  };

  let thumbnail = existing?.thumbnail ?? null;
  if (opts.thumbnail) {
    thumbnail = cardName(extname(opts.thumbnail).toLowerCase());
    await copy(resolve(opts.thumbnail), join(destination, thumbnail));
  } else {
    const name = cardName('.jpg');
    const source = previews.has(0) ? join(destination, previews.get(0)) : listed[0].path;
    if (makeThumbnail(source, join(destination, name), opts.run)) thumbnail = name;
  }

  const manifest = {
    id: existing?.id ?? randomUUID(),
    title,
    description: opts.description ?? existing?.description ?? '',
    categories: categoriesOf(existing) ?? cleanCategories(opts.categories),
    created: opts.created ?? existing?.created ?? new Date().toISOString().slice(0, 10),
    // Kept across a republish, or a forgotten flag would quietly unlink it.
    ...((opts.altOf ?? existing?.altOf)
      ? { altOf: String(opts.altOf ?? existing.altOf).toLowerCase() }
      : {}),
    ...(thumbnail ? { thumbnail } : {}),
    files: listed.map(({ path, label }, index) => {
      const preview = previewOf(index, place(path));
      return { path: place(path), ...(label ? { label } : {}), ...(preview ? { preview } : {}) };
    }),
  };
  await writeFile(join(destination, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);

  return { id: manifest.id, folder: destination, copied: needed.length + sources.length };
}
