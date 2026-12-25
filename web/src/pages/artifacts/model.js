/**
 * The artifacts page's rules: what matches, in what order, under which heading.
 * No DOM and no network, so it is tested directly.
 */

export const KIND_LABELS = Object.freeze({
  image: 'Image',
  video: 'Video',
  page: 'Web page',
  pdf: 'PDF',
  audio: 'Audio',
  file: 'File',
});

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

/** Everything a search looks through, including where the files are. */
function haystack(item) {
  return [
    item.title,
    item.description,
    item.section,
    item.folder,
    ...item.tags,
    ...item.files.flatMap((file) => [file.path, file.label]),
  ]
    .join('\n')
    .toLowerCase();
}

/** Every word of the query must appear somewhere; `kind` matches any file. */
export function filterItems(items, { query = '', kind = '', section = '' } = {}) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    if (section && item.section !== section) return false;
    if (kind && !item.files.some((file) => file.kind === kind)) return false;
    if (words.length === 0) return true;
    const text = haystack(item);
    return words.every((word) => text.includes(word));
  });
}

/**
 * Items under their section headings. Items are sorted inside each section,
 * and the sections are ordered by whichever item would come first.
 */
export function groupBySection(items, sort = 'newest') {
  const { compare } = SORTS[sort] ?? SORTS.newest;
  const groups = new Map();
  for (const item of [...items].sort(compare)) {
    if (!groups.has(item.section)) groups.set(item.section, []);
    groups.get(item.section).push(item);
  }
  return [...groups].map(([section, list]) => ({ section, items: list }));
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
