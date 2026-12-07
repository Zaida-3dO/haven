/**
 * The house view: a cut-away model of a generic home, with the guide's things
 * pinned in the room they belong to. "Where is the boiler filter?" becomes a
 * glance rather than a list.
 *
 * The rooms are deliberately generic (a living room, a kitchen, a bedroom, a
 * hall, a bathroom): this repo is public and must never hold a floor plan of a
 * real home. A note's free-text `room:` ("Hallway / store", "Kitchen") is
 * matched to the nearest generic room; a room that matches none ("Building",
 * "Everywhere") is listed under its own name below the picture.
 *
 * The picture is a convenience for the eye; the list under it is the full,
 * keyboard-reachable version, so the pins are `aria-hidden` and out of the tab
 * order rather than announced twice.
 */

import { el, svg } from '../../page-dom.js';
import { drawIcon } from '../art/draw.js';
import { box, onLeft, onRight, onTop, project, shadow } from '../art/iso.js';
import { guideHref, guideLink, hueOf, iconOf, sectionTitle } from './parts.js';

const W = 300;
const H = 220;
const ORIGIN = [132, 52];
const PAPER = ['ptop', 'pleft', 'pright'];

export const ROOMS = Object.freeze([
  {
    id: 'living',
    label: 'Living room',
    words: ['living', 'lounge', 'sitting', 'office', 'study'],
    plan: [0, 105, 0, 75],
  },
  { id: 'kitchen', label: 'Kitchen', words: ['kitchen', 'dining'], plan: [105, 180, 0, 75] },
  // `nudge` moves a room's label and pins (as a share of the picture) when they
  // would sit on top of a neighbour's: the bedroom's label met the hall's pins.
  { id: 'bedroom', label: 'Bedroom', words: ['bed'], plan: [0, 70, 75, 140], nudge: [-5, 0] },
  {
    id: 'hall',
    label: 'Hall',
    words: ['hall', 'entrance', 'store', 'cupboard', 'utility', 'landing'],
    plan: [70, 120, 75, 140],
  },
  {
    id: 'bathroom',
    label: 'Bathroom',
    words: ['bath', 'shower', 'toilet', 'wc'],
    plan: [120, 180, 75, 140],
  },
]);

/** The generic room a free-text `room:` means: the earliest room word in it. */
export function roomOf(text) {
  const lower = String(text ?? '').toLowerCase();
  let best = null;
  let at = Infinity;
  for (const room of ROOMS) {
    for (const word of room.words) {
      const found = lower.indexOf(word);
      if (found >= 0 && found < at) {
        at = found;
        best = room;
      }
    }
  }
  return best;
}

/** The cut-away, back to front: slab, floors, the two back walls, low partitions, furniture. */
function houseLayers() {
  const o = ORIGIN;
  const floors = ROOMS.map(({ plan: [x0, x1, y0, y1] }, i) =>
    onTop(0, [x0 + 1.5, x1 - 1.5], [y0 + 1.5, y1 - 1.5], o, i % 2 ? 'glow' : 'ptop')
  );
  const objects = [
    // Living room: a sofa against the back wall, a low table.
    { at: [18, 8], parts: box([18, 8, 0], [52, 14, 11], o) },
    { at: [30, 38], parts: box([30, 38, 0], [26, 14, 5], o, PAPER) },
    // Kitchen: a counter with a hob along the back wall.
    {
      at: [112, 2],
      parts: [
        ...box([112, 2, 0], [64, 15, 16], o, PAPER),
        onTop(16, [150, 168], [5, 14], o, 'detail'),
      ],
    },
    { at: [130, 36], parts: box([130, 36, 0], [30, 18, 16], o) },
    // Bedroom: a bed with its pillow at the wall.
    {
      at: [8, 86],
      parts: [
        ...box([8, 86, 0], [44, 46, 8], o, PAPER),
        onTop(8, [8, 52], [102, 132], o, 'top'),
        ...box([11, 89, 8], [38, 10, 3], o, PAPER),
      ],
    },
    // Hall: a runner from the door.
    { at: [80, 95], parts: [onTop(0.3, [82, 108], [92, 134], o, 'left')] },
    // Bathroom: a bath with water in it.
    {
      at: [150, 80],
      parts: [
        ...box([150, 80, 0], [27, 56, 12], o, PAPER),
        onTop(12, [153, 174], [84, 132], o, 'top'),
      ],
    },
  ];
  const partitions = [
    [104, 0, 2, 75],
    [0, 74, 28, 2],
    [44, 74, 52, 2],
    [110, 74, 40, 2],
    [164, 74, 16, 2],
    [69, 76, 2, 20],
    [69, 112, 2, 28],
    [119, 76, 2, 64],
  ].map(([x, y, w, d]) => ({ at: [x + w, y + d], parts: box([x, y, 0], [w, d, 14], o, PAPER) }));
  const sorted = [...objects, ...partitions].sort(
    (a, b) => a.at[0] + a.at[1] - (b.at[0] + b.at[1])
  );
  return [
    shadow([0, 0], [180, 140], o, 6),
    ...box([0, 0, -6], [180, 140, 6], o, PAPER),
    ...floors,
    ...box([-4, -4, 0], [184, 4, 40], o, PAPER),
    ...box([-4, -4, 0], [4, 144, 40], o, PAPER),
    onLeft(0, [34, 70], [17, 33], o, 'top'),
    onLeft(0, [128, 160], [20, 33], o, 'top'),
    onRight(0, [18, 50], [17, 33], o, 'top'),
    onRight(0, [96, 124], [17, 33], o, 'top'),
    ...sorted.flatMap((thing) => thing.parts),
  ];
}

