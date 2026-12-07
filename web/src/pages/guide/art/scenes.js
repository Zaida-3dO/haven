/**
 * The guide's scene illustrations: one small isometric object per area and per
 * machine. A laptop for the smart home, a house for the physical things, a box
 * of drives for the NAS, and so on.
 *
 * Each scene is data, `{ viewBox, layers: [{ d, tone, line? }] }`, computed
 * once when this module loads and drawn by `draw.js` with `createElementNS`.
 * `tone` names a colour the stylesheet supplies (`top`/`left`/`right` are the
 * area's hue in light, half light and shade; `ptop`/`pleft`/`pright` the same
 * for neutral "paper" parts; `detail`, `glow`, `sheen` and `shadow` for the
 * rest), so one drawing works in both themes and in every area's colour.
 *
 * Layers are listed back to front. Nothing here moves: the guide animates only
 * when it carries information (see `motion.js`), and an illustration at rest is
 * not information.
 */

import {
  box,
  centre,
  circle,
  cylinder,
  onLeft,
  onRight,
  onTop,
  poly,
  project,
  ringOnRight,
  shadow,
} from './iso.js';

const VIEWBOX = '0 0 120 100';
const PAPER = ['ptop', 'pleft', 'pright'];

function house() {
  const o = centre(44, 36, 26, { lift: 18 });
  return [
    shadow([0, 0], [44, 36], o, 5),
    {
      d: poly(
        [
          [-2, -3, 24],
          [46, -3, 24],
          [46, 18, 44],
          [-2, 18, 44],
        ],
        o
      ),
      tone: 'right',
    },
    ...box([30, 5, 30], [5, 5, 18], o, PAPER),
    onLeft(36, [0, 44], [0, 26], o, 'pleft'),
    onRight(44, [0, 36], [0, 26], o, 'pright'),
    onLeft(36, [5, 13], [11, 19], o, 'glow'),
    onLeft(36, [16, 24], [11, 19], o, 'glow'),
    onLeft(36, [31, 39], [0, 16], o, 'detail'),
    onRight(44, [6, 14], [11, 19], o, 'glow'),
    onRight(44, [21, 29], [11, 19], o, 'glow'),
    {
      d: poly(
        [
          [44, 0, 26],
          [44, 36, 26],
          [44, 18, 43],
        ],
        o
      ),
      tone: 'pright',
    },
    onRight(46, [18, 39], [42, 44], o, 'right'),
    {
      d: poly(
        [
          [-2, 18, 44],
          [46, 18, 44],
          [46, 39, 24],
          [-2, 39, 24],
        ],
        o
      ),
      tone: 'top',
    },
    onLeft(39, [-2, 46], [22, 24], o, 'left'),
    {
      d: poly(
        [
          [46, 18, 44],
          [46, 39, 24],
          [46, 39, 22],
          [46, 18, 42],
        ],
        o
      ),
      tone: 'right',
    },
  ];
}

function laptop() {
  const o = centre(48, 36, 3, { lift: 32 });
  return [
    shadow([0, 0], [48, 34], o, 4),
    ...box([0, -2, 3], [48, 2, 32], o, ['ptop', 'detail', 'pright']),
    onLeft(0, [3, 45], [6, 32], o, 'glow'),
    onLeft(0, [6, 42], [21, 29], o, 'top'),
    onLeft(0, [6, 17], [9, 18], o, 'left'),
    onLeft(0, [19, 30], [9, 18], o, 'right'),
    onLeft(0, [32, 42], [9, 18], o, 'left'),
    ...box([0, 0, 0], [48, 34, 3], o, PAPER),
    onTop(3, [5, 43], [4, 19], o, 'pleft'),
    onTop(3, [18, 30], [22, 31], o, 'pleft'),
  ];
}

