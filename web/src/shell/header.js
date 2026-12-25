/**
 * The app header — the fixed 70px bar across the top of the dashboard.
 *
 * Haven had no header at all: the page opened with a bare "Edit dashboard"
 * button on a blank background, which was the single biggest visual
 * difference between it and the dashboard it replaces. The bar carries a
 * wordmark, a search affordance, a link to the Haven guide and a clock, left to
 * right.
 *
 * ## Why the search is a button, not an input
 *
 * There is already a working global search — `SearchUI`, opened with
 * Ctrl/Cmd-K, with its own index, keyboard handling and ARIA wiring. Putting a
 * real `<input>` here would mean two search interfaces with two behaviours and
 * two sets of bugs. So this is a button styled to look like the original's
 * field: it opens the palette that already exists.
 *
 * That is not only cheaper, it is better for discoverability. A search you can
 * only reach by guessing a keyboard shortcut is a search most people never
 * find; this makes it visible without duplicating it.
 *
 * ## Why the clock is here and not a widget
 *
 * The clock WIDGET still exists and is unaffected — this is the header's own
 * small clock, the way the original dashboard has one in its top-right
 * cluster. It is the one piece of a wall dashboard read from across the room.
 *
 * Weather deliberately not included — see the note in `createHeader`.
 */

/** How the header's clock renders the time. Locale-driven, 24h from the OS. */
function formatTime(date, locale, timeZone) {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone }).format(
    date
  );
}

function formatDate(date, locale, timeZone) {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone,
  }).format(date);
}

/**
 * Builds the header.
 *
 * Returns the element plus a `destroy()`, because the clock holds an interval
 * and a header that is torn down without stopping it leaks a timer per boot.
 *
 * @param {object} [deps]
 * @param {string} [deps.title]      the product name shown beside the mark
 * @param {() => void} [deps.onSearch] opens the global search palette
 * @param {string} [deps.guideHref] where the "Guide" link goes
 * @param {HTMLElement} [deps.profile] the profile control, appended at the end
 *   of the status cluster. Built by the caller rather than here so the header
 *   does not have to know what is in its menu — `boot.js` owns edit mode, so
 *   `boot.js` builds the item that enters it.
 * @param {Document} [deps.document]
 * @param {() => Date} [deps.now]    injectable clock, so tests are not
 *                                   dependent on the wall clock
 * @param {string} [deps.locale]
 * @param {string} [deps.timeZone] left undefined in the app, so the clock
 *                                 follows the VIEWER's zone, which is what a
 *                                 wall clock must do. Tests pin it: without
 *                                 that the assertions silently depend on the
 *                                 runner's TZ, and this suite passed locally
 *                                 in BST and failed in CI's UTC.
 */
