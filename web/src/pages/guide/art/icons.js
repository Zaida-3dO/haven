/**
 * The guide's small icons: one line drawing per kind of thing (a water drop for
 * water, a flame for heating, a bolt for electricity…), on a 24-unit grid,
 * stroked at the same weight with round ends so they read as one set.
 *
 * Drawn for this guide rather than taken from an icon pack, so there is no
 * licence to carry and no file to fetch. Each entry is path data only; `draw.js`
 * turns it into an `<svg>` with `createElementNS`.
 */

export const ICONS = Object.freeze({
  water: 'M12 3c3.6 4.3 6 7.7 6 10.8a6 6 0 0 1-12 0C6 10.7 8.4 7.3 12 3z',
  flame:
    'M12 2.5c.8 3.2 5.5 5.6 5.5 11a5.5 5.5 0 0 1-11 0c0-2.6 1.4-4.3 2.8-5.3.1 1.8.9 3 2.2 3.3-.8-2.8-.6-6.2.5-9z',
  bolt: 'M13 2 4.5 14H11l-1 8 8.5-12H12l1-8z',
  wifi: 'M2 8.8a15 15 0 0 1 20 0M5 12.4a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01',
  shield: 'M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3z',
  calendar: 'M4 6h16v15H4zM4 10.5h16M8.5 3v4.5M15.5 3v4.5',
  filter: 'M3 5h18l-7 8.5V20l-4-2v-4.5L3 5z',
  sprout:
    'M12 21v-9M12 12c0-4-3-6.5-7.5-6.5 0 4 3 6.5 7.5 6.5zM12 10c0-3.5 2.5-6.5 7.5-6.5 0 4-3 6.5-7.5 6.5z',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.6 1 2.5h6c0-.9.2-1.7 1-2.5A6 6 0 0 0 12 3z',
  thermometer: 'M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 15v-5',
  lock: 'M5.5 11h13v10h-13zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15L6 16zM10 21h4',
  camera: 'M3.5 8h3.8L9 5.5h6L16.7 8h3.8v11h-17zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  speaker: 'M7 3h10v18H7zM12 17.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 7h.01',
  chip: 'M7 7h10v10H7zM10 10h4v4h-4zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  bank: 'M3 10 12 4l9 6M5 10v8M9.7 10v8M14.3 10v8M19 10v8M3 21h18',
  card: 'M3 6h18v12H3zM3 10h18M7 14.5h3',
  coins:
    'M12 3.5c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6.5v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5M4 11.5v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5',
  folder: 'M3 6.5V19h18V8.5h-9l-2-3H3z',
  house: 'M3 11 12 4l9 7M5.5 9.5V20h13V9.5M10 20v-5.5h4V20',
  laptop: 'M5 5h14v10H5zM2.5 19h19l-2-4h-15z',
  nas: 'M4 4h16v7H4zM4 13h16v7H4zM8 7.5h.01M8 16.5h.01M12 7.5h4M12 16.5h4',
  book: 'M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 1h12v-3M9 7.5h6',
  car: 'M5 16v-5l2-5h10l2 5v5zM5 16v2.5h3V16M16 16v2.5h3V16M5 11h14M8 13.5h.01M16 13.5h.01',
  building: 'M5 21V4h10v17M15 9h4v12M3 21h18M8 7.5h1M11 7.5h1M8 11h1M11 11h1M8 14.5h1M11 14.5h1',
  phone: 'M7.5 2.5h9v19h-9zM11 18.5h2',
  globe:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.4 2.5 3.5 5.5 3.5 9s-1.1 6.5-3.5 9c-2.4-2.5-3.5-5.5-3.5-9S9.6 5.5 12 3z',
  people:
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.3c2 .8 3.5 2.9 3.5 5.7',
  suitcase: 'M4 8h16v12H4zM9 8V5h6v3M9 8v12M15 8v12',
  desktop: 'M3 4h18v12H3zM8 20.5h8M12 16v4.5',
  router: 'M3 13h18v6H3zM7 16h.01M11 16h.01M7 13 5 6M17 13l2-7',
  note: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  lifebuoy:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6',
  network:
    'M12 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM5 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM19 21a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM10.8 7.7 6.2 16.3M13.2 7.7l4.6 8.6M7.5 18.5h9',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  chevron: 'M9 6l6 6-6 6',
  external: 'M7 17 17 7M8.5 7H17v8.5',
  back: 'M19 12H5M11 6l-6 6 6 6',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  offline: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  user: 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 21c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5',
  key: 'M8 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM11.5 12H21M17.5 12v3M20.5 12v2.5',
  repeat: 'M17 2.5l3 3-3 3M4 11.5v-2a4 4 0 0 1 4-4h12M7 21.5l-3-3 3-3M20 12.5v2a4 4 0 0 1-4 4H4',
  door: 'M6 21V3h12v18M3 21h18M14.5 12h.01',
  flow: 'M4 7h11M12 4l3 3-3 3M20 17H9M12 14l-3 3 3 3',

  // From Lucide (ISC licence, art/LICENSE-lucide.txt). Circles and rectangles are
  // rewritten as path data so every icon stays a single <path>.
  'trending-up':
    'M16 7h6v6M22 7l-8.5 8.5-5-5L2 17',
  'bot':
    'M12 8V4H8M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-8a2 2 0 0 1 2 -2zM2 14h2M20 14h2M15 13v2M9 13v2',
  'message':
    'M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092 10 10 0 1 0-4.777-4.719',
  'ship-wheel':
    'M4 12a8 8 0 1 0 16 0a8 8 0 1 0 -16 0M12 2v7.5M19 5l-5.23 5.23M22 12h-7.5M19 19l-5.23-5.23M12 14.5V22M10.23 13.77 5 19M9.5 12H2M10.23 10.23 5 5M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0 -5 0',
  'brain':
    'M12 18V5M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4M17.707 6.294A3 3 0 1 0 12 5a3 3 0 1 0-5.707 1.294M17.996 5.125a4 4 0 0 1 2.526 5.77M18 18a4 4 0 0 0 2-7.465M19.967 17.482a4 4 0 1 1-7.967.517 4 4 0 1 1-7.967-.517M6 18a4 4 0 0 1-2-7.465M6.004 5.125a4 4 0 0 0-2.526 5.77',
  'gauge':
    'M12 14l 4-4M3.34 19a10 10 0 1 1 17.32 0',
  'cloud':
    'M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9',
  'pie-chart':
    'M21 12c.552 0 1.005-.449.95-.998a10 10 0 0 0-8.953-8.951c-.55-.055-.998.398-.998.95v8a1 1 0 0 0 1 1zM21.21 15.89A10 10 0 1 1 8 2.83',
  'plug':
    'M12 22v-5M15 8V2M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1zM9 8V2',
  'wrench':
    'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z',
  'washing-machine':
    'M3 6h3M17 6h.01M5 2h14a2 2 0 0 1 2 2v16a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-16a2 2 0 0 1 2 -2zM7 13a5 5 0 1 0 10 0a5 5 0 1 0 -10 0M12 18a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5',
  'apartment':
    'M10 12h4M10 8h4M14 21v-3a2 2 0 0 0-4 0v3M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16',
  'check-circle':
    'M2 12a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M16 9l-5.5 5.5L8 12',
});

