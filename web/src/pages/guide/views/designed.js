/**
 * The designed guide views: an interactive document rather than pages of text.
 *
 * Every level is a picture you can click into. The landing is a set of area
 * cards with their illustrations; an area opens into its cards (the house area
 * into a cut-away of the home with its things pinned in their rooms); a card
 * opens into its page, which leads with the facts and the buttons and keeps
 * the prose for last. The card you click grows into the page it opens, and
 * shrinks back when you go up (`motion.js`), so it is always clear where you
 * are and what sits inside what.
 *
 * Same seam as `plain.js` (which stays as the fallback): `views`, plus the
 * optional `transition` and `onLive` hooks. `transition` here also takes the
 * page's `ctx` (with `body`) as a fourth argument.
 */

import { el, svg } from '../../page-dom.js';
import { drawIcon, drawScene } from '../art/draw.js';
import { builtState, patchLive, statusChips, summaryMark } from '../live-badges.js';
import { armZoom, transition as zoomTransition } from '../motion.js';
import { renderMarkdown } from '../render-markdown.js';
import { houseView } from './house.js';
import { edgesOf, map as mapView, ringLayout } from './map.js';
import {
  actions,
  areaGroups,
  byArea,
  cardGrid,
  flowStrip,
  footer,
  glance,
  guideHref,
  guideLink,
  hueOf,
  pageHead,
  rowLink,
  sectionTitle,
  title,
  topBar,
} from './parts.js';

const RESULTS_MAX = 8;

function page(doc, kind, children) {
  return el('div', { class: `guide guide--d guide--${kind}`, children }, doc);
}

/* ── Landing ─────────────────────────────────────────────────────────── */

function emergencyStrip(doc, model) {
  const count = model.emergencyNodes().length;
  return guideLink(
    doc,
    '/guide/emergency',
    [
      el(
        'span',
        { class: 'guide-tile guide-zoom__art', children: [drawIcon(doc, 'lifebuoy')] },
        doc
      ),
      el(
        'span',
        {
          class: 'guide-strip__words',
          children: [
            el(
              'span',
              { class: 'guide-strip__title guide-zoom__title', text: 'Something wrong right now?' },
              doc
            ),
            el(
              'span',
              {
                class: 'guide-strip__subtitle',
                text: count
                  ? `The ${count === 1 ? 'page' : `${count} pages`} to open first, and what to do.`
                  : 'The pages to open first, and what to do.',
              },
              doc
            ),
          ],
        },
        doc
      ),
      drawIcon(doc, 'chevron', { className: 'guide-card__chevron' }),
    ],
    { className: 'guide-strip', zoom: 'emergency' }
  );
}

function haystack(model, node) {
  return [
    node.title,
    node.subtitle,
    node.provider,
    ...(node.keywords ?? []),
    ...model.breadcrumbs(node.path).map((c) => c.title),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** Every node matching all the words typed, best first (a title hit beats the rest). */
export function searchGuide(model, query) {
  const words = String(query ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return [];
  const scored = [];
  for (const node of model.allNodes()) {
    if (node === model.root) continue;
    const text = haystack(model, node);
    if (!words.every((w) => text.includes(w))) continue;
    const name = String(node.title).toLowerCase();
    const score = name.startsWith(words[0]) ? 0 : name.includes(words[0]) ? 1 : 2;
    scored.push([score, node]);
  }
  return scored.sort((a, b) => a[0] - b[0]).map(([, node]) => node);
}

function searchBox(doc, model) {
  const input = el(
    'input',
    {
      class: 'guide-search__input',
      attrs: {
        id: 'guide-search',
        type: 'search',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'Try “water”, “filter” or “shares”',
        'aria-controls': 'guide-search-results',
        'aria-describedby': 'guide-search-count',
      },
    },
    doc
  );
  const count = el(
    'p',
    { class: 'guide-search__count', attrs: { id: 'guide-search-count', 'aria-live': 'polite' } },
    doc
  );
  const results = el(
    'ul',
    { class: 'guide-rows guide-search__results', attrs: { id: 'guide-search-results' } },
    doc
  );

  const show = () => {
    const query = input.value.trim();
    const found = searchGuide(model, query);
    results.replaceChildren(
      ...found.slice(0, RESULTS_MAX).map((node, index) => rowLink(doc, model, node, { index }))
    );
    count.textContent = !query
      ? ''
      : found.length
        ? `${found.length} ${found.length === 1 ? 'match' : 'matches'}${found.length > RESULTS_MAX ? `, showing the first ${RESULTS_MAX}` : ''}`
        : 'Nothing matches that yet. Try another word, or pick an area below.';
  };
  input.addEventListener('input', show);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && input.value) {
      input.value = '';
      show();
    }
  });

  return el(
    'section',
    {
      class: 'guide-search',
      attrs: { role: 'search' },
      children: [
        el(
          'label',
          {
            class: 'guide-search__field',
            attrs: { for: 'guide-search' },
            children: [
              drawIcon(doc, 'search'),
              el('span', { class: 'guide-sr', text: 'Find anything in the guide' }, doc),
              input,
            ],
          },
          doc
        ),
        count,
        results,
      ],
    },
    doc
  );
}

