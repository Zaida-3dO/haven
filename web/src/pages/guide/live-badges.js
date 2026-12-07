/**
 * The guide's status marks: is it running, is the page current, has reality
 * drifted from what the page says. Built here once so every view says it the
 * same way, and patched in place when a live poll lands.
 *
 * A state is never only a colour: every mark is a dot AND a word ("Running",
 * "Down", "Not checked"), like the apps widget's status. The dot is static.
 * The one movement allowed is a single soft ring on a mark whose state CHANGED
 * while the page was open (`guide-chips--changed`), because that change is
 * news; nothing pulses at rest.
 */

import { el } from '../page-dom.js';
import { drawIcon } from './art/draw.js';
import { describeNode } from './views/plain.js';

const STATE_CLASS = { Running: 'up', Down: 'down', 'Not checked': 'unknown' };

function chip(doc, text, tone, { icon = null, dot = false } = {}) {
  return el(
    'span',
    {
      class: `guide-chip guide-chip--${tone}`,
      children: [
        dot ? el('span', { class: 'guide-dot', attrs: { 'aria-hidden': 'true' } }, doc) : null,
        icon ? drawIcon(doc, icon) : null,
        el('span', { text }, doc),
      ],
    },
    doc
  );
}

/** The state word a node's live check is in right now, or '' without a check. */
function liveKey(model, node) {
  return model.liveState(node)?.state ?? '';
}

function chipList(doc, model, node, { freshness, compact }) {
  const words = describeNode(model, node);
  const out = [];
  if (words.service) {
    const tone = STATE_CLASS[words.service];
    const text = words.value && !compact ? `${words.service} (${words.value})` : words.service;
    out.push(chip(doc, text, `live guide-chip--${tone}`, { dot: true }));
  }
  if (words.drift && !compact) {
    out.push(chip(doc, words.drift, words.drift.startsWith('Expected') ? 'bad' : 'warn'));
  }
  if (freshness) {
    const fresh = model.freshness(node);
    const tone = fresh === 'due' ? 'warn' : fresh === 'undated' ? 'muted' : 'plain';
    out.push(chip(doc, words.freshness, tone, { icon: 'clock' }));
  }
  return out;
}

/**
 * The row of status chips for a node. `freshness` adds the "Checked Dec 2026"
 * chip (item pages); `compact` drops the value and the drift wording (cards).
 * Returns null when there is nothing to say, so a card stays quiet.
 */
export function statusChips(doc, model, node, { freshness = false, compact = false } = {}) {
  const chips = chipList(doc, model, node, { freshness, compact });
  if (!chips.length) return null;
  return el(
    'div',
    {
      class: `guide-chips${compact ? ' guide-chips--compact' : ''}`,
      attrs: {
        'data-path': node.path,
        'data-live': liveKey(model, node),
        'data-freshness': freshness ? 'yes' : null,
        'data-compact': compact ? 'yes' : null,
      },
      children: chips,
    },
    doc
  );
}

/**
 * "6 running · 7 not checked": what was found, said as counts of things rather
 * than as a fraction, so a service nobody has probed does not read as an outage.
 */
function countsText({ up, down, unknown }) {
  return [
    up ? `${up} running` : null,
    down ? `${down} down` : null,
    unknown ? `${unknown} not checked` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const tally = (states) => ({
  up: states.filter((s) => s === 'up').length,
  down: states.filter((s) => s === 'down').length,
  unknown: states.filter((s) => s !== 'up' && s !== 'down').length,
});

/**
 * What a machine on the map adds up to: `{ state, text }`, where state is
 * `up` (all running), `down` (one or more down), `unknown` (some not checked)
 * or `none` (nothing on it has a check).
 */
export function machineState(model, machineId) {
  const services = model.servicesOn(machineId);
  const checked = services.filter((s) => s.liveCheck);
  const counts = tally(checked.map((s) => model.liveState(s)?.state));
  const { up, down } = counts;

  if (!services.length) return { state: 'none', text: 'Nothing listed yet' };
  if (!checked.length) {
    return {
      state: 'none',
      text: services.length === 1 ? '1 thing here' : `${services.length} things here`,
    };
  }
  if (down) return { state: 'down', text: countsText(counts) };
  if (!up) return { state: 'unknown', text: 'Not checked yet' };
  if (up === checked.length) return { state: 'up', text: 'All running' };
  return { state: 'unknown', text: countsText(counts) };
}

/** "6 running · 7 not checked" across every service on the map, or null with no checks. */
export function builtState(model) {
  const checked = (model.allNodes?.() ?? []).filter((n) => n.runsOn && n.liveCheck);
  if (!checked.length) return null;
  const counts = tally(checked.map((n) => model.liveState(n)?.state));
  const { up, down } = counts;
  if (!up && !down) return { state: 'unknown', text: 'Not checked yet' };
  return {
    state: down ? 'down' : up === checked.length ? 'up' : 'unknown',
    text: up === checked.length ? 'All running' : countsText(counts),
  };
}

/**
 * The words of a summary mark. A state gets a dot (never colour alone); "nothing
 * listed yet" is not a state, so it is plain words with no dot.
 */
function summaryChildren(doc, summary) {
  return [
    summary.state === 'none'
      ? null
      : el('span', { class: 'guide-dot', attrs: { 'aria-hidden': 'true' } }, doc),
    el('span', { text: summary.text }, doc),
  ].filter(Boolean);
}

/** A dot-and-word mark for a summary (`machineState` / `builtState`). */
export function summaryMark(doc, summary, className, key) {
  if (!summary) return null;
  return el(
    'span',
    {
      class: `guide-chip guide-chip--live guide-chip--${summary.state} ${className}`,
      attrs: { 'data-key': key ?? '', 'data-live': summary.state },
      children: summaryChildren(doc, summary),
    },
    doc
  );
}

/** Restart the one-off ring on an element whose state just changed. */
function ring(node) {
  node.classList.remove('guide-chips--changed');
  // Reading layout restarts the CSS animation when the class goes back on.
  void node.offsetWidth;
  node.classList.add('guide-chips--changed');
}

/**
 * Patch every status mark under `target` from a fresh model, without redrawing
 * the page (so nothing the reader is looking at jumps). Marks whose state
 * changed get the ring.
 */
export function patchLive(target, model, doc) {
  for (const row of target.querySelectorAll('.guide-chips')) {
    const node = model.nodeByPath(row.getAttribute('data-path'));
    if (!node) continue;
    const before = row.getAttribute('data-live');
    const now = liveKey(model, node);
    const chips = chipList(doc, model, node, {
      freshness: row.getAttribute('data-freshness') === 'yes',
      compact: row.getAttribute('data-compact') === 'yes',
    });
    row.replaceChildren(...chips);
    row.setAttribute('data-live', now);
    if (before !== now) ring(row);
  }

  for (const mark of target.querySelectorAll('.guide-machine-state')) {
    const id = mark.getAttribute('data-key');
    patchSummary(mark, machineState(model, id), doc);
  }
  for (const mark of target.querySelectorAll('.guide-built-state')) {
    patchSummary(mark, builtState(model), doc);
  }
}

function patchSummary(mark, summary, doc) {
  if (!summary) return;
  const before = mark.getAttribute('data-live');
  mark.replaceChildren(...summaryChildren(doc, summary));
  mark.className = mark.className.replace(
    /guide-chip--(up|down|unknown|none)\b/,
    `guide-chip--${summary.state}`
  );
  mark.setAttribute('data-live', summary.state);
  if (before !== summary.state) ring(mark);
}
