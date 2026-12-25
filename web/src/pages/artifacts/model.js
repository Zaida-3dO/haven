/**
 * The artifacts page's rules: what the address says is showing, what matches,
 * and under which headings. No DOM and no network, so it is tested directly.
 */

export const KIND_LABELS = Object.freeze({
  image: 'Image',
  video: 'Video',
  page: 'Web page',
  pdf: 'PDF',
  audio: 'Audio',
  file: 'File',
});

/** The same types as headings and filters. */
export const KIND_GROUPS = Object.freeze({
  image: 'Images',
  video: 'Videos',
  page: 'Web pages',
  pdf: 'PDFs',
  audio: 'Audio',
  file: 'Files',
});

export const GROUPS = Object.freeze({ category: 'Category', type: 'Type' });

export const UNCATEGORISED = 'Uncategorised';

export const SORTS = Object.freeze({
  newest: {
    label: 'Newest',
    compare: (a, b) => b.created.localeCompare(a.created),
  },
  oldest: {
    label: 'Oldest',
    compare: (a, b) => a.created.localeCompare(b.created),
  },
  name: {
    label: 'Name',
    compare: (a, b) => a.title.localeCompare(b.title),
  },
  size: {
    label: 'Largest',
    compare: (a, b) => b.size - a.size,
  },
});

export const DEFAULT_VIEW = Object.freeze({
  query: '',
  group: 'category',
  sort: 'newest',
  categories: [],
  types: [],
});

/** What the address asks for. Anything it does not say, or gets wrong, is the default. */
export function parseView(search = '') {
  const params = new URLSearchParams(search);
  const group = params.get('group');
  const sort = params.get('sort');
  const unique = (values) => [...new Set(values.filter(Boolean))];
  return {
    query: params.get('q') ?? '',
    group: Object.hasOwn(GROUPS, group ?? '') ? group : DEFAULT_VIEW.group,
    sort: Object.hasOwn(SORTS, sort ?? '') ? sort : DEFAULT_VIEW.sort,
    categories: unique(params.getAll('category')),
    types: unique(params.getAll('type')).filter((type) => Object.hasOwn(KIND_LABELS, type)),
  };
}

/** The query for a view: only what differs from the default, so `''` for none. */
export function viewSearch(view) {
  const params = new URLSearchParams();
  if (view.query) params.set('q', view.query);
  if (view.group !== DEFAULT_VIEW.group) params.set('group', view.group);
  if (view.sort !== DEFAULT_VIEW.sort) params.set('sort', view.sort);
  for (const name of view.categories) params.append('category', name);
  for (const type of view.types) params.append('type', type);
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** Every category in use, by name. */
export function allCategories(items) {
  return [...new Set(items.flatMap((item) => item.categories))].sort((a, b) => a.localeCompare(b));
}

/** Everything a search looks through, including where the files are. */
function haystack(item) {
  return [
    item.title,
    item.description,
    item.folder,
    ...item.categories,
    ...item.files.flatMap((file) => [file.path, file.label]),
  ]
    .join('\n')
    .toLowerCase();
}

/**
 * Every word of the query must appear somewhere. Chosen categories widen each
 * other, chosen types too; a category and a type together narrow.
 */
export function filterItems(items, { query = '', categories = [], types = [] } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (categories.length && !item.categories.some((name) => categories.includes(name))) {
      return false;
    }
    if (types.length && !types.includes(item.kind)) return false;
    if (words.length === 0) return true;
    const text = haystack(item);
    return words.every((word) => text.includes(word));
  });
}

/**
 * Items under their headings, sorted inside each; the headings are ordered by
 * whichever item would come first. An item with several categories appears
 * under each of them, or under the chosen ones when categories are filtered.
 */
export function groupItems(items, { group = 'category', sort = 'newest', categories = [] } = {}) {
  const { compare } = SORTS[sort] ?? SORTS.newest;
  const headings = (item) => {
    if (group === 'type') return [KIND_GROUPS[item.kind] ?? KIND_GROUPS.file];
    if (!item.categories.length) return [UNCATEGORISED];
    return categories.length
      ? item.categories.filter((name) => categories.includes(name))
      : item.categories;
  };

  const groups = new Map();
  for (const item of [...items].sort(compare)) {
    for (const name of headings(item)) {
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(item);
    }
  }
  return [...groups]
    .map(([name, list]) => ({ name, items: list }))
    .sort((a, b) => (a.name === UNCATEGORISED) - (b.name === UNCATEGORISED));
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  const units = ['B', 'KB', 'MB', 'GB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 || n >= 100 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function formatDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}
