import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { before, after, describe, test } from 'node:test';
import Database from 'better-sqlite3';
import { migrate } from '../src/db/migrate.js';
import { buildServer } from '../src/server.js';

/**
 * The guide's path boundary: every way of asking for something that is not a
 * page gets the same 404, and the files route serves raster images from
 * `_files/` and nothing else. Fixtures are fictional and built in a temp dir.
 */

const NOT_FOUND_BODY = JSON.stringify({ error: 'NOT_FOUND' });
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
}

let app;
let db;
let dir;
let outside;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'haven-guide-'));
  outside = mkdtempSync(join(tmpdir(), 'haven-outside-'));
  writeTree(outside, { 'Secret.md': 'outside the guide\n', 'leak.png': PNG });
  writeTree(dir, {
    'Start here.md': 'root\n',
    'House/Bills/Water.md': 'water\n',
    '_checks.yaml': 'a-check: { kind: http, url: http://check.example.invalid/ }\n',
    '_drafts/Hidden.md': 'hidden\n',
    '.obsidian/app.json': '{}\n',
    '.env': 'EXAMPLE=1\n',
    'notes.yaml': 'a: 1\n',
    'data.json': '{}\n',
    'secrets.env': 'EXAMPLE=1\n',
    '_files/photo one.png': PNG,
    '_files/pic.jpg': PNG,
    '_files/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
    '_files/notes.md': 'not an image\n',
    '_files/sub/inner.png': PNG,
    '_files/big.png': Buffer.alloc(5 * 1024 * 1024 + 1),
  });

  db = new Database(':memory:');
  migrate(db);
  app = await buildServer({
    logger: false,
    db,
    seedPath: join(tmpdir(), 'haven-no-such-seed.json'),
    webDir: join(tmpdir(), 'haven-web-does-not-exist'),
    guide: {
      dir,
      transport: async () => {
        throw new Error('no network in tests');
      },
      haConnector: { fetchStates: async () => ({ status: 'not_configured' }) },
    },
  });
});

after(async () => {
  await app.close();
  db.close();
});

const raw = (url, method = 'GET') => app.inject({ method, url });

describe('page path traversal corpus', () => {
  test('a real page answers, including with an encoded slash', async () => {
    assert.equal((await raw('/api/guide/page?path=house/bills/water')).statusCode, 200);
    assert.equal((await raw('/api/guide/page?path=house%2Fbills%2Fwater')).statusCode, 200);
  });

  // Raw query strings, exactly as a client could send them.
  const corpus = [
    'nope',
    'house/bills/nope',
    'house/bills/water/extra',
    '..',
    '../..',
    '..%2F..%2Fetc',
    '%2e%2e',
    '%2E%2E%2Fsecret',
    '%252e%252e',
    'house%252Fbills',
    'house/../house',
    'house/./bills',
    './house',
    'house//bills',
    'house/',
    '/house',
    '%2Fhouse',
    '/etc/passwd',
    'C:%5CWindows',
    'house%5Cbills',
    'House',
    'house/Bills',
    'HOUSE',
    'house%00',
    '%00',
    '_checks',
    '_checks.yaml',
    '_files',
    '_files/pic.jpg',
    '_drafts/hidden',
    '.obsidian',
    '.env',
    'notes.yaml',
    'notes',
    'data.json',
    'data',
    'secrets.env',
    'house/bills/water.md',
    'start-here',
    'a/b/c/d/e/f/g',
    'x'.repeat(65),
    'path&path=house',
  ];

  for (const query of corpus) {
    test(`?path=${query.slice(0, 40)} → the same 404`, async () => {
      const res = await raw(`/api/guide/page?path=${query}`);
      assert.equal(res.statusCode, 404);
      assert.equal(res.body, NOT_FOUND_BODY);
    });
  }

  test('a repeated path parameter is refused', async () => {
    const res = await raw('/api/guide/page?path=house&path=house');
    assert.equal(res.statusCode, 404);
    assert.equal(res.body, NOT_FOUND_BODY);
  });
});

