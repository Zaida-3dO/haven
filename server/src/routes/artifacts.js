/**
 * Artifact endpoints — `/api/artifacts*`.
 *
 *   GET /api/artifacts               every artifact, newest first, minus the
 *                                    alternative versions (they are reached
 *                                    from the artefact they belong to)
 *   GET /api/artifacts/:id           one of them, with its alternative versions
 *                                    and, for one of those, the one it belongs to
 *   GET /api/artifacts/:id/files/*   a file from that artifact's folder
 *   PUT /api/artifacts/:id/categories  `{ categories: [...] }`, saved to its manifest
 *
 * The files route serves whatever an artifact contains, including hand- or
 * machine-written HTML, from the same host as every other `/api` route. Every
 * file but a PDF is therefore sent with a `sandbox` policy that omits
 * `allow-same-origin`: scripts run, but in an origin of their own, so they
 * cannot read or change anything on the dashboard. It covers every other type
 * rather than a list of them, because a browser runs more extensions as a
 * document than anyone remembers.
 */

import { readFile } from 'node:fs/promises';
import { extname, relative, sep } from 'node:path';
import fastifyStatic from '@fastify/static';
import {
  createArtifactStore,
  MAX_CATEGORIES,
  MAX_CATEGORY_LENGTH,
  resolveInside,
} from '../artifacts/store.js';
import { config } from '../config.js';

export const NOT_CONFIGURED_HINT = 'Set HAVEN_ARTIFACTS_DIR or create config/artifacts/';

export const SANDBOX_POLICY =
  'sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox ' +
  'allow-forms allow-modals allow-downloads';

/** The one type sent without the sandbox, which would blank the browser's viewer. */
const UNBOXED = '.pdf';

const NOT_FOUND = Object.freeze({ error: 'NOT_FOUND' });

/**
 * A sandboxed page has no origin, so merely touching `localStorage` throws and
 * takes the rest of its script with it. This stands in a memory-only store:
 * the page works, and forgets on reload.
 */
export const STORAGE_SHIM =
  "<script>for(const n of['localStorage','sessionStorage']){try{window[n].length}catch{" +
  'const m=new Map();Object.defineProperty(window,n,{configurable:true,value:{' +
  'get length(){return m.size},key:(i)=>[...m.keys()][i]??null,' +
  'getItem:(k)=>m.get(String(k))??null,setItem:(k,v)=>void m.set(String(k),String(v)),' +
  'removeItem:(k)=>void m.delete(String(k)),clear:()=>m.clear()}})}}</script>';

/**
 * The page with the shim ahead of its own scripts. It goes after the opening
 * tags, never before the doctype, which would switch the page to quirks mode.
 * Read as latin1 so every byte keeps its position whatever the encoding.
 */
export function withStorageShim(html) {
  const text = html.toString('latin1');
  const opening =
    /<head(\s[^>]*)?>/i.exec(text) ??
    /<html(\s[^>]*)?>/i.exec(text) ??
    /<!doctype[^>]*>/i.exec(text);
  const at = opening ? opening.index + opening[0].length : 0;
  return Buffer.concat([html.subarray(0, at), Buffer.from(STORAGE_SHIM), html.subarray(at)]);
}

const fileUrl = (id, path) =>
  `/api/artifacts/${id}/files/${path.split('/').map(encodeURIComponent).join('/')}`;

/** What the browser is told. The folder on disk stays on the server. */
function present({ dir: _dir, thumbnail, files, ...artifact }) {
  return {
    ...artifact,
    thumbnail: thumbnail ? fileUrl(artifact.id, thumbnail) : null,
    files: files.map((file) => ({
      ...file,
      url: fileUrl(artifact.id, file.path),
      preview: file.preview ? fileUrl(artifact.id, file.preview) : null,
    })),
  };
}

const isCategoryList = (list) =>
  Array.isArray(list) &&
  list.length <= MAX_CATEGORIES &&
  list.every(
    (name) => typeof name === 'string' && name.trim() && name.length <= MAX_CATEGORY_LENGTH
  );

