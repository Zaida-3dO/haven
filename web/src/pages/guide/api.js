/**
 * The guide's only line to the network.
 *
 * Every other module in this folder is pure or draws DOM; this is the one that
 * calls `fetch`, and it is called from the page's `load()` and its `poll`, never
 * from a render (the shell fetches, views draw — see pages/registry.js).
 *
 * Nothing is sent but the path of the page asked for, and nothing sensitive
 * comes back: the server owns the content and the live checks.
 */

const JSON_HEADERS = { accept: 'application/json' };

export function createGuideApi({ fetchFn = (...args) => globalThis.fetch(...args) } = {}) {
  async function getJson(url, { allow404 = false } = {}) {
    const response = await fetchFn(url, { headers: JSON_HEADERS });
    if (allow404 && response.status === 404) return null;
    if (!response.ok) throw new Error(`The guide could not be loaded (${response.status}).`);
    return response.json();
  }

  return {
    /** The whole tree, front matter only. `{ configured: false }` when there is no guide. */
    index: () => getJson('/api/guide'),

    /** One page's body, or `null` when there is no such page. */
    page: (path) => getJson(`/api/guide/page?path=${encodeURIComponent(path)}`, { allow404: true }),

    /** Live states and link checks. A failure is soft: `null`, so the page still draws. */
    live: async () => {
      try {
        return await getJson('/api/guide/live');
      } catch {
        return null;
      }
    },
  };
}
