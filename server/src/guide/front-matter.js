/**
 * Guide front matter: split a note, parse its YAML, keep only the allowlist.
 *
 * Front matter is written by hand in Obsidian, so it is treated like any other
 * input from outside: parsed with the plainest YAML there is (the core schema,
 * no custom types), duplicate keys refused, and explicit tags and aliases
 * refused outright. `!!binary` and friends resolve even under the core schema,
 * and an alias is how a ten-line file becomes a billion-node one; a guide note
 * needs neither.
 *
 * What survives parsing is then COPIED, key by key, through an allowlist. An
 * unknown key is dropped and reported as a notice by its NAME and the file it
 * came from, never its value: a note that grew a `password:` line must not
 * have that line echoed back by the API that was meant to hide it.
 *
 * A bad value becomes `null` plus a notice. Nothing here ever fails the whole
 * guide: one broken note is one missing fact, not a blank page.
 *
 * The contract is docs/GUIDE-CONTENT.md §4.2.
 */

import { isAlias, isNode, parseDocument, visit } from 'yaml';
import { MAX_DEPTH, SLUG_RE } from './paths.js';

const YAML_OPTIONS = Object.freeze({
  schema: 'core',
  uniqueKeys: true,
  maxAliasCount: 10,
  strict: true,
  prettyErrors: false,
});

/** Lines that open and close front matter. Obsidian writes `---`. */
const FENCE_RE = /^---[ \t]*$/;
const CLOSE_RE = /^(---|\.\.\.)[ \t]*$/;

/**
 * Split a note into its front matter text and its body.
 *
 * Only a block that starts on the very first line counts, as in Obsidian. A
 * `---` opening with no closing line is not front matter: the whole text is
 * body, and the `---` draws as a rule, which is what the author will see.
 */
export function splitFrontMatter(text) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = source.split('\n');

  if (lines.length < 2 || !FENCE_RE.test(lines[0].replace(/\r$/, ''))) {
    return { raw: null, body: source };
  }

  for (let i = 1; i < lines.length; i += 1) {
    if (CLOSE_RE.test(lines[i].replace(/\r$/, ''))) {
      return {
        // A note saved with Windows line endings leaves a lone `\r` at the end
        // of the last line; after a `[flow, list]` the YAML parser reads that
        // as a stray scalar and refuses the whole block.
        raw: lines
          .slice(1, i)
          .map((line) => line.replace(/\r$/, ''))
          .join('\n'),
        body: lines.slice(i + 1).join('\n'),
      };
    }
  }

  return { raw: null, body: source };
}

/**
 * Parse front matter text into a plain object.
 *
 * Returns `{ data }` on success (`{}` for an empty block), or `{ error }` with
 * a code that names the class of problem and nothing from the text itself.
 */
export function parseYamlSafely(raw) {
  if (raw === null || raw === undefined || raw.trim() === '') return { data: {} };

  let doc;
  try {
    doc = parseDocument(raw, YAML_OPTIONS);
  } catch {
    return { error: 'FRONT_MATTER_INVALID' };
  }

  if (doc.errors.length > 0) return { error: 'FRONT_MATTER_INVALID' };

  let refused = false;
  visit(doc, (_key, node) => {
    if (isAlias(node) || (isNode(node) && (node.tag || node.anchor))) {
      refused = true;
      return visit.BREAK;
    }
    return undefined;
  });
  if (refused || doc.warnings.length > 0) return { error: 'FRONT_MATTER_REFUSED' };

  let data;
  try {
    data = doc.toJS({ maxAliasCount: 10 });
  } catch {
    return { error: 'FRONT_MATTER_INVALID' };
  }

  if (data === null || data === undefined) return { data: {} };
  if (typeof data !== 'object' || Array.isArray(data)) return { error: 'FRONT_MATTER_INVALID' };
  return { data };
}

// ---------------------------------------------------------------------------
// Value validators. Each returns the clean value, or `INVALID` to mean "drop
// it and say so". `undefined` input never reaches them: absent stays absent.
// ---------------------------------------------------------------------------

const INVALID = Symbol('invalid');

/** Strings are trimmed and cut to `max`; numbers are accepted as text. */
const text = (max) => (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return INVALID;
  const trimmed = value.trim();
  if (trimmed === '') return INVALID;
  return trimmed.length > max ? trimmed.slice(0, max).trimEnd() : trimmed;
};

