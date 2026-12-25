/**
 * Booting the full dashboard: host + grid + edit mode.
 *
 * `shell.js` exposes the widget host on its own (a `Dashboard` rendering into
 * a plain container). This is the grid-backed boot: the same dashboard, laid
 * out on GridStack, with the edit-mode toolbar and the add-widget panel.
 *
 * Kept separate from `shell.js` so the host stays usable — and testable —
 * without pulling GridStack in, which matters because GridStack's ESM cannot
 * be loaded under `node --test`.
 */

import { Dashboard } from './dashboard.js';
import { registry } from './registry.js';
import { createAddPanel } from './add-panel.js';
import { createHeader } from './header.js';
import { createProfileMenu } from './profile-menu.js';
import { createSidebar } from './sidebar.js';
import { createSidebarZone } from './sidebar-zone.js';
import { MODE, createEditMode, createEditToolbar } from './edit-mode.js';
import { connectGrid } from './dashboard-grid.js';
import { connectSettings } from './settings-panel.js';
import { createLayoutClient } from './layout-client.js';
import { createInstancesClient, secretKeysOf } from './instances-client.js';
import { createPreferencesClient } from './preferences-client.js';
import { createSidebarSizing } from './sidebar-size.js';
import { installSidebarResize } from './sidebar-resize.js';
import { reconcileRoster } from './roster.js';
import { installDeepLinks, mountGrid } from './grid.js';
import { SearchUI } from './search-ui.js';
import { startClockTicks } from './clock-source.js';
import { register as registerClock } from '../widgets/clock/index.js';
import { defineHeroWidget } from '../widgets/hero/index.js';
import { register as registerApps } from '../widgets/apps/index.js';
import { register as registerTorrents } from '../widgets/torrents/index.js';
import { register as registerCalendar } from '../widgets/calendar/index.js';
import { defineWeatherWidget } from '../widgets/weather/index.js';
import { defineStatusWidget } from '../widgets/status/index.js';
import { defineIframeWidget } from '../widgets/iframe/index.js';
import { definePageWidget } from '../widgets/page/index.js';
import { createRouter, isRoutablePath } from './router.js';
import { pageRegistry } from '../pages/registry.js';
import { guidePage } from '../pages/guide/page.js';
import { artifactsPage } from '../pages/artifacts/page.js';
import { libraryAnalyticsPage } from '../pages/library-analytics.js';
import { HOME_3D_PREVIEW_URL } from '../widgets/iframe/definition.js';

/**
 * The fallback roster.
 *
 * The roster now comes from `GET /api/instances` and the server seeds the same
 * list into the database on a fresh install (`DEFAULT_INSTANCES` in
 * `server/src/db/instances-store.js`). This copy is what the shell falls back
 * to when that request FAILS — not when it comes back empty.
 *
 * That distinction is the whole reason it still exists. An empty roster is a
 * legitimate state (the user removed every widget) and must render as an empty
 * dashboard. A failed request is not a statement about the roster at all, and
 * treating it as one would blank a working dashboard because the server
 * hiccuped.
 */
const FALLBACK_INSTANCES = [
  // The hero is a banner across the top, so it comes before the apps grid.
  { id: 'hero-main', type: 'hero', config: { rotateSeconds: 8, showTagline: true } },
  // The apps widget replaces the old dashboard's whole front page, so it leads.
  { id: 'apps-main', type: 'apps', config: {} },
  { id: 'clock-local', type: 'clock', config: { label: 'Local time', source: 'local' } },
  { id: 'torrents', type: 'torrents', config: { maxRows: 6 } },
  { id: 'calendar', type: 'calendar', config: { title: 'Calendar', maxEvents: 25 } },
  {
    id: 'clock-tokyo',
    type: 'clock',
    config: { label: 'Tokyo', source: 'timezone', timezone: 'Asia/Tokyo', showSeconds: 'yes' },
  },
  // NOTE the 3D home is deliberately NOT here. It is a SIDEBAR card, matching
  // the live dashboard, and the sidebar builds its own instances further down
  // — see `SIDEBAR_INSTANCES`. Leaving a copy here as well would mount the
  // same embed twice and load the 3D scene twice with it.
  // A summary tile linking through to the Library Analytics subpage. The page
  // itself is a whole screen with its own header, so the tile links rather
  // than trying to squeeze it into four cells.
  {
    id: 'page-library',
    type: 'page',
    config: { pageId: 'library-analytics', mode: 'summary' },
  },
];

/**
 * Boots the grid-backed dashboard into `root`.
 *
 * @param {HTMLElement} root
 * @param {object} [options]
 * @param {HTMLElement} [options.chrome] where the toolbar and add panel go
 */
