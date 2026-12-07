/**
 * Turning the guide's illustration data into SVG, and choosing each area's hue.
 *
 * Only `svg()` from `page-dom.js` is used: `createElementNS` and `setAttribute`,
 * never a markup string. Every drawing is `aria-hidden` because it repeats what
 * the words next to it already say; it is there to be recognised at a glance,
 * not read.
 */

import { svg } from '../../page-dom.js';
import { iconFor } from './icons.js';
import { sceneFor } from './scenes.js';

/**
 * At most six hues, used only for illustrations and a thin edge (never for
 * text). Named, not numbered, so the stylesheet can give each one tones that
 * work in both themes.
 */
export const HUES = Object.freeze(['clay', 'green', 'violet', 'blue', 'teal', 'rose']);

const HUE_BY_ICON = Object.freeze({
  house: 'clay',
  home: 'clay',
  building: 'clay',
  flat: 'clay',
  suitcase: 'clay',
  away: 'clay',
  coins: 'green',
  bank: 'green',
  card: 'green',
  money: 'green',
  laptop: 'violet',
  bulb: 'violet',
  speaker: 'violet',
  'smart-home': 'violet',
  chip: 'blue',
  ai: 'blue',
  nas: 'teal',
  desktop: 'teal',
  phone: 'teal',
  wifi: 'teal',
  router: 'teal',
  globe: 'teal',
  internet: 'teal',
  folder: 'rose',
  people: 'rose',
  book: 'rose',
  paperwork: 'rose',
});

/**
 * The hue of a top-level area: from its icon when the icon says what it is,
 * otherwise by its place among the areas, so two neighbours rarely match.
 */
export function hueForArea(area, position = 0) {
  const name = String(area?.icon ?? '').toLowerCase();
  const byIcon = Object.hasOwn(HUE_BY_ICON, name) ? HUE_BY_ICON[name] : null;
  return byIcon ?? HUES[Math.abs(position) % HUES.length];
}

function paint(doc, { d, tone, line }) {
  return svg('path', { class: line ? `t-line t-${tone}` : `t-${tone}`, attrs: { d } }, doc);
}

/**
 * A scene illustration for an icon key. Falls back to `fallback`'s scene, then
 * to the book (the guide itself), so a card is never left without a picture.
 */
export function drawScene(doc, key, { fallback = null, className = '' } = {}) {
  const scene = sceneFor(key) ?? sceneFor(fallback) ?? sceneFor('book');
  return svg(
    'svg',
    {
      class: `guide-art guide-art--scene ${className}`.trim(),
      attrs: {
        viewBox: scene.viewBox,
        'aria-hidden': 'true',
        focusable: 'false',
      },
      children: scene.layers.map((layer) => paint(doc, layer)),
    },
    doc
  );
}

/** Whether a key has a scene of its own (rather than only a small icon). */
export function hasScene(key) {
  return sceneFor(key) !== null;
}

/** A small line icon. Unknown keys use `fallback`, then a plain note. */
export function drawIcon(doc, key, { fallback = null, className = '' } = {}) {
  const d = iconFor(key) ?? iconFor(fallback) ?? iconFor('note');
  return svg(
    'svg',
    {
      class: `guide-icon ${className}`.trim(),
      attrs: {
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      children: [svg('path', { attrs: { d } }, doc)],
    },
    doc
  );
}
