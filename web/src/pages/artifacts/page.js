/**
 * The artifacts page: `/artifacts` lists them by section, `/artifacts/<id>`
 * shows one.
 *
 * Media is shown in place. An HTML artifact is never embedded: it gets a
 * button that opens it in a new tab, where the server serves it in a sandbox.
 */

import { el, section } from '../page-dom.js';
import {
  KIND_LABELS,
  SORTS,
  filterItems,
  formatDate,
  formatSize,
  groupBySection,
} from './model.js';

export const ARTIFACTS_PAGE_ID = 'artifacts';
export const ARTIFACTS_ENDPOINT = '/api/artifacts';

/** Kept for the life of the tab, so coming back from one keeps the search. */
const state = { data: null, rest: [], query: '', kind: '', section: '', sort: 'newest' };

/** Exported for tests, which share the module between cases. */
export function resetState() {
  Object.assign(state, {
    data: null,
    rest: [],
    query: '',
    kind: '',
    section: '',
    sort: 'newest',
  });
}

export async function loadArtifacts(fetchFn = (...args) => globalThis.fetch(...args)) {
  const response = await fetchFn(ARTIFACTS_ENDPOINT, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Artifacts could not be loaded (${response.status}).`);
  return response.json();
}

const newTab = { target: '_blank', rel: 'noopener noreferrer' };

function note(text, doc) {
  return el('p', { class: 'art-note', text }, doc);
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

function card(item, doc) {
  return el(
    'a',
    {
      class: 'art-card',
      attrs: { href: `/artifacts/${item.id}` },
      children: [
        thumbnail(item, doc),
        el('span', { class: 'art-card__title', text: item.title }, doc),
        el('span', { class: 'art-card__meta', text: metaLine(item) }, doc),
      ],
    },
    doc
  );
}

function select(label, value, options, onChange, doc) {
  const node = el(
    'select',
    {
      class: 'art-control',
      attrs: { 'aria-label': label },
      children: options.map(([key, text]) => el('option', { text, attrs: { value: key } }, doc)),
    },
    doc
  );
  node.value = value;
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

function listView(data, doc) {
  const results = el('div', { class: 'art-results' }, doc);

  const draw = () => {
    const found = filterItems(data.items, state);
    const groups = groupBySection(found, state.sort);
    results.replaceChildren(
      note(`${found.length} of ${data.items.length}`, doc),
      ...groups.map((group) =>
        section(
          group.section,
          [
            el(
              'div',
              { class: 'art-grid', children: group.items.map((item) => card(item, doc)) },
              doc
            ),
          ],
          doc
        )
      )
    );
  };

  const set = (key) => (value) => {
    state[key] = value;
    draw();
  };

  const search = el(
    'input',
    {
      class: 'art-control art-control--search',
      attrs: {
        type: 'search',
        placeholder: 'Search by name, tag or folder',
        'aria-label': 'Search artifacts',
      },
    },
    doc
  );
  search.value = state.query;
  search.addEventListener('input', () => set('query')(search.value));

  const kinds = [...new Set(data.items.flatMap((i) => i.files.map((f) => f.kind)))].sort();
  const sections = [...new Set(data.items.map((i) => i.section))].sort();

  const toolbar = el(
    'div',
    {
      class: 'art-toolbar',
      children: [
        search,
        select(
          'Type',
          state.kind,
          [['', 'All types'], ...kinds.map((k) => [k, KIND_LABELS[k]])],
          set('kind'),
          doc
        ),
        select(
          'Section',
          state.section,
          [['', 'All sections'], ...sections.map((s) => [s, s])],
          set('section'),
          doc
        ),
        select(
          'Sort',
          state.sort,
          Object.entries(SORTS).map(([key, sort]) => [key, sort.label]),
          set('sort'),
          doc
        ),
      ],
    },
    doc
  );

  draw();
  return [toolbar, results];
}

function viewer(file, doc) {
  const src = file.url;
  const download = el(
    'a',
    { class: 'art-button art-button--quiet', text: 'Download', attrs: { href: src, download: '' } },
    doc
  );
  const open = (text) =>
    el('a', { class: 'art-button', text, attrs: { href: src, ...newTab } }, doc);
  const actions = (...children) => el('div', { class: 'art-actions', children }, doc);

  switch (file.kind) {
    case 'image': {
      const img = el('img', { class: 'art-media', attrs: { src, alt: file.label } }, doc);
      return [
        el('a', { attrs: { href: src, ...newTab }, children: [img] }, doc),
        actions(open('Open full size'), download),
      ];
    }
    case 'video':
      return [
        el(
          'video',
          {
            class: 'art-media',
            attrs: { src, controls: '', preload: 'metadata', playsinline: '' },
          },
          doc
        ),
        actions(download),
      ];
    case 'audio':
      return [el('audio', { attrs: { src, controls: '' } }, doc), actions(download)];
    case 'pdf':
      return [
        el('iframe', { class: 'art-document', attrs: { src, title: file.label } }, doc),
        actions(open('Open PDF'), download),
      ];
    case 'page':
      return [actions(open('Open page in a new tab'))];
    default:
      return [actions(download)];
  }
}

function detailView(item, doc) {
  const stage = el('div', { class: 'art-stage' }, doc);
  const tabs = [];

  const show = (index) => {
    tabs.forEach((tab, i) => tab.setAttribute('aria-pressed', String(i === index)));
    stage.replaceChildren(...viewer(item.files[index], doc));
  };

  if (item.files.length > 1) {
    item.files.forEach((file, index) => {
      const tab = el(
        'button',
        { class: 'art-tab', text: file.label, attrs: { type: 'button' } },
        doc
      );
      tab.addEventListener('click', () => show(index));
      tabs.push(tab);
    });
  }
  show(0);

  return [
    el('a', { class: 'page__back', text: 'All artifacts', attrs: { href: '/artifacts' } }, doc),
    el('h2', { class: 'art-title', text: item.title }, doc),
    item.description ? el('p', { class: 'art-description', text: item.description }, doc) : null,
    note(
      [item.section, metaLine(item), item.folder, ...item.tags.map((t) => `#${t}`)]
        .filter(Boolean)
        .join(' · '),
      doc
    ),
    tabs.length ? el('div', { class: 'art-tabs', children: tabs }, doc) : null,
    stage,
  ].filter(Boolean);
}