/** A miniature of the map: the same machines, in the same places, joined the same way. */
function miniMap(doc, model) {
  const machines = model.root?.mapNodes ?? [];
  if (!machines.length)
    return el(
      'span',
      { class: 'guide-tile guide-zoom__art', children: [drawIcon(doc, 'network')] },
      doc
    );
  const ordered = [
    ...machines.filter((n) => /globe|world|outside/.test(String(n.icon ?? n.id))),
    ...machines.filter((n) => !/globe|world|outside/.test(String(n.icon ?? n.id))),
  ];
  const layout = ringLayout(ordered.length);
  const at = new Map(ordered.map((n, i) => [n.id, { x: layout[i].x * 1.6, y: layout[i].y }]));
  const size = 34;
  return svg(
    'svg',
    {
      class: 'guide-mini guide-zoom__art',
      attrs: { viewBox: '0 0 160 100', 'aria-hidden': 'true', focusable: 'false' },
      children: [
        ...edgesOf(ordered).map(([a, b]) =>
          svg(
            'line',
            {
              class: 'guide-mini__edge',
              attrs: { x1: at.get(a).x, y1: at.get(a).y, x2: at.get(b).x, y2: at.get(b).y },
            },
            doc
          )
        ),
        ...ordered.map((machine) => {
          const scene = drawScene(doc, machine.icon);
          const { x, y } = at.get(machine.id);
          scene.setAttribute('x', (x - size / 2).toFixed(1));
          scene.setAttribute('y', (y - size / 2).toFixed(1));
          scene.setAttribute('width', String(size));
          scene.setAttribute('height', String(size));
          scene.setAttribute('data-hue', 'teal');
          return scene;
        }),
      ],
    },
    doc
  );
}

function builtCard(doc, model) {
  const machines = model.root?.mapNodes ?? [];
  const state = builtState(model);
  return guideLink(
    doc,
    '/guide/map',
    [
      miniMap(doc, model),
      el(
        'span',
        {
          class: 'guide-built__words',
          children: [
            el(
              'span',
              { class: 'guide-built__title guide-zoom__title', text: "How it's built" },
              doc
            ),
            el(
              'span',
              {
                class: 'guide-built__subtitle',
                text: machines.length
                  ? `The ${machines.length} machines at home, what runs on each, and how they connect.`
                  : 'The machines at home and what runs on each.',
              },
              doc
            ),
            state ? summaryMark(doc, state, 'guide-built-state') : null,
          ],
        },
        doc
      ),
      drawIcon(doc, 'chevron', { className: 'guide-card__chevron' }),
    ],
    { className: 'guide-built', zoom: 'map' }
  );
}

function glossary(doc, model, entries) {
  if (!entries?.length) return null;
  const panel = el(
    'div',
    { class: 'guide-terms__panel', attrs: { id: 'guide-term-panel', 'aria-live': 'polite' } },
    doc
  );
  panel.hidden = true;
  const chips = entries.map((entry) =>
    el(
      'button',
      {
        class: 'guide-term',
        text: entry.term,
        attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'guide-term-panel' },
      },
      doc
    )
  );

  chips.forEach((chip, i) => {
    chip.addEventListener('click', () => {
      const open = chip.getAttribute('aria-expanded') === 'true';
      for (const other of chips) other.setAttribute('aria-expanded', 'false');
      if (open) {
        panel.hidden = true;
        panel.replaceChildren();
        return;
      }
      chip.setAttribute('aria-expanded', 'true');
      const entry = entries[i];
      const see = entry.see ? model.nodeByPath(entry.see) : null;
      panel.replaceChildren(
        el('p', { class: 'guide-terms__term', text: entry.term }, doc),
        el('p', { class: 'guide-terms__means', text: entry.means }, doc),
        see
          ? guideLink(
              doc,
              guideHref(see),
              [el('span', { text: `See ${see.title}` }, doc), drawIcon(doc, 'chevron')],
              {
                className: 'guide-inline-link',
                zoom: see.path,
              }
            )
          : null
      );
      panel.hidden = false;
    });
  });

  return el(
    'section',
    {
      class: 'guide-terms',
      attrs: { 'aria-labelledby': 'guide-terms-title' },
      children: [
        sectionTitle(doc, 'Words you will see', 'guide-terms-title'),
        el('div', { class: 'guide-terms__chips', children: chips }, doc),
        panel,
      ],
    },
    doc
  );
}

