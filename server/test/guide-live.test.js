import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import Database from 'better-sqlite3';
import { createApp } from '../src/db/apps-store.js';
import { migrate } from '../src/db/migrate.js';
import { createGuideChecks } from '../src/guide/checks.js';
import { buildServer } from '../src/server.js';

/**
 * `/api/guide/live`: states, never addresses.
 *
 * The transport and the Home Assistant connector are stubs, so nothing here
 * touches a network. Hosts are `.invalid`; the one IP-shaped string is built
 * from parts at runtime so the repo never holds a private address literally.
 */

const IP = [10, 20, 30, 40].join('.');
const PORT_A = String(3000 + 3);
const PORT_B = String(8000 + 443);

const CHECKS_YAML = [
  'photos: { kind: app, app: example-photos }',
  `photos-ml: { kind: http, url: "http://ml.example.invalid:${PORT_A}/ping" }`,
  'door: { kind: http, url: "https://door.example.invalid/", up-when: [200] }',
  `by-ip: { kind: http, url: "http://${IP}:${PORT_B}/" }`,
  'hallway-light: { kind: ha, entity: light.example_hallway, show-value: true }',
  'porch: { kind: ha, entity: binary_sensor.example_porch }',
  'leaky-value: { kind: ha, entity: sensor.example_address, show-value: true }',
  'gone: { kind: ha, entity: sensor.example_missing }',
].join('\n');

const LINKS = {
  'House/Water.md': 'https://water.example.invalid/account',
  'House/Power.md': 'https://power.example.invalid/',
  'House/Phone.md': 'https://phone.example.invalid/',
};

const HA_STATES = [
  { entity_id: 'light.example_hallway', state: 'on', attributes: { host: IP } },
  { entity_id: 'binary_sensor.example_porch', state: 'unavailable' },
  { entity_id: 'sensor.example_address', state: `http://${IP}:${PORT_B}` },
];

const APP_URLS = ['https://photos.local.invalid', 'https://photos.example.invalid'];

/** Every string that must never appear in a live body. */
const FORBIDDEN = [
  ...APP_URLS,
  ...Object.values(LINKS),
  'example.invalid',
  'local.invalid',
  '.invalid',
  'http',
  '://',
  IP,
  PORT_A,
  PORT_B,
  'light.example_hallway',
  'binary_sensor',
  'sensor.example',
  'example_',
  'ECONNREFUSED',
  'ENOTFOUND',
  'Error',
  'fetch failed',
  'refused',
];

function writeGuide() {
  const dir = mkdtempSync(join(tmpdir(), 'haven-guide-'));
  const files = { 'Start here.md': 'root\n', '_checks.yaml': CHECKS_YAML };
  for (const [rel, link] of Object.entries(LINKS)) files[rel] = `---\nlink: ${link}\n---\n`;
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

const response = (status, headers = {}) => ({
  status,
  ok: status < 400,
  headers: new Headers(headers),
  body: { cancel: async () => {} },
});

/** An error that carries everything a real one would: URL, IP, port. */
const upstreamError = (url) =>
  Object.assign(new Error(`fetch failed for ${url}: connect ECONNREFUSED ${IP}:${PORT_B}`), {
    cause: { code: 'ECONNREFUSED', address: IP, port: Number(PORT_B) },
  });

/** The healthy world: each host answers as the expectations below say. */
function happyTransport(calls = []) {
  return async (url, opts) => {
    calls.push({ url, method: opts.method, headers: opts.headers });
    const { hostname } = new URL(url);
    if (hostname === 'photos.local.invalid') throw upstreamError(url);
    if (hostname === 'photos.example.invalid') return response(200);
    if (hostname === 'ml.example.invalid') throw upstreamError(url);
    if (hostname === 'door.example.invalid') {
      return response(302, { location: 'https://door2.example.invalid/in' });
    }
    if (hostname === 'door2.example.invalid') return response(200);
    if (hostname === IP) return response(401);
    if (hostname === 'water.example.invalid') {
      return opts.method === 'HEAD' ? response(405) : response(206);
    }
    if (hostname === 'power.example.invalid') {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), {
        cause: { code: 'ENOTFOUND', hostname },
      });
    }
    if (hostname === 'phone.example.invalid') return response(500);
    throw new Error(`unexpected host ${hostname}`);
  };
}