export function createHeader({
  title = 'Haven',
  onSearch = null,
  profile = null,
  guideHref = '/guide',
  document: doc = globalThis.document,
  now = () => new Date(),
  locale = undefined,
  timeZone = undefined,
} = {}) {
  const el = doc.createElement('header');
  el.className = 'haven-header';

  const brand = doc.createElement('div');
  brand.className = 'haven-header__brand';

  // The logo, from the pack in brand/ (the small art, made to read at this size).
  const mark = doc.createElement('img');
  mark.className = 'haven-header__mark';
  mark.setAttribute('src', '/haven-mark.svg');
  // Decorative: the product name is the text right beside it.
  mark.setAttribute('alt', '');
  mark.setAttribute('aria-hidden', 'true');

  // The page's one and only `<h1>`. Before this the document had no top-level
  // heading at all, so a screen reader landed on the page with nothing naming
  // it and heading navigation started at the widget titles.
  const heading = doc.createElement('h1');
  heading.className = 'haven-header__title';
  heading.textContent = title;

  brand.appendChild(mark);
  brand.appendChild(heading);

  const search = doc.createElement('button');
  search.type = 'button';
  search.className = 'haven-header__search';
  // It opens a dialog rather than submitting, and says so.
  search.setAttribute('aria-haspopup', 'dialog');
  search.setAttribute('aria-label', 'Search apps and widgets');

  const searchIcon = doc.createElement('span');
  searchIcon.className = 'haven-header__search-icon';
  searchIcon.setAttribute('aria-hidden', 'true');
  searchIcon.textContent = '\u2315';

  const searchText = doc.createElement('span');
  searchText.className = 'haven-header__search-text';
  searchText.textContent = 'Search apps\u2026';

  const hint = doc.createElement('span');
  hint.className = 'haven-header__search-hint';
  hint.setAttribute('aria-hidden', 'true');
  hint.textContent = 'Ctrl K';

  search.append(searchIcon, searchText, hint);
  if (onSearch) search.addEventListener('click', () => onSearch());

  const status = doc.createElement('div');
  status.className = 'haven-header__status';

  const clock = doc.createElement('div');
  clock.className = 'haven-header__clock';

  const time = doc.createElement('span');
  time.className = 'haven-header__time';
  const dateEl = doc.createElement('span');
  dateEl.className = 'haven-header__date';

  clock.append(time, dateEl);
  status.appendChild(clock);

  // The profile control sits at the RIGHT END of the header — the conventional
  // home for "things about this session", and the reason the "Edit dashboard"
  // button is no longer the first thing on the page. See `profile-menu.js` for
  // why that move was the right one.
  if (profile) status.appendChild(profile);

  function tick() {
    const at = now();
    time.textContent = formatTime(at, locale, timeZone);
    dateEl.textContent = formatDate(at, locale, timeZone);
  }
  tick();

  // Weather is NOT here, deliberately. The original dashboard shows it in this
  // cluster, but Haven has no weather source wired up and inventing one would
  // mean a new API key, a new server route and a new failure mode for a purely
  // decorative element. The slot is laid out to take it when a weather source
  // exists; until then the header renders complete without it rather than
  // showing a permanently-empty box.

  // A minute is the right granularity: the header shows hours and minutes, so
  // a faster tick would repaint identical text.
  const timer = typeof setInterval === 'function' ? setInterval(tick, 60_000) : null;

  // `unref` where it exists (Node, not the browser): an interval is enough to
  // keep the Node event loop alive on its own, so a test that builds a header
  // and does not destroy it would hang the whole run rather than fail. In a
  // browser there is no `unref` and none is needed — `destroy()` is the only
  // thing that stops it there, which is why it exists.
  timer?.unref?.();

  // The guide is a place you go TO, so it is a real link (middle-click, copy
  // link) and the router's document-level click handler opens it in place.
  // A book and the word; below 480px the stylesheet hides the word and keeps
  // the book, which is why the name also lives in `aria-label`.
  const guide = doc.createElement('a');
  guide.className = 'haven-header__guide';
  guide.setAttribute('href', guideHref);
  guide.setAttribute('aria-label', 'Haven guide');

  const guideIcon = doc.createElement('span');
  guideIcon.className = 'haven-header__guide-icon';
  guideIcon.setAttribute('aria-hidden', 'true');
  const book = bookIcon(doc);
  if (book) guideIcon.append(book);

  const guideText = doc.createElement('span');
  guideText.className = 'haven-header__guide-text';
  guideText.textContent = 'Guide';

  guide.append(guideIcon, guideText);

  // The artifacts page: finished things to look at. Same treatment as the guide.
  const artifacts = doc.createElement('a');
  artifacts.className = 'haven-header__artifacts';
  artifacts.setAttribute('href', '/artifacts');
  artifacts.setAttribute('aria-label', 'Artifacts');
  const artifactsIcon = doc.createElement('span');
  artifactsIcon.className = 'haven-header__artifacts-icon';
  artifactsIcon.setAttribute('aria-hidden', 'true');
  const stack = strokeIcon(doc, STACK_PATH);
  if (stack) artifactsIcon.append(stack);
  const artifactsText = doc.createElement('span');
  artifactsText.className = 'haven-header__artifacts-text';
  artifactsText.textContent = 'Artifacts';
  artifacts.append(artifactsIcon, artifactsText);

  el.append(brand, search, artifacts, guide, status);

  return {
    el,
    tick,
    destroy() {
      if (timer !== null) clearInterval(timer);
    },
  };
}

export default { createHeader };

/** The guide's book icon (the same drawing the guide uses), built as SVG nodes. */
const BOOK_PATH = 'M5 5a2 2 0 0 1 2-2h12v15H7a2 2 0 0 0-2 2zM5 20a2 2 0 0 0 2 1h12v-3M9 7.5h6';

const STACK_PATH = 'M12 4 4 8l8 4 8-4zM4 12l8 4 8-4M4 16l8 4 8-4';

function bookIcon(doc) {
  return strokeIcon(doc, BOOK_PATH);
}

function strokeIcon(doc, d) {
  // The icon only repeats the word, so a document that cannot draw SVG (a
  // test double) just goes without it.
  if (typeof doc.createElementNS !== 'function') return null;
  const ns = 'http://www.w3.org/2000/svg';
  const icon = doc.createElementNS(ns, 'svg');
  icon.setAttribute('class', 'guide-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  icon.setAttribute('focusable', 'false');
  const path = doc.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  icon.append(path);
  return icon;
}
