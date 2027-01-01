/**
 * The artifacts page: `/artifacts` lists them, `/artifacts/<id>` shows one.
 *
 * Grouping, sorting, search and filters live in the address, never only in
 * memory, so a refresh or a bookmark comes back to the same view. A link to one
 * artifact carries them along, so going back returns to that view too.
 *
 * Media is shown in place. An HTML artifact is never embedded: it shows a
 * picture of the page and opens it in a new tab, where the server serves it in
 * a sandbox.
 */

import { el, section, svg } from '../page-dom.js';
import {
  allCategories,
  filterItems,
  formatDate,
  formatSize,
  GROUPS,
  groupItems,
  KIND_GROUPS,
  KIND_LABELS,
  parseView,
  SORTS,
  viewSearch,
} from './model.js';

export const ARTIFACTS_PAGE_ID = 'artifacts';
export const ARTIFACTS_ENDPOINT = '/api/artifacts';

/** The list as last fetched, and the address it is being shown at. */
const state = {
  data: null,
  rest: [],
  search: '',
  detail: null,
  detailId: null,
  detailFailed: false,
};

/** Category saves go one after another, so the last choice is the one kept. */
let saving = Promise.resolve();

/** Exported for tests, which share the module between cases. */
export function resetState() {
  Object.assign(state, {
    data: null,
    rest: [],
    search: '',
    detail: null,
    detailId: null,
    detailFailed: false,
  });
  saving = Promise.resolve();
}

const fetchGlobal = (...args) => globalThis.fetch(...args);

export async function loadArtifacts(fetchFn = fetchGlobal) {
  const response = await fetchFn(ARTIFACTS_ENDPOINT, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Artefacts could not be loaded (${response.status}).`);
  return response.json();
}

/** One artefact with its alternative versions; the list leaves those out. */
export async function loadArtifact(id, fetchFn = fetchGlobal) {
  const response = await fetchFn(`${ARTIFACTS_ENDPOINT}/${id}`, {
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`Artefact could not be loaded (${response.status}).`);
  return response.json();
}

export async function saveCategories(id, categories, fetchFn = fetchGlobal) {
  const response = await fetchFn(`${ARTIFACTS_ENDPOINT}/${id}/categories`, {
    method: 'PUT',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ categories }),
  });
  if (!response.ok) throw new Error(`Categories could not be saved (${response.status}).`);
  return response.json();
}

const newTab = { target: '_blank', rel: 'noopener noreferrer' };

function note(text, doc) {
  return el('p', { class: 'art-note', text }, doc);
}

function button(className, text, onClick, doc, attrs = {}) {
  const node = el('button', { class: className, text, attrs: { type: 'button', ...attrs } }, doc);
  node.addEventListener('click', onClick);
  return node;
}

/** A link back up, drawn as a button with an arrow. */
function backLink(text, href, doc) {
  const arrow = svg(
    'svg',
    {
      attrs: { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' },
      children: [svg('path', { attrs: { d: 'M19 12H5M11 6l-6 6 6 6' } }, doc)],
    },
    doc
  );
  const label = el('span', { text }, doc);
  return el('a', { class: 'art-back', attrs: { href }, children: [arrow, label] }, doc);
}

function metaLine(item) {
  const count = item.files.length > 1 ? `${item.files.length} files` : null;
  return [KIND_LABELS[item.kind], count, formatSize(item.size), formatDate(item.created)]
    .filter(Boolean)
    .join(' · ');
}

function thumbnail(item, doc) {
  const first = item.files[0];
  const image = item.thumbnail ?? (item.kind === 'image' ? first.url : null);
  let inner;
  if (image) {
    inner = el('img', { attrs: { src: image, alt: '', loading: 'lazy' } }, doc);
  } else if (item.kind === 'video') {
    inner = el('video', { attrs: { src: `${first.url}#t=1`, preload: 'metadata' } }, doc);
    inner.muted = true;
  } else {
    inner = el('span', { class: 'art-thumb__kind', text: KIND_LABELS[item.kind] }, doc);
  }
  return el('span', { class: 'art-thumb', children: [inner] }, doc);
}

function card(item, search, doc) {
  return el(
    'a',
    {
      class: 'art-card',
      attrs: { href: `/artifacts/${item.id}${search}` },
      children: [
        thumbnail(item, doc),
        el('span', { class: 'art-card__title', text: item.title }, doc),
        el('span', { class: 'art-card__meta', text: metaLine(item) }, doc),
      ],
    },
    doc
  );
}

