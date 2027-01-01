/**
 * Artifacts: what gets listed, what gets served, and what never does.
 *
 * Fixtures are invented and written to a temp folder.
 */

import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import Database from 'better-sqlite3';
import { publishArtifact } from '../src/artifacts/publish.js';
import { createArtifactStore } from '../src/artifacts/store.js';
import { migrate } from '../src/db/migrate.js';
import { SANDBOX_POLICY, STORAGE_SHIM, withStorageShim } from '../src/routes/artifacts.js';
import { buildServer } from '../src/server.js';

const CARD = '11111111-1111-4111-8111-111111111111';
const PAGE = '22222222-2222-4222-8222-222222222222';

let root;
let app;
let db;

function write(path, contents) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof contents === 'string' ? contents : JSON.stringify(contents));
}

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'haven-artifacts-'));

  write('Videos/clip/artifact.json', {
    id: CARD,
    title: 'Example clip',
    description: 'Two cuts.',
    categories: ['  Product   demo ', 'product demo', 'Clips', 7],
    created: '2026-01-02',
    thumbnail: 'poster.png',
    files: [{ path: 'wide.mp4', label: 'Widescreen' }, 'tall.mp4', 'gone.mp4', '../outside.txt'],
  });
  write('Videos/clip/wide.mp4', '0123456789');
  write('Videos/clip/tall.mp4', 'abc');
  write('Videos/clip/poster.png', 'png');
  write('Videos/clip/_source/edit.html', '<p>source</p>');
  // An artifact inside an artifact is part of the outer one.
  write('Videos/clip/inner/artifact.json', { id: PAGE, title: 'Inner', files: ['x.png'] });

  write('Reports/deep/page/artifact.json', {
    id: PAGE,
    title: 'Example report',
    categories: ['Research'],
    created: '2026-03-04',
    files: ['out/report.html'],
  });
  write('Reports/deep/page/out/report.html', '<img src="../data/a.png">');
  write('Reports/deep/page/data/a.png', 'png');

  write('Broken/a/artifact.json', '{ not json');
  write('Broken/b/artifact.json', { id: 'nope', title: 'x', files: ['f.png'] });
  write('Broken/c/artifact.json', { id: CARD.replace(/1/g, '3'), title: 'no files', files: [] });
  write('Videos/notes.html', 'not an artifact');
  write('_drafts/d/artifact.json', {
    id: CARD.replace(/1/g, '4'),
    title: 'Draft',
    files: ['f.png'],
  });
  write('_drafts/d/f.png', 'png');
  write('outside.txt', 'secret');

  db = new Database(':memory:');
  migrate(db);
  app = await buildServer({ logger: false, db, artifacts: { dir: root } });
});

