/**
 * "How it's built": the machines as a picture you can zoom into.
 *
 * Zoomed out (`/guide/map`), each machine from `map-nodes` is a node with its
 * illustration and a live summary ("All running", "1 down"), joined to what it
 * talks to. Click one and the camera moves in on it (`/guide/map/<id>`): the
 * others fall away, and what runs on that machine appears as cards, grouped by
 * area. Back moves the camera out again. It is one picture throughout, so the
 * reader keeps their bearings; the URL changes so Back and shared links work.
 *
 * The camera is a FLIP move done by hand: measure the node, set a transform
 * that puts it in the middle, larger, and let CSS transition it. With reduced
 * motion it is an instant swap. On a phone the nodes sit in two columns and
 * the zoomed view is a plain list.
 */

import { el, svg } from '../../page-dom.js';
import { drawIcon, drawScene } from '../art/draw.js';
import { builtState, machineState, summaryMark } from '../live-badges.js';
import { byArea, cardGrid, footer, guideLink, hueOf, title, topBar } from './parts.js';

/** How long the camera move takes; the CSS transition says the same. */
export const CAMERA_MS = 280;
const ZOOM = 2.4;

/** The globe (the outside world) goes at the top, where a reader expects it. */
function ordered(nodes) {
  const outside = nodes.filter((n) => /globe|world|outside/.test(String(n.icon ?? n.id)));
  return [...outside, ...nodes.filter((n) => !outside.includes(n))];
}

/** Wide screens: the machines round a ring. Positions are percentages. */
export function ringLayout(count) {
  if (count === 1) return [{ x: 50, y: 50 }];
  if (count === 2) {
    return [
      { x: 30, y: 50 },
      { x: 70, y: 50 },
    ];
  }
  return Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    return { x: 50 + 38 * Math.cos(angle), y: 51 + 32 * Math.sin(angle) };
  });
}

/** Phones: two columns, top to bottom. */
export function gridLayout(count) {
  const rows = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / 2);
    const alone = i === count - 1 && count % 2 === 1;
    return { x: alone ? 50 : i % 2 ? 75 : 25, y: ((row + 0.5) / rows) * 100 };
  });
}

/** Each connection once, whichever side declared it. */
export function edgesOf(nodes) {
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const out = [];
  for (const node of nodes) {
    for (const other of node.connects ?? []) {
      if (!ids.has(other) || other === node.id) continue;
      const key = [node.id, other].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push([node.id, other]);
    }
  }
  return out;
}