function landing(target, model, ctx) {
  const doc = ctx.documentRef;
  const root = model.root;
  const gaps = model.totalGaps();

  target.replaceChildren(
    page(doc, 'landing', [
      topBar(doc, model, { path: '' }),
      el(
        'header',
        {
          class: 'guide-hero',
          attrs: { 'data-hue': 'clay' },
          children: [
            drawScene(doc, root.icon ?? 'house', { className: 'guide-hero__art' }),
            el(
              'div',
              {
                class: 'guide-hero__words',
                children: [
                  title(doc, root.title, 'guide-hero__title'),
                  root.subtitle
                    ? el('p', { class: 'guide-hero__subtitle', text: root.subtitle }, doc)
                    : null,
                ],
              },
              doc
            ),
          ],
        },
        doc
      ),
      emergencyStrip(doc, model),
      searchBox(doc, model),
      el(
        'section',
        {
          class: 'guide-areas',
          attrs: { 'aria-labelledby': 'guide-areas-title' },
          children: [
            sectionTitle(doc, 'Pick an area', 'guide-areas-title'),
            cardGrid(doc, model, root.children ?? [], { big: true }),
          ],
        },
        doc
      ),
      builtCard(doc, model),
      glossary(doc, model, root.glossary),
      footer(doc, {
        extra: [
          guideLink(
            doc,
            '/guide/gaps',
            [
              drawIcon(doc, 'pencil'),
              el(
                'span',
                { text: gaps ? `Still to fill in: ${gaps}` : 'Nothing left to fill in' },
                doc
              ),
            ],
            { className: 'guide-foot__gaps', zoom: 'gaps' }
          ),
        ],
      }),
    ])
  );
  armZoom(target, ctx);
}

/* ── A section or an item ─────────────────────────────────────────────── */

function isHouseArea(node) {
  return !node.path.includes('/') && /^(house|home|flat)$/.test(String(node.icon ?? ''));
}

function siblings(doc, model, node) {
  const parentPath = node.path.split('/').slice(0, -1).join('/');
  const parent = model.nodeByPath(parentPath);
  const others = (parent?.children ?? []).filter((n) => n.path !== node.path);
  if (!parent || !parentPath || !others.length || others.length > 8) return null;
  return el(
    'section',
    {
      class: 'guide-also',
      attrs: { 'aria-labelledby': 'guide-also-title' },
      children: [
        sectionTitle(doc, `Also in ${parent.title}`, 'guide-also-title'),
        el(
          'ul',
          {
            class: 'guide-rows guide-rows--compact',
            children: others.map((n, index) => rowLink(doc, model, n, { index })),
          },
          doc
        ),
      ],
    },
    doc
  );
}

function node(target, model, ctx) {
  const doc = ctx.documentRef;
  const pageData = model.page;
  const item = model.nodeByPath(pageData.node.path) ?? pageData.node;
  const shown = { ...item, ...pageData.node };
  const isSection = shown.type === 'section';
  const kids = (pageData.children?.length ? pageData.children : (item.children ?? [])).map(
    (child) => model.nodeByPath(child.path) ?? child
  );
  const prose = pageData.body?.trim() ? renderMarkdown(pageData.body, { model, doc }) : null;

  const parts = isSection
    ? [
        pageHead(doc, model, shown, { chips: statusChips(doc, model, shown) }),
        flowStrip(doc, shown, ctx),
        // The way down comes first; the house model is the second way in,
        // for "where in the flat is that?".
        kids.length
          ? el(
              'section',
              {
                class: 'guide-kids',
                attrs: { 'aria-label': `In ${shown.title}` },
                children: [cardGrid(doc, model, kids)],
              },
              doc
            )
          : null,
        isHouseArea(shown) ? houseView(doc, model) : null,
        prose,
      ]
    : [
        pageHead(doc, model, shown, { chips: statusChips(doc, model, shown, { freshness: true }) }),
        actions(doc, shown),
        glance(doc, model, shown),
        flowStrip(doc, shown, ctx),
        prose,
        kids.length ? cardGrid(doc, model, kids) : null,
        siblings(doc, model, shown),
      ];

  const root = page(doc, isSection ? 'section' : 'item', [
    topBar(doc, model, { path: shown.path }),
    ...parts,
    footer(doc, { source: shown.source ?? 'Start here', scope: shown.scope }),
  ]);
  root.setAttribute('data-hue', hueOf(model, shown));
  target.replaceChildren(root);
  armZoom(target, ctx);
}