async function liveServer(t, { transport, haConnector, now, checks } = {}) {
  const db = new Database(':memory:');
  migrate(db);
  createApp(db, {
    id: 'example-photos',
    name: 'Example Photos',
    category: 'media',
    urls: APP_URLS.map((url, i) => ({ title: `Open ${i}`, url })),
  });
  const app = await buildServer({
    logger: false,
    db,
    seedPath: join(tmpdir(), 'haven-no-such-seed.json'),
    webDir: join(tmpdir(), 'haven-web-does-not-exist'),
    guide: {
      dir: writeGuide(),
      transport: transport ?? happyTransport(),
      haConnector: haConnector ?? {
        fetchStates: async () => ({ status: 'ok', states: HA_STATES }),
      },
      now,
      checks,
    },
  });
  t.after(async () => {
    await app.close();
    db.close();
  });
  return app;
}

const live = async (app) => app.inject({ method: 'GET', url: '/api/guide/live' });

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * The tripwire. Fails if anything address-shaped, or any fixture address,
 * entity id or error text, is anywhere in the body; and checks the body is
 * made of nothing but the allowed shapes.
 */
function assertNothingLeaks(res) {
  assert.equal(res.statusCode, 200);
  const text = res.body;
  for (const needle of FORBIDDEN) {
    assert.ok(!text.includes(needle), `live body must not contain ${JSON.stringify(needle)}`);
  }
  assert.doesNotMatch(text, /\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/, 'no IP-shaped string');
  assert.doesNotMatch(text, /[a-z0-9-]+\.[a-z]{2,}/i, 'no host-shaped string');
  assert.doesNotMatch(text, /[a-z_]+\.[a-z0-9_]+/, 'no entity-shaped string');

  const body = res.json();
  assert.deepEqual(Object.keys(body), ['checkedAt', 'checks', 'links']);
  assert.match(body.checkedAt, ISO);
  for (const [group, states] of [
    ['checks', ['up', 'down', 'unknown']],
    ['links', ['ok', 'broken', 'unknown']],
  ]) {
    for (const entry of Object.values(body[group])) {
      const allowed = group === 'checks' ? ['state', 'value', 'checkedAt'] : ['state', 'checkedAt'];
      assert.ok(
        Object.keys(entry).every((k) => allowed.includes(k)),
        JSON.stringify(entry)
      );
      assert.ok(states.includes(entry.state));
      assert.ok(entry.checkedAt === null || ISO.test(entry.checkedAt));
      if (entry.value !== undefined) assert.ok(entry.value.length <= 40);
    }
  }
  return body;
}

