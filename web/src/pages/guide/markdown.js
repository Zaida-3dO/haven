/**
 * The guide's Markdown, parsed to a small tree. Pure: text in, data out.
 *
 * ## Why a hand-written parser
 *
 * The guide is authored in Obsidian, so Obsidian's own syntax (`[[wikilinks]]`,
 * `> [!tip]` callouts, `==highlights==`, `![[embeds]]`) is first-class, and the
 * subset is small and fixed (docs/GUIDE-CONTENT.md §4.3). A general Markdown
 * library would pull in a large dependency, most of whose features (raw HTML,
 * footnotes, autolinked bare URLs) the guide must NOT have. A parser that can
 * only produce the node types below also cannot produce markup: it has no node
 * for "raw HTML", so there is nothing for the renderer to be tricked into
 * drawing.
 *
 * ## The two promises
 *
 * 1. **Linear time.** The guide is public-facing text a person edits, and a
 *    pathological paste must not freeze the dashboard. Every scan below either
 *    moves forward only, is capped to a short window, or remembers where a
 *    search already failed (`Searcher`) so an unmatched opener cannot rescan
 *    the rest of the text each time. Nesting is capped too. The test renders
 *    100 KB of hostile input inside 200 ms.
 * 2. **No markup, only data.** Raw `<b>` or `<img onerror=…>` in the source
 *    stays literal text. Links carry an `href` only after `safeHref` passes it.
 *
 * Block nodes: heading, paragraph, rule, list, quote, callout, table, code.
 * Inline nodes: text, break, strong, em, code, highlight, link, wikilink, embed.
 */

/** Nesting limit for quotes and lists, and for emphasis inside emphasis. */
const MAX_BLOCK_DEPTH = 6;
const MAX_INLINE_DEPTH = 4;

/** How far an opener may look for its closer, where a closer must be near. */
const LINK_TEXT_WINDOW = 200;
const LINK_URL_WINDOW = 500;
const WIKILINK_WINDOW = 170;

const PUNCTUATION = '\\`*_{}[]()#+-.!|<>=~"\'/:&%';

/** The image names the files route will serve; also enforced by the server. */
export const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,120}\.(?:png|jpe?g|webp)$/;

// ── links ────────────────────────────────────────────────────────────────

/**
 * A URL that is safe to put in an `href`, or `null`.
 *
 * An allowlist, not a denylist: `https:`, `http:`, `mailto:`, `tel:` and
 * same-origin `/guide…` paths. Everything else — `javascript:`, `data:`,
 * `vbscript:`, a relative path, a protocol-relative `//host` — is `null`, and
 * the renderer draws the link text as plain text.
 *
 * The string is checked as written. Leading whitespace, control characters and
 * embedded whitespace all fail, which is what shuts out `" javascript:…"` and
 * `"java\nscript:…"`. Entity-encoded forms (`&#106;avascript:`) are not
 * decoded anywhere in this pipeline, so they never become a scheme; they fail
 * the allowlist and are drawn as text.
 */