after(async () => {
  await app.close();
  db.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (url, headers) => app.inject({ method: 'GET', url, headers });

describe('the listing', () => {
  test('lists only well-formed artifacts, newest first, without server paths', async () => {
    const body = (await get('/api/artifacts')).json();

    assert.equal(body.configured, true);
    assert.deepEqual(
      body.items.map((i) => [i.title, i.categories, i.kind, i.folder]),
      [
        ['Example report', ['Research'], 'page', 'Reports/deep/page'],
        ['Example clip', ['Product demo', 'Clips'], 'video', 'Videos/clip'],
      ]
    );

    const clip = body.items[1];
    assert.equal(clip.size, 13);
    assert.deepEqual(
      clip.files.map((f) => [f.label, f.path]),
      [
        ['Widescreen', 'wide.mp4'],
        ['tall.mp4', 'tall.mp4'],
      ]
    );
    assert.equal(clip.thumbnail, `/api/artifacts/${CARD}/files/poster.png`);
    assert.ok(!JSON.stringify(body).includes(root.split('\\').join('\\\\')));
    assert.equal('dir' in clip, false);
  });

  test('answers one by id, and 404 for an unknown one', async () => {
    assert.equal((await get(`/api/artifacts/${PAGE}`)).json().title, 'Example report');
    assert.equal((await get('/api/artifacts/nope')).statusCode, 404);
  });

  test('the British spelling is sent to the page', async () => {
    const cases = [
      ['/artefacts', '/artifacts'],
      [`/artefacts/${PAGE}?a=1`, `/artifacts/${PAGE}?a=1`],
    ];
    for (const [from, to] of cases) {
      const res = await get(from);
      assert.equal(res.statusCode, 302, from);
      assert.equal(res.headers.location, to);
    }
  });

  test('says so when there is no artifacts folder', async (t) => {
    const bare = await buildServer({
      logger: false,
      db,
      artifacts: { dir: join(root, 'does-not-exist') },
    });
    t.after(() => bare.close());

    const body = (await bare.inject('/api/artifacts')).json();
    assert.equal(body.configured, false);
    assert.deepEqual(body.items, []);
  });
});

describe('categories', () => {
  const put = (id, payload, headers) =>
    app.inject({ method: 'PUT', url: `/api/artifacts/${id}/categories`, payload, headers });
  const manifest = () => JSON.parse(readFileSync(join(root, 'Videos/clip/artifact.json'), 'utf8'));

  test('saves the choice to the manifest, spelt the way the library spells it', async () => {
    const res = await put(CARD, { categories: ['research', ' New   one ', 'RESEARCH'] });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json().categories, ['Research', 'New one']);
    assert.deepEqual(manifest().categories, ['Research', 'New one']);
    // Nothing else in the manifest is touched, and the next listing has it.
    assert.equal(manifest().files.length, 4);
    assert.deepEqual((await get(`/api/artifacts/${CARD}`)).json().categories, [
      'Research',
      'New one',
    ]);

    assert.deepEqual((await put(CARD, { categories: [] })).json().categories, []);
  });

  test('reads the older spelling, and drops it once a choice is saved', async () => {
    const path = join(root, 'Old/one/artifact.json');
    const id = CARD.replace(/1/g, '5');
    write('Old/one/f.png', 'png');
    write('Old/one/artifact.json', {
      id,
      title: 'Older',
      section: 'Research',
      tags: ['promo'],
      files: ['f.png'],
    });
    const fresh = await buildServer({ logger: false, db, artifacts: { dir: root } });
    const url = `/api/artifacts/${id}`;

    assert.deepEqual((await fresh.inject(url)).json().categories, ['Research', 'promo']);
    await fresh.inject({ method: 'PUT', url: `${url}/categories`, payload: { categories: [] } });
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.deepEqual([saved.categories, saved.section, saved.tags], [[], undefined, undefined]);
    await fresh.close();
    rmSync(join(root, 'Old'), { recursive: true });
  });

  test('refuses what is not a short list of names, or not an artifact', async () => {
    const before = manifest();
    const bad = [
      {},
      { categories: 'Research' },
      { categories: [1] },
      { categories: [' '] },
      { categories: ['x'.repeat(41)] },
      { categories: Array.from({ length: 31 }, (_, i) => `c${i}`) },
    ];
    for (const payload of bad) {
      assert.equal((await put(CARD, payload)).statusCode, 400, JSON.stringify(payload));
    }
    assert.equal((await put('nope', { categories: [] })).statusCode, 404);
    // A page from the library cannot edit it: its requests have no origin.
    assert.equal((await put(CARD, { categories: ['x'] }, { origin: 'null' })).statusCode, 403);
    assert.deepEqual(manifest(), before);
  });

  test(
    'says so when the folder is read-only',
    { skip: process.platform === 'win32' || process.getuid?.() === 0 },
    async (t) => {
      const folder = join(root, 'Videos/clip');
      chmodSync(folder, 0o555);
      t.after(() => chmodSync(folder, 0o755));

      const res = await put(CARD, { categories: ['x'] });
      assert.equal(res.statusCode, 503);
      assert.equal(res.json().error, 'READ_ONLY');
    }
  );
});

describe('the files', () => {
  const file = (id, path) => `/api/artifacts/${id}/files/${path}`;

  test('serves ranges, so a video can seek', async () => {
    const res = await get(file(CARD, 'wide.mp4'), { range: 'bytes=2-5' });

    assert.equal(res.statusCode, 206);
    assert.equal(res.body, '2345');
    assert.equal(res.headers['content-type'], 'video/mp4');
  });

  test('sandboxes a page without giving it this origin', async () => {
    const res = await get(file(PAGE, 'out/report.html'));

    assert.equal(res.statusCode, 200);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.equal(res.headers['content-security-policy'], SANDBOX_POLICY);
    assert.ok(!SANDBOX_POLICY.includes('allow-same-origin'));
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    // Its relative images resolve inside the artifact.
    assert.equal((await get(file(PAGE, 'data/a.png'))).statusCode, 200);
    // It gets a stand-in for the storage its sandbox takes away.
    assert.equal(res.body, `${STORAGE_SHIM}<img src="../data/a.png">`);
  });

  test('boxes every type but a PDF, however a browser might read it', async () => {
    const names = ['a.xht', 'b.shtml', 'c.XML', 'd.xsl', 'e.rss', 'f.svgz', 'g.mathml', 'h'];
    for (const name of [...names, 'i.pdf']) write(`Reports/deep/page/odd/${name}`, '<p>x</p>');

    for (const name of names) {
      const res = await get(file(PAGE, `odd/${name}`));
      assert.equal(res.headers['content-security-policy'], SANDBOX_POLICY, name);
    }
    const pdf = await get(file(PAGE, 'odd/i.pdf'));
    assert.equal(pdf.headers['content-security-policy'], undefined);
  });

  test('refuses writes from a boxed-off page, and no one else', async () => {
    const cases = [
      [{ origin: 'null' }, true],
      [{ origin: 'null', 'sec-fetch-site': 'cross-site' }, true],
      [{ origin: 'null', 'sec-fetch-site': 'same-origin' }, false],
      [{}, false],
    ];
    for (const [headers, refused] of cases) {
      const res = await app.inject({ method: 'POST', url: '/api/apps/none/visit', headers });
      assert.equal(res.statusCode === 403, refused, JSON.stringify(headers));
    }
    assert.equal((await get('/api/artifacts', { origin: 'null' })).statusCode, 200);
  });

  test('puts the storage stand-in inside the page, never before its doctype', () => {
    const cases = [
      ['<!doctype html><html lang="en"><head><title>t</title>', '<head>'],
      ['<!DOCTYPE html>\n<html lang="en">\n<body>', '<html lang="en">'],
      ['<!doctype html><header>h</header>', '<!doctype html>'],
      ['<p>bare</p>', ''],
    ];
    for (const [page, after] of cases) {
      const at = after ? page.indexOf(after) + after.length : 0;
      assert.equal(
        withStorageShim(Buffer.from(page)).toString(),
        page.slice(0, at) + STORAGE_SHIM + page.slice(at),
        page
      );
    }
  });

  test('never serves sources, or anything outside the folder', async () => {
    const refused = [
      file(CARD, '_source/edit.html'),
      file(CARD, '..%2Foutside.txt'),
      file(CARD, '%2e%2e/%2e%2e/outside.txt'),
      file(CARD, 'inner%5C..%5C..%5Coutside.txt'),
      file(CARD, 'missing.png'),
      file(CARD, 'inner'),
      file('00000000-0000-4000-8000-000000000000', 'wide.mp4'),
    ];
    for (const url of refused) {
      const res = await get(url);
      assert.notEqual(res.statusCode, 200, url);
      assert.ok(!res.body.includes('secret') && !res.body.includes('source'), url);
    }
  });
});

describe('publishing', () => {
  test('copies a page with what it points at, and keeps the id next time', async () => {
    const work = mkdtempSync(join(tmpdir(), 'haven-publish-'));
    const make = (path, contents) => {
      mkdirSync(dirname(join(work, path)), { recursive: true });
      writeFileSync(join(work, path), contents);
    };
    make(
      'in/out/compare.html',
      '<img src="../results/a%20b.png"><script>x={"v":"..\\/results\\/c.mp4"}</script>' +
        '<a href="https://example.invalid/z.png">z</a><img src="gone.png">'
    );
    make('in/results/a b.png', 'a');
    make('in/results/c.mp4', 'c');
    make('in/results/unused.png', 'u');
    make('in/make.py', 'source');

    const pictured = [];
    const options = {
      root: join(work, 'library'),
      folder: 'Models/comparison',
      title: 'Example comparison',
      categories: ['Models'],
      // A stand-in for the browser that pictures each page.
      shoot: async (pages) => {
        for (const { source, target } of pages) {
          pictured.push(source);
          writeFileSync(target, 'shot');
        }
        return new Set(pages.map((page) => page.target));
      },
      files: [{ path: join(work, 'in/out/compare.html'), label: 'Side by side' }],
      sources: [join(work, 'in/make.py')],
      run: () => ({ status: 1 }),
    };
    // Its pictures are next door: nothing outside its own folder goes unasked.
    await assert.rejects(publishArtifact(options), /outside its own folder/);
    make('in/out/smuggle.html', `<img src="${encodeURIComponent(join(work, 'in/make.py'))}">`);
    make('in/out/climb.html', '<script>y="%2E%2E%2F%2E%2E%2Fsecret.json"</script>');
    make('secret.json', '{}');
    const lone = (name) => ({ ...options, files: [{ path: join(work, 'in/out', name) }] });
    await assert.rejects(publishArtifact({ ...lone('climb.html') }), /outside its own folder/);
    const clean = await publishArtifact({ ...lone('smuggle.html'), folder: 'Models/lone' });
    assert.equal(clean.copied, 2); // the page and its source, never the absolute path
    options.reach = join(work, 'in');
    const first = await publishArtifact(options);
    const store = createArtifactStore({ dir: options.root });
    await store.setCategories(first.id, ['Charts']);
    const second = await publishArtifact({ ...options, title: 'Renamed' });

    assert.equal(first.id, second.id);
    const artifact = await createArtifactStore({ dir: options.root }).get(first.id);
    assert.equal(artifact.title, 'Renamed');
    // What was chosen on the page survives a republish.
    assert.deepEqual(artifact.categories, ['Charts']);
    assert.deepEqual(
      artifact.files.map((f) => [f.path, f.label, f.preview]),
      [['out/compare.html', 'Side by side', 'preview-1.jpg']]
    );
    // Pictured from the copy, so the preview shows what is served.
    assert.equal(pictured.at(-1), join(first.folder, 'out', 'compare.html'));
    // Published again from a machine with no browser, the picture stays.
    await publishArtifact({ ...options, shoot: async () => new Set() });
    const again = await createArtifactStore({ dir: options.root }).get(first.id);
    assert.equal(again.files[0].preview, 'preview-1.jpg');
    const at = (path) => existsSync(join(first.folder, path));
    assert.deepEqual(
      ['results/a b.png', 'results/c.mp4', '_source/make.py', 'results/unused.png'].map(at),
      [true, true, true, false]
    );

    // One artifact inside another, either way round, would hide one of them.
    for (const folder of ['Models', 'Models/comparison/inner']) {
      await assert.rejects(publishArtifact({ ...options, folder }), /artifact/, folder);
    }

    // The card picture steps aside for a published file of the same name.
    make('in/pics/hero.png', 'h');
    make('in/pics/thumb.jpg', 'mine');
    const pics = await publishArtifact({
      ...options,
      folder: 'Pics/one',
      files: [{ path: join(work, 'in/pics/hero.png') }, { path: join(work, 'in/pics/thumb.jpg') }],
      sources: [],
      thumbnail: join(work, 'in/results/a b.png'),
    });
    assert.equal(readFileSync(join(pics.folder, 'thumb.jpg'), 'utf8'), 'mine');
    assert.equal(readFileSync(join(pics.folder, 'thumb.png'), 'utf8'), 'a');
    rmSync(work, { recursive: true, force: true });
  });
});

describe('alternative versions', () => {
  const PARENT = '33333333-3333-4333-8333-333333333333';
  const ALT = '44444444-4444-4444-8444-444444444444';

  test('stay off the list, and show at the bottom of the one they belong to', async () => {
    const altRoot = mkdtempSync(join(tmpdir(), 'haven-alts-'));
    const write2 = (path, contents) => {
      const full = join(altRoot, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, JSON.stringify(contents));
    };
    write2('Wrapped/main/artifact.json', { id: PARENT, title: 'Main', files: ['index.html'] });
    write2('Wrapped/main/index.html', '<p>main</p>');
    write2('Wrapped/alt/artifact.json', {
      id: ALT,
      title: 'Alt',
      altOf: PARENT,
      files: ['x.html'],
    });
    write2('Wrapped/alt/x.html', '<p>alt</p>');

    const altDb = new Database(':memory:');
    migrate(altDb);
    const altApp = await buildServer({ logger: false, db: altDb, artifacts: { dir: altRoot } });
    const get2 = (url) => altApp.inject({ method: 'GET', url });

    const list = await get2('/api/artifacts');
    assert.deepEqual(
      list.json().items.map((item) => item.id),
      [PARENT]
    );

    const parent = await get2(`/api/artifacts/${PARENT}`);
    assert.deepEqual(
      parent.json().alternatives.map((item) => item.id),
      [ALT]
    );

    const child = await get2(`/api/artifacts/${ALT}`);
    assert.equal(child.json().parent.id, PARENT);
    assert.equal(child.json().parent.title, 'Main');
    assert.deepEqual(child.json().alternatives, []);

    await altApp.close();
    altDb.close();
    rmSync(altRoot, { recursive: true, force: true });
  });

  test('publish records altOf, and a republish keeps it', async () => {
    const work = mkdtempSync(join(tmpdir(), 'haven-alt-pub-'));
    mkdirSync(join(work, 'in'), { recursive: true });
    writeFileSync(join(work, 'in/page.html'), '<p>alt</p>');
    const options = {
      root: join(work, 'library'),
      folder: 'Wrapped/alt',
      title: 'Alt',
      files: [{ path: join(work, 'in/page.html') }],
      sources: [],
      run: () => ({ status: 1 }),
    };
    const first = await publishArtifact({ ...options, altOf: ALT });
    assert.equal(JSON.parse(readFileSync(join(first.folder, 'artifact.json'), 'utf8')).altOf, ALT);
    await publishArtifact(options);
    assert.equal(JSON.parse(readFileSync(join(first.folder, 'artifact.json'), 'utf8')).altOf, ALT);
    rmSync(work, { recursive: true, force: true });
  });
});