const id = (value) => (typeof value === 'string' && SLUG_RE.test(value) ? value : INVALID);

const oneOf =
  (...allowed) =>
  (value) =>
    typeof value === 'string' && allowed.includes(value.trim()) ? value.trim() : INVALID;

const MAX_URL_LENGTH = 2000;

/** An absolute URL whose scheme is in `schemes`, normalised by `URL`. */
const url =
  (...schemes) =>
  (value) => {
    if (typeof value !== 'string') return INVALID;
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) return INVALID;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return INVALID;
    }
    if (!schemes.includes(parsed.protocol)) return INVALID;
    // `https://user:pass@host` would put a credential in front-end JSON.
    if (parsed.username || parsed.password) return INVALID;
    return parsed.href;
  };

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : INVALID);

const boolean = (value) => (typeof value === 'boolean' ? value : INVALID);

/** `YYYY-MM-DD` that is a real calendar date. */
const date = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return INVALID;
  const trimmed = value.trim();
  const parsed = new Date(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== trimmed) {
    return INVALID;
  }
  return trimmed;
};

/** `N months` (or `1 month`), 1 to 120, normalised to `N months`. */
const months = (value) => {
  if (typeof value !== 'string') return INVALID;
  const match = /^(\d{1,3})\s+months?$/i.exec(value.trim());
  if (!match) return INVALID;
  const n = Number(match[1]);
  if (n < 1 || n > 120) return INVALID;
  return `${n} months`;
};

/** A guide path as a glossary `see` target: the same rule the API applies. */
const guidePath = (value) => {
  if (typeof value !== 'string') return INVALID;
  const trimmed = value.trim().replace(/^\/+|\/+$/g, '');
  if (trimmed.length === 0 || trimmed.length > MAX_DEPTH * 65) return INVALID;
  const segments = trimmed.split('/');
  if (segments.length > MAX_DEPTH || !segments.every((s) => SLUG_RE.test(s))) return INVALID;
  return trimmed;
};

/**
 * A list whose entries are validated one by one. A bad entry is dropped (with
 * one notice for the key); a list that is not a list is invalid as a whole.
 */