function desktop() {
  const o = centre(22, 38, 46);
  return [
    shadow([0, 0], [22, 38], o, 4),
    ...box([0, 0, 0], [22, 38, 46], o, ['ptop', 'pleft', 'right']),
    onRight(22, [3, 19], [20, 25], o, 'top'),
    ringOnRight(22, 28, 33, 6.5, o, 'glow'),
    ringOnRight(22, 28, 14, 6.5, o, 'glow'),
    ringOnRight(22, 28, 33, 1.8, o, 'glow'),
    ringOnRight(22, 28, 14, 1.8, o, 'glow'),
    onLeft(38, [4, 18], [39, 41.5], o, 'detail'),
    onLeft(38, [4, 18], [34, 36.5], o, 'detail'),
    onLeft(38, [9, 13], [24, 28], o, 'left'),
    onLeft(38, [4, 18], [6, 7.5], o, 'pright'),
    onLeft(38, [4, 18], [10, 11.5], o, 'pright'),
  ];
}

function nas() {
  const o = centre(40, 32, 30);
  const bays = [];
  for (let i = 0; i < 4; i += 1) {
    const x0 = 4 + i * 8.5;
    bays.push(onLeft(32, [x0, x0 + 7], [4, 25], o, 'detail'));
    bays.push(onLeft(32, [x0 + 1, x0 + 6], [7, 8.5], o, 'right'));
    bays.push(onLeft(32, [x0 + 2, x0 + 4.5], [21, 23], o, 'glow'));
  }
  const vents = [0, 1, 2, 3].map((k) =>
    onRight(40, [6, 26], [8 + k * 5, 9.5 + k * 5], o, 'detail')
  );
  return [
    shadow([0, 0], [40, 32], o, 4),
    ...box([0, 0, 0], [40, 32, 30], o),
    ...bays,
    ...vents,
    onTop(30, [6, 16], [4, 7], o, 'glow'),
  ];
}

function phone() {
  const o = centre(42, 16, 46);
  const tiles = [];
  const tones = ['left', 'top', 'right', 'top', 'left', 'right'];
  [
    [32, 38],
    [23, 29],
    [14, 20],
  ].forEach((z, row) => {
    tiles.push(onLeft(16, [5, 11.5], z, o, tones[row * 2]));
    tiles.push(onLeft(16, [14.5, 21], z, o, tones[row * 2 + 1]));
  });
  return [
    shadow([0, 0], [42, 16], o, 4),
    ...box([12, 0, 0], [30, 3, 32], o, ['ptop', 'detail', 'pright']),
    onLeft(3, [14, 40], [3, 29], o, 'top'),
    onLeft(3, [16, 38], [18, 26], o, 'glow'),
    ...box([0, 12, 0], [26, 4, 46], o, ['ptop', 'detail', 'pright']),
    onLeft(16, [2, 24], [5, 42], o, 'glow'),
    ...tiles,
  ];
}

function globe() {
  const cx = 60;
  const cy = 42;
  const r = 27;
  return [
    { d: 'M38 91a22 6 0 1 0 44 0a22 6 0 1 0 -44 0Z', tone: 'shadow' },
    { d: 'M44 85v4a16 5 0 0 0 32 0v-4Z', tone: 'pleft' },
    { d: 'M44 85a16 5 0 1 0 32 0a16 5 0 1 0 -32 0Z', tone: 'ptop' },
    { d: 'M58.5 68h3v17h-3Z', tone: 'pright' },
    {
      d: `M${cx} ${cy - r - 4}a${r + 4} ${r + 4} 0 0 1 0 ${2 * (r + 4)}`,
      tone: 'pright',
      line: true,
    },
    { d: circle(cx, cy, r), tone: 'left' },
    { d: 'M47 25c4-4 11-3 13 1s-1 8-6 8-8 3-10-1 1-6 3-8z', tone: 'top' },
    { d: 'M63 45c5-3 12-1 12 4s-4 10-9 9-6-5-5-8 0-4 2-5z', tone: 'top' },
    { d: 'M40 47c2-2 6-1 6 2s-3 5-5 4-3-4-1-6z', tone: 'top' },
    {
      d: `M${cx} ${cy - r}A${r} ${r} 0 0 1 ${cx} ${cy + r}A${r * 0.6} ${r} 0 0 0 ${cx} ${cy - r}Z`,
      tone: 'right',
    },
    { d: `M${cx - r + 1} ${cy}a${r - 1} 7 0 0 0 ${2 * (r - 1)} 0`, tone: 'glow', line: true },
    { d: `M${cx - 22} ${cy - 14}a22 5 0 0 0 44 0`, tone: 'glow', line: true },
    { d: `M${cx - 22} ${cy + 14}a22 5 0 0 0 44 0`, tone: 'glow', line: true },
    {
      d: `M${cx} ${cy - r}a12 ${r} 0 0 0 0 ${2 * r}a12 ${r} 0 0 0 0 ${-2 * r}`,
      tone: 'glow',
      line: true,
    },
    { d: circle(50, 31, 5), tone: 'sheen' },
  ];
}

