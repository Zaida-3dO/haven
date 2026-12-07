/**
 * The pieces every designed guide view is built from: the bar at the top, the
 * page head, the cards, the "at a glance" facts, the buttons, the flow strip,
 * the footer. One builder per piece, so the landing, the sections, the items,
 * the map and the lists cannot drift apart in how they look or what they say.
 *
 * Everything is `el()`/`svg()`: real nodes, `textContent`, no markup strings.
 */

import { el } from '../../page-dom.js';
import { drawIcon, drawScene, hasScene, hueForArea } from '../art/draw.js';
import { iconFor } from '../art/icons.js';
import { statusChips } from '../live-badges.js';
import { drawWhenSeen } from '../motion.js';
import { guideHref } from '../render-markdown.js';

export { guideHref };

/** The top-level area a node belongs to (itself, for an area). */
export function areaOf(model, node) {
  const first = String(node?.path ?? '').split('/')[0];
  return first ? model.nodeByPath(first) : null;
}

/** The hue an area, and everything inside it, is drawn in. */
export function hueOf(model, node) {
  const area = areaOf(model, node);
  if (!area) return 'clay';
  const position = (model.root?.children ?? []).indexOf(area);
  return hueForArea(area, position);
}

/**
 * The icon key to draw for a node: its own when the set knows it. An item with
 * none of its own gets a plain page, not its area's picture: the same chip on
 * every AI tool, or the same house on every appliance, told readers nothing.
 */
export function iconOf(model, node) {
  const own = node?.icon ?? null;
  if (own && (iconFor(own) || hasScene(own))) return own;
  return String(node?.path ?? '').includes('/') ? 'note' : own;
}

/** A link inside the guide. `zoom` makes it take part in the zoom (see motion.js). */
export function guideLink(doc, href, children, { className = '', zoom = null, label = null } = {}) {
  return el(
    'a',
    {
      class: `${className}${zoom !== null ? ' guide-zoom' : ''}`.trim(),
      attrs: { href, 'data-guide-card': zoom, 'aria-label': label },
      children: Array.isArray(children) ? children : [children],
    },
    doc
  );
}

/** An outbound link: a new tab, and no `window.opener` handed to the other site. */
export function outLink(doc, href, text, { primary = false } = {}) {
  return el(
    'a',
    {
      class: 'guide-button',
      attrs: {
        href,
        target: '_blank',
        rel: 'noopener noreferrer',
        'data-primary': primary ? 'yes' : null,
      },
      children: [el('span', { text }, doc), drawIcon(doc, 'external')],
    },
    doc
  );
}

/**
 * The bar above every view: where you are, and the way up.
 *
 * - A node (`path` given, `''` for the landing): its trail, the root shown as
 *   "Guide" (its own title is the long sentence on the landing).
 * - Any other view (`path` null): Guide, then `extra` links, then `here`.
 */
export function topBar(doc, model, { path = null, here = null, extra = [] } = {}) {
  const item = (child) => el('li', { children: [child] }, doc);
  const crumb = (href, text, zoom) =>
    guideLink(doc, href, el('span', { text }, doc), { className: 'guide-crumb', zoom });
  const current = (text) =>
    el(
      'span',
      { class: 'guide-crumb guide-crumb--here', text, attrs: { 'aria-current': 'page' } },
      doc
    );

  const links = [];
  if (path === '') {
    links.push(current('Guide'));
  } else if (path !== null) {
    const trail = model.breadcrumbs(path);
    trail
      .slice(0, -1)
      .forEach((step) =>
        links.push(
          step.path
            ? crumb(`/guide/${step.path}`, step.title, step.path)
            : crumb('/guide', 'Guide', '')
        )
      );
    links.push(current(trail.at(-1)?.title ?? here ?? ''));
  } else {
    links.push(crumb('/guide', 'Guide', ''), ...extra);
    if (here) links.push(current(here));
  }

  return el(
    'nav',
    {
      class: 'guide-bar',
      attrs: { 'aria-label': 'Breadcrumb' },
      children: [
        el(
          'ol',
          {
            class: 'guide-bar__trail',
            children: [
              item(
                el(
                  'a',
                  {
                    class: 'guide-crumb guide-crumb--home',
                    text: 'Dashboard',
                    attrs: { href: '/' },
                  },
                  doc
                )
              ),
              ...links.map(item),
            ],
          },
          doc
        ),
      ],
    },
    doc
  );
}

