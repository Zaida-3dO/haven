/**
 * Guide endpoints — `/api/guide*`.
 *
 *   GET /api/guide                 the index: every node's front matter, no bodies
 *   GET /api/guide/page?path=a/b   one node, its children and its markdown body
 *   GET /api/guide/files/:name     an image from `_files/`
 *   GET /api/guide/live            check states and link states, enums only
 *
 * Content comes from a folder on the server (`HAVEN_GUIDE_DIR`), written in
 * Obsidian and published there. The browser names pages by slug paths only;
 * `guide/content.js` maps those to files from its own scan, and
 * `guide/paths.js` refuses anything that is not plainly a list of slugs. An
 * invalid path and a missing one get the same 404, so the answer says nothing
 * about what exists on disk.
 *
 * See docs/GUIDE-CONTENT.md for the contract and DESIGN §6.10 for why the live
 * checks run here rather than in the browser.
 */

import { readFile } from 'node:fs/promises';
import { config } from '../config.js';
import { createHomeAssistantConnector } from '../connectors/home-assistant.js';
import { getApp } from '../db/apps-store.js';
import { createGuideChecks } from '../guide/checks.js';
import { createGuideContent } from '../guide/content.js';
import { parseGuidePath } from '../guide/paths.js';

export const NOT_CONFIGURED_HINT = 'Set HAVEN_GUIDE_DIR or create config/guide/';

const NOT_FOUND = Object.freeze({ error: 'NOT_FOUND' });

/**
 * @param {import('fastify').FastifyInstance} app
 * @param {object} [opts]
 * @param {object} [opts.db]
 * @param {string} [opts.dir] the content folder; default `config.guideDir`
 * @param {typeof fetch} [opts.transport] network access for the live checks
 * @param {{ fetchStates: Function }} [opts.haConnector]
 * @param {() => number} [opts.now]
 * @param {object} [opts.checks] timing overrides for `createGuideChecks`
 */
export async function registerGuideRoutes(app, opts = {}) {
  const db = opts.db ?? app.db;
  const now = opts.now ?? (() => Date.now());

  const content = createGuideContent({
    dir: opts.dir ?? config.guideDir,
    now,
    logger: app.log,
  });

  const checks = createGuideChecks({
    transport: opts.transport,
    haConnector: opts.haConnector ?? createHomeAssistantConnector({ logger: app.log }),
    // The app's addresses come from the registry, read at check time so an
    // edit in the UI applies to the next check.
    appUrls: (appId) => (getApp(db, appId)?.urls ?? []).map((entry) => entry?.url),
    now,
    logger: app.log,
    ...opts.checks,
  });

  app.get('/api/guide', async () => {
    const index = await content.index();
    if (!index) return { configured: false, hint: NOT_CONFIGURED_HINT };
    return {
      configured: true,
      updatedAt: index.updatedAt,
      notices: index.notices,
      root: index.tree,
    };
  });

  app.get('/api/guide/page', async (request, reply) => {
    const segments = parseGuidePath(request.query?.path);
    if (!segments) return reply.code(404).send(NOT_FOUND);

    const page = await content.page(segments);
    if (!page) return reply.code(404).send(NOT_FOUND);

    const { index, entry, body } = page;
    const breadcrumbs = [];
    for (let i = 0; i <= segments.length; i += 1) {
      const crumb = index.byPath.get(segments.slice(0, i).join('/'));
      if (crumb) breadcrumbs.push({ path: crumb.node.path, title: crumb.node.title });
    }

    return {
      path: entry.node.path,
      node: withoutChildren(entry.node),
      children: (entry.node.children ?? []).map(withoutChildren),
      breadcrumbs,
      body,
    };
  });

  app.get('/api/guide/files/:name', async (request, reply) => {
    const file = await content.file(request.params.name);
    if (!file) return reply.code(404).send(NOT_FOUND);

    let bytes;
    try {
      bytes = await readFile(file.path);
    } catch {
      return reply.code(404).send(NOT_FOUND);
    }

    return reply
      .type(file.type)
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=3600')
      .send(bytes);
  });

  app.get('/api/guide/live', async () => {
    const index = await content.index();
    if (!index) return { checkedAt: new Date(now()).toISOString(), checks: {}, links: {} };
    return checks.live({ checks: index.checks, links: index.links });
  });
}

function withoutChildren(node) {
  const rest = { ...node };
  delete rest.children;
  return rest;
}
