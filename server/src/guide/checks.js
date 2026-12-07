/**
 * The guide's live checks: is each thing running, does each link still work.
 *
 * Server-side, unlike the apps widget's status dots (`web/src/lib/
 * reachability.js`). That is not a contradiction of DESIGN §6.2: the dots ask
 * "can I reach this from where I am", which only the browser can answer; the
 * guide asks "is it running at all", for things whose addresses the browser
 * must never hold. The addresses live in `_checks.yaml` and the apps table,
 * both server-side, and the browser only ever sees a check id and a state.
 *
 * So the one rule this file exists to keep: what leaves it is an ENUM, a
 * timestamp, or an HA value the author opted into. Never a URL, host, IP,
 * port, entity id or upstream error text, on any path, including failures.
 * Errors are logged at debug with the check id only, because an error's text
 * (`connect ECONNREFUSED <ip>:<port>`) is exactly the thing being hidden.
 *
 * And the rule for the NAS's sake: nothing runs on a timer. Checks run when
 * someone asks, answer from cache when they can, refresh behind the answer
 * when the cache is old, and never run more than six at once.
 *
 * The contract is docs/GUIDE-CONTENT.md §4.4 and §4.5.
 */

export const CHECK_STATES = Object.freeze({ UP: 'up', DOWN: 'down', UNKNOWN: 'unknown' });
export const LINK_STATES = Object.freeze({ OK: 'ok', BROKEN: 'broken', UNKNOWN: 'unknown' });

const CHECK_STATE_SET = new Set(Object.values(CHECK_STATES));
const LINK_STATE_SET = new Set(Object.values(LINK_STATES));

/** Service checks are reused for a minute. */
export const SERVICE_TTL_MS = 60 * 1000;

/** A provider's website does not move often; once a day is plenty. */
export const LINK_TTL_MS = 24 * 60 * 60 * 1000;

/** The longest a cold request waits before answering with what it has. */
export const COLD_WAIT_MS = 6000;

/** Probes in flight at once, across every request. */
export const CONCURRENCY = 6;

/** One probe, one attempt. */
export const PROBE_TIMEOUT_MS = 5000;

/** Redirects an `http` check follows before judging the status it has. */
const MAX_REDIRECTS = 3;

/** An opt-in HA value is a word or a reading, not a paragraph. */
const MAX_VALUE_LENGTH = 40;

/**
 * Values that look like an address are dropped even when opted in: a sensor
 * that reports an IP or a URL would otherwise publish it.
 */
const ADDRESS_LIKE =
  /:\/\/|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\]|[a-z0-9-]\.[a-z0-9.-]+:\d|^[a-z_]+\.[a-z0-9_]+$/i;

/** Statuses a reverse proxy sends when the app behind it is not answering. */
const PROXY_DOWN = new Set([502, 503, 504]);

/**
 * Build the check runner.
 *
 * @param {object} [deps]
 * @param {typeof fetch} [deps.transport] the only way out to the network;
 *   tests pass a stub so nothing here touches a real host
 * @param {{ fetchStates: () => Promise<object> }} [deps.haConnector]
 * @param {(appId: string) => string[]} [deps.appUrls] an app's URLs, in order
 * @param {() => number} [deps.now]
 * @param {object} [deps.logger]
 */