const LAYERS = houseLayers();

/** Where a room's pins sit, as a share of the picture. */
function anchor(room) {
  const [x0, x1, y0, y1] = room.plan;
  const [sx, sy] = project([(x0 + x1) / 2, (y0 + y1) / 2, 0], ORIGIN);
  const [dx, dy] = room.nudge ?? [0, 0];
  return { left: (sx / W) * 100 + dx, top: (sy / H) * 100 + dy };
}

function picture(doc) {
  return svg(
    'svg',
    {
      class: 'guide-art guide-house__art',
      attrs: { viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true', focusable: 'false' },
      children: LAYERS.map(({ d, tone }) => svg('path', { class: `t-${tone}`, attrs: { d } }, doc)),
    },
    doc
  );
}

/**
 * The house view for the house area: the picture with its pins, and the list
 * by room. Returns null when nothing in the guide says which room it is in.
 */
export function houseView(doc, model) {
  const placed = (model.allNodes?.() ?? []).filter((node) => node.type === 'item' && node.room);
  if (!placed.length) return null;

  const rooms = new Map();
  const elsewhere = new Map();
  for (const node of placed) {
    const room = roomOf(node.room);
    const shelf = room ? rooms : elsewhere;
    const key = room ? room.id : String(node.room).trim();
    if (!shelf.has(key)) shelf.set(key, []);
    shelf.get(key).push(node);
  }

  // Every room is named, so the picture reads as a home even where nothing is
  // pinned yet; the rooms with things in them carry their pins.
  const pins = ROOMS.map((room) => {
    const { left, top } = anchor(room);
    const nodes = rooms.get(room.id) ?? [];
    return el(
      'div',
      {
        class: `guide-house__room${nodes.length ? '' : ' guide-house__room--empty'}`,
        attrs: { style: `left: ${left.toFixed(1)}%; top: ${top.toFixed(1)}%` },
        children: [
          el(
            'div',
            {
              class: 'guide-house__pins',
              children: nodes.slice(0, 3).map((node) => {
                const pin = el(
                  'a',
                  {
                    class: 'guide-pin',
                    attrs: {
                      href: guideHref(node),
                      'aria-hidden': 'true',
                      tabindex: '-1',
                      title: node.title,
                      'data-hue': hueOf(model, node),
                    },
                    children: [drawIcon(doc, iconOf(model, node))],
                  },
                  doc
                );
                return pin;
              }),
            },
            doc
          ),
          el(
            'span',
            { class: 'guide-house__label', text: room.label, attrs: { 'aria-hidden': 'true' } },
            doc
          ),
        ],
      },
      doc
    );
  });

  const group = (label, nodes) =>
    el(
      'li',
      {
        class: 'guide-house__group',
        children: [
          el('h3', { class: 'guide-house__group-title', text: label }, doc),
          el(
            'ul',
            {
              class: 'guide-house__things',
              children: nodes.map((node) =>
                el(
                  'li',
                  {
                    attrs: { 'data-hue': hueOf(model, node) },
                    children: [
                      guideLink(
                        doc,
                        guideHref(node),
                        [
                          el(
                            'span',
                            {
                              class: 'guide-tile guide-tile--tiny guide-zoom__art',
                              children: [drawIcon(doc, iconOf(model, node))],
                            },
                            doc
                          ),
                          el('span', { class: 'guide-zoom__title', text: node.title }, doc),
                        ],
                        { className: 'guide-thing', zoom: node.path }
                      ),
                    ],
                  },
                  doc
                )
              ),
            },
            doc
          ),
        ],
      },
      doc
    );

  const groups = [
    ...ROOMS.filter((room) => rooms.has(room.id)).map((room) =>
      group(room.label, rooms.get(room.id))
    ),
    ...[...elsewhere.entries()].map(([label, nodes]) =>
      group(label.charAt(0).toUpperCase() + label.slice(1), nodes)
    ),
  ];

  return el(
    'section',
    {
      class: 'guide-house',
      attrs: { 'aria-labelledby': 'guide-house-title' },
      children: [
        sectionTitle(doc, 'Around the home', 'guide-house-title'),
        el('div', { class: 'guide-house__stage', children: [picture(doc), ...pins] }, doc),
        el('ul', { class: 'guide-house__groups', children: groups }, doc),
      ],
    },
    doc
  );
}