function listView(data, ctx, doc) {
  let view = parseView(state.search);
  const results = el('div', { class: 'art-results' }, doc);
  // The controls are built once and only brought up to date, so the one being
  // used keeps focus.
  const syncs = [];
  const sync = () => syncs.forEach((run) => run());

  const change = (patch, options) => {
    view = { ...view, ...patch };
    state.search = viewSearch(view);
    ctx.setSearch?.(state.search, options);
    sync();
    drawResults();
  };

  const pressed = (node, isOn) => {
    syncs.push(() => node.setAttribute('aria-pressed', String(isOn())));
    return node;
  };

  const chips = (label, key, choices) =>
    el(
      'div',
      {
        class: 'art-chips',
        attrs: { role: 'group', 'aria-label': label },
        children: [
          el('span', { class: 'art-chips__label', text: label }, doc),
          ...choices.map(([value, text]) => {
            const toggle = () => {
              const chosen = view[key].includes(value)
                ? view[key].filter((entry) => entry !== value)
                : [...view[key], value];
              change({ [key]: chosen });
            };
            return pressed(button('art-chip', text, toggle, doc), () => view[key].includes(value));
          }),
        ],
      },
      doc
    );

  const drawResults = () => {
    const found = filterItems(data.items, view);
    const narrowed = view.query || view.categories.length || view.types.length;
    const clear = () => change({ query: '', categories: [], types: [] });
    const summary = narrowed
      ? el(
          'p',
          {
            class: 'art-note',
            children: [
              el('span', { text: `${found.length} of ${data.items.length}` }, doc),
              button('art-clear', 'Clear', clear, doc),
            ],
          },
          doc
        )
      : null;
    results.replaceChildren(
      ...[summary].filter(Boolean),
      ...groupItems(found, view).map((group) => {
        const cards = group.items.map((item) => card(item, state.search, doc));
        return section(group.name, [el('div', { class: 'art-grid', children: cards }, doc)], doc);
      })
    );
  };

  const search = el(
    'input',
    {
      class: 'art-control art-control--search',
      attrs: {
        type: 'search',
        placeholder: 'Search by name, category or folder',
        'aria-label': 'Search artefacts',
      },
    },
    doc
  );
  search.addEventListener('input', () => change({ query: search.value }, { replace: true }));
  syncs.push(() => {
    if (search.value !== view.query) search.value = view.query;
  });

  const grouping = el(
    'div',
    {
      class: 'art-segment',
      attrs: { role: 'group', 'aria-label': 'Group by' },
      children: [
        el('span', { class: 'art-segment__label', text: 'Group by' }, doc),
        ...Object.entries(GROUPS).map(([key, text]) =>
          pressed(
            button('art-segment__choice', text, () => change({ group: key }), doc),
            () => view.group === key
          )
        ),
      ],
    },
    doc
  );

  const sort = el(
    'select',
    {
      class: 'art-control',
      attrs: { 'aria-label': 'Sort' },
      children: Object.entries(SORTS).map(([key, { label }]) =>
        el('option', { text: label, attrs: { value: key } }, doc)
      ),
    },
    doc
  );
  sort.addEventListener('change', () => change({ sort: sort.value }));
  syncs.push(() => {
    sort.value = view.sort;
  });

  // A bookmark may name a category nothing has any more: it still needs a
  // chip, or there would be no way to switch it off.
  const categories = [...new Set([...allCategories(data.items), ...view.categories])];
  const types = [...new Set([...data.items.map((item) => item.kind), ...view.types])].sort();
  const controls = el(
    'div',
    {
      class: 'art-controls',
      children: [
        el('div', { class: 'art-toolbar', children: [search, grouping, sort] }, doc),
        chips(
          'Categories',
          'categories',
          categories.map((name) => [name, name])
        ),
        chips(
          'Types',
          'types',
          types.map((kind) => [kind, KIND_GROUPS[kind]])
        ),
      ],
    },
    doc
  );

  sync();
  drawResults();
  return [controls, results];
}

/**
 * The categories of one artifact, each removable, and a way to add more. A
 * change shows at once and is saved behind it; a failed save puts it back.
 */