describe('symlinks out of the content folder', () => {
  test('are neither listed nor served', async (t) => {
    try {
      symlinkSync(join(outside, 'Secret.md'), join(dir, 'Escape.md'), 'file');
    } catch {
      t.skip('this system cannot create file symlinks without privilege (Windows)');
      return;
    }
    symlinkSync(outside, join(dir, 'Elsewhere'), 'junction');
    symlinkSync(join(outside, 'leak.png'), join(dir, '_files', 'leak.png'), 'file');

    const fresh = await buildServer({
      logger: false,
      db,
      seedPath: join(tmpdir(), 'haven-no-such-seed.json'),
      webDir: join(tmpdir(), 'haven-web-does-not-exist'),
      guide: { dir, transport: async () => ({ status: 200 }) },
    });
    t.after(() => fresh.close());

    const index = await fresh.inject({ method: 'GET', url: '/api/guide' });
    assert.ok(!index.body.includes('escape') && !index.body.includes('elsewhere'));
    for (const url of [
      '/api/guide/page?path=escape',
      '/api/guide/page?path=elsewhere',
      '/api/guide/page?path=elsewhere/secret',
      '/api/guide/files/leak.png',
    ]) {
      assert.equal((await fresh.inject({ method: 'GET', url })).statusCode, 404, url);
    }
  });

  test('a directory junction out of the folder is not followed', async (t) => {
    const local = mkdtempSync(join(tmpdir(), 'haven-guide-'));
    writeTree(local, { 'Start here.md': 'root\n' });
    try {
      symlinkSync(outside, join(local, 'Elsewhere'), 'junction');
    } catch {
      t.skip('this system cannot create a directory link');
      return;
    }
    const fresh = await buildServer({
      logger: false,
      db,
      seedPath: join(tmpdir(), 'haven-no-such-seed.json'),
      webDir: join(tmpdir(), 'haven-web-does-not-exist'),
      guide: { dir: local, transport: async () => ({ status: 200 }) },
    });
    t.after(() => fresh.close());

    const index = await fresh.inject({ method: 'GET', url: '/api/guide' });
    assert.deepEqual(index.json().root.children, []);
    const page = await fresh.inject({
      method: 'GET',
      url: '/api/guide/page?path=elsewhere/secret',
    });
    assert.equal(page.statusCode, 404);
  });
});

describe('the files route', () => {
  test('serves an allowlisted image with safe headers', async () => {
    const res = await raw('/api/guide/files/photo%20one.png');
    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['content-type'], 'image/png');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['cache-control'], 'private, max-age=3600');
    assert.deepEqual(res.rawPayload, PNG);

    assert.equal((await raw('/api/guide/files/pic.jpg')).headers['content-type'], 'image/jpeg');
  });

  for (const name of [
    'logo.svg',
    'notes.md',
    'nope.png',
    'big.png',
    'PHOTO%20ONE.png',
    'sub%2Finner.png',
    '..%2F_checks.yaml',
    '..%2FStart%20here.md',
    '%2e%2e%2f%2e%2e%2fsecret.png',
    '.hidden.png',
    'photo%20one.png%00',
    'photo%20one.png.svg',
    '_checks.yaml',
  ]) {
    test(`/files/${name} → 404`, async () => {
      const res = await raw(`/api/guide/files/${name}`);
      assert.equal(res.statusCode, 404);
      assert.notEqual(res.headers['content-type'], 'image/svg+xml');
    });
  }

  test('a subfolder path is not a file name', async () => {
    assert.equal((await raw('/api/guide/files/sub/inner.png')).statusCode, 404);
  });
});

describe('only GET', () => {
  test('a POST to a guide route is not served', async () => {
    for (const url of ['/api/guide', '/api/guide/page?path=house', '/api/guide/live']) {
      assert.equal((await raw(url, 'POST')).statusCode, 404, url);
    }
  });
});
