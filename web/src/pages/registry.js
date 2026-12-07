/**
 * The custom-page registry.
 *
 * A custom page is authored once and can then be placed two ways (DESIGN
 * §6.9): as a **widget** on the grid, or as its own **subpage** with the
 * shell's chrome around it — or both, from the same definition. Library
 * Analytics is the first consumer: today a standalone page with its own
 * header, nav and refresh, so it becomes a subpage with an optional
 * summary-tile widget linking through.
 *
 * A page definition is deliberately much smaller than a widget definition:
 *
 *   {
 *     id:       stable identity, used in the route and saved configs
 *     title:    what the nav and the search index show
 *     summary:  one line, shown on the tile and as the search subtitle
 *     render:   (target, ctx) => void — builds the page's DOM
 *     nav:      whether it appears in the shell's page nav (default true)
 *   }
 *
 * and, all optional, for a page that is a section of the app rather than a
 * single screen (the Haven guide is the first):
 *
 *   {
 *     path:     the top-level URL segment the page claims ('guide' → /guide,
 *               /guide/…). Without one the page lives at /page/<id>.
 *     header:   false when the page draws its own header, so the router does
 *               not add its title and back link (default true)
 *     layout:   'full' hides the sidebar on that route (default: the normal
 *               two-column layout)
 *     update:   (body, ctx) => void — called INSTEAD of a full re-render when
 *               only the sub-path under `path` changed, so the page can
 *               animate between levels with the old DOM still in place
 *   }
 *
 * ## `render`, not `html`
 *
 * The obvious design is a page carrying an HTML string that the shell drops in
 * with `innerHTML`. It is rejected here, and it is worth saying why at length
 * because it is what a later change will reach for.
 *
 * `web/test/widget-definitions.test.js` asserts that no widget source sets
 * `innerHTML`, and that assertion is not bureaucratic: an authored page is
 * *authored*, but the moment pages are storable — from a settings form, from
 * the database, from an import — "authored" becomes "whatever was in the
 * config", and an `innerHTML` sink turns a stored string into script
 * execution in the dashboard's origin. Building DOM through
 * `document.createElement` and `textContent` has no such sink at all, so
 * there is nothing to sanitise and nothing to get wrong later.
 *
 * The cost is that a page author writes DOM calls rather than markup. For the
 * pages Haven actually has — a header, a nav, some figures, a table — that is
 * a small cost, and `page-dom.js` provides the handful of helpers that make it
 * read like markup anyway.
 */

/** URL segments the shell already owns, so no page may claim them. */
const RESERVED_PATHS = new Set(['page', 'api', 'assets']);

/** Thrown when a page definition is unusable. */
export class PageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PageError';
  }
}

/** Normalise and freeze a page definition, failing loudly on a bad one. */
export function normalisePage(definition) {
  if (!definition || typeof definition !== 'object') {
    throw new PageError('A page definition is required.');
  }

  const id = typeof definition.id === 'string' ? definition.id.trim() : '';
  if (!id) throw new PageError('A page needs a string `id`.');
  // The id goes in a URL path, so keep it to something that survives one
  // unencoded rather than discovering the problem at link time.
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(id)) {
    throw new PageError(`Page id "${id}" must be alphanumeric with dashes.`);
  }

  const title = typeof definition.title === 'string' ? definition.title.trim() : '';
  if (!title) throw new PageError(`Page "${id}" needs a title.`);

  if (typeof definition.render !== 'function') {
    throw new PageError(`Page "${id}" needs a \`render(target, ctx)\` function.`);
  }

  // A loader is optional — a static page has none — but if one is declared it
  // must be callable, because the router tests `typeof page.load === 'function'`
  // and would otherwise silently skip a page that meant to fetch.
  if (definition.load !== undefined && typeof definition.load !== 'function') {
    throw new PageError(`Page "${id}" has a \`load\` that is not a function.`);
  }

  // A claimed path is a URL segment the router hands to this page, so it must
  // be one segment of lowercase letters, digits and dashes — and it must not
  // shadow a route the shell already owns.
  let path = null;
  if (definition.path !== undefined && definition.path !== null) {
    path = typeof definition.path === 'string' ? definition.path.trim() : '';
    if (!/^[a-z0-9][a-z0-9-]*$/.test(path)) {
      throw new PageError(`Page "${id}" has a \`path\` that is not a single URL segment.`);
    }
    if (RESERVED_PATHS.has(path)) {
      throw new PageError(`Page "${id}" cannot claim "/${path}": the shell owns it.`);
    }
  }

  if (definition.update !== undefined && typeof definition.update !== 'function') {
    throw new PageError(`Page "${id}" has an \`update\` that is not a function.`);
  }

  if (definition.layout !== undefined && !['full', 'default'].includes(definition.layout)) {
    throw new PageError(`Page "${id}" has an unknown layout "${definition.layout}".`);
  }

  return Object.freeze({
    id,
    title,
    summary: typeof definition.summary === 'string' ? definition.summary : '',
    keywords: Object.freeze(
      Array.isArray(definition.keywords)
        ? definition.keywords.filter((k) => typeof k === 'string' && k !== '')
        : []
    ),
    render: definition.render,
    // Carried through deliberately. This object is an ALLOWLIST — anything not
    // named here is dropped — so omitting `load` did not merely lose a field,
    // it silently disabled fetching for every page that declared one: the
    // router only calls `loadInto` when `typeof page.load === 'function'`, so
    // Library Analytics sat on "Loading library statistics…" forever while its
    // connector answered correctly. The unit tests could not see it because
    // they call `render` and `load` directly and never go through the
    // registry; only the browser suite, which boots the real shell, does.
    ...(definition.load ? { load: definition.load } : {}),
    ...(definition.update ? { update: definition.update } : {}),
    path,
    header: definition.header !== false,
    layout: definition.layout === 'full' ? 'full' : 'default',
    // A page can exist as a widget target without cluttering the nav.
    nav: definition.nav !== false,
  });
}