function categoryEditor(item, data, doc) {
  const box = el('div', { class: 'art-categories' }, doc);
  let kept = item.categories;
  let adding = false;
  let failed = false;

  const save = (next) => {
    item.categories = next;
    failed = false;
    draw();
    saving = saving
      .then(() => saveCategories(item.id, next))
      .then(
        (saved) => {
          kept = saved.categories;
          // A newer choice is already showing and will be saved next.
          if (item.categories !== next) return;
          item.categories = kept;
          // Redraw only if the server spelt it differently: a redraw would
          // wipe a half-typed category.
          if (kept.join('\n') !== next.join('\n')) draw();
        },
        () => {
          // A newer choice is showing, and its save carries this one with it.
          if (item.categories !== next) return;
          item.categories = kept;
          failed = true;
          draw();
        }
      );
  };

  const add = (name) => {
    const wanted = name.trim();
    if (!wanted) return;
    const same = (entry) => entry.toLowerCase() === wanted.toLowerCase();
    if (item.categories.some(same)) return;
    save([...item.categories, allCategories(data.items).find(same) ?? wanted]);
  };

  const adder = () => {
    const input = el(
      'input',
      {
        class: 'art-control',
        attrs: { 'aria-label': 'New category', placeholder: 'New category', maxlength: '40' },
      },
      doc
    );
    const form = el(
      'form',
      {
        class: 'art-new',
        children: [
          input,
          el('button', { class: 'art-chip', text: 'Add', attrs: { type: 'submit' } }, doc),
        ],
      },
      doc
    );
    form.addEventListener('submit', (event) => {
      event.preventDefault?.();
      add(input.value);
    });
    const others = allCategories(data.items).filter((name) => !item.categories.includes(name));
    return el(
      'div',
      {
        class: 'art-suggest',
        children: [
          ...others.map((name) => button('art-chip', `+ ${name}`, () => add(name), doc)),
          form,
        ],
      },
      doc
    );
  };

  const draw = () => {
    // Whatever was pressed is about to be replaced.
    const hadFocus = box.contains?.(doc.activeElement);
    const tags = item.categories.map((name) =>
      el(
        'span',
        {
          class: 'art-tag',
          children: [
            el('span', { text: name }, doc),
            button(
              'art-tag__remove',
              '×',
              () => save(item.categories.filter((entry) => entry !== name)),
              doc,
              { 'aria-label': `Remove ${name}` }
            ),
          ],
        },
        doc
      )
    );
    const more = button(
      'art-chip art-chip--add',
      adding ? 'Done' : '+ Category',
      () => {
        adding = !adding;
        draw();
      },
      doc,
      { 'aria-expanded': String(adding) }
    );
    box.replaceChildren(
      ...[
        ...tags,
        more,
        adding ? adder() : null,
        failed ? note('That did not save.', doc) : null,
      ].filter(Boolean)
    );
    if (hadFocus) more.focus();
  };

  draw();
  return box;
}

/** The buttons for one file, then the file itself. */
function viewer(item, index, doc) {
  const file = item.files[index];
  const src = file.url;
  const download = el(
    'a',
    { class: 'art-button art-button--quiet', text: 'Download', attrs: { href: src, download: '' } },
    doc
  );
  const open = (text) =>
    el('a', { class: 'art-button', text, attrs: { href: src, ...newTab } }, doc);
  const actions = (...children) => el('div', { class: 'art-actions', children }, doc);
  const picture = (image, alt) =>
    el(
      'a',
      {
        class: 'art-preview',
        attrs: { href: src, ...newTab },
        children: [el('img', { class: 'art-media', attrs: { src: image, alt } }, doc)],
      },
      doc
    );

  switch (file.kind) {
    case 'image':
      return [actions(open('Open full size'), download), picture(src, file.label)];
    case 'video':
      return [
        actions(download),
        el(
          'video',
          {
            class: 'art-media',
            attrs: { src, controls: '', preload: 'metadata', playsinline: '' },
          },
          doc
        ),
      ];
    case 'audio':
      return [actions(download), el('audio', { attrs: { src, controls: '' } }, doc)];
    case 'pdf':
      return [
        actions(open('Open PDF'), download),
        el('iframe', { class: 'art-document', attrs: { src, title: file.label } }, doc),
      ];
    case 'page': {
      const image = file.preview ?? (index === 0 ? item.thumbnail : null);
      return [
        actions(open('Open page in a new tab')),
        image ? picture(image, `Preview of ${item.title}`) : null,
      ].filter(Boolean);
    }
    default:
      return [actions(download)];
  }
}

/** The fetch a detail view needs once per address: the list leaves alternatives out. */
function ensureDetail(id, body, ctx) {
  if (!id || state.detailId === id) return;
  state.detailId = id;
  state.detail = null;
  state.detailFailed = false;
  loadArtifact(id).then(
    (detail) => {
      if (state.detailId !== id) return;
      state.detail = detail;
      // A redraw only when the detail carries something the list copy lacks;
      // otherwise it would wipe a half-used category editor for nothing.
      if (detail.alternatives?.length || detail.parent) draw(body, ctx);
    },
    () => {
      // The fetch failed. The list's copy, if there is one, is already on
      // screen and beats sitting on "Loading" for ever, so a redraw would
      // only wipe the category editor: it happens when there is no copy.
      if (state.detailId !== id) return;
      state.detailFailed = true;
      const listed = ctx.data?.items?.some((entry) => entry.id === id);
      if (!listed) draw(body, ctx);
    }
  );
}

/** The line under the title of an alternative version, back to its parent. */
function parentNote(parent, doc) {
  return el(
    'p',
    {
      class: 'art-note',
      children: [
        el('span', { text: 'An alternative version of ' }, doc),
        el('a', { attrs: { href: `/artifacts/${parent.id}` }, text: parent.title }, doc),
      ],
    },
    doc
  );
}