/** The `h1` the router moves focus to after a navigation. */
export function title(doc, text, className = 'guide-head__title') {
  return el(
    'h1',
    { class: className, text, attrs: { 'data-route-focus': '', tabindex: '-1' } },
    doc
  );
}

/**
 * A page head: the picture (a scene when the node has one, else its icon in a
 * tile), the title and the one-line subtitle. The picture and title carry the
 * classes the zoom names, so a card morphs into exactly this.
 */
export function pageHead(doc, model, node, { chips = null, scene = true, headTitle = null } = {}) {
  const key = iconOf(model, node);
  const art =
    scene && hasScene(key)
      ? drawScene(doc, key, { className: 'guide-head__art' })
      : el(
          'span',
          { class: 'guide-tile guide-tile--large guide-head__art', children: [drawIcon(doc, key)] },
          doc
        );
  return el(
    'header',
    {
      class: 'guide-head',
      attrs: { 'data-hue': hueOf(model, node) },
      children: [
        art,
        el(
          'div',
          {
            class: 'guide-head__words',
            children: [
              title(doc, headTitle ?? node.title),
              node.subtitle
                ? el('p', { class: 'guide-head__subtitle', text: node.subtitle }, doc)
                : null,
              chips,
            ],
          },
          doc
        ),
      ],
    },
    doc
  );
}

function countLine(node) {
  const children = node.children ?? [];
  if (!children.length) return null;
  return children.length === 1 ? '1 page' : `${children.length} pages`;
}

/** The money figure on a card or row: the amount, with how often under it. */
function figureOf(doc, node) {
  if (!node.amount) return null;
  return el(
    'span',
    {
      class: 'guide-figure',
      children: [
        el('span', { class: 'guide-figure__amount', text: node.amount }, doc),
        node.cadence
          ? el('span', { class: 'guide-figure__cadence', text: node.cadence }, doc)
          : null,
      ],
    },
    doc
  );
}

/**
 * A card that opens a node. `big` cards (the landing's areas) carry a scene;
 * the rest carry their icon in a tinted tile. Every card is one real link.
 */
export function nodeCard(doc, model, node, { big = false, index = 0 } = {}) {
  const key = iconOf(model, node);
  const art = big
    ? drawScene(doc, key, { className: 'guide-zoom__art' })
    : el('span', { class: 'guide-tile guide-zoom__art', children: [drawIcon(doc, key)] }, doc);
  const meta = [
    statusChips(doc, model, node, { compact: true }),
    node.gaps
      ? el('span', { class: 'guide-chip guide-chip--gap', text: `${node.gaps} to fill in` }, doc)
      : null,
    node.type === 'section' && countLine(node)
      ? el('span', { class: 'guide-card__count', text: countLine(node) }, doc)
      : null,
  ].filter(Boolean);

  return el(
    'li',
    {
      class: 'guide-cards__item',
      attrs: { style: `--i: ${Math.min(index, 5)}` },
      children: [
        guideLink(
          doc,
          guideHref(node),
          [
            art,
            el(
              'span',
              {
                class: 'guide-card__words',
                children: [
                  el(
                    'span',
                    { class: 'guide-card__title guide-zoom__title', text: node.title },
                    doc
                  ),
                  node.subtitle
                    ? el('span', { class: 'guide-card__subtitle', text: node.subtitle }, doc)
                    : null,
                  meta.length
                    ? el('span', { class: 'guide-card__meta', children: meta }, doc)
                    : null,
                ],
              },
              doc
            ),
            big ? null : figureOf(doc, node),
            big ? null : drawIcon(doc, 'chevron', { className: 'guide-card__chevron' }),
          ],
          { className: `guide-card${big ? ' guide-card--area' : ''}`, zoom: node.path }
        ),
      ],
    },
    doc
  );
}