function edgeLayer(doc, nodes, layout, edges, className) {
  const at = new Map(nodes.map((n, i) => [n.id, layout[i]]));
  return svg(
    'svg',
    {
      class: `guide-map__edges ${className}`,
      attrs: {
        viewBox: '0 0 100 100',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      children: edges.map(([a, b]) =>
        svg(
          'line',
          {
            class: 'guide-map__edge',
            attrs: {
              x1: at.get(a).x.toFixed(2),
              y1: at.get(a).y.toFixed(2),
              x2: at.get(b).x.toFixed(2),
              y2: at.get(b).y.toFixed(2),
              'vector-effect': 'non-scaling-stroke',
              'data-a': a,
              'data-b': b,
            },
          },
          doc
        )
      ),
    },
    doc
  );
}

function nodeHue(model, machine) {
  // A machine takes the hue of the area most of its services sit in.
  const counts = new Map();
  for (const service of model.servicesOn(machine.id)) {
    const hue = hueOf(model, service);
    counts.set(hue, (counts.get(hue) ?? 0) + 1);
  }
  let best = 'teal';
  let most = 0;
  for (const [hue, count] of counts) {
    if (count > most) {
      best = hue;
      most = count;
    }
  }
  return best;
}

function stage(doc, model, machines) {
  const wide = ringLayout(machines.length);
  const narrow = gridLayout(machines.length);
  const edges = edgesOf(machines);
  const spots = machines.map((machine, i) =>
    el(
      'li',
      {
        class: 'guide-map__spot',
        attrs: {
          'data-node': machine.id,
          style: `--x: ${wide[i].x.toFixed(2)}%; --y: ${wide[i].y.toFixed(2)}%; --xs: ${narrow[i].x}%; --ys: ${narrow[i].y.toFixed(2)}%`,
        },
        children: [
          guideLink(
            doc,
            `/guide/map/${encodeURIComponent(machine.id)}`,
            [
              drawScene(doc, machine.icon, { className: 'guide-map__art' }),
              el('span', { class: 'guide-map__label', text: machine.label }, doc),
              machine.subtitle
                ? el('span', { class: 'guide-map__subtitle', text: machine.subtitle }, doc)
                : null,
              summaryMark(doc, machineState(model, machine.id), 'guide-machine-state', machine.id),
            ],
            { className: 'guide-map__node' }
          ),
        ],
      },
      doc
    )
  );
  for (const [i, spot] of spots.entries())
    spot.setAttribute('data-hue', nodeHue(model, machines[i]));

  const root = el(
    'div',
    {
      class: 'guide-map__stage',
      attrs: { style: `--rows: ${Math.ceil(machines.length / 2)}` },
      children: [
        edgeLayer(doc, machines, wide, edges, 'guide-map__edges--wide'),
        edgeLayer(doc, machines, narrow, edges, 'guide-map__edges--narrow'),
        el(
          'ul',
          { class: 'guide-map__nodes', attrs: { 'aria-label': 'Machines' }, children: spots },
          doc
        ),
      ],
    },
    doc
  );

  // Pointing at a machine lights the lines it uses: which box talks to which
  // is the point of the picture. A state, not an animation.
  const light = (id) => {
    for (const line of root.querySelectorAll('.guide-map__edge')) {
      const on = id && (line.getAttribute('data-a') === id || line.getAttribute('data-b') === id);
      line.classList?.toggle?.('is-lit', Boolean(on));
    }
  };
  for (const spot of spots) {
    const id = spot.getAttribute('data-node');
    spot.addEventListener('pointerenter', () => light(id));
    spot.addEventListener('pointerleave', () => light(null));
    spot.addEventListener('focusin', () => light(id));
    spot.addEventListener('focusout', () => light(null));
  }
  return root;
}

/** The zoomed-in view of one machine: what runs on it, grouped by area. */
function machineDetail(doc, model, machine, machines) {
  const services = model.servicesOn(machine.id);
  const links = (machine.connects ?? [])
    .map((id) => machines.find((m) => m.id === id))
    .filter(Boolean)
    .map((other) =>
      guideLink(
        doc,
        `/guide/map/${encodeURIComponent(other.id)}`,
        el('span', { text: other.label }, doc),
        {
          className: 'guide-machine__peer',
        }
      )
    );

  const groups = byArea(model, services).map(([area, nodes]) =>
    el(
      'section',
      {
        class: 'guide-group',
        attrs: { 'data-hue': hueOf(model, area) },
        children: [
          el(
            'h3',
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
          cardGrid(doc, model, nodes),
        ],
      },
      doc
    )
  );

  return el(
    'section',
    {
      class: 'guide-machine',
      attrs: {
        'data-hue': nodeHue(model, machine),
        'aria-labelledby': 'guide-machine-title',
        'data-node': machine.id,
      },
      children: [
        el(
          'div',
          {
            class: 'guide-machine__head',
            children: [
              drawScene(doc, machine.icon, { className: 'guide-machine__art' }),
              el(
                'div',
                {
                  class: 'guide-machine__words',
                  children: [
                    el(
                      'h2',
                      {
                        class: 'guide-machine__title',
                        text: machine.label,
                        attrs: {
                          id: 'guide-machine-title',
                          'data-route-focus': '',
                          tabindex: '-1',
                        },
                      },
                      doc
                    ),
                    machine.subtitle
                      ? el('p', { class: 'guide-machine__subtitle', text: machine.subtitle }, doc)
                      : null,
                    summaryMark(
                      doc,
                      machineState(model, machine.id),
                      'guide-machine-state',
                      machine.id
                    ),
                    links.length
                      ? el(
                          'p',
                          {
                            class: 'guide-machine__peers',
                            children: [
                              el('span', { text: 'Talks to ' }, doc),
                              ...links.flatMap((a, i) => (i ? [doc.createTextNode(', '), a] : [a])),
                            ],
                          },
                          doc
                        )
                      : null,
                  ],
                },
                doc
              ),
            ],
          },
          doc
        ),
        services.length
          ? el('div', { class: 'guide-machine__groups', children: groups }, doc)
          : el(
              'p',
              { class: 'guide-quiet', text: 'Nothing in the guide says it runs here yet.' },
              doc
            ),
        guideLink(
          doc,
          '/guide/map',
          [drawIcon(doc, 'back'), el('span', { text: 'All machines' }, doc)],
          {
            className: 'guide-machine__back',
          }
        ),
      ],
    },
    doc
  );
}

function setHeadFocus(frame, focused) {
  const h1 = frame.parentNode?.querySelector?.('.guide-head__title');
  if (!h1) return;
  // The router focuses the first `[data-route-focus]`: the machine's own
  // heading when zoomed in, the page's when zoomed out.
  if (focused) h1.removeAttribute('data-route-focus');
  else h1.setAttribute('data-route-focus', '');
}

/** Where the camera must go to centre `spot`, larger, inside `stageEl`. */
function camera(stageEl, spot) {
  const s = stageEl.getBoundingClientRect();
  const n = spot.getBoundingClientRect();
  const ox = n.left + n.width / 2 - s.left;
  const oy = n.top + n.height / 2 - s.top;
  const scale = Math.min(ZOOM, (s.width * 0.55) / Math.max(n.width, 1));
  return {
    origin: `${ox.toFixed(1)}px ${oy.toFixed(1)}px`,
    transform: `translate(${(s.width / 2 - ox).toFixed(1)}px, ${(Math.min(s.height, 420) * 0.45 - oy).toFixed(1)}px) scale(${scale.toFixed(2)})`,
  };
}

function settle(frame, stageEl, focusId) {
  frame.classList.remove('guide-map--zooming');
  stageEl.style.transform = '';
  stageEl.style.transformOrigin = '';
  stageEl.hidden = Boolean(focusId);
  for (const spot of stageEl.querySelectorAll('.guide-map__spot')) spot.classList.remove('is-away');
  const detail = frame.querySelector('.guide-machine');
  if (detail) {
    detail.classList.remove('guide-machine--waiting');
    detail.classList.add('guide-machine--arriving');
  }
}

function markAway(stageEl, focusId) {
  for (const spot of stageEl.querySelectorAll('.guide-map__spot')) {
    if (spot.getAttribute('data-node') !== focusId) spot.classList.add('is-away');
  }
}

/** Move the camera from where the frame is to `focusId` (null = all machines). */
function focusOn(doc, frame, model, machines, focusId, { animate }) {
  const stageEl = frame.querySelector('.guide-map__stage');
  const was = frame.getAttribute('data-focus') || null;
  const machine = machines.find((m) => m.id === focusId) ?? null;
  frame.setAttribute('data-focus', machine ? machine.id : '');
  setHeadFocus(frame, Boolean(machine));
  const bar = frame.parentNode?.querySelector?.('.guide-bar');
  if (bar) bar.replaceChildren(...mapBar(doc, model, machine).children);

  frame.querySelector('.guide-machine')?.remove();
  const detail = machine ? machineDetail(doc, model, machine, machines) : null;

  const spotFor = (id) =>
    [...stageEl.querySelectorAll('.guide-map__spot')].find(
      (s) => s.getAttribute('data-node') === id
    );

  if (!animate || was === (machine?.id ?? null) || (was && machine)) {
    if (detail) frame.appendChild(detail);
    settle(frame, stageEl, machine?.id ?? null);
    return;
  }

  const target = spotFor(machine ? machine.id : was);
  if (!target || typeof stageEl.getBoundingClientRect !== 'function') {
    if (detail) frame.appendChild(detail);
    settle(frame, stageEl, machine?.id ?? null);
    return;
  }

  frame.classList.add('guide-map--zooming');
  if (machine) {
    // In: from the picture to the machine.
    detail.classList.add('guide-machine--waiting');
    frame.appendChild(detail);
    const move = camera(stageEl, target);
    stageEl.style.transformOrigin = move.origin;
    void stageEl.offsetWidth;
    stageEl.style.transform = move.transform;
    markAway(stageEl, machine.id);
  } else {
    // Out: start where the zoom left off, then let go.
    stageEl.hidden = false;
    frame.classList.add('guide-map--instant');
    const move = camera(stageEl, target);
    stageEl.style.transformOrigin = move.origin;
    stageEl.style.transform = move.transform;
    markAway(stageEl, was);
    void stageEl.offsetWidth;
    frame.classList.remove('guide-map--instant');
    stageEl.style.transform = '';
    for (const spot of stageEl.querySelectorAll('.guide-map__spot'))
      spot.classList.remove('is-away');
  }
  const at = machine?.id ?? null;
  setTimeout(() => {
    if ((frame.getAttribute('data-focus') || null) === at) settle(frame, stageEl, at);
  }, CAMERA_MS + 20);
}

/** The trail: Guide › How it's built, then the machine when zoomed in. */
function mapBar(doc, model, machine) {
  if (!machine) return topBar(doc, model, { here: "How it's built" });
  const up = guideLink(doc, '/guide/map', el('span', { text: "How it's built" }, doc), {
    className: 'guide-crumb',
  });
  return topBar(doc, model, { extra: [up], here: machine.label });
}

/**
 * "All machines" and the trail's "How it's built" lead back to the map. When
 * the entry before this one IS the map, they go Back instead of pushing a new
 * entry: otherwise the browser's Back button would zoom into the machine again.
 */
function armBack(target, ctx) {
  target.guideMapCtx = ctx;
  if (target.guideMapBackArmed) return;
  target.guideMapBackArmed = true;
  target.addEventListener('click', (event) => {
    const live = target.guideMapCtx;
    if (event.defaultPrevented || (event.button !== undefined && event.button !== 0)) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link =
      event.target?.closest?.('.guide-machine__back') ?? event.target?.closest?.('.guide-crumb');
    if (link?.getAttribute?.('href') !== '/guide/map') return;
    if (live?.previousPath?.() !== '/guide/map' || !live.back) return;
    event.preventDefault();
    live.back();
  });
}

/** The map view: `(target, model, ctx)`, like every view. */
export function map(target, model, ctx) {
  const doc = ctx.documentRef;
  armBack(target, ctx);
  const machines = ordered(model.root?.mapNodes ?? []);
  const focusId = ctx.route?.rest?.[1] ?? null;
  const ids = machines.map((m) => m.id).join(' ');

  // Already showing this map: move the camera instead of redrawing.
  const existing = target.querySelector?.('.guide-map');
  if (existing && existing.getAttribute('data-ids') === ids) {
    focusOn(doc, existing, model, machines, focusId, { animate: !ctx.reducedMotion });
    return;
  }

  const built = builtState(model);
  const frame = machines.length
    ? el(
        'div',
        {
          class: 'guide-map',
          attrs: { 'data-ids': ids, 'data-focus': '' },
          children: [stage(doc, model, machines)],
        },
        doc
      )
    : null;

  target.replaceChildren(
    el(
      'div',
      {
        class: 'guide guide--d guide--map',
        children: [
          mapBar(doc, model, null),
          el(
            'header',
            {
              class: 'guide-head guide-head--plain',
              children: [
                el(
                  'span',
                  {
                    class: 'guide-tile guide-tile--large guide-head__art',
                    attrs: { 'data-hue': 'teal' },
                    children: [drawIcon(doc, 'network')],
                  },
                  doc
                ),
                el(
                  'div',
                  {
                    class: 'guide-head__words',
                    children: [
                      title(doc, "How it's built"),
                      el(
                        'p',
                        {
                          class: 'guide-head__subtitle',
                          text: 'The machines at home and what runs on each. Pick one to look inside.',
                        },
                        doc
                      ),
                      built ? summaryMark(doc, built, 'guide-built-state') : null,
                    ],
                  },
                  doc
                ),
              ],
            },
            doc
          ),
          frame ?? el('p', { class: 'guide-quiet', text: 'No machines are listed yet.' }, doc),
          footer(doc),
        ],
      },
      doc
    )
  );

  if (frame) focusOn(doc, frame, model, machines, focusId, { animate: false });
}