/** What a write fails with when the folder is mounted or owned read-only. */
const NOT_WRITABLE = new Set(['EACCES', 'EPERM', 'EROFS']);

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {object} [opts]
 * @param {string} [opts.dir] the artifacts root; default `config.artifactsDir`
 * @param {() => number} [opts.now]
 */
export async function registerArtifactRoutes(app, opts = {}) {
  const store = createArtifactStore({
    dir: opts.dir ?? config.artifactsDir,
    now: opts.now,
    logger: app.log,
  });

  // The British spelling reaches the same page.
  for (const path of ['/artefacts', '/artefacts/*']) {
    app.get(path, (request, reply) =>
      reply.redirect(request.url.replace('artefacts', 'artifacts'), 302)
    );
  }

  app.get('/api/artifacts', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const all = await store.all();
    if (!all) return { configured: false, hint: NOT_CONFIGURED_HINT, items: [] };
    // Alternative versions are not their own entry in the library: they are
    // reached from the artefact they belong to, and listed at its bottom.
    const items = [...all.values()]
      .filter((artifact) => !artifact.altOf)
      .sort((a, b) => b.created.localeCompare(a.created) || a.title.localeCompare(b.title))
      .map(present);
    return { configured: true, items };
  });

  app.get('/api/artifacts/:id', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const artifact = await store.get(request.params.id);
    if (!artifact) return reply.code(404).send(NOT_FOUND);
    const all = (await store.all()) ?? new Map();
    const alternatives = [...all.values()]
      .filter((entry) => entry.altOf === artifact.id)
      .sort((a, b) => b.created.localeCompare(a.created) || a.title.localeCompare(b.title))
      .map(present);
    const parent = artifact.altOf ? await store.get(artifact.altOf) : null;
    return {
      ...present(artifact),
      alternatives,
      parent: parent ? { id: parent.id, title: parent.title } : null,
    };
  });

  app.put('/api/artifacts/:id/categories', async (request, reply) => {
    const list = request.body?.categories;
    if (!isCategoryList(list)) return reply.code(400).send({ error: 'INVALID_CATEGORIES' });
    try {
      const artifact = await store.setCategories(request.params.id, list);
      if (!artifact) return reply.code(404).send(NOT_FOUND);
      return present(artifact);
    } catch (error) {
      if (!NOT_WRITABLE.has(error.code)) throw error;
      request.log.warn({ err: error }, 'the artifacts folder is not writable');
      return reply.code(503).send({ error: 'READ_ONLY', message: 'The folder is read-only.' });
    }
  });

  // In its own scope so `reply.sendFile` (ranges, so a video can seek) does
  // not leak. The root is a placeholder: each call passes the artifact's own.
  await app.register(async (scope) => {
    await scope.register(fastifyStatic, { root: process.cwd(), serve: false });

    scope.get('/api/artifacts/:id/files/*', async (request, reply) => {
      const artifact = await store.get(request.params.id);
      const found = artifact && (await resolveInside(artifact.dir, request.params['*']));
      if (!found) return reply.code(404).send(NOT_FOUND);

      reply.header('x-content-type-options', 'nosniff');
      reply.header('cache-control', 'no-cache');
      // A sandboxed page has no origin of its own, so reading its own data or
      // fonts is a cross-origin request.
      reply.header('access-control-allow-origin', '*');
      const extension = extname(found.file).toLowerCase();
      if (extension !== UNBOXED) reply.header('content-security-policy', SANDBOX_POLICY);
      if (extension === '.html' || extension === '.htm') {
        const page = withStorageShim(await readFile(found.file));
        return reply.type('text/html; charset=utf-8').send(page);
      }

      const name = relative(found.base, found.file).split(sep).join('/');
      return reply.sendFile(name, found.base, { cacheControl: false });
    });
  });
}
