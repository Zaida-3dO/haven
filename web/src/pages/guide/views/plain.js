/**
 * The plain guide views: unstyled-looking, unanimated, complete.
 *
 * These exist so the engine is usable end to end before any design lands, and
 * so there is always a working fallback. The designed views replace them by
 * changing one import in `page.js`; nothing else in the guide knows which set
 * it is drawing.
 *
 * The seam, exactly (docs/GUIDE-CONTENT.md):
 *
 *   views = { landing, node, map, emergency, gaps, missing, notConfigured }
 *     each (target, model, ctx) => void, replacing `target`'s children
 *   transition (optional) = (from, to, apply) => void
 *     wraps the swap between two routes; `apply()` does it. `from` and `to` are
 *     `{ view, route }`. Absent → the page just calls `apply()`.
 *   onLive (optional) = (target, model, ctx) => void
 *     patches live badges in place when a poll lands; absent → the page
 *     re-renders the current view.
 */

import { el } from '../../page-dom.js';
import { guideHref, renderMarkdown } from '../render-markdown.js';

const MONTHS = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

export function describeChecked(node) {
  if (!node.lastChecked) return 'Not dated';
  return `Checked ${MONTHS.format(new Date(`${node.lastChecked}T00:00:00Z`))}`;
}

const SERVICE_WORDS = { up: 'Running', down: 'Down', unknown: 'Not checked' };

/** The words a view shows for a node's freshness and live state. */
export function describeNode(model, node) {
  const fresh = model.freshness(node);
  const service = model.liveState(node);
  const drift = model.drift(node);
  return {
    freshness: fresh === 'due' ? 'Due a check' : describeChecked(node),
    service: service ? SERVICE_WORDS[service.state] : null,
    value: service?.value ?? null,
    drift:
      drift === 'down'
        ? 'Expected running · down now'
        : drift === 'link-broken'
          ? 'Link may have moved'
          : null,
  };
}

function link(doc, href, text, className = 'guide-link') {
  return el('a', { class: className, text, attrs: { href } }, doc);
}

function heading(doc, text) {
  // `data-route-focus` is where the router puts keyboard focus after a click.
  return el(
    'h1',
    { class: 'guide-title', text, attrs: { 'data-route-focus': '', tabindex: '-1' } },
    doc
  );
}

function nodeList(doc, nodes) {
  return el(
    'ul',
    {
      class: 'guide-cards',
      children: nodes.map((node) =>
        el(
          'li',
          {
            children: [
              link(doc, guideHref(node), node.title, 'guide-card'),
              node.subtitle
                ? el('span', { class: 'guide-card__subtitle', text: ` ${node.subtitle}` }, doc)
                : null,
            ],
          },
          doc
        )
      ),
    },
    doc
  );
}

function breadcrumbs(doc, model, path) {
  const trail = model.breadcrumbs(path);
  return el(
    'nav',
    {
      class: 'guide-crumbs',
      attrs: { 'aria-label': 'Breadcrumb' },
      children: trail.flatMap((crumb, index) => [
        index > 0 ? doc.createTextNode(' › ') : null,
        index === trail.length - 1
          ? el('span', { text: crumb.title, attrs: { 'aria-current': 'page' } }, doc)
          : link(doc, crumb.path ? `/guide/${crumb.path}` : '/guide', crumb.title),
      ]),
    },
    doc
  );
}

function areaOf(model, node) {
  return model.nodeByPath(node.path.split('/')[0]);
}