function detailView(item, data, doc) {
  const stage = el('div', { class: 'art-stage' }, doc);
  const tabs = [];

  const show = (index) => {
    tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
    stage.replaceChildren(...viewer(item, index, doc));
  };

  if (item.files.length > 1) {
    item.files.forEach((file, index) => {
      tabs.push(button('art-tab', file.label, () => show(index), doc));
    });
  }
  show(0);

  return [
    el(
      'nav',
      {
        class: 'art-nav',
        children: [
          backLink('All artefacts', `/artifacts${state.search}`, doc),
          el('a', { class: 'art-back', text: 'Dashboard', attrs: { href: '/' } }, doc),
        ],
      },
      doc
    ),
    el('h1', { class: 'art-title', text: item.title, attrs: { 'data-route-focus': '' } }, doc),
    item.description ? el('p', { class: 'art-description', text: item.description }, doc) : null,
    note([metaLine(item), item.folder].filter(Boolean).join(' · '), doc),
    item.parent ? parentNote(item.parent, doc) : null,
    categoryEditor(item, data, doc),
    tabs.length ? el('div', { class: 'art-tabs', children: tabs }, doc) : null,
    stage,
    item.alternatives?.length
      ? section(
          'Alternative versions',
          [
            el(
              'div',
              {
                class: 'art-grid',
                children: item.alternatives.map((alt) => card(alt, '', doc)),
              },
              doc
            ),
          ],
          doc
        )
      : null,
  ].filter(Boolean);
}

/** The page's own top: the way back to the dashboard, and its name. */
function listHeading(doc) {
  return [
    el('nav', { class: 'art-nav', children: [backLink('Dashboard', '/', doc)] }, doc),
    el('h1', { class: 'page__title art-title', text: 'Artefacts' }, doc),
  ];
}

function draw(body, ctx) {
  const doc = ctx.documentRef ?? globalThis.document;
  const data = state.data;
  const [id] = state.rest;

  if (!data || data.configured === false) {
    const message = data
      ? `No artefacts folder yet. ${data.hint ?? ''}`.trim()
      : 'Loading artefacts…';
    body.replaceChildren(...listHeading(doc), note(message, doc));
    return;
  }

  if (!id) {
    body.replaceChildren(
      ...listHeading(doc),
      ...(data.items.length ? listView(data, ctx, doc) : [note('No artefacts yet.', doc)])
    );
    ctx.setTitle?.('Artefacts');
    return;
  }

  const idLower = id.toLowerCase();
  ensureDetail(idLower, body, ctx);
  const item =
    (state.detailId === idLower ? state.detail : null) ??
    data.items.find((entry) => entry.id === idLower);
  if (!item) {
    const loading = state.detailId === idLower && !state.detail && !state.detailFailed;
    body.replaceChildren(
      ...listHeading(doc),
      note(loading ? 'Loading artefact…' : 'There is no artefact at this address.', doc),
      ...(loading ? [] : [backLink('All artefacts', `/artifacts${state.search}`, doc)])
    );
    return;
  }
  body.replaceChildren(...detailView(item, data, doc));
  ctx.setTitle?.(item.title);
}

function showError(body, error, ctx) {
  const doc = ctx.documentRef ?? globalThis.document;
  body.replaceChildren(...listHeading(doc), note(error.message, doc));
}

export const artifactsPage = Object.freeze({
  id: ARTIFACTS_PAGE_ID,
  title: 'Artefacts',
  summary: 'Infographics, videos, reports and other finished things.',
  path: 'artifacts',
  // The page draws its own top, with proper buttons for the way back.
  header: false,
  keywords: ['artifacts', 'infographic', 'video', 'report'],
  load: () => loadArtifacts(),
  render(body, ctx) {
    if (ctx.error) {
      showError(body, ctx.error, ctx);
      return;
    }
    // The call that follows a load still carries the address it started on; by
    // then the reader may have moved, so only the first call reads it.
    if (ctx.data) state.data = ctx.data;
    else {
      state.rest = ctx.route?.rest ?? [];
      state.search = ctx.search ?? '';
    }
    draw(body, ctx);
    if (ctx.data) {
      ctx.focusRoute?.();
      ctx.restoreScroll?.();
    }
  },
  update(body, ctx) {
    state.rest = ctx.route?.rest ?? [];
    state.search = ctx.search ?? '';
    draw(body, ctx);
    ctx.focusRoute?.();
    ctx.restoreScroll?.();
    if (state.data) return;
    // The first load failed, and the router only loads on a fresh render: try
    // again here rather than sit on "Loading" for ever.
    loadArtifacts().then(
      (data) => {
        state.data = data;
        draw(body, ctx);
      },
      (error) => showError(body, error, ctx)
    );
  },
});
