import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * No markup sinks in the pages or the shell.
 *
 * `widget-definitions.test.js` already forbids `innerHTML` under
 * `web/src/widgets/**`, and its reasoning holds wider: a string that becomes
 * markup is a stored string that becomes script. Pages and the shell are where
 * the Haven guide draws content that arrived over the network, so they get the
 * same guard, with the whole family of sinks rather than just `innerHTML`.
 *
 * The directory inventory is hardcoded for the same reason it is there: a scan
 * that finds nothing passes, so a renamed folder would turn this into a test
 * that checks nothing. It fails instead.
 */

const here = dirname(fileURLToPath(import.meta.url));
const srcDir = join(here, '..', 'src');

const SCANNED = ['pages', 'shell'];

/** Folders that must exist and be non-empty, so the scan cannot pass vacuously. */
const EXPECTED_FILES = [
  'pages/page-dom.js',
  'pages/registry.js',
  'pages/library-analytics.js',
  'pages/guide/page.js',
  'pages/guide/markdown.js',
  'pages/guide/render-markdown.js',
  'pages/guide/guide-model.js',
  'pages/guide/api.js',
  'pages/guide/views/plain.js',
  'shell/router.js',
  'shell/boot.js',
  'shell/header.js',
];

const SINKS = [
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'DOMParser',
  'createContextualFragment',
  'document.write',
  'srcdoc',
];

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else if (name.endsWith('.js')) out.push(full);
  }
  return out;
}

/** Comments are documentation, and these files explain the rule they obey. */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const sources = {};
for (const dir of SCANNED) {
  for (const file of listFiles(join(srcDir, dir))) {
    sources[relative(srcDir, file).replaceAll('\\', '/')] = stripComments(
      readFileSync(file, 'utf8')
    );
  }
}

test('the scan covers the pages and the shell, not nothing', () => {
  for (const file of EXPECTED_FILES) {
    assert.ok(sources[file], `${file} must be scanned`);
  }
  assert.ok(Object.keys(sources).length >= 30, 'expected the whole pages and shell tree');
});

for (const [file, source] of Object.entries(sources)) {
  test(`${file} uses no markup sink`, () => {
    for (const sink of SINKS) {
      assert.ok(!source.includes(sink), `${file} must not use ${sink}`);
    }
  });
}

test('the guard itself catches a sink', () => {
  // The control: a scan that cannot fail proves nothing.
  const sample = stripComments('el.innerHTML = value; // fine\n/* outerHTML */');
  assert.ok(SINKS.some((sink) => sample.includes(sink)));
  assert.ok(!sample.includes('outerHTML'), 'comments must not count');
});