/* ── Lists: emergency, gaps ───────────────────────────────────────────── */

function listHead(doc, icon, hue, heading, subtitle, extra = null) {
  return el(
    'header',
    {
      class: 'guide-head',
      attrs: { 'data-hue': hue },
      children: [
        el(
          'span',
          {
            class: 'guide-tile guide-tile--large guide-head__art',
            children: [drawIcon(doc, icon)],
          },
          doc
        ),
        el(
          'div',
          {
            class: 'guide-head__words',
            children: [
              title(doc, heading),
              el('p', { class: 'guide-head__subtitle', text: subtitle }, doc),
              extra,
            ],
          },
          doc
        ),
      ],
    },
    doc
  );
}

function printButton(doc) {
  const button = el(
    'button',
    {
      class: 'guide-print',
      attrs: { type: 'button' },
      children: [drawIcon(doc, 'note'), el('span', { text: 'Print this page' }, doc)],
    },
    doc
  );
  button.addEventListener('click', () => (doc.defaultView ?? globalThis.window)?.print?.());
  return button;
}

function emergency(target, model, ctx) {
  const doc = ctx.documentRef;
  const groups = byArea(model, model.emergencyNodes());
  target.replaceChildren(
    page(doc, 'list guide--emergency', [
      topBar(doc, model, { here: 'Something wrong right now?' }),
      listHead(
        doc,
        'lifebuoy',
        'clay',
        'Something wrong right now?',
        'The pages to open first. Each one says what to do.',
        printButton(doc)
      ),
      ...(groups.length
        ? areaGroups(doc, model, groups)
        : [
            el(
              'p',
              { class: 'guide-quiet', text: 'Nothing is marked as an emergency page yet.' },
              doc
            ),
          ]),
      footer(doc),
    ])
  );
  armZoom(target, ctx);
}

function gaps(target, model, ctx) {
  const doc = ctx.documentRef;
  const total = model.totalGaps();
  const groups = byArea(model, model.gapNodes());
  target.replaceChildren(
    page(doc, 'list guide--gaps', [
      topBar(doc, model, { here: 'Still to fill in' }),
      listHead(
        doc,
        'pencil',
        'rose',
        'Still to fill in',
        total
          ? `${total} ${total === 1 ? 'thing' : 'things'} only the person who wrote this can fill in.`
          : 'Nothing is waiting to be filled in.'
      ),
      ...(groups.length
        ? areaGroups(doc, model, groups, (n) =>
            el('span', { class: 'guide-chip guide-chip--gap', text: `${n.gaps} to fill in` }, doc)
          )
        : []),
      footer(doc),
    ])
  );
  armZoom(target, ctx);
}

/* ── Nothing to show ──────────────────────────────────────────────────── */

function emptyState(doc, heading, line, href, label) {
  return page(doc, 'empty', [
    el(
      'div',
      {
        class: 'guide-empty',
        attrs: { 'data-hue': 'rose' },
        children: [
          drawScene(doc, 'book', { className: 'guide-empty__art' }),
          title(doc, heading, 'guide-empty__title'),
          el('p', { class: 'guide-empty__line', text: line }, doc),
          el('a', { class: 'guide-button', text: label, attrs: { href } }, doc),
        ],
      },
      doc
    ),
  ]);
}

function missing(target, model, ctx) {
  target.replaceChildren(
    emptyState(
      ctx.documentRef,
      "That page isn't in the guide",
      'It may have moved, or the link may be old.',
      '/guide',
      'Back to the guide'
    )
  );
}

function notConfigured(target, model, ctx) {
  target.replaceChildren(
    emptyState(
      ctx.documentRef,
      'The guide is not set up yet',
      'There is no guide content on this server yet.',
      '/',
      'Back to the dashboard'
    )
  );
}

function map(target, model, ctx) {
  mapView(target, model, ctx);
  armZoom(target, ctx);
}

export const views = Object.freeze({ landing, node, map, emergency, gaps, missing, notConfigured });

export const transition = zoomTransition;

/** A live poll landed: patch the marks in place, never redraw the page. */
export function onLive(target, model, ctx) {
  patchLive(target, model, ctx.documentRef);
}