function landing(target, model, ctx) {
  const doc = ctx.documentRef;
  const root = model.root;
  const gaps = model.totalGaps();

  const head = [
    heading(doc, root.title),
    root.subtitle ? el('p', { class: 'guide-lede', text: root.subtitle }, doc) : null,
    el(
      'p',
      {
        class: 'guide-quick',
        children: [
          link(doc, '/guide/emergency', 'Something wrong right now?'),
          doc.createTextNode(' · '),
          link(doc, '/guide/map', "How it's built"),
          doc.createTextNode(' · '),
          link(doc, '/guide/gaps', gaps ? `Still to fill in: ${gaps}` : 'Nothing left to fill in'),
        ],
      },
      doc
    ),
    nodeList(doc, root.children),
  ];

  const glossary = (root.glossary ?? []).map((entry) => {
    const see = entry.see ? model.nodeByPath(entry.see) : null;
    return [
      el('dt', { text: entry.term }, doc),
      el(
        'dd',
        {
          children: [
            doc.createTextNode(entry.means),
            see ? doc.createTextNode(' ') : null,
            see ? link(doc, guideHref(see), `See ${see.title}`) : null,
          ],
        },
        doc
      ),
    ];
  });

  target.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--landing',
        children: [
          ...head,
          glossary.length
            ? el(
                'section',
                {
                  class: 'guide-glossary',
                  children: [
                    el('h2', { text: 'Glossary' }, doc),
                    el('dl', { children: glossary.flat() }, doc),
                  ],
                },
                doc
              )
            : null,
          el(
            'p',
            {
              class: 'guide-offline',
              text: 'Offline copy: Pinky › Home › Haven guide › Start here',
            },
            doc
          ),
        ],
      },
      doc
    )
  );
}

const FACTS = [
  ['provider', 'Provider'],
  ['moneyFrom', 'Paid from'],
  ['loginLivesIn', 'Login lives in'],
  ['automatic', 'Automatic'],
  ['cadence', 'How often'],
  ['owner', 'Who handles it'],
  ['runsOn', 'Runs on'],
  ['room', 'Room'],
];

function flowStrip(doc, flow) {
  if (!flow?.length) return null;
  const steps = flow.map((step) =>
    typeof step === 'string'
      ? step
      : `${step.from} → ${step.to}${step.label ? ` (${step.label})` : ''}`
  );
  return el('p', { class: 'guide-flow', text: `Money flow: ${steps.join(' → ')}` }, doc);
}

function node(target, model, ctx) {
  const doc = ctx.documentRef;
  const page = model.page;
  const item = page.node;
  const words = describeNode(model, item);
  const isSection = item.type === 'section';

  const facts = FACTS.filter(([key]) => item[key]).map(([key, label]) => [
    el('dt', { text: label }, doc),
    el('dd', { text: item[key] }, doc),
  ]);

  const buttons = [
    item.link ? link(doc, item.link, `Open ${item.provider ?? item.title}`, 'guide-button') : null,
    ...(item.links ?? []).map((extra) => link(doc, extra.url, extra.label, 'guide-button')),
  ].map((anchor) => {
    if (anchor) {
      // These point at the outside world; they open in a new tab.
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
    return anchor;
  });

  target.replaceChildren(
    el(
      'div',
      {
        class: `guide guide--${isSection ? 'section' : 'item'}`,
        children: [
          breadcrumbs(doc, model, item.path),
          heading(doc, item.title),
          item.subtitle ? el('p', { class: 'guide-lede', text: item.subtitle }, doc) : null,
          el(
            'p',
            {
              class: 'guide-status',
              text: [
                words.freshness,
                words.service && `${words.service}${words.value ? ` (${words.value})` : ''}`,
                words.drift,
              ]
                .filter(Boolean)
                .join(' · '),
            },
            doc
          ),
          facts.length ? el('dl', { class: 'guide-facts', children: facts.flat() }, doc) : null,
          buttons.some(Boolean)
            ? el('p', { class: 'guide-actions', children: buttons }, doc)
            : null,
          flowStrip(doc, item.flow),
          renderMarkdown(page.body ?? '', { model, doc }),
          page.children?.length ? nodeList(doc, page.children) : null,
          el(
            'p',
            {
              class: 'guide-offline',
              text: `Offline copy: Pinky › Home › Haven guide › ${item.source}${item.scope === 'portable' ? ' · Carries over if you move' : item.scope === 'flat' ? ' · This flat only' : ''}`,
            },
            doc
          ),
        ],
      },
      doc
    )
  );
}

function serviceItem(doc, model, service) {
  const state = model.liveState(service);
  return el(
    'li',
    {
      children: [
        link(doc, guideHref(service), service.title),
        doc.createTextNode(state ? ` — ${SERVICE_WORDS[state.state]}` : ''),
      ],
    },
    doc
  );
}

function map(target, model, ctx) {
  const doc = ctx.documentRef;
  const nodes = model.root.mapNodes ?? [];
  const focusId = ctx.route?.rest?.[1] ?? null;
  const shown =
    focusId && nodes.some((n) => n.id === focusId) ? nodes.filter((n) => n.id === focusId) : nodes;

  const sections = shown.map((machine) => {
    const services = model.servicesOn(machine.id);
    const down = services.filter((s) => model.liveState(s)?.state === 'down').length;
    return el(
      'section',
      {
        class: 'guide-machine',
        children: [
          el('h2', { children: [link(doc, `/guide/map/${machine.id}`, machine.label)] }, doc),
          machine.subtitle ? el('p', { text: machine.subtitle }, doc) : null,
          el(
            'p',
            {
              text: services.length
                ? down
                  ? `${down} down`
                  : 'All running'
                : 'Nothing listed here yet.',
            },
            doc
          ),
          services.length
            ? el('ul', { children: services.map((s) => serviceItem(doc, model, s)) }, doc)
            : null,
        ],
      },
      doc
    );
  });

  target.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--map',
        children: [
          el('p', { children: [link(doc, '/guide', 'Back to the guide')] }, doc),
          heading(doc, "How it's built"),
          ...(sections.length ? sections : [el('p', { text: 'No machines are listed yet.' }, doc)]),
        ],
      },
      doc
    )
  );
}