describe('/api/guide/live', () => {
  test('reports a state per check and per item link', async (t) => {
    const calls = [];
    const app = await liveServer(t, { transport: happyTransport(calls) });
    const body = assertNothingLeaks(await live(app));

    const states = (group) =>
      Object.fromEntries(Object.entries(body[group]).map(([k, v]) => [k, v.state]));
    assert.deepEqual(states('checks'), {
      photos: 'up', // the first URL fails, the second answers
      'photos-ml': 'down',
      door: 'up', // followed one redirect to a 200
      'by-ip': 'up', // 401 is in the default up-when
      'hallway-light': 'up',
      porch: 'down',
      'leaky-value': 'up',
      gone: 'unknown',
    });
    assert.deepEqual(states('links'), {
      'house/phone': 'unknown',
      'house/power': 'broken',
      'house/water': 'ok',
    });

    assert.equal(body.checks['hallway-light'].value, 'on', 'opted in');
    assert.equal(body.checks.porch.value, undefined, 'not opted in');
    assert.equal(body.checks['leaky-value'].value, undefined, 'address-shaped values are dropped');

    // A link is a HEAD, retried as a one-byte GET on 405.
    const water = calls.filter((c) => c.url.startsWith(LINKS['House/Water.md']));
    assert.deepEqual(
      water.map((c) => [c.method, c.headers.range]),
      [
        ['HEAD', undefined],
        ['GET', 'bytes=0-0'],
      ]
    );
  });

  test('leaks nothing when every upstream fails', async (t) => {
    const app = await liveServer(t, {
      transport: async (url) => {
        throw upstreamError(url);
      },
      haConnector: {
        fetchStates: async () => {
          throw upstreamError(`http://ha.example.invalid:${PORT_A}/api/states`);
        },
      },
    });
    const body = assertNothingLeaks(await live(app));
    assert.equal(body.checks.photos.state, 'down');
    assert.equal(body.checks['hallway-light'].state, 'unknown');
    assert.equal(body.links['house/water'].state, 'unknown');
  });

  test('leaks nothing when Home Assistant answers with an error result', async (t) => {
    const app = await liveServer(t, {
      haConnector: {
        fetchStates: async () => ({
          status: 'error',
          error: 'UPSTREAM_UNAVAILABLE',
          message: `Home Assistant at ${IP}:${PORT_A} responded 500`,
        }),
      },
    });
    assert.equal(assertNothingLeaks(await live(app)).checks.porch.state, 'unknown');
  });

  test('leaks nothing on timeouts, and a cold call answers within the wait', async (t) => {
    const hang = (url, opts) =>
      new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(upstreamError(url)));
      });
    const app = await liveServer(t, {
      transport: hang,
      checks: { coldWaitMs: 100, probeTimeoutMs: 300 },
    });

    const started = Date.now();
    const body = assertNothingLeaks(await live(app));
    assert.ok(Date.now() - started < 290, 'did not wait for the probes');
    assert.deepEqual(body.checks['photos-ml'], { state: 'unknown', checkedAt: null });
    assert.equal(body.checks['hallway-light'].state, 'up', 'what finished is reported');

    // The slow probes finish behind the answer and are reported next time.
    await new Promise((resolve) => setTimeout(resolve, 900));
    const later = assertNothingLeaks(await live(app));
    assert.equal(later.checks['photos-ml'].state, 'down');
  });

  test('not configured answers empty, with no probe', async (t) => {
    let probes = 0;
    const db = new Database(':memory:');
    migrate(db);
    const app = await buildServer({
      logger: false,
      db,
      webDir: join(tmpdir(), 'haven-web-does-not-exist'),
      guide: {
        dir: join(tmpdir(), 'haven-guide-does-not-exist'),
        transport: async () => {
          probes += 1;
          return response(200);
        },
      },
    });
    t.after(async () => {
      await app.close();
      db.close();
    });
    const body = assertNothingLeaks(await live(app));
    assert.deepEqual(body.checks, {});
    assert.deepEqual(body.links, {});
    assert.equal(probes, 0);
  });
});