export function createGuideChecks({
  transport = globalThis.fetch,
  haConnector = null,
  appUrls = () => [],
  now = () => Date.now(),
  logger,
  serviceTtlMs = SERVICE_TTL_MS,
  linkTtlMs = LINK_TTL_MS,
  coldWaitMs = COLD_WAIT_MS,
  concurrency = CONCURRENCY,
  probeTimeoutMs = PROBE_TIMEOUT_MS,
} = {}) {
  /** key → { result: { state, value? }, at } */
  const cache = new Map();
  /** key → promise of the probe in flight */
  const inflight = new Map();

  // ---- concurrency ---------------------------------------------------------

  let active = 0;
  const queue = [];

  function limited(run) {
    return new Promise((resolve) => {
      queue.push({ run, resolve });
      pump();
    });
  }

  function pump() {
    while (active < concurrency && queue.length > 0) {
      const { run, resolve } = queue.shift();
      active += 1;
      Promise.resolve()
        .then(run)
        .then(resolve, () => resolve(null))
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  }

  // ---- transport -----------------------------------------------------------

  async function request(url, { method = 'GET', headers } = {}) {
    const response = await transport(url, {
      method,
      headers: { 'user-agent': 'Haven guide check', ...headers },
      // Followed by hand (http checks) or not at all (links, apps): a
      // redirect is an answer in itself, and chasing one is a request the
      // author did not write down.
      redirect: 'manual',
      signal: AbortSignal.timeout(probeTimeoutMs),
    });
    discardBody(response);
    return response;
  }

  // ---- Home Assistant: one states read, shared by every ha check -----------

  let haCache = null;
  let haInflight = null;

  async function haStates() {
    if (haCache && now() - haCache.at < serviceTtlMs) return haCache.byId;
    if (!haInflight) {
      haInflight = (async () => {
        const read = await haConnector.fetchStates();
        if (read?.status !== 'ok') return null;
        const byId = new Map();
        for (const state of read.states ?? []) {
          if (typeof state?.entity_id === 'string') byId.set(state.entity_id, state.state);
        }
        haCache = { byId, at: now() };
        return byId;
      })().finally(() => {
        haInflight = null;
      });
    }
    return haInflight;
  }

  // ---- probes: each resolves to { state, value? } and never throws ---------

  async function probeHttp(id, def) {
    try {
      let target = def.url;
      for (let hop = 0; ; hop += 1) {
        const response = await request(target);
        const status = response.status;
        if (status >= 300 && status < 400 && hop < MAX_REDIRECTS) {
          const next = nextLocation(response, target);
          if (next) {
            target = next;
            continue;
          }
        }
        return { state: inRanges(status, def.upWhen) ? CHECK_STATES.UP : CHECK_STATES.DOWN };
      }
    } catch {
      logger?.debug?.({ check: id }, 'guide check: no answer');
      return { state: CHECK_STATES.DOWN };
    }
  }

  async function probeApp(id, def) {
    let urls;
    try {
      urls = (appUrls(def.app) ?? []).filter(isHttpUrl);
    } catch {
      urls = [];
    }
    if (urls.length === 0) return { state: CHECK_STATES.UNKNOWN };

    for (const url of urls) {
      try {
        const response = await request(url);
        if (!PROXY_DOWN.has(response.status)) return { state: CHECK_STATES.UP };
      } catch {
        // Try the next address: the app may answer on its LAN name only.
      }
    }
    logger?.debug?.({ check: id }, 'guide check: no address answered');
    return { state: CHECK_STATES.DOWN };
  }

  async function probeHa(id, def) {
    if (!haConnector?.fetchStates) return { state: CHECK_STATES.UNKNOWN };

    let byId;
    try {
      byId = await haStates();
    } catch {
      byId = null;
    }
    if (!byId) {
      logger?.debug?.({ check: id }, 'guide check: home assistant unavailable');
      return { state: CHECK_STATES.UNKNOWN };
    }

    const raw = byId.get(def.entity);
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value === 'unavailable') return { state: CHECK_STATES.DOWN };
    if (value === '' || value === 'unknown') return { state: CHECK_STATES.UNKNOWN };

    const result = { state: CHECK_STATES.UP };
    if (def.showValue) {
      const shown = safeValue(value);
      if (shown !== null) result.value = shown;
    }
    return result;
  }

  async function probeLink(path, url) {
    try {
      let response = await request(url, { method: 'HEAD' });
      if (response.status === 405) {
        response = await request(url, { headers: { range: 'bytes=0-0' } });
      }
      const status = response.status;
      if (status < 400 || status === 401 || status === 403 || status === 429) {
        return { state: LINK_STATES.OK };
      }
      if (status === 404 || status === 410) return { state: LINK_STATES.BROKEN };
      return { state: LINK_STATES.UNKNOWN };
    } catch (error) {
      logger?.debug?.({ link: path }, 'guide link check: no answer');
      return { state: isDnsFailure(error) ? LINK_STATES.BROKEN : LINK_STATES.UNKNOWN };
    }
  }

  function probeCheck(id, def) {
    switch (def.kind) {
      case 'http':
        return probeHttp(id, def);
      case 'app':
        return probeApp(id, def);
      case 'ha':
        return probeHa(id, def);
      default:
        return { state: CHECK_STATES.UNKNOWN };
    }
  }

  // ---- cache, stale-while-revalidate ----------------------------------------

  function start(key, run) {
    if (inflight.has(key)) return inflight.get(key);
    const promise = limited(run)
      .then((result) => {
        if (result) cache.set(key, { result, at: now() });
      })
      .catch(() => {})
      .finally(() => {
        inflight.delete(key);
      });
    inflight.set(key, promise);
    return promise;
  }

  return {
    /**
     * Current states for every check and every item link.
     *
     * @param {object} wanted
     * @param {Map<string, object>} wanted.checks check id → parsed definition
     * @param {Map<string, string>} wanted.links guide path → the item's link
     */
    async live({ checks = new Map(), links = new Map() } = {}) {
      const items = [];
      for (const [id, def] of checks) {
        items.push({
          group: 'checks',
          name: id,
          // The definition is part of the key, so editing a check in
          // `_checks.yaml` is not answered from the old one's cache.
          key: `check\n${id}\n${JSON.stringify(def)}`,
          ttl: serviceTtlMs,
          run: () => probeCheck(id, def),
        });
      }
      for (const [path, url] of links) {
        items.push({
          group: 'links',
          name: path,
          key: `link\n${url}`,
          ttl: linkTtlMs,
          run: () => probeLink(path, url),
        });
      }

      const cold = [];
      for (const item of items) {
        const cached = cache.get(item.key);
        if (!cached) {
          cold.push(start(item.key, item.run));
        } else if (now() - cached.at >= item.ttl) {
          // Stale: answer with it now, refresh behind the answer.
          start(item.key, item.run);
        }
      }
      if (cold.length > 0) await waitAtMost(Promise.allSettled(cold), coldWaitMs);

      const out = { checkedAt: new Date(now()).toISOString(), checks: {}, links: {} };
      for (const item of items) {
        out[item.group][item.name] = present(item.group, cache.get(item.key));
      }

      // Forget what is no longer asked for, so a long-lived process does not
      // keep every check it has ever seen.
      const live = new Set(items.map((item) => item.key));
      for (const key of cache.keys()) {
        if (!live.has(key) && !inflight.has(key)) cache.delete(key);
      }

      return out;
    },
  };
}