const list = (entry, max) => (value, report) => {
  if (!Array.isArray(value)) return INVALID;
  const out = [];
  let dropped = false;
  for (const item of value.slice(0, max)) {
    const clean = entry(item);
    if (clean === INVALID) dropped = true;
    else out.push(clean);
  }
  if (dropped || value.length > max) report();
  return out;
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `{ field: validator }`, every field required unless listed as optional. */
const record = (shape, optional = []) => {
  return (value) => {
    if (!isPlainObject(value)) return INVALID;
    const out = {};
    for (const [field, check] of Object.entries(shape)) {
      if (value[field] === undefined || value[field] === null) {
        if (!optional.includes(field)) return INVALID;
        out[field] = Array.isArray(check.empty) ? [] : null;
        continue;
      }
      const clean = check(value[field]);
      if (clean === INVALID) {
        if (!optional.includes(field)) return INVALID;
        out[field] = null;
      } else {
        out[field] = clean;
      }
    }
    return out;
  };
};

const linkEntry = record({ label: text(60), url: url('https:', 'mailto:', 'tel:') });

/** A flow step is either a plain string or a `{ from, to, label }` edge. */
const flowEntry = (value) => {
  if (typeof value === 'string') return text(140)(value);
  return record({ from: text(60), to: text(60), label: text(60) }, ['label'])(value);
};

const glossaryEntry = record({ term: text(60), means: text(280), see: guidePath }, ['see']);

const idList = (value) => {
  if (!Array.isArray(value)) return INVALID;
  return value.filter((v) => typeof v === 'string' && SLUG_RE.test(v)).slice(0, 20);
};
idList.empty = [];

const mapNodeEntry = record(
  { id, label: text(60), subtitle: text(140), icon: id, connects: idList },
  ['subtitle', 'icon', 'connects']
);

/**
 * The allowlist: file key → API key and validator.
 *
 * `slug` is read here but not copied as a field: it becomes the node's slug,
 * which the scanner owns (4.1 lets a note override its URL segment).
 */
const FIELDS = new Map([
  ['title', ['title', text(80)]],
  ['subtitle', ['subtitle', text(140)]],
  ['icon', ['icon', id]],
  ['order', ['order', number]],
  ['provider', ['provider', text(80)]],
  ['link', ['link', url('https:')]],
  ['links', ['links', list(linkEntry, 10)]],
  ['admin-only', ['adminOnly', boolean]],
  ['money-from', ['moneyFrom', text(80)]],
  ['money-to', ['moneyTo', text(80)]],
  ['amount', ['amount', text(60)]],
  ['login-lives-in', ['loginLivesIn', text(140)]],
  ['automatic', ['automatic', text(140)]],
  ['cadence', ['cadence', text(60)]],
  // A short free string rather than a list of names: the household's names
  // do not belong in a public repo, and the client only displays it.
  ['owner', ['owner', text(40)]],
  ['scope', ['scope', oneOf('flat', 'portable')]],
  ['runs-on', ['runsOn', id]],
  ['room', ['room', text(60)]],
  ['emergency', ['emergency', boolean]],
  ['keywords', ['keywords', list(text(40), 20)]],
  ['live-check', ['liveCheck', id]],
  ['expect', ['expect', text(40)]],
  ['last-checked', ['lastChecked', date]],
  ['review-every', ['reviewEvery', months]],
  ['flow', ['flow', list(flowEntry, 20)]],
  ['steps', ['steps', list(text(240), 12)]],
  ['slug', ['slug', id]],
]);

/** Allowed on the root note (`Start here.md`) only. */
const ROOT_FIELDS = new Map([
  ['glossary', ['glossary', list(glossaryEntry, 100)]],
  ['map-nodes', ['mapNodes', list(mapNodeEntry, 50)]],
]);

/** Every API field the allowlist can produce, with its absent value. */
export const NODE_FIELDS = Object.freeze(
  [...FIELDS.values()]
    .map(([api]) => api)
    .filter((api) => api !== 'slug')
    .map((api) => [api, ['links', 'keywords', 'flow', 'steps'].includes(api) ? [] : null])
);

export const ROOT_ONLY_FIELDS = Object.freeze([
  ['glossary', []],
  ['mapNodes', []],
]);

/** Longest key name a notice will repeat. Anything longer is not a key anyone meant. */
const MAX_KEY_IN_NOTICE = 64;

/**
 * Copy a parsed front matter object through the allowlist.
 *
 * @param {object} data the parsed YAML
 * @param {object} ctx
 * @param {string} ctx.source the note's path inside the content folder
 * @param {boolean} [ctx.isRoot] whether this is `Start here.md`
 * @returns {{ fields: object, notices: object[] }} `fields` holds only keys
 *   that were present and valid; the caller fills in the absent ones.
 */
export function mapFrontMatter(data, { source, isRoot = false }) {
  const fields = {};
  const notices = [];
  const notice = (code, detail) => notices.push({ code, source, detail });

  for (const key of Object.keys(data ?? {})) {
    const spec = FIELDS.get(key) ?? (isRoot ? ROOT_FIELDS.get(key) : undefined);

    if (!spec) {
      const name = key.length > MAX_KEY_IN_NOTICE ? `${key.slice(0, MAX_KEY_IN_NOTICE)}…` : key;
      notice(ROOT_FIELDS.has(key) ? 'ROOT_ONLY_KEY' : 'UNKNOWN_KEY', name);
      continue;
    }

    const [apiKey, validate] = spec;
    const value = data[key];
    if (value === null || value === undefined) continue;

    let reported = false;
    const report = () => {
      if (!reported) notice('INVALID_VALUE', key);
      reported = true;
    };

    const clean = validate(value, report);
    if (clean === INVALID) {
      report();
      fields[apiKey] = null;
    } else {
      fields[apiKey] = clean;
    }
  }

  return { fields, notices };
}

/**
 * Count the gaps in a note body: `==…==` highlights whose text says something
 * is still "to fill" (`==Owner to fill: the amount==`).
 *
 * A linear scan, line by line, so no regex can be made to backtrack on a
 * hostile file. Highlights never span lines in Obsidian, and fenced code is
 * skipped because a gap marker written inside a code sample is an example,
 * not a gap.
 */
export function countGaps(body) {
  let count = 0;
  let inFence = false;

  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    let from = 0;
    for (;;) {
      const open = line.indexOf('==', from);
      if (open === -1) break;
      const close = line.indexOf('==', open + 2);
      if (close === -1) break;
      if (
        line
          .slice(open + 2, close)
          .toLowerCase()
          .includes('to fill')
      )
        count += 1;
      from = close + 2;
    }
  }

  return count;
}