describe('caching', () => {
  test('services are reused for 60 s, links for a day, stale answers refresh behind', async (t) => {
    let clock = Date.parse('2026-12-07T10:00:00Z');
    const calls = [];
    let mlUp = false;
    const base = happyTransport(calls);
    const transport = async (url, opts) => {
      if (mlUp && new URL(url).hostname === 'ml.example.invalid') {
        calls.push({ url, method: opts.method });
        return response(200);
      }
      return base(url, opts);
    };
    let haReads = 0;
    const app = await liveServer(t, {
      transport,
      now: () => clock,
      haConnector: {
        fetchStates: async () => {
          haReads += 1;
          return { status: 'ok', states: HA_STATES };
        },
      },
    });
    const linkCalls = () => calls.filter((c) => /water|power|phone/.test(c.url)).length;

    await live(app);
    const first = calls.length;
    const firstLinks = linkCalls();
    assert.equal(haReads, 1, 'one states read shared by every ha check');

    await live(app);
    assert.equal(calls.length, first, 'answered from cache');

    // Past 60 s: the answer is the cached one, the refresh runs behind it.
    mlUp = true;
    clock += 61 * 1000;
    const stale = (await live(app)).json();
    assert.equal(stale.checks['photos-ml'].state, 'down', 'stale value served at once');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(calls.length > first, 'services were refreshed');
    assert.equal(linkCalls(), firstLinks, 'links were not');
    assert.equal(haReads, 2);
    assert.equal((await live(app)).json().checks['photos-ml'].state, 'up');

    clock += 24 * 60 * 60 * 1000;
    await live(app);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(linkCalls() > firstLinks, 'links refreshed after a day');
  });

  test('nothing runs until someone asks', async (t) => {
    let probes = 0;
    await liveServer(t, {
      transport: async () => {
        probes += 1;
        return response(200);
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(probes, 0);
  });
});

describe('the check runner', () => {
  const httpChecks = (n) =>
    new Map(
      Array.from({ length: n }, (_, i) => [
        `svc-${i}`,
        { kind: 'http', url: `http://svc-${i}.example.invalid/`, upWhen: [[200, 399]] },
      ])
    );

  test('never runs more than six probes at once', async () => {
    let active = 0;
    let peak = 0;
    const runner = createGuideChecks({
      transport: async () => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return response(200);
      },
    });

    const body = await runner.live({ checks: httpChecks(20) });
    assert.equal(peak, 6);
    assert.ok(Object.values(body.checks).every((c) => c.state === 'up'));
  });

  test('concurrent requests share one probe per check', async () => {
    let probes = 0;
    const runner = createGuideChecks({
      transport: async () => {
        probes += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return response(200);
      },
    });
    const checks = httpChecks(3);
    await Promise.all([runner.live({ checks }), runner.live({ checks }), runner.live({ checks })]);
    assert.equal(probes, 3);
  });

  test('follows at most three redirects, then judges the status it has', async () => {
    const seen = [];
    const runner = createGuideChecks({
      transport: async (url) => {
        seen.push(url);
        return response(302, { location: `${url}x` });
      },
    });
    const body = await runner.live({
      checks: new Map([
        ['loop', { kind: 'http', url: 'http://loop.example.invalid/', upWhen: [[200, 200]] }],
      ]),
    });
    assert.equal(seen.length, 4);
    assert.equal(body.checks.loop.state, 'down');
  });

  test('link statuses map to ok, broken and unknown', async () => {
    const statuses = { a: 200, b: 301, c: 401, d: 403, e: 429, f: 404, g: 410, h: 500, i: 418 };
    const runner = createGuideChecks({
      transport: async (url) => response(statuses[new URL(url).hostname.split('.')[0]]),
    });
    const links = new Map(Object.keys(statuses).map((k) => [k, `https://${k}.example.invalid/`]));
    const body = await runner.live({ links });
    assert.deepEqual(Object.fromEntries(Object.entries(body.links).map(([k, v]) => [k, v.state])), {
      a: 'ok',
      b: 'ok',
      c: 'ok',
      d: 'ok',
      e: 'ok',
      f: 'broken',
      g: 'broken',
      h: 'unknown',
      i: 'unknown',
    });
  });

  test('logs failures at debug with the check id only', async () => {
    const logged = [];
    const logger = {
      debug: (...args) => logged.push(['debug', ...args]),
      info: (...args) => logged.push(['info', ...args]),
      warn: (...args) => logged.push(['warn', ...args]),
      error: (...args) => logged.push(['error', ...args]),
    };
    const runner = createGuideChecks({
      logger,
      transport: async (url) => {
        throw upstreamError(url);
      },
    });
    await runner.live({
      checks: httpChecks(1),
      links: new Map([['house/water', LINKS['House/Water.md']]]),
    });
    assert.ok(logged.length > 0);
    assert.ok(logged.every(([level]) => level === 'debug'));
    const text = JSON.stringify(logged);
    for (const needle of ['invalid', IP, PORT_B, 'ECONNREFUSED', 'http']) {
      assert.ok(!text.includes(needle), `log must not contain ${needle}`);
    }
  });
});