function coins() {
  const o = [57.5, 33];
  const out = [];
  for (let i = 0; i < 4; i += 1) out.push(...cylinder([30, 2, i * 4.5], 13, 4, o));
  for (let i = 0; i < 3; i += 1) out.push(...cylinder([4, 26, i * 4.5], 13, 4, o));
  out.push(...cylinder([36, 36, 0], 13, 4, o));
  return [{ d: 'M24 78a36 10 0 1 0 72 0a36 10 0 1 0 -72 0Z', tone: 'shadow' }, ...out];
}

function folder() {
  const o = centre(42, 30, 26);
  return [
    shadow([0, 0], [40, 28], o, 4),
    ...box([0, 0, 0], [40, 28, 18], o, PAPER),
    onLeft(28, [13, 27], [6, 12], o, 'top'),
    onRight(40, [10, 18], [10, 13], o, 'detail'),
    ...box([-1, -1, 18], [42, 30, 6], o),
    ...box([5, 4, 24], [26, 18, 1], o, PAPER),
    onTop(25, [9, 27], [8, 9.2], o, 'pright'),
    onTop(25, [9, 23], [11.5, 12.7], o, 'pright'),
    onTop(25, [9, 25], [15, 16.2], o, 'pright'),
  ];
}

function people() {
  const o = [58, 55];
  const head = (x, y, z, tone) => {
    const [hx, hy] = project([x, y, z], o);
    return { d: circle(hx, hy, 9), tone };
  };
  return [
    shadow([16, -8], [20, 20], o, 0),
    shadow([-6, 14], [20, 20], o, 0),
    ...cylinder([26, 2, 0], 10, 26, o, PAPER),
    head(26, 2, 36, 'ptop'),
    ...cylinder([4, 24, 0], 10, 26, o),
    head(4, 24, 36, 'top'),
  ];
}

function router() {
  const o = centre(44, 26, 8, { lift: 30 });
  const [cx, cy] = project([22, 13, 22], o);
  const wave = (r) =>
    `M${(cx - r * 0.72).toFixed(1)} ${(cy - r * 0.69).toFixed(1)}A${r} ${r} 0 0 1 ${(cx + r * 0.72).toFixed(1)} ${(cy - r * 0.69).toFixed(1)}`;
  const leds = [0, 1, 2, 3, 4].map((i) => onLeft(26, [6 + i * 6, 8.5 + i * 6], [3.5, 5], o, 'top'));
  return [
    shadow([0, 0], [44, 26], o, 4),
    ...box([0, 0, 0], [44, 26, 8], o, PAPER),
    onLeft(26, [0, 44], [0, 1.5], o, 'left'),
    ...leds,
    ...box([4, 2, 8], [2.5, 2.5, 22], o, ['pright', 'detail', 'detail']),
    ...box([37, 2, 8], [2.5, 2.5, 22], o, ['pright', 'detail', 'detail']),
    { d: wave(6), tone: 'left', line: true },
    { d: wave(12), tone: 'left', line: true },
    { d: wave(18), tone: 'left', line: true },
  ];
}