export async function bootDashboard(
  root,
  {
    chrome = root.parentElement,
    instances,
    pageRoot = null,
    pages = pageRegistry,
    layoutRoot = null,
  } = {}
) {
  if (!root) throw new Error('bootDashboard: no root element');

  registerClock(registry);
  registerApps(registry);
  registerTorrents(registry);
  registerCalendar(registry);

  // The hero needs no per-instance wiring: its rotation rides the shared
  // ticker, which the element subscribes to on connect.
  defineHeroWidget({ registry });
  defineIframeWidget({ registry });
  definePageWidget({ registry });
  // Both of these are mounted into the SIDEBAR rather than the grid, but they
  // are registered the same way as everything else: the sidebar mounts real
  // widget hosts, so they go through migration, validation, the error boundary
  // and the host's schedule exactly like a grid tile does.
  defineWeatherWidget({ registry });
  defineStatusWidget({ registry });

  // Custom pages are authored once and placed twice — as a subpage below, and
  // as a `page` widget on the grid. Both read this one registry.
  if (!pages.has(libraryAnalyticsPage.id)) pages.register(libraryAnalyticsPage);
  // The Haven guide claims `/guide`. Only its small definition is imported here;
  // the parser, the model and the views load when somebody opens it.
  if (!pages.has(guidePage.id)) pages.register(guidePage);
  if (!pages.has(artifactsPage.id)) pages.register(artifactsPage);

  const layoutClient = createLayoutClient();
  const instancesClient = instances ? null : createInstancesClient();
  // Singleton dashboard preferences — today just the sidebar's width. Null in
  // the injected-roster case for the same reason as `instancesClient`: there
  // is no server to talk to, so persisting would be meaningless.
  const preferencesClient = instances ? null : createPreferencesClient();
  const dashboard = new Dashboard({ registry, container: root });
  const gridHandle = mountGrid({ root });

  /** The roster as last known, so a save can send the whole instance back. */
  const roster = new Map();

  /**
   * Persists one instance through the API.
   *
   * `onSaved` rather than `onSave`: `connectSettings`'s own `onSave` is the
   * one that runs `host.setConfig()`, and that is the path that runs
   * `migrateConfig` then `parseConfig`. Persisting from `onSaved` means the
   * config written to the database is the one that already came out of the
   * migration hook — so the hook is never bypassed, and a config saved today
   * is stored at today's version.
   */
  async function persist(widgetId, config) {
    if (!instancesClient) return;
    const entry = roster.get(widgetId);
    if (!entry) return;

    // `roster`'s own copy of a SIDEBAR entry goes stale the moment the card is
    // reordered OUTSIDE a draft: `sidebarZone.move` renumbers through
    // `renumber()`, which (deliberately, for Discard's sake — see its comment
    // in `sidebar-zone.js`) returns a NEW entry object rather than mutating
    // the one `roster` is holding. Without this lookup, opening a card's
    // settings after moving it and saving would write the config through with
    // the `sortOrder` from BEFORE the move, silently undoing the reorder the
    // next time the layout loads. `sidebarZone` is read lazily — same reason
    // as its other call sites in this file: it is declared further down, so a
    // direct reference here would be a temporal-dead-zone `ReferenceError`
    // during boot.
    //
    // Gated on `!sidebarZone.drafting`, and that gate is load-bearing rather
    // than defensive: `move()` updates `sidebarZone.entries` IMMEDIATELY
    // regardless of draft state — only the SERVER write is deferred while
    // drafting (see `move()`'s `if (!drafting())` in `sidebar-zone.js`). A
    // settings save while a reorder is still an uncommitted draft would
    // therefore read the DRAFTED sortOrder here and persist it right away —
    // ahead of Save, and even if the user goes on to Discard the reorder. That
    // raced two sidebar cards to the same `sortOrder` in exactly this file's
    // own manual verification: moving Calendar past 3D Home without clicking
    // Save, then saving Calendar's settings, persisted Calendar at its
    // drafted position 2 while 3D Home — also renumbered to 2 by the same
    // drafted move — never got its own row rewritten, because THAT write is
    // still waiting on a Save that hadn't happened. Two sidebar rows ended up
    // sharing `sortOrder: 2` in the database. Outside a draft `move()` persists
    // immediately, so `roster` is never stale there and this reconciliation
    // both is not needed and would be redundant.
    const live =
      entry.zone === 'sidebar' && sidebarZone && !sidebarZone.drafting
        ? sidebarZone.entries.find((e) => e.id === widgetId)
        : null;

    const next = { ...entry, ...live, config };
    roster.set(widgetId, next);

    // `sidebarZone` keeps its OWN copy of each entry's config in `entries`,
    // entirely separate from `roster` above — and until this call, nothing
    // kept the two in step. That gap was silent and real: saving a sidebar
    // widget's settings DURING an open reorder draft (edit mode entered, a
    // card moved, Save not yet clicked) appeared to work — the new value
    // round-tripped to the server right here — and then `commitDraft()`'s own
    // renumber pass persisted every entry whose `sortOrder` changed using ITS
    // stale copy of the config, silently overwriting the save the instant the
    // reorder was saved. Reproduced live: changed a sidebar calendar's
    // `maxEvents` to 42 mid-draft, watched it persist, then clicked toolbar
    // Save for the reorder and watched the database go back to 8.
    if (entry.zone === 'sidebar') sidebarZone?.updateConfig(widgetId, config);

    await instancesClient.save(widgetId, next, {
      secretKeys: secretKeysOf(registry.get(entry.type)),
    });
  }

  // The settings panel is built before the grid so the gear can be wired to
  // it directly. Until now that callback was a no-op and every widget option
  // was reachable only by editing the database.
  const settingsPanel = connectSettings({
    dashboard,
    registry,
    onSaved: (widgetId, config) => {
      // Chrome options live on the TILE, which `setConfig` does not touch —
      // it updates the widget inside it. Without this the transparent option
      // would save correctly and appear to do nothing until the next reload.
      grid?.refreshChrome?.(widgetId);
      // Fire-and-report: the widget has already been updated in place by
      // `setConfig`, so a failed write must not undo that or throw into the
      // panel's close path. It is logged, and the next load reveals it.
      void persist(widgetId, config).catch((error) =>
        console.error('Haven: could not persist widget settings.', error)
      );
    },
    onError: (error) => console.error('Haven: saving widget settings failed.', error),
  });

  const grid = connectGrid({
    dashboard,
    gridHandle,
    registry,
    onSettings: (widgetId) => settingsPanel.open(widgetId),
    onRemoved: (widgetId) => {
      roster.delete(widgetId);
      // Removing a tile reflows the ones around it, and that surviving
      // geometry is exactly what a layout save persists — so Save has to
      // re-evaluate. Without this the button is stale after a removal: it
      // still reads "No changes to save" while the board has visibly moved.
      //
      // Optional-chained because `connectGrid` is built before `toolbar`
      // exists. Nothing can actually call this that early — the only caller
      // of `remove()` is a tile's own remove button, which needs edit mode
      // and therefore a rendered toolbar — but the binding is in its temporal
      // dead zone until then, so the `?.` is what keeps that a design
      // statement rather than a load-order hazard.
      toolbar?.sync();
      if (!instancesClient) return;
      // Deleting server-side also drops the layout node and the instance's
      // stored credentials — see `instances-store.delete`.
      void instancesClient
        .remove(widgetId)
        .catch((error) => console.error('Haven: could not delete the widget instance.', error));
    },
  });

  // Geometry comes from the server; so, now, does the roster. Neither request
  // failing may leave a blank page: the layout falls back to default positions
  // and the roster to a built-in list, so the dashboard always renders.
  let saved = { desktop: [], mobile: [] };
  try {
    ({ layout: saved } = await layoutClient.load());
  } catch (error) {
    console.warn('Haven: could not load the saved layout, using defaults.', error);
  }

  let loaded = instances ?? null;
  if (!loaded) {
    try {
      loaded = await instancesClient.load();
    } catch (error) {
      // A FAILED request, not an empty roster: an empty roster is a legitimate
      // "the user removed everything" and renders as an empty dashboard.
      console.warn('Haven: could not load the widget roster, using defaults.', error);
      loaded = FALLBACK_INSTANCES;
    }
  }

  // ── Split the roster by ZONE before anything is placed ────────────────
  // The roster now carries every widget in the app, sidebar ones included
  // (`widgets.zone`, migration 005). The grid must only ever see its own.
  //
  // Without this filter the four sidebar instances are ALSO handed to
  // `grid.load`, which mounts each of them a second time as a GridStack tile:
  // four unexpected tiles appear on the board, and the 3D home in particular
  // loads its whole WebGL scene twice — once in the sidebar and once on the
  // grid. Nothing throws; it just renders wrong and costs a second scene load.
  //
  // A widget with no zone at all is treated as a GRID widget, matching
  // migration 005's `DEFAULT 'grid'` and the server's `DEFAULT_ZONE`. That
  // matters for the FALLBACK_INSTANCES path: those entries carry no `zone`
  // field, and they are all grid widgets.
  const isSidebarZone = (entry) => entry?.zone === 'sidebar';
  const gridInstances = loaded.filter((entry) => !isSidebarZone(entry));
  const sidebarInstances = loaded.filter(isSidebarZone);

  const nodes = saved[gridHandle.breakpoint()] ?? [];
  const { roster: entries, usable } = reconcileRoster(gridInstances, nodes);
  for (const entry of entries) roster.set(entry.id, entry);

  grid.load(entries, usable);

  // The clock's tick is a host-owned scheduler task — see clock-source.js.
  // Its teardown is handed to the dashboard rather than discarded: the task is
  // registered as `clock-tick:<id>`, which `dashboard.remove(id)` cannot cancel
  // by id, so dropping it leaks a 1 Hz task per clock removed.
  const startClock = (host) => {
    dashboard.onRemove(host.id, startClockTicks({ scheduler: dashboard.scheduler, host }));
  };

  for (const entry of entries) {
    if (entry.type !== 'clock') continue;
    const host = dashboard.host(entry.id);
    if (host) startClock(host);
  }

  const addPanel = createAddPanel({
    registry,
    breakpoint: () => gridHandle.breakpoint(),
    onAdd: (insertion) => {
      // ── The SIDEBAR branch ───────────────────────────────────────────
      // A sidebar insertion never touches the grid. `grid.insert` mints a
      // GridStack node and calls `makeWidget`, which would put the widget on
      // the board — the opposite of what was asked for — and `buildInsertion`
      // deliberately carries no geometry for this zone anyway.
      //
      // The id is minted here because only the grid path mints one today
      // (`dashboard-grid.js` does it inside `insert`). Same shape, so an id
      // reads the same wherever it came from.
      if (insertion.zone === 'sidebar') {
        if (!sidebarZone) return;
        const id = `${insertion.type}-${crypto.randomUUID().slice(0, 8)}`;
        const host = sidebarZone.add({ id, type: insertion.type, config: insertion.config ?? {} });
        if (!host) return;
        if (insertion.type === 'clock') startClock(host);

        const entry = { id, type: insertion.type, config: host.config ?? {}, zone: 'sidebar' };
        roster.set(id, entry);
        if (!instancesClient) return;
        void instancesClient
          .create(entry, { secretKeys: secretKeysOf(registry.get(insertion.type)) })
          .catch((error) => console.error('Haven: could not persist the new widget.', error));
        return;
      }

      const host = grid.insert(insertion);
      if (!host) return;
      if (insertion.type === 'clock') startClock(host);

      // A widget added and not persisted is one that vanishes on refresh —
      // the exact bug this whole task exists to close. The host's config is
      // used rather than the insertion's, because it has been through
      // `migrateConfig` and `parseConfig` already.
      const entry = { id: host.id, type: insertion.type, config: host.config ?? {} };
      roster.set(host.id, entry);
      if (!instancesClient) return;
      void instancesClient
        .create(entry, { secretKeys: secretKeysOf(registry.get(insertion.type)) })
        .catch((error) => console.error('Haven: could not persist the new widget.', error));
    },
  });

  /**
   * Declared up here, assigned once the sidebar exists further down.
   *
   * `const` at the assignment site would leave this in the temporal dead zone
   * for everything above it — and `createEditToolbar` calls `sync()`
   * SYNCHRONOUSLY while constructing, which reads `isDirty`, which reads this.
   * That threw `ReferenceError: Cannot access 'sidebarSizing' before
   * initialization` during boot: the grid rendered its six tiles and then the
   * shell died before mounting the sidebar or the profile menu. A browser
   * caught it in one page load; every unit test passed, because `boot.js`
   * imports GridStack and cannot be loaded under `node --test` at all.
   */
  let sidebarSizing = null;

  const editMode = createEditMode({
    gridHandle,
    layoutClient,
    addPanel,
    /**
     * Edit mode reaches the SIDEBAR through here, not through its own sweep.
     *
     * `edit-mode.js` enables per-widget controls with
     * `gridHandle.root.querySelectorAll(...)`, scoped to the grid's root — and
     * the sidebar is mounted as a SIBLING of the grid chrome, so that sweep
     * can never see it. Sidebar controls left to it would be built disabled
     * and stay disabled forever: no error, no failing test, three dead
     * buttons. So the sidebar exposes `setEditable` and this drives it.
     *
     * The class on the layout element is what the stylesheet keys on
     * (`.haven-layout--edit-mode .haven-sidebar__controls`). The grid's own
     * edit class lives on the GRID root, which again the sidebar is not
     * inside — so it needs its own, or the controls never become visible.
     */
    onModeChange: (mode) => {
      const editing = mode === MODE.EDIT;
      sidebar?.setEditable(editing);
      layoutEl?.classList?.toggle('haven-layout--edit-mode', editing);
      // Snapshot on the way IN so Discard has sizes to restore. Taken here
      // rather than in `editMode.enter()` because the sizing controller is
      // the sidebar's, and `edit-mode.js` deliberately knows nothing about
      // the sidebar — it reaches it only through this callback.
      if (editing) sidebarSizing?.snapshot();
    },
    onError: (error) => console.error('Haven: saving the layout failed.', error),

    /**
     * The sidebar's draft is opened and closed with edit mode itself.
     *
     * A FUNCTION, not the value: `sidebarZone` is a `const` declared ~250
     * lines below (it needs the sidebar, which needs the loaded roster), so
     * reading it here would throw a temporal-dead-zone `ReferenceError` and
     * take the whole boot down. Same lazy-closure pattern as the sidebar's own
     * control callbacks and the header's `onSearch`.
     *
     * Without this the sidebar never enters a draft at all: reorders and
     * removals would keep writing straight to the server, which is the defect
     * this change exists to fix.
     */
    sidebarZone: () => sidebarZone,
  });

  /**
   * The toolbar's dirty check, widened to see SIDEBAR resizes.
   *
   * `editMode.isDirty` compares grid geometry (`layoutDiffers`) and knows
   * nothing about the sidebar — by design, `edit-mode.js` owns the grid zone.
   * So a sidebar-only resize left Save inert and the change unsaveable: the
   * browser suite caught this as a click that waited forever on a button that
   * never enabled.
   *
   * Wrapped here rather than by changing `edit-mode.js`, so the grid's own
   * rule is untouched and the sidebar's is additive: dirty is "the grid moved
   * OR a sidebar size changed".
   */
  const editModeView = Object.create(editMode, {
    isDirty: {
      get: () => editMode.isDirty || Boolean(sidebarSizing?.isDirty),
    },
  });

  const toolbar = createEditToolbar({ editMode: editModeView });

  /**
   * The profile menu — where "Edit dashboard" lives now.
   *
   * It used to be a bare button in the top-left, the first thing on the page:
   * the most prominent position on screen given to the rarest action. The
   * dashboard Haven replaces has no edit affordance at all, and it is right
   * not to — a dashboard is overwhelmingly a thing you look at.
   *
   * The item's label is kept in step with the toolbar's own toggle, so the
   * menu says "Done editing" while you are editing rather than offering to
   * enter a mode you are already in.
   */
  const profile = createProfileMenu({
    items: [
      {
        id: 'edit',
        label: 'Edit dashboard',
        onSelect: () => {
          // `toggle()` DISCARDS on the way out, and this path does NOT go
          // through `toolbar.toggle`, so the listener on that button never
          // sees it. Without this, leaving edit mode from the menu would keep
          // sidebar resizes that the grid half just threw away.
          const leaving = editMode.isEditing;
          editMode.toggle();
          if (leaving) sidebarSizing?.discard();
          toolbar.sync();
          syncProfileLabel();
        },
      },
    ],
  });

  function syncProfileLabel() {
    profile.setItemLabel('edit', editMode.isEditing ? 'Done editing' : 'Edit dashboard');
  }

  // The toolbar's own toggle and the menu item drive the same mode, so
  // whichever one is used, the other's label has to follow.
  toolbar.toggle.addEventListener('click', () => syncProfileLabel());
  toolbar.save.addEventListener('click', () => syncProfileLabel());
  toolbar.discard.addEventListener('click', () => syncProfileLabel());

  /**
   * Sidebar sizes ride the SAME Save and Discard as the grid's geometry.
   *
   * Listeners rather than changes inside `edit-mode.js`: that module owns
   * grid layout and deliberately has no sidebar reference, and adding one
   * would couple it to a zone it was written to stay out of.
   *
   * `commit()` swallows and reports its own failures, so a refused width PUT
   * cannot reject here and become an unhandled rejection on the click.
   *
   * ⚠️ `toolbar.toggle` is "Done editing" while editing, and `editMode.toggle()`
   * DISCARDS on the way out — so the toggle has to revert sizes too, or a
   * user leaving edit mode by that button would keep resizes the grid half
   * just threw away.
   */
  toolbar.save.addEventListener('click', () => void sidebarSizing?.commit());
  toolbar.discard.addEventListener('click', () => sidebarSizing?.discard());
  toolbar.toggle.addEventListener('click', () => {
    if (!editMode.isEditing) sidebarSizing?.discard();
  });

  /**
   * Re-evaluate the toolbar whenever the layout moves.
   *
   * Save is disabled until there is something to save, and "something to
   * save" is a function of the live grid — so it has to be recomputed when
   * the grid changes, not only when a button is pressed. Without this the
   * button's state is decided once on entering edit mode and never updated,
   * which means it stays greyed out through the first drag: the feature would
   * be invisible in the browser while every unit test still passed.
   */
  const teardownDirtySync = gridHandle.onLayoutChange(() => toolbar.sync());

  /**
   * The header.
   *
   * Built before the toolbar is prepended so it can be prepended AFTER it and
   * therefore end up above it — `prepend` puts each new node first, so the
   * last prepend wins. The header goes outside `#haven-chrome`'s padding
   * (inserted before it in the body) so its bar spans the full window width
   * the way a fixed header must, rather than being inset by the chrome's
   * gutter.
   *
   * Its search button opens the SAME palette the Ctrl/Cmd-K shortcut opens —
   * `searchUI` is constructed below, so this reads it lazily through a
   * closure rather than capturing an undefined value now.
   */
  const header = createHeader({
    onSearch: () => searchUI?.open(),
    profile: profile.el,
  });

  if (chrome) {
    chrome.prepend(toolbar.el);
    chrome.appendChild(addPanel.el);
    chrome.appendChild(settingsPanel.el);
  }

  /**
   * The sidebar.
   *
   * Mounted as a sibling of `#haven-chrome` inside `.haven-layout`, which is
   * the grid that gives it its 320px column. Its widgets are real hosts on the
   * dashboard's own scheduler — they simply render into the sidebar's card
   * bodies instead of into a GridStack tile.
   *
   * Order is weather · calendar · 3D home · status, with status pinned to the
   * bottom, matching the live dashboard (which runs weather · rooms · 3D home
   * · status). The calendar is OURS and deliberate, standing where the live
   * dashboard has its rooms list: the live one has no calendar at all, and a
   * glanceable list of what is coming up is exactly the kind of ambient
   * context this column is for.
   *
   * The 3D home moved here FROM the main grid. It is an ambient readout —
   * something you glance at — rather than something you interact with on the
   * board, which is the same test every other card in this column passes, and
   * it is where the live dashboard puts it.
   */
  const layoutEl = layoutRoot ?? chrome?.parentElement ?? null;

  /**
   * How a sidebar widget PRESENTS: its heading and its icon.
   *
   * Keyed by widget type, not by instance id, because ids are minted once the
   * roster is real data. Deliberately not taken from the registry's `name`:
   * that is the add-panel's label for the widget KIND ("Embed", "Status"),
   * whereas these are content headings naming what this card shows in this
   * column ("3D Home", "Server Status"). The live dashboard makes the same
   * distinction. A type with no entry here still renders — it falls back to
   * the registry name and no icon — so an unknown widget dropped into the
   * sidebar degrades to a plain titled card rather than vanishing.
   */
  const SIDEBAR_PRESENTATION = {
    weather: { title: 'Weather', icon: 'weather' },
    calendar: { title: 'Calendar', icon: 'calendar' },
    iframe: { title: '3D Home', icon: 'home3d' },
    status: { title: 'Server Status', icon: 'status' },
  };

  /**
   * `status` holds the bottom of the column.
   *
   * Kept a CONSTANT of the type rather than a per-instance flag: the pin is a
   * property of what the status card IS — the summary of everything above it,
   * and the one card whose height does not depend on its content — not a
   * preference a user sets per widget. Only one card can hold the bottom, so
   * making it per-instance would immediately raise "what if two are pinned".
   */
  const PINNED_SIDEBAR_TYPE = 'status';

  /** One `createSidebar` card spec per sidebar instance, in roster order. */
  const cardSpecFor = (entry) => {
    const presentation = SIDEBAR_PRESENTATION[entry.type] ?? {};
    return {
      id: entry.id,
      type: entry.type,
      title: presentation.title ?? registry.get(entry.type)?.name ?? entry.type,
      icon: presentation.icon,
      pinned: entry.type === PINNED_SIDEBAR_TYPE,
    };
  };

  /** Widget instances that live in the sidebar rather than on the grid. */
  const SIDEBAR_INSTANCES = [
    { card: 'weather', id: 'sidebar-weather', type: 'weather', config: {} },
    {
      card: 'calendar',
      id: 'sidebar-calendar',
      type: 'calendar',
      config: { title: 'Calendar', maxEvents: 8 },
    },
    // A public HTTPS URL: the 3D home is deployed standalone rather than
    // served by Haven, so this is a cross-origin embed. A public hostname is
    // not network topology, so it is fine in a public repo. The sandbox stays
    // as locked down as it was on the grid — the scene needs no storage.
    //
    // `HOME_3D_PREVIEW_URL`, not `HOME_3D_URL`: this card is an ambient
    // readout, so it embeds the 3D home's `?preview=true` route — auto-
    // rotating, non-interactive, and with its own chrome (including the
    // controls button) hidden. The plain interactive URL stays the default for
    // a user-added embed widget, where clicking a room is the point.
    {
      card: 'home3d',
      id: 'sidebar-home3d',
      type: 'iframe',
      config: {
        url: HOME_3D_PREVIEW_URL,
        title: '3D home',
        scroll: 'no',
        allowForms: 'no',
        allowPopups: 'no',
        // 'yes' here and nowhere else. The sandbox's opaque origin made the
        // scene's own `houses/<id>/geometry.json` fetches arrive at 3dhome as
        // `Origin: null`, which cannot be allowlisted meaningfully, so every
        // fetch was CORS-blocked and the tile rendered nothing. With a real
        // origin 3dhome can allowlist this embed by name instead of opening up
        // to `*` — a floor plan of the house is behind those URLs.
        //
        // This is NOT the "equivalent to no sandbox at all" case the module
        // doc warns about: that requires the framed page to be SAME-origin
        // with the dashboard, where it could reach `parent.document`. This
        // embed is cross-origin (3dhome.3dojoda.com), so the grant is scoped
        // to giving that third-party page back its own storage and
        // credentialled fetches. The widget default stays 'no' deliberately —
        // a relative-path embed added later would be same-origin, and that is
        // the case this must not silently cover.
        allowSameOrigin: 'yes',
      },
    },
    { card: 'status', id: 'sidebar-status', type: 'status', config: {} },
  ];

  // The seeded roster is the source. `SIDEBAR_INSTANCES` above is the fallback
  // for when `GET /api/instances` FAILED — the same rule as the grid's
  // `FALLBACK_INSTANCES`, and for the same reason: an empty sidebar is a
  // legitimate state (the user removed every card) and must render empty,
  // whereas a failed request is not a statement about the roster at all.
  const sidebarEntries = loaded === FALLBACK_INSTANCES ? SIDEBAR_INSTANCES : sidebarInstances;

  const sidebar = layoutEl
    ? createSidebar({
        cards: sidebarEntries.map(cardSpecFor),
        controls: true,
        // `sidebarZone` is constructed just below, so these read it lazily
        // through the closure rather than capturing an undefined value now —
        // the same pattern the header's `onSearch` uses for `searchUI`.
        // Each one re-syncs the toolbar, and that call is the whole of item 4:
        // a sidebar change touches no grid geometry, so `onLayoutChange` never
        // fires for it and Save would stay greyed out reading "No changes to
        // save" while the sidebar had visibly been reordered or emptied.
        //
        // Optional-chained for the same reason as `onRemoved` above: `sidebar`
        // is built before `toolbar` in source order, so the binding is in its
        // temporal dead zone until then. Nothing can actually click a sidebar
        // control that early — the controls are built disabled and only edit
        // mode enables them, which needs a rendered toolbar.
        onMoveUp: (id) => {
          sidebarZone?.move(id, -1);
          toolbar?.sync();
        },
        onMoveDown: (id) => {
          sidebarZone?.move(id, 1);
          toolbar?.sync();
        },
        onRemove: (id) => {
          sidebarZone?.remove(id);
          toolbar?.sync();
        },
        // The SAME settings panel the grid opens, not a second one — see the
        // module doc at the top of `settings-panel.js`. It already resolves
        // and saves through `dashboard.host(widgetId)`, which knows nothing
        // about zones, so no sidebar-specific wiring was needed on that side.
        onSettings: (id) => settingsPanel.open(id),
      })
    : null;

  /**
   * The sidebar zone controller: add, reorder, remove.
   *
   * Its logic lives in its own module because `boot.js` imports GridStack and
   * therefore cannot be loaded under `node --test` — so anything worth testing
   * has to sit outside this file. See `sidebar-zone.js`.
   */
  const sidebarZone = sidebar
    ? createSidebarZone({
        sidebar,
        dashboard,
        instancesClient,
        cardSpecFor,
        secretKeysFor: (type) => secretKeysOf(registry.get(type)),
      })
    : null;
  sidebarZone?.load(sidebarEntries);

  /**
   * Sidebar sizing: the column's width, and each card's height.
   *
   * Its rules live in `sidebar-size.js` for the same reason the zone's do —
   * `boot.js` imports GridStack and cannot be loaded under `node --test`, so
   * anything worth testing has to sit outside this file.
   *
   * Every change is DRAFTED: `snapshot()` on entering edit mode, `commit()`
   * from Save, `discard()` from Discard. Nothing is written while dragging.
   */
  sidebarSizing = sidebar
    ? createSidebarSizing({
        sidebar,
        layoutEl,
        preferencesClient,
        instancesClient,
        entries: () => sidebarZone?.entries ?? [],
        secretKeysFor: (type) => secretKeysOf(registry.get(type)),
      })
    : null;

  if (sidebar) {
    layoutEl.appendChild(sidebar.el);
    for (const entry of sidebarEntries) {
      // Keyed by INSTANCE ID now, not by a hardcoded `card:` name — the card
      // specs above are built from the same entries, so the two agree by
      // construction rather than by a literal matching in two places.
      const body = sidebar.bodies.get(entry.id);
      if (!body) continue;
      // `dashboard.add` and not `grid.place`: these get a host, a config, the
      // error boundary and a scheduled refresh, but no GridStack node — which
      // is the whole distinction between the sidebar and the grid.
      const host = dashboard.add(
        { id: entry.id, type: entry.type, config: entry.config ?? {} },
        body
      );
      if (!host) continue;
      // Mirrors the grid loop above: a clock's tick is a host-owned scheduler
      // task that boot must start explicitly for every zone it can land in,
      // sidebar included — otherwise a clock survives a reload only until its
      // first render and then never ticks again.
      if (entry.type === 'clock') startClock(host);
      // The settings panel's `onSaved` persists through `roster.get(widgetId)`
      // (see `persist` above), and that map was only ever seeded from the
      // GRID'S reconciled entries. Without this a sidebar widget's gear would
      // open the same form, validate and update the host in place — but the
      // save would silently no-op server-side, because `persist` finds no
      // roster row and returns early. `zone: 'sidebar'` is carried through so
      // the PUT lands with the same zone it already has, rather than falling
      // back to the server's grid default and moving the widget.
      roster.set(entry.id, {
        ...entry,
        config: host.config ?? entry.config ?? {},
        zone: 'sidebar',
      });
    }

    // After the cards exist, so a stored height has something to land on.
    // The width is fetched separately: it is a dashboard preference rather
    // than a property of any roster row.
    sidebarSizing?.load({ entries: sidebarEntries });
    if (preferencesClient) {
      void preferencesClient
        .load()
        .then(({ sidebarWidth }) => sidebarSizing?.load({ sidebarWidth }))
        // A failed preferences read leaves the stylesheet's own 320px in
        // place, which is the correct fallback — never a blank or zero-width
        // column.
        .catch((error) => console.warn('Haven: could not load the sidebar width.', error));
    }

    installSidebarResize({
      sidebar,
      sidebarSizing,
      dashboard,
      layoutEl,
      // Save is inert until something is dirty, so a resize has to re-run the
      // toolbar's check — otherwise the button stays greyed out until an
      // unrelated event happens to refresh it.
      onChange: () => toolbar.sync(),
    });
  }

  // Full-bleed: before the LAYOUT element, not inside the chrome's padded box,
  // so the bar spans the whole window above both columns.
  if (layoutEl) layoutEl.parentElement?.insertBefore(header.el, layoutEl);
  else chrome?.parentElement?.insertBefore(header.el, chrome);

  const teardownDeepLinks = installDeepLinks(gridHandle);

  /**
   * Global search.
   *
   * Mounted here because nothing else was mounting it: `SearchUI` was built,
   * unit-tested and complete, but `boot.js` never imported it — so the whole
   * feature was unreachable in the running app and Ctrl/Cmd-K did nothing.
   * A browser found that in seconds; the test suite could not, because every
   * test constructs `SearchUI` directly and so never asks whether anything
   * calls it.
   *
   * It reuses the deep-link seam rather than reaching into the grid: jumping
   * to a result is the same act as following a `#widget-id` link, and one
   * scroll-and-highlight implementation is enough.
   */
  const searchUI = new SearchUI(dashboard.searchIndex, {
    navigateToWidget: (id) => gridHandle.focus(id),
    // A result that is one of Haven's own pages opens in this tab through the
    // router; anything else (an app on another origin) opens in a new one, as
    // before. `router` is built below, so it is read lazily.
    openUrl: (url) => {
      if (router && isRoutablePath(url, pages)) router.navigate(url);
      else globalThis.open?.(url, '_blank', 'noopener');
    },
  });
  searchUI.mount(chrome ?? document.body);
  const teardownSearchShortcut = searchUI.attachShortcut();

  /**
   * Subpage routing.
   *
   * The dashboard is deliberately left mounted underneath a subpage rather
   * than destroyed: tearing down every widget to look at an analytics page and
   * rebuilding them on the way back would reload every iframe on the board,
   * which is exactly what the iframe widget exists to avoid.
   */
  const router = pageRoot
    ? createRouter({
        pages,
        gridRoot: root,
        pageRoot,
        layoutRoot: layoutEl,
        scheduler: dashboard.scheduler,
      })
    : null;

  dashboard.start();

  // Guide pages join the search palette once the dashboard has settled. They
  // are held in memory for this session only (DESIGN §5); a server with no
  // guide, or one that does not answer, simply contributes nothing.
  const stopGuideSearch = indexGuideForSearch(dashboard.searchIndex);

  return {
    dashboard,
    gridHandle,
    grid,
    editMode,
    addPanel,
    settingsPanel,
    searchUI,
    toolbar,
    header,
    profile,
    sidebar,
    sidebarZone,
    router,
    pages,
    destroy() {
      settingsPanel.close();
      // The profile menu holds a capture-phase document click listener; a boot
      // torn down without this leaks one per boot and keeps the whole menu
      // closure alive.
      profile.destroy();
      sidebar?.el.remove();
      // The header's clock holds an interval; a boot torn down without this
      // leaks one timer per boot.
      header.destroy();
      header.el.remove();
      stopGuideSearch();
      teardownSearchShortcut();
      teardownDeepLinks();
      teardownDirtySync();
      router?.destroy();
      dashboard.destroy();
      gridHandle.destroy();
    },
  };
}

/**
 * Add the guide's pages to the global search index, after the dashboard idles.
 *
 * The modules are imported on demand so a dashboard that never searches for a
 * guide page still pays nothing for them beyond one small request.
 *
 * @returns {() => void} cancel
 */
function indexGuideForSearch(searchIndex) {
  let cancelled = false;

  const run = async () => {
    try {
      const [{ createGuideApi }, { createGuideModel }] = await Promise.all([
        import('../pages/guide/api.js'),
        import('../pages/guide/guide-model.js'),
      ]);
      const index = await createGuideApi().index();
      if (cancelled || index?.configured === false) return;
      const entries = createGuideModel({ index }).searchEntries();
      searchIndex.setEntries('guide', entries, { label: 'Guide' });
    } catch {
      // Search is a convenience; the guide itself reports its own failures.
    }
  };

  const schedule = globalThis.requestIdleCallback
    ? (fn) => globalThis.requestIdleCallback(fn, { timeout: 3000 })
    : (fn) => setTimeout(fn, 500);
  schedule(run);

  return () => {
    cancelled = true;
  };
}