/**
 * The only shape that leaves this module. Built field by field from the enum
 * sets, so nothing a probe happened to carry can ride along.
 */
function present(group, cached) {
  const states = group === 'checks' ? CHECK_STATE_SET : LINK_STATE_SET;
  if (!cached) return { state: 'unknown', checkedAt: null };

  const state = states.has(cached.result.state) ? cached.result.state : 'unknown';
  const out = { state };
  if (group === 'checks' && typeof cached.result.value === 'string') {
    out.value = cached.result.value;
  }
  out.checkedAt = new Date(cached.at).toISOString();
  return out;
}

/** A one-shot wait bounded to this request; not a recurring timer. */
async function waitAtMost(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
  try {
    await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Headers only: the body is never read, so a large page costs nothing. */
function discardBody(response) {
  try {
    const cancelled = response?.body?.cancel?.();
    cancelled?.catch?.(() => {});
  } catch {
    // Already consumed or closed: nothing to release.
  }
}

function nextLocation(response, current) {
  const location = response.headers?.get?.('location');
  if (!location) return null;
  try {
    const next = new URL(location, current);
    return next.protocol === 'http:' || next.protocol === 'https:' ? next.href : null;
  } catch {
    return null;
  }
}

function inRanges(status, ranges) {
  return ranges.some(([low, high]) => status >= low && status <= high);
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** DNS failure means the domain is gone: the one error that says "broken". */
function isDnsFailure(error) {
  for (let e = error, depth = 0; e && depth < 5; e = e.cause, depth += 1) {
    if (e.code === 'ENOTFOUND') return true;
  }
  return false;
}

function safeValue(value) {
  const capped = value.slice(0, MAX_VALUE_LENGTH);
  return ADDRESS_LIKE.test(capped) ? null : capped;
}