export function safeHref(url) {
  if (typeof url !== 'string' || url === '' || url.length > 2000) return null;
  // Whitespace, control characters, quotes, angle brackets and backslashes
  // have no business in an allowed URL, and each is a known smuggling route.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f-\u009f"'<>\\`]/.test(url)) return null;

  if (/^https?:\/\/[^/?#]/i.test(url)) return url;
  if (/^mailto:[^/]/i.test(url) || /^tel:[0-9+(][0-9+() .-]*$/i.test(url)) return url;
  if (url === '/guide' || url.startsWith('/guide/') || url.startsWith('/guide?')) return url;
  return null;
}

// ── inline ───────────────────────────────────────────────────────────────

/**
 * Remembers where a forward search failed.
 *
 * `indexOf('**', from)` that finds nothing means nothing exists after `from`,
 * so every later search for the same thing is doomed too. Without this an
 * input of a million unmatched `**` rescans to the end from each one.
 */
class Searcher {
  #failedFrom = new Map();

  has(key, from) {
    const failed = this.#failedFrom.get(key);
    return failed !== undefined && from >= failed;
  }

  fail(key, from) {
    const failed = this.#failedFrom.get(key);
    if (failed === undefined || from < failed) this.#failedFrom.set(key, from);
  }

  indexOf(text, token, from) {
    if (this.has(token, from)) return -1;
    const at = text.indexOf(token, from);
    if (at < 0) this.fail(token, from);
    return at;
  }
}

const isAlnum = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
const isSpace = (ch) => ch === undefined || /\s/.test(ch);

/** Parse inline Markdown into nodes. */
export function parseInline(text, depth = 0) {
  const out = [];
  const search = new Searcher();
  let buffer = '';

  const flush = () => {
    if (buffer !== '') {
      out.push({ type: 'text', value: buffer });
      buffer = '';
    }
  };
  const push = (node) => {
    flush();
    out.push(node);
  };
  const sub = (inner) =>
    depth + 1 > MAX_INLINE_DEPTH ? [{ type: 'text', value: inner }] : parseInline(inner, depth + 1);

  const n = text.length;
  let i = 0;

  while (i < n) {
    const ch = text[i];

    if (ch === '\\' && i + 1 < n && PUNCTUATION.includes(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    if (ch === '\n') {
      push({ type: 'break' });
      i += 1;
      continue;
    }

    if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const close = findBacktickRun(text, i + run, run, search);
      if (close >= 0) {
        let code = text.slice(i + run, close);
        if (code.length > 2 && code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') {
          code = code.slice(1, -1);
        }
        push({ type: 'code', value: code });
        i = close + run;
      } else {
        buffer += text.slice(i, i + run);
        i += run;
      }
      continue;
    }

    if (ch === '!' && text[i + 1] === '[') {
      if (text[i + 2] === '[') {
        const wiki = readWikilink(text, i + 1);
        if (wiki) {
          push(
            IMAGE_NAME.test(wiki.target)
              ? { type: 'embed', name: wiki.target }
              : { type: 'wikilink', target: wiki.target, label: wiki.label }
          );
          i = wiki.end;
          continue;
        }
      } else {
        const image = readLink(text, i + 1);
        if (image) {
          const alt = text.slice(i + 2, image.labelEnd).trim();
          push({
            type: 'link',
            href: safeHref(image.url),
            children: [{ type: 'text', value: alt || 'Image' }],
          });
          i = image.end;
          continue;
        }
      }
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '[') {
      if (text[i + 1] === '[') {
        const wiki = readWikilink(text, i);
        if (wiki) {
          push({ type: 'wikilink', target: wiki.target, label: wiki.label });
          i = wiki.end;
          continue;
        }
      } else {
        const link = readLink(text, i);
        if (link) {
          push({
            type: 'link',
            href: safeHref(link.url),
            children: sub(text.slice(i + 1, link.labelEnd)),
          });
          i = link.end;
          continue;
        }
      }
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '<') {
      const auto = readAutolink(text, i);
      if (auto) {
        push({
          type: 'link',
          href: safeHref(auto.url),
          children: [{ type: 'text', value: auto.url }],
        });
        i = auto.end;
        continue;
      }
      // Anything else starting `<` — a tag, a comparison — is just text.
      buffer += ch;
      i += 1;
      continue;
    }

    if (ch === '=' && text[i + 1] === '=') {
      const close = search.indexOf(text, '==', i + 2);
      if (close > i + 2) {
        const inner = text.slice(i + 2, close);
        push({ type: 'highlight', gap: /to fill/i.test(inner), children: sub(inner) });
        i = close + 2;
        continue;
      }
      buffer += '==';
      i += 2;
      continue;
    }

    if (ch === '*' || ch === '_') {
      const strong = text[i + 1] === ch;
      if (strong) {
        const token = ch + ch;
        const close = search.indexOf(text, token, i + 2);
        if (close > i + 2 && !isSpace(text[i + 2])) {
          push({ type: 'strong', children: sub(text.slice(i + 2, close)) });
          i = close + 2;
          continue;
        }
        buffer += token;
        i += 2;
        continue;
      }

      const openOk =
        !isSpace(text[i + 1]) && (ch === '*' || !isAlnum(text[i - 1])) && text[i + 1] !== ch;
      const close = openOk ? findEmphasisClose(text, i + 1, ch, search) : -1;
      if (close > i + 1) {
        push({ type: 'em', children: sub(text.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
      buffer += ch;
      i += 1;
      continue;
    }

    buffer += ch;
    i += 1;
  }

  flush();
  return out;
}

/** The start of the next run of exactly `length` backticks at or after `from`, or -1. */
function findBacktickRun(text, from, length, search) {
  const key = `\`${length}`;
  if (search.has(key, from)) return -1;
  let at = text.indexOf('`', from);
  while (at >= 0) {
    let run = 1;
    while (text[at + run] === '`') run += 1;
    if (run === length) return at;
    at = text.indexOf('`', at + run);
  }
  search.fail(key, from);
  return -1;
}

/** The closing `*` or `_` of a single-delimiter emphasis opened just before `from`. */
function findEmphasisClose(text, from, delimiter, search) {
  const key = `em${delimiter}`;
  if (search.has(key, from)) return -1;
  for (let k = from; k < text.length; k += 1) {
    const c = text[k];
    if (c === '\\') {
      k += 1;
      continue;
    }
    if (c !== delimiter) continue;
    if (text[k + 1] === delimiter || text[k - 1] === delimiter) continue;
    if (k === from || isSpace(text[k - 1])) continue;
    if (delimiter === '_' && isAlnum(text[k + 1])) continue;
    return k;
  }
  search.fail(key, from);
  return -1;
}

/**
 * `[[Target]]` or `[[Target|label]]`, starting at `at`.
 *
 * The part after `#` or `^` (a heading or block reference) is dropped: the
 * guide links to pages, not to positions inside them.
 */
function readWikilink(text, at) {
  const limit = Math.min(text.length, at + 2 + WIKILINK_WINDOW);
  let close = -1;
  for (let k = at + 2; k < limit - 1; k += 1) {
    const c = text[k];
    if (c === '\n' || c === '[') return null;
    if (c === ']' && text[k + 1] === ']') {
      close = k;
      break;
    }
  }
  if (close < 0) return null;

  const inner = text.slice(at + 2, close);
  const bar = inner.indexOf('|');
  const rawTarget = bar >= 0 ? inner.slice(0, bar) : inner;
  const label = bar >= 0 ? inner.slice(bar + 1).trim() : '';

  let target = rawTarget.split(/[#^]/)[0].trim();
  if (target.toLowerCase().endsWith('.md')) target = target.slice(0, -3);
  if (target === '') return null;

  return { target, label: label || rawTarget.trim() || target, end: close + 2 };
}

/** `[label](url)` starting at the `[` at `at`; returns where each part ends. */
function readLink(text, at) {
  const labelLimit = Math.min(text.length, at + 1 + LINK_TEXT_WINDOW);
  let depth = 1;
  let labelEnd = -1;
  for (let k = at + 1; k < labelLimit; k += 1) {
    const c = text[k];
    if (c === '\n') return null;
    if (c === '\\') {
      k += 1;
      continue;
    }
    if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) {
        labelEnd = k;
        break;
      }
    }
  }
  if (labelEnd < 0 || text[labelEnd + 1] !== '(') return null;

  const urlStart = labelEnd + 2;
  const urlLimit = Math.min(text.length, urlStart + LINK_URL_WINDOW);
  let parens = 1;
  let urlEnd = -1;
  for (let k = urlStart; k < urlLimit; k += 1) {
    const c = text[k];
    if (c === '\n') return null;
    if (c === '(') parens += 1;
    else if (c === ')') {
      parens -= 1;
      if (parens === 0) {
        urlEnd = k;
        break;
      }
    }
  }
  if (urlEnd < 0) return null;

  let url = text.slice(urlStart, urlEnd).trim();
  if (url.startsWith('<') && url.endsWith('>')) url = url.slice(1, -1);
  else {
    // `[text](url "title")`: the title is dropped.
    const space = url.search(/\s/);
    if (space > 0 && /^\s*["']/.test(url.slice(space))) url = url.slice(0, space);
  }
  return { url, labelEnd, end: urlEnd + 1 };
}

/** `<https://…>` or `<mailto:…>` starting at `at`. */
function readAutolink(text, at) {
  const limit = Math.min(text.length, at + 1 + LINK_URL_WINDOW);
  for (let k = at + 1; k < limit; k += 1) {
    const c = text[k];
    if (c === '>') {
      const url = text.slice(at + 1, k);
      return /^(?:https?:\/\/|mailto:)/i.test(url) ? { url, end: k + 1 } : null;
    }
    if (c === ' ' || c === '\n' || c === '<') return null;
  }
  return null;
}

// ── blocks ───────────────────────────────────────────────────────────────

const isBlank = (line) => line.trim() === '';

function indentOf(line) {
  let k = 0;
  while (line[k] === ' ') k += 1;
  return k;
}

/** An opening code fence: its character and length, or null. */
function fenceOpen(line) {
  const indent = indentOf(line);
  if (indent > 3) return null;
  const ch = line[indent];
  if (ch !== '`' && ch !== '~') return null;
  let len = 0;
  while (line[indent + len] === ch) len += 1;
  if (len < 3) return null;
  // A backtick fence's info string may not contain a backtick.
  if (ch === '`' && line.slice(indent + len).includes('`')) return null;
  return { ch, len };
}

function isFenceClose(line, fence) {
  const trimmed = line.trim();
  if (trimmed.length < fence.len) return false;
  for (const c of trimmed) if (c !== fence.ch) return false;
  return true;
}

/** An ATX heading: its level and text, or null. */
function headingOf(line) {
  const indent = indentOf(line);
  if (indent > 3) return null;
  let level = 0;
  while (line[indent + level] === '#') level += 1;
  if (level < 1 || level > 6) return null;
  const after = line[indent + level];
  if (after !== undefined && after !== ' ' && after !== '\t') return null;
  let content = line.slice(indent + level).trim();
  // An optional closing run of `#`, but only when set off by a space.
  let end = content.length;
  while (end > 0 && content[end - 1] === '#') end -= 1;
  if (end < content.length && (end === 0 || content[end - 1] === ' ')) {
    content = content.slice(0, end).trim();
  }
  return { level, text: content };
}

function isRule(line) {
  if (indentOf(line) > 3) return false;
  const compact = line.replace(/[ \t]/g, '');
  if (compact.length < 3) return false;
  const first = compact[0];
  if (first !== '-' && first !== '*' && first !== '_') return false;
  for (const c of compact) if (c !== first) return false;
  return true;
}

function isQuoteLine(line) {
  return indentOf(line) <= 3 && line[indentOf(line)] === '>';
}

/** A list marker: indent, kind and the text after it, or null. */
function listMarker(line) {
  const indent = indentOf(line);
  const ch = line[indent];
  if (ch === '-' || ch === '*' || ch === '+') {
    const next = line[indent + 1];
    if (next === ' ' || next === '\t') {
      return { indent, ordered: false, start: null, text: line.slice(indent + 2).trim() };
    }
    if (next === undefined) return { indent, ordered: false, start: null, text: '' };
    return null;
  }
  let digits = 0;
  while (digits < 9 && line[indent + digits] >= '0' && line[indent + digits] <= '9') digits += 1;
  if (digits === 0) return null;
  const punct = line[indent + digits];
  const next = line[indent + digits + 1];
  if ((punct === '.' || punct === ')') && (next === ' ' || next === '\t')) {
    return {
      indent,
      ordered: true,
      start: Number(line.slice(indent, indent + digits)),
      text: line.slice(indent + digits + 2).trim(),
    };
  }
  return null;
}

function splitRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells = [];
  let cell = '';
  for (let k = 0; k < row.length; k += 1) {
    if (row[k] === '\\' && row[k + 1] === '|') {
      cell += '|';
      k += 1;
    } else if (row[k] === '|') {
      cells.push(cell.trim());
      cell = '';
    } else cell += row[k];
  }
  cells.push(cell.trim());
  return cells;
}

function isTableSeparator(line) {
  if (!line.includes('-') || !line.includes('|')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** Whether a line starts a block, and so ends a paragraph above it. */
function startsBlock(line, next) {
  return (
    fenceOpen(line) !== null ||
    headingOf(line) !== null ||
    isRule(line) ||
    isQuoteLine(line) ||
    listMarker(line) !== null ||
    (line.includes('|') && next !== undefined && isTableSeparator(next))
  );
}

const CALLOUT_KINDS = new Map([
  ['note', 'note'],
  ['info', 'note'],
  ['todo', 'note'],
  ['abstract', 'note'],
  ['summary', 'note'],
  ['tip', 'tip'],
  ['hint', 'tip'],
  ['success', 'tip'],
  ['check', 'tip'],
  ['done', 'tip'],
  ['warning', 'warning'],
  ['caution', 'warning'],
  ['attention', 'warning'],
  ['important', 'warning'],
  ['danger', 'danger'],
  ['emergency', 'danger'],
  ['error', 'danger'],
  ['failure', 'danger'],
  ['bug', 'danger'],
]);

function parseBlocks(lines, depth) {
  if (depth > MAX_BLOCK_DEPTH) {
    const flat = lines.join('\n').trim();
    return flat === '' ? [] : [{ type: 'paragraph', children: parseInline(flat) }];
  }

  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i += 1;
      continue;
    }

    const fence = fenceOpen(line);
    if (fence) {
      const body = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i], fence)) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }

    const heading = headingOf(line);
    if (heading) {
      // The page title comes from front matter, so a body `#` is drawn as a
      // second-level heading, and nothing goes deeper than a third.
      blocks.push({
        type: 'heading',
        level: heading.level <= 2 ? 2 : 3,
        children: parseInline(heading.text),
      });
      i += 1;
      continue;
    }

    if (isRule(line)) {
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }

    if (isQuoteLine(line)) {
      const inner = [];
      while (i < lines.length && isQuoteLine(lines[i])) {
        const raw = lines[i];
        const after = raw.slice(indentOf(raw) + 1);
        inner.push(after.startsWith(' ') ? after.slice(1) : after);
        i += 1;
      }
      blocks.push(quoteBlock(inner, depth));
      continue;
    }

    if (line.includes('|') && lines[i + 1] !== undefined && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({
        type: 'table',
        header: header.map((cell) => parseInline(cell)),
        rows: rows.map((row) => row.map((cell) => parseInline(cell))),
      });
      continue;
    }

    if (listMarker(line)) {
      const list = parseList(lines, i, depth);
      blocks.push(list.block);
      i = list.next;
      continue;
    }

    const paragraph = [line.trim()];
    i += 1;
    while (i < lines.length && !isBlank(lines[i]) && !startsBlock(lines[i], lines[i + 1])) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) });
  }

  return blocks;
}

function quoteBlock(inner, depth) {
  const marker = /^\[!([A-Za-z]{1,20})\][+-]?(?:[ \t]+(.*))?$/.exec(inner[0] ?? '');
  if (!marker) return { type: 'quote', children: parseBlocks(inner, depth + 1) };

  const word = marker[1].toLowerCase();
  const title = (marker[2] ?? '').trim();
  return {
    type: 'callout',
    kind: CALLOUT_KINDS.get(word) ?? 'note',
    label: word.charAt(0).toUpperCase() + word.slice(1),
    title: title === '' ? null : title,
    children: parseBlocks(inner.slice(1), depth + 1),
  };
}

function parseList(lines, start, depth) {
  const first = listMarker(lines[start]);
  const base = first.indent;
  const items = [];
  let i = start;

  while (i < lines.length) {
    const marker = listMarker(lines[i]);
    // A sibling sits within a space of the first marker and is the same kind.
    if (!marker || marker.indent >= base + 2 || marker.indent < base) break;
    if (marker.ordered !== first.ordered) break;

    i += 1;
    const body = [];
    while (i < lines.length) {
      const line = lines[i];
      if (isBlank(line)) {
        let ahead = i + 1;
        while (ahead < lines.length && isBlank(lines[ahead])) ahead += 1;
        if (ahead < lines.length && indentOf(lines[ahead]) >= base + 2) {
          body.push('');
          i += 1;
          continue;
        }
        break;
      }
      if (indentOf(line) < base + 2) break;
      body.push(line);
      i += 1;
    }

    const common = body.reduce(
      (least, line) => (isBlank(line) ? least : Math.min(least, indentOf(line))),
      Infinity
    );
    const stripped = body.map((line) => (isBlank(line) ? '' : line.slice(common)));

    let text = marker.text;
    let checked = null;
    const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(text);
    if (task) {
      checked = task[1] !== ' ';
      text = text.slice(task[0].length);
    }

    const blocks = parseBlocks([text, ...stripped], depth + 1);
    let inline = [];
    if (blocks[0]?.type === 'paragraph') inline = blocks.shift().children;
    items.push({ checked, inline, blocks });
  }

  return {
    block: { type: 'list', ordered: first.ordered, start: first.start, items },
    next: i,
  };
}

/**
 * Parse Markdown source into block nodes.
 *
 * @param {string} source
 * @returns {object[]}
 */
export function parseMarkdown(source) {
  const text = String(source ?? '').replace(/\r\n?/g, '\n');
  const lines = text
    .split('\n')
    .map((line) => (line.includes('\t') ? line.replace(/\t/g, '    ') : line));
  return parseBlocks(lines, 0);
}