function listView(title, intro, groups, doc, empty) {
  return el(
    'div',
    {
      class: 'guide guide--list',
      children: [
        el('p', { children: [link(doc, '/guide', 'Back to the guide')] }, doc),
        heading(doc, title),
        el('p', { class: 'guide-lede', text: intro }, doc),
        ...(groups.length
          ? groups.map(([area, items]) =>
              el(
                'section',
                { children: [el('h2', { text: area }, doc), nodeList(doc, items)] },
                doc
              )
            )
          : [el('p', { text: empty }, doc)]),
      ],
    },
    doc
  );
}

function groupByArea(model, nodes) {
  const groups = new Map();
  for (const item of nodes) {
    const area = areaOf(model, item)?.title ?? model.root.title;
    groups.set(area, [...(groups.get(area) ?? []), item]);
  }
  return [...groups.entries()];
}

function emergency(target, model, ctx) {
  const doc = ctx.documentRef;
  target.replaceChildren(
    listView(
      'Something wrong right now?',
      'The pages to open first. Each one says what to do.',
      groupByArea(model, model.emergencyNodes()),
      doc,
      'Nothing is marked as an emergency page yet.'
    )
  );
}

function gaps(target, model, ctx) {
  const doc = ctx.documentRef;
  target.replaceChildren(
    listView(
      'Still to fill in',
      `${model.totalGaps()} things only the person who wrote this can fill in.`,
      groupByArea(model, model.gapNodes()),
      doc,
      'Nothing is waiting to be filled in.'
    )
  );
}

function missing(target, model, ctx) {
  const doc = ctx.documentRef;
  target.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--missing',
        children: [
          heading(doc, "That page isn't in the guide"),
          el('p', { text: 'It may have moved, or the link may be old.' }, doc),
          link(doc, '/guide', 'Back to the guide'),
        ],
      },
      doc
    )
  );
}

function notConfigured(target, model, ctx) {
  const doc = ctx.documentRef;
  target.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--empty',
        children: [
          heading(doc, 'The guide is not set up yet'),
          el('p', { text: 'There is no guide content on this server yet.' }, doc),
          link(doc, '/', 'Back to the dashboard'),
        ],
      },
      doc
    )
  );
}

export const views = Object.freeze({ landing, node, map, emergency, gaps, missing, notConfigured });

export const transition = null;
export const onLive = null;