function suitcase() {
  const o = centre(40, 16, 33, { lift: 9 });
  return [
    shadow([0, 0], [40, 16], o, 4),
    ...cylinder([4, 14, 0], 2.5, 3, o, ['detail', 'detail', 'detail']),
    ...cylinder([36, 14, 0], 2.5, 3, o, ['detail', 'detail', 'detail']),
    ...box([0, 0, 3], [40, 16, 30], o),
    onLeft(16, [9, 13], [3, 33], o, 'right'),
    onLeft(16, [27, 31], [3, 33], o, 'right'),
    onTop(33, [9, 13], [0, 16], o, 'right'),
    onTop(33, [27, 31], [0, 16], o, 'right'),
    ...box([15, 6, 33], [2, 2, 7], o, ['pright', 'detail', 'detail']),
    ...box([23, 6, 33], [2, 2, 7], o, ['pright', 'detail', 'detail']),
    ...box([15, 6, 40], [10, 2, 2], o, ['pright', 'detail', 'detail']),
  ];
}

function book() {
  const o = centre(40, 50, 14);
  return [
    shadow([0, 0], [40, 50], o, 4),
    ...box([0, 0, 0], [40, 50, 7], o, ['right', 'ptop', 'right']),
    onLeft(50, [1, 39], [2.2, 2.9], o, 'pright'),
    onLeft(50, [1, 39], [4.4, 5.1], o, 'pright'),
    ...box([3, 2, 7], [34, 44, 7], o, ['top', 'ptop', 'left']),
    onLeft(46, [4, 36], [9.2, 9.9], o, 'pright'),
    onLeft(46, [4, 36], [11.4, 12.1], o, 'pright'),
    onTop(14, [9, 31], [8, 18], o, 'glow'),
    onTop(14, [9, 25], [21, 23], o, 'left'),
  ];
}

function chip() {
  const o = centre(36, 36, 7);
  const pins = [];
  for (let i = 0; i < 6; i += 1) {
    const at = 4 + i * 5.4;
    pins.push(...box([at, 36, 0], [2, 3, 1.5], o, PAPER));
    pins.push(...box([36, at, 0], [3, 2, 1.5], o, PAPER));
  }
  return [
    shadow([0, 0], [36, 36], o, 5),
    ...box([0, 0, 0], [36, 36, 5], o, ['left', 'right', 'detail']),
    ...pins,
    onTop(5, [3, 10], [17, 19], o, 'top'),
    onTop(5, [26, 33], [17, 19], o, 'top'),
    onTop(5, [17, 19], [3, 10], o, 'top'),
    onTop(5, [17, 19], [26, 33], o, 'top'),
    ...box([10, 10, 5], [16, 16, 2], o, ['glow', 'top', 'left']),
    onTop(7, [13.5, 22.5], [13.5, 22.5], o, 'top'),
  ];
}

const BUILDERS = {
  house,
  laptop,
  desktop,
  nas,
  phone,
  globe,
  coins,
  folder,
  people,
  router,
  suitcase,
  book,
  chip,
};

/** The scenes, computed once. */
export const SCENES = Object.freeze(
  Object.fromEntries(
    Object.entries(BUILDERS).map(([key, build]) => [
      key,
      Object.freeze({ viewBox: VIEWBOX, layers: Object.freeze(build()) }),
    ])
  )
);

/** Other names content may use for the same thing. */
export const SCENE_ALIASES = Object.freeze({
  home: 'house',
  building: 'house',
  flat: 'house',
  wifi: 'router',
  internet: 'router',
  network: 'router',
  money: 'coins',
  bank: 'coins',
  card: 'coins',
  paperwork: 'folder',
  documents: 'folder',
  server: 'nas',
  pc: 'desktop',
  computer: 'desktop',
  tablet: 'phone',
  phones: 'phone',
  guide: 'book',
  ai: 'chip',
  'smart-home': 'laptop',
  person: 'people',
  away: 'suitcase',
  travel: 'suitcase',
  world: 'globe',
  outside: 'globe',
});

/** The scene for an icon key, or null when the key has none. */
export function sceneFor(key) {
  const name = String(key ?? '').toLowerCase();
  if (Object.hasOwn(SCENES, name)) return SCENES[name];
  if (Object.hasOwn(SCENE_ALIASES, name)) return SCENES[SCENE_ALIASES[name]] ?? null;
  return null;
}