/** Other names content may use for the same icon. */
export const ICON_ALIASES = Object.freeze({
  'water-drop': 'water',
  drop: 'water',
  heating: 'flame',
  gas: 'flame',
  boiler: 'flame',
  electricity: 'bolt',
  power: 'bolt',
  internet: 'wifi',
  insurance: 'shield',
  security: 'shield',
  date: 'calendar',
  dates: 'calendar',
  plant: 'sprout',
  plants: 'sprout',
  light: 'bulb',
  lights: 'bulb',
  temperature: 'thermometer',
  alarm: 'bell',
  photos: 'camera',
  voice: 'speaker',
  ai: 'chip',
  money: 'coins',
  paperwork: 'folder',
  documents: 'folder',
  home: 'house',
  flat: 'house',
  'smart-home': 'laptop',
  server: 'nas',
  guide: 'book',
  manual: 'book',
  computer: 'desktop',
  pc: 'desktop',
  tablet: 'phone',
  phones: 'phone',
  world: 'globe',
  outside: 'globe',
  person: 'people',
  away: 'suitcase',
  travel: 'suitcase',
  emergency: 'lifebuoy',
  map: 'network',
  shares: 'trending-up',
  stocks: 'trending-up',
  investing: 'trending-up',
  patrick: 'bot',
  assistant: 'bot',
  chat: 'message',
  helm: 'ship-wheel',
  strata: 'brain',
  gpu: 'gauge',
  claude: 'cloud',
  fynance: 'pie-chart',
  finance: 'pie-chart',
  mcp: 'plug',
  repair: 'wrench',
  fix: 'wrench',
  appliances: 'washing-machine',
  laundry: 'washing-machine',
  tower: 'apartment',
  done: 'check-circle',
  ok: 'check-circle',
});

/** The path data for an icon key, or null when it is not in the set. */
export function iconFor(key) {
  const name = String(key ?? '').toLowerCase();
  // Own properties only: `icon: constructor` must not find Object's.
  if (Object.hasOwn(ICONS, name)) return ICONS[name];
  if (Object.hasOwn(ICON_ALIASES, name)) return ICONS[ICON_ALIASES[name]] ?? null;
  return null;
}