export class PageRegistry {
  #byId = new Map();

  register(definition) {
    const page = normalisePage(definition);
    if (this.#byId.has(page.id)) {
      throw new PageError(`Page "${page.id}" is already registered.`);
    }
    if (page.path && this.getByPath(page.path)) {
      throw new PageError(`Path "/${page.path}" is already claimed by another page.`);
    }
    this.#byId.set(page.id, page);
    return page;
  }

  get(id) {
    return this.#byId.get(id) ?? null;
  }

  has(id) {
    return this.#byId.has(id);
  }

  /** The page that claimed a top-level path segment, or null. */
  getByPath(path) {
    for (const page of this.#byId.values()) if (page.path === path) return page;
    return null;
  }

  list() {
    return [...this.#byId.values()];
  }

  /** The pages the shell's nav offers, in registration order. */
  navPages() {
    return this.list().filter((page) => page.nav);
  }

  /**
   * The pages' contribution to the global search index.
   *
   * DESIGN §5 lists "Custom HTML pages contribute their title" alongside apps,
   * calendar events and alerts. A page is reachable by name from the palette
   * whether or not it is placed on the grid.
   */
  searchEntries() {
    return this.list().map((page) => ({
      id: `page:${page.id}`,
      title: page.title,
      subtitle: page.summary,
      url: routeForPage(page),
      keywords: ['page', ...page.keywords],
    }));
  }

  /** Test seam — the module-level singleton is shared process-wide. */
  clear() {
    this.#byId.clear();
  }
}

/**
 * The path a page lives at: `/<path>` for a page that claims one, otherwise
 * `/page/<id>`.
 *
 * ## Paths, not hash routes
 *
 * This used to return `#/page/<id>`, and the comment here defended that as a
 * deliberate constraint: a path route needs every unknown path to fall through
 * to `index.html` on the server and in the reverse proxy, and a hash route
 * needs neither. That reasoning has been overtaken. The server already serves
 * the shell for any non-API path (and `serve-web.test.js` pins it), the proxy
 * was checked and passes deep paths through, and a guide whose pages are
 * `/guide/house/bills/water` needs real paths so a refresh and a shared link
 * land where they should (DESIGN §6.9, decision reversed 7 Dec 2026). Old
 * `#/page/<id>` links still work: the router rewrites them in place.
 */
export function routeForPage(page) {
  return page.path ? `/${page.path}` : `/page/${page.id}`;
}

/**
 * The route for a page id. A page that is not registered gets the plain
 * `/page/<id>` form, which the router answers with its "no such page" screen.
 */
export function routeFor(pageId, registry = pageRegistry) {
  const page = registry.get(pageId);
  return page ? routeForPage(page) : `/page/${pageId}`;
}

export const pageRegistry = new PageRegistry();
