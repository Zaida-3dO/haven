#!/usr/bin/env node
/**
 * Publish an artifact. See docs/ARTIFACTS.md.
 *
 *   node scripts/publish-artifact.mjs --root <dir> --folder Videos/launch-clip \
 *     --title "Launch clip" --description "…" --tags promo,video \
 *     wide.mp4=Widescreen tall.mp4=Phone
 */

import { parseArgs } from 'node:util';
import { publishArtifact } from '../server/src/artifacts/publish.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: 'string', default: process.env.HAVEN_ARTIFACTS_DIR },
    folder: { type: 'string' },
    title: { type: 'string' },
    description: { type: 'string' },
    section: { type: 'string' },
    tags: { type: 'string' },
    created: { type: 'string' },
    thumb: { type: 'string' },
    reach: { type: 'string' },
    source: { type: 'string', multiple: true },
  },
});

/** `path` or `path=Label`. The last `=` splits, and only if what follows is a label. */
function fileArgument(argument) {
  const at = argument.lastIndexOf('=');
  if (at < 0 || /[\\/]/.test(argument.slice(at + 1))) return { path: argument };
  return { path: argument.slice(0, at), label: argument.slice(at + 1) };
}

try {
  const result = await publishArtifact({
    root: values.root,
    folder: values.folder,
    title: values.title,
    description: values.description,
    section: values.section,
    tags: values.tags
      ?.split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    created: values.created,
    thumbnail: values.thumb,
    sources: values.source,
    reach: values.reach,
    files: positionals.map(fileArgument),
  });
  console.log(`/artifacts/${result.id}  (${result.copied} files in ${result.folder})`);
} catch (error) {
  console.error(`Not published: ${error.message}`);
  process.exitCode = 1;
}