/** A grid of cards. */
export function cardGrid(doc, model, nodes, { big = false, label = null } = {}) {
  return el(
    'ul',
    {
      class: `guide-cards${big ? ' guide-cards--areas' : ''}`,
      attrs: { 'aria-label': label },
      children: nodes.map((node, index) => {
        const item = nodeCard(doc, model, node, { big, index });
        item.setAttribute('data-hue', hueOf(model, node));
        return item;
      }),
    },
    doc
  );
}

const OWNER_WORDS = { both: 'Both of you' };

const plainName = (text) =>
  String(text ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/^the\s+/, '')
    .trim();

/** Whether an item IS the machine it says it runs on ("The NAS" on the NAS). */
function isTheMachine(node, machine) {
  if (!machine) return false;
  return (
    node.slug === machine.id ||
    plainName(node.title) === plainName(machine.label) ||
    plainName(node.name) === plainName(machine.label)
  );
}

/** The "at a glance" facts, each a labelled row with its icon. */
export function glance(doc, model, node) {
  const machine = node.runsOn
    ? (model.root?.mapNodes ?? []).find((m) => m.id === node.runsOn)
    : null;
  // A machine's own page does not need to say it runs on itself.
  const runsOn = node.runsOn && !isTheMachine(node, machine) ? node.runsOn : null;
  const rows = [
    ['provider', 'Provider', 'building', node.provider],
    ['moneyFrom', 'Paid from', 'bank', node.moneyFrom],
    ['moneyTo', 'Money goes to', 'bank', node.moneyTo],
    ['loginLivesIn', 'Login lives in', 'key', node.loginLivesIn],
    ['automatic', 'Automatic', 'repeat', node.automatic],
    ['amount', 'Amount', 'coins', node.amount],
    // With an amount, the cadence sits beside it rather than in a row of its own.
    ['cadence', 'How often', 'calendar', node.amount ? null : node.cadence],
    [
      'owner',
      'Who handles it',
      'user',
      node.owner ? (OWNER_WORDS[String(node.owner).toLowerCase()] ?? node.owner) : null,
    ],
    ['runsOn', 'Runs on', 'nas', runsOn ? (machine?.label ?? runsOn) : null],
    ['room', 'Room', 'door', node.room],
  ].filter(([, , , value]) => value);
  if (!rows.length) return null;

  return el(
    'section',
    {
      class: 'guide-glance',
      attrs: { 'aria-labelledby': 'guide-glance-title' },
      children: [
        el(
          'h2',
          {
            class: 'guide-section-title',
            text: 'At a glance',
            attrs: { id: 'guide-glance-title' },
          },
          doc
        ),
        el(
          'dl',
          {
            class: 'guide-glance__list',
            children: rows.map(([key, label, icon, value]) =>
              el(
                'div',
                {
                  class: 'guide-glance__row',
                  children: [
                    el(
                      'dt',
                      { children: [drawIcon(doc, icon), el('span', { text: label }, doc)] },
                      doc
                    ),
                    el(
                      'dd',
                      {
                        children: [
                          key === 'amount' && node.cadence
                            ? el(
                                'span',
                                {
                                  class: 'guide-glance__figure',
                                  children: [
                                    el('strong', { text: value }, doc),
                                    el('span', { text: node.cadence }, doc),
                                  ],
                                },
                                doc
                              )
                            : key === 'runsOn' && machine
                              ? guideLink(
                                  doc,
                                  `/guide/map/${encodeURIComponent(machine.id)}`,
                                  el('span', { text: value }, doc),
                                  {
                                    className: 'guide-inline-link',
                                  }
                                )
                              : el('span', { text: value }, doc),
                        ],
                      },
                      doc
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
}

/** The big buttons: the main link first ("Open Example Water Co"), then the extras. */
export function actions(doc, node) {
  // A link only the person who runs the thing needs is a quiet line of text:
  // an orange button would invite everyone to a login the page says to avoid.
  const main = node.link
    ? node.adminOnly
      ? null
      : outLink(doc, node.link, `Open ${node.provider ?? node.title}`, { primary: true })
    : null;
  const buttons = [
    main,
    ...(node.links ?? []).map((extra) => outLink(doc, extra.url, extra.label)),
  ].filter(Boolean);
  const quiet =
    node.link && node.adminOnly
      ? el(
          'p',
          {
            class: 'guide-admin-link',
            children: [
              el(
                'a',
                {
                  class: 'guide-inline-link',
                  text: 'Admin page (not needed day to day)',
                  attrs: { href: node.link, target: '_blank', rel: 'noopener noreferrer' },
                },
                doc
              ),
            ],
          },
          doc
        )
      : null;
  if (!buttons.length && !quiet) return null;
  return el('div', { class: 'guide-actions', children: [...buttons, quiet].filter(Boolean) }, doc);
}

const ARROW = /\s*(?:→|⟶|->|=>)\s*/;

const named = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * A flow as chains of steps, with the labels between them.
 *
 * A flow is a list of edges, and edges only join where one ends and the next
 * begins. `A → B` then `C → D` is two journeys, not one line through all four:
 * a new chain starts whenever an edge's `from` is not the step before it. An
 * entry is a `{ from, to, label }` edge, a whole edge written as text
 * (`"A → B"`), or a plain name that carries on from the last step.
 *
 * @returns {{ name: string, via: string|null }[][]} chains of two steps or more
 */
export function flowChains(flow) {
  const chains = [];
  const last = () => chains.at(-1)?.at(-1)?.name;
  const edge = (from, to, label = null) => {
    if (!from || !to) return;
    if (last() !== from) chains.push([{ name: from, via: null }]);
    chains.at(-1).push({ name: to, via: label || null });
  };

  for (const entry of flow ?? []) {
    if (typeof entry === 'string') {
      const parts = entry.split(ARROW).map(named).filter(Boolean);
      if (parts.length === 1) {
        if (chains.length) chains.at(-1).push({ name: parts[0], via: null });
        else chains.push([{ name: parts[0], via: null }]);
      }
      for (let i = 0; i < parts.length - 1; i += 1) edge(parts[i], parts[i + 1]);
    } else if (entry && typeof entry === 'object') {
      edge(named(entry.from), named(entry.to), named(entry.label));
    }
  }
  return chains.filter((chain) => chain.length >= 2);
}

/** The first chain of a flow (kept for callers that draw one line). */
export function flowSteps(flow) {
  return flowChains(flow)[0] ?? [];
}

/** The node a flow step names, when a title or a note name matches it. */
function nodeNamed(model, name) {
  const wanted = name.toLowerCase();
  const byName = model.nodeByName?.(name);
  if (byName && byName !== model.root) return byName;
  return (
    (model.allNodes?.() ?? []).find(
      (n) => n !== model.root && String(n.title ?? '').toLowerCase() === wanted
    ) ?? null
  );
}

/**
 * The flow strips: where money (or data) goes, one chain after another, with an
 * arrow that draws once in its direction the first time it is seen. A step that
 * names a page in the guide is a link to it.
 */
export function flowStrip(doc, model, node, ctx) {
  const chains = flowChains(node.flow);
  if (!chains.length) return null;

  const lists = chains.map((steps) => {
    const list = el(
      'ol',
      {
        class: 'guide-flow',
        attrs: { 'aria-label': 'How the money moves' },
        children: steps.map((step, index) => {
          const target = nodeNamed(model, step.name);
          const label = el('span', { class: 'guide-flow__name', text: step.name }, doc);
          return el(
            'li',
            {
              class: 'guide-flow__step',
              attrs: { style: `--i: ${index}` },
              children: [
                index > 0
                  ? el(
                      'span',
                      {
                        class: 'guide-flow__link',
                        children: [
                          el(
                            'span',
                            { class: 'guide-flow__line', attrs: { 'aria-hidden': 'true' } },
                            doc
                          ),
                          step.via
                            ? el('span', { class: 'guide-flow__via', text: step.via }, doc)
                            : null,
                        ],
                      },
                      doc
                    )
                  : null,
                target && target.path !== node.path
                  ? guideLink(doc, guideHref(target), label, { className: 'guide-flow__open' })
                  : label,
              ],
            },
            doc
          );
        }),
      },
      doc
    );
    drawWhenSeen(list, ctx);
    return list;
  });

  return el(
    'section',
    {
      class: 'guide-flow-box',
      children: [
        el(
          'h2',
          {
            class: 'guide-section-title',
            children: [drawIcon(doc, 'flow'), el('span', { text: 'How the money moves' }, doc)],
          },
          doc
        ),
        ...lists,
      ],
    },
    doc
  );
}

/** A section heading in the guide's small-caps style. */
export function sectionTitle(doc, text, id = null) {
  return el('h2', { class: 'guide-section-title', text, attrs: { id } }, doc);
}

/** The quiet footer: where the offline copy is, and whether it carries over a move. */
export function footer(doc, { source = 'Start here', scope = null, extra = [] } = {}) {
  const scopeWords =
    scope === 'portable' ? 'Carries over if you move' : scope === 'flat' ? 'This flat only' : null;
  return el(
    'footer',
    {
      class: 'guide-foot',
      children: [
        el(
          'p',
          {
            class: 'guide-foot__offline',
            children: [
              drawIcon(doc, 'offline'),
              el('span', { text: `Offline copy: Pinky › Home › Haven guide › ${source}` }, doc),
            ],
          },
          doc
        ),
        scopeWords
          ? el('p', { class: `guide-badge guide-badge--${scope}`, text: scopeWords }, doc)
          : null,
        ...extra,
      ],
    },
    doc
  );
}

/** Group nodes under their top-level area, in tree order. */
export function byArea(model, nodes) {
  const groups = new Map();
  for (const node of nodes) {
    const area = areaOf(model, node) ?? model.root;
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push(node);
  }
  return [...groups.entries()];
}

/** "Money › Stocks and shares": where a node sits, without the root or itself. */
export function trailOf(model, node) {
  return model
    .breadcrumbs(node.path)
    .slice(1, -1)
    .map((crumb) => crumb.title)
    .join(' › ');
}

/**
 * A row in a list view (emergency, gaps, search): icon, title, where it is, and
 * a mark. `showTrail: false` leaves out where it is, for a list that already
 * says (the siblings under "Also in Bills").
 */
export function rowLink(
  doc,
  model,
  node,
  { note = null, index = 0, showTrail = true, noteBelow = false } = {}
) {
  const trail = showTrail ? trailOf(model, node) : '';
  return el(
    'li',
    {
      class: 'guide-rows__item',
      attrs: { 'data-hue': hueOf(model, node), style: `--i: ${Math.min(index, 5)}` },
      children: [
        guideLink(
          doc,
          guideHref(node),
          [
            el(
              'span',
              {
                class: 'guide-tile guide-tile--small guide-zoom__art',
                children: [drawIcon(doc, iconOf(model, node))],
              },
              doc
            ),
            el(
              'span',
              {
                class: 'guide-row__words',
                children: [
                  el(
                    'span',
                    { class: 'guide-row__title guide-zoom__title', text: node.title },
                    doc
                  ),
                  node.subtitle
                    ? el('span', { class: 'guide-row__subtitle', text: node.subtitle }, doc)
                    : null,
                  trail ? el('span', { class: 'guide-row__trail', text: trail }, doc) : null,
                  noteBelow ? note : null,
                ],
              },
              doc
            ),
            figureOf(doc, node),
            noteBelow ? null : note,
            drawIcon(doc, 'chevron', { className: 'guide-card__chevron' }),
          ],
          { className: 'guide-row', zoom: node.path }
        ),
      ],
    },
    doc
  );
}

/** Rows grouped under area headings. */
export function areaGroups(doc, model, groups, note = () => null, { noteBelow = false } = {}) {
  return groups.map(([area, nodes]) =>
    el(
      'section',
      {
        class: 'guide-group',
        attrs: { 'data-hue': hueOf(model, area) },
        children: [
          el(
            'h2',
            {
              class: 'guide-group__title',
              children: [
                el(
                  'span',
                  { class: 'guide-tile guide-tile--tiny', children: [drawIcon(doc, area?.icon)] },
                  doc
                ),
                el('span', { text: area?.path ? area.title : 'General' }, doc),
              ],
            },
            doc
          ),
          el(
            'ul',
            {
              class: 'guide-rows',
              children: nodes.map((node, index) =>
                rowLink(doc, model, node, { note: note(node), index, noteBelow })
              ),
            },
            doc
          ),
        ],
      },
      doc
    )
  );
}