function draw(body, ctx) {
  const doc = ctx.documentRef ?? globalThis.document;
  const data = state.data;

  if (!data) {
    body.replaceChildren(note('Loading artifacts…', doc));
    return;
  }
  if (data.configured === false) {
    body.replaceChildren(note(`No artifacts folder yet. ${data.hint ?? ''}`.trim(), doc));
    return;
  }

  const [id] = state.rest;
  if (!id) {
    body.replaceChildren(
      ...(data.items.length ? listView(data, doc) : [note('No artifacts yet.', doc)])
    );
    ctx.setTitle?.('Artifacts');
    return;
  }

  const item = data.items.find((i) => i.id === id.toLowerCase());
  if (!item) {
    body.replaceChildren(
      note('There is no artifact at this address.', doc),
      el('a', { class: 'page__back', text: 'All artifacts', attrs: { href: '/artifacts' } }, doc)
    );
    return;
  }
  body.replaceChildren(...detailView(item, doc));
  ctx.setTitle?.(item.title);
}

export const artifactsPage = Object.freeze({
  id: ARTIFACTS_PAGE_ID,
  title: 'Artifacts',
  summary: 'Infographics, videos, reports and other finished things.',
  path: 'artifacts',
  keywords: ['artefacts', 'infographic', 'video', 'report'],
  load: () => loadArtifacts(),
  render(body, ctx) {
    if (ctx.error) {
      body.replaceChildren(note(ctx.error.message, ctx.documentRef ?? globalThis.document));
      return;
    }
    // The call that follows a load still carries the route it started on; by
    // then the reader may have moved, so only the first call sets it.
    if (ctx.data) state.data = ctx.data;
    else state.rest = ctx.route?.rest ?? [];
    draw(body, ctx);
    if (ctx.data) ctx.focusRoute?.();
  },
  update(body, ctx) {
    state.rest = ctx.route?.rest ?? [];
    draw(body, ctx);
    ctx.focusRoute?.();
    if (state.data) return;
    // The first load failed, and the router only loads on a fresh render: try
    // again here rather than sit on "Loading" for ever.
    loadArtifacts().then(
      (data) => {
        state.data = data;
        draw(body, ctx);
      },
      (error) => body.replaceChildren(note(error.message, ctx.documentRef ?? globalThis.document))
    );
  },
});
