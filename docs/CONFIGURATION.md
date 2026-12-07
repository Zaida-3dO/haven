# Configuration

Three places, deliberately separated. See [SECURITY.md](SECURITY.md) for why.

| | File | Committed? |
|---|---|---|
| Secrets | `.env` | No — `.env.example` ships placeholders |
| Services | `config/apps.json` | No — `config/apps.example.json` ships one fake entry |
| Preferences | `config/settings.json` | No — `config/settings.example.json` ships defaults |
| Running versions | `config/container-versions.json` | No — written by a refresher, not by hand |
| Layout & widget state | SQLite on `/data` | No |
| A whole dashboard | `config/dashboard.json` | No — `config/dashboard.example.json` ships `.invalid` entries. See [Seeding](#seeding-a-whole-dashboard--scriptshaven-seedmjs) |

```bash
cp .env.example .env
cp config/apps.example.json config/apps.json
cp config/settings.example.json config/settings.json
```

## Environment variables

### Server

| Variable | Default | Meaning |
|---|---|---|
| `HAVEN_HOST` | `0.0.0.0` | Bind address |
| `HAVEN_PORT` | `8080` | Bind port |
| `HAVEN_LOG_LEVEL` | `info` | `trace`…`fatal` |
| `HAVEN_DB_PATH` | `./data/haven.db` | SQLite file. `/data/haven.db` in Docker |
| `HAVEN_ICON_DIR` | `./data/icons` | Uploaded app icons. On the data volume, never the repo |
| `HAVEN_APPS_CONFIG` | `./config/apps.json` | App registry seed, read only when the registry is empty |
| `HAVEN_GUIDE_DIR` | `./config/guide` | The Haven guide's content folder, read at request time. Absent is fine: `/guide` then says it is not set up. See [GUIDE-CONTENT.md](GUIDE-CONTENT.md) |
| `HAVEN_INSTANCES_CONFIG` | `./config/instances.json` | Widget roster seed, read only when the roster is empty. Absent falls back to a built-in default roster |
| `HAVEN_SECRET_KEY` | — | Encrypts widget credentials at rest. `openssl rand -base64 32` |
| `HAVEN_VERSION` | `dev` | Reported by `/api/health`; set at image build |
| `HAVEN_CONTAINER_VERSIONS_FILE` | `./config/container-versions.json` | Running container versions, re-read at request time. See below |

`HAVEN_SECRET_KEY` is not recoverable. Lose it and every connector credential
must be re-entered.

### Connectors

All optional. A connector without credentials renders a "not configured" tile
rather than failing.

| Variable | For |
|---|---|
| `HAVEN_OPENWEATHER_API_KEY` | Weather widget |
| `HAVEN_QBITTORRENT_URL` plus either `_API_KEY` or `_USER` / `_PASS` | Torrents widget, for every widget that does not configure itself — see [per-widget configuration](#per-widget-connector-configuration). The API key (qBittorrent 5.2+, Options → WebUI → API Key) is preferred — stateless, with no session to expire — and wins when both are set |
| `HAVEN_HA_URL` / `HAVEN_HA_TOKEN` | Home Assistant, for notices |
| `HAVEN_CALENDAR_ICS_URL` | Calendar. **A bearer credential** — anyone holding it can read the calendar |
| `HAVEN_GITHUB_TOKEN` | Releases API. Raises the rate limit; public repos work unauthenticated at a lower one |

### Per-widget connector configuration

The torrents widget can be configured **per widget instance**, from its own
settings panel — a server address and an API key. Two torrents widgets can
therefore watch two different qBittorrent instances with different credentials,
which no environment variable can express.

**Precedence.** A widget that sets its own **server address** uses its own
settings, whole. A widget that does not is served by the environment variables
above, exactly as before.

The fallback is decided by the server address alone, not field by field, and
that is deliberate. Merging the two sources would let a widget deliberately
pointed at an unauthenticated instance silently inherit
`HAVEN_QBITTORRENT_API_KEY` and authenticate as someone else — and it would
make clearing a credential in the UI appear to do nothing, because the
environment value would quietly take its place.

**Upgrading changes nothing.** An existing install has no per-widget config, so
every widget continues to read the environment.

**Where the credential lives.** The API key is encrypted at rest with
`HAVEN_SECRET_KEY` in the `credentials` table, under a name derived from the
widget's id. It is **write-only over the API**: the settings panel can set or
replace it and is told only *whether* one is stored, and no endpoint returns
it. Setting one therefore requires `HAVEN_SECRET_KEY` to be set — without it
the write is refused rather than stored in the clear. See
[SECURITY.md](SECURITY.md).

Use `https`. The connector sends `redirect: 'manual'`, so an `http` address
that redirects fails without a useful message.

## `config/apps.json`

The app registry. **Never commit a real one** — it maps your internal network.

```json
{
  "version": 1,
  "apps": [
    {
      "id": "example-service",
      "name": "Example Service",
      "description": "What this service is for.",
      "category": "tools",
      "icon": "example.svg",
      "urls": [
        { "title": "Open", "url": "https://example.invalid", "primary": true },
        { "title": "Open Local", "url": "https://example.local.invalid" },
        { "title": "Open via Tailscale", "url": "https://example.ts.invalid" }
      ],
      "version": {
        "latestUrl": "https://api.github.com/repos/example/example/releases/latest",
        "currentContainerId": "example-container"
      }
    }
  ]
}
```

### URLs and reachability

`urls` is **ordered by priority**. The browser probes them in order and stops at
the first that responds — that becomes the click target. This is why the
dashboard works from home, from a phone on mobile data, and over Tailscale,
without split-horizon DNS.

Probing happens **in the browser**, deliberately: a status dot then means
"reachable *from where you are*". Server-side probing gets this wrong on a split
LAN/VPN network.

Mark exactly one URL `"primary": true` — the fallback when nothing answers.
The API rejects an app with zero or more than one.

### Seeding: the file is the seed, the database is the source of truth

`config/apps.json` is read **once, on boot, and only when the registry is
empty**. After that the SQLite table is authoritative and the file is ignored.

This asymmetry is deliberate. If the file were re-read on every boot, an app
renamed or reordered in the UI would be silently reverted on the next restart.
To re-seed from the file, empty the `apps` table.

A missing `config/apps.json` is not an error — a fresh install has no registry
at all, and an empty one is a valid state.

Migrating from the old dashboard's `apps.json`:

```bash
node scripts/migrate-apps.mjs --in /path/to/old/apps.json --dry-run
node scripts/migrate-apps.mjs --in /path/to/old/apps.json --out config/apps.json
```

It reports what it mapped, skipped and did not recognise. **Never commit its
output** — `config/*.json` is gitignored precisely because the real registry
maps the internal network.

### Versions

- `latestUrl` — a GitHub releases API endpoint for the upstream version.
- `currentContainerId` — identifies the running container, for the version
  you're actually on.

The two render side by side, which is the point.

## `config/container-versions.json`

Where the **running** version of each container comes from. Optional: with no
file, the `HAVEN_CONTAINER_VERSIONS` environment map is used instead, and with
neither the card simply shows no current version.

Haven does not, and will not, mount the Docker socket to discover these —
giving a web-facing container root-equivalent access to the host is a bad trade
for displaying a string. Something *else* looks at the containers and writes
this file; Haven only reads it, off the existing read-only `./config` mount.

Two shapes are accepted:

```json
{
  "generatedAt": "2026-08-30T09:00:00.000Z",
  "versions": { "example-container": "1.4.2" }
}
```

```json
{ "example-container": "1.4.2" }
```

The first is preferred, because it carries its own age. The bare map is
accepted because the old dashboard's version-collection script already emits
exactly that shape, so it can be pointed at the mount without a translation
step; its age is then taken from the file's modification time.

### It is re-read while running, not at boot

The file is read **at request time**, behind a short (60s) cache. A file read
once at startup would freeze until the container restarted, which is the drift
that `HAVEN_CONTAINER_VERSIONS` already suffers from and the whole reason this
file exists. Write the file and the dashboard reflects it within a minute — no
restart, no redeploy.

### Age is shown, because a dead writer fails silently

Every response carries `currentAsOf`, and the widget renders it beside the
version. This is not decoration. If whatever writes the file stops running, the
file simply stops changing and Haven goes on showing a version that was true
last month as though it were true now — the same lie as a hand-edited map, only
automated and harder to spot. Past 24 hours the age renders as a **stale**
warning.

A version with no timestamp (i.e. one from the environment map) shows no age,
because the map's real age — whenever someone last edited it — is not knowable
from here, and claiming otherwise would be worse than saying nothing.

### Failure is always quiet

Missing, unreadable, malformed, or the wrong shape: all fall back to the
environment map and then to "unknown". None of them can fail a request or stop
the server booting. A malformed file is logged once, not once per request.

**Never commit this file** — `config/*.json` is gitignored because a real one
names the containers running on the host.

### Who writes it

`version-refresher/` — a small sidecar shipped in this repo, deployed
alongside `haven` in `docker-compose.yml`. It holds the Docker socket
**read-only** (deliberately kept out of the `haven` service, per the "will
not mount the Docker socket" line above) and writes this file on a timer.
See `version-refresher/README.md` for how it works, and the "It was run BY
HAND" history this replaces — the old dashboard's equivalent script was never
actually scheduled.

## `config/guide/`

The Haven guide's content: Markdown notes with front matter, plus a server-only
`_checks.yaml`. The folder is **gitignored**; `config/guide.example/` is a fictional
household that shows every feature, and `scripts/check-no-secrets.sh` fails if anything
under `config/guide/` is ever tracked. The whole format is in
[GUIDE-CONTENT.md](GUIDE-CONTENT.md).

It is re-read at request time (the folder's modification times are checked at most every
five seconds), so publishing new notes needs no restart. The Home Assistant checks reuse
`HAVEN_HA_URL` and `HAVEN_HA_TOKEN`; without them those checks read "Not checked".

## `config/settings.json`

Non-secret preferences. Secrets belong in `.env`, never here.

```json
{
  "version": 1,
  "weather": {
    "units": "metric",
    "locationName": null,
    "latitude": null,
    "longitude": null
  },
  "grid": {
    "breakpoints": { "mobile": 768 },
    "columns": { "desktop": 12, "mobile": 4 }
  }
}
```

### Weather

`units` is `metric`, `imperial` or `standard`.

`latitude` and `longitude` ship as `null` and are only used as a pair: set one
without the other, or set either out of range, and the widget treats the
location as unconfigured rather than sending it upstream. They are **not**
defaulted to `0.0`, because 0,0 is a real place in the Atlantic — a copied
example should say "set your location", not show you the weather at null
island.

`locationName` is only a label; it overrides the name OpenWeatherMap returns so
the tile says what you call where you live.

The API key is **not** here — it is `HAVEN_OPENWEATHER_API_KEY` in the
environment, and it never reaches the browser. Without it the widget renders a
"not configured" tile naming the variable to set.

## Layout

Layout is **not** a config file — it's edited in the app (edit mode) and stored
in SQLite. Desktop and mobile are edited and stored separately; there is no
auto-reflow, because a phone layout nobody chose is worse than no phone layout.

Back it up by backing up `/data` — or capture it as a file with
`haven-seed.mjs export`, below, which is the only way to get a layout you
arranged by hand into something you can diff, keep, and replay onto another
install.

## Seeding a whole dashboard — `scripts/haven-seed.mjs`

Everything above configures one thing at a time. `haven-seed.mjs` does the
other direction: one declarative file describing a **whole** dashboard — apps,
widget instances, and layout — applied in one command.

```bash
# Apply a dashboard
node scripts/haven-seed.mjs apply --file config/dashboard.json --base-url http://localhost:8480

# See what would change, change nothing
node scripts/haven-seed.mjs apply --file config/dashboard.json --dry-run

# Capture a running Haven back into the same format
node scripts/haven-seed.mjs export --out config/dashboard.json
```

`--base-url` defaults to `http://localhost:8480`, or `$HAVEN_BASE_URL`.

> ### ⚠️ Never commit a real seed file
>
> This is the single most dangerous file in this repo to commit — more so than
> `apps.json`, because it maps not only every service URL but every widget's
> configured endpoint too. `config/*.json` is gitignored for exactly this
> reason.
>
> Keep yours at `config/dashboard.json`. Commit only
> `config/dashboard.example.json`, whose hostnames are all `.invalid`.
> `scripts/check-no-secrets.sh` enforces the structural half of this; the rest
> is you. See [SECURITY.md](SECURITY.md).

### The file

Three sections, one per API — `apps` → `/api/apps`, `instances` →
`/api/instances`, `layout` → `/api/layout`. All three are optional. A full
example is `config/dashboard.example.json`.

```json
{
  "version": 1,
  "apps": [
    {
      "id": "example-service",
      "name": "Example Service",
      "category": "tools",
      "iconFile": "./icons/example-service.png",
      "urls": [{ "title": "Open", "url": "https://example.invalid", "primary": true }]
    }
  ],
  "instances": [{ "id": "clock-local", "type": "clock", "config": { "label": "Local time" } }],
  "layout": {
    "desktop": [{ "id": "clock-local", "x": 0, "y": 0, "w": 3, "h": 2 }]
  }
}
```

An `apps` entry may **also** be written in the old dashboard's shape — `url`,
`localUrl`, `localIpUrl`, `remoteUrl`, `tailscaleUrl`, `releasesUrl` — and is
mapped through [`scripts/migrate-apps.mjs`](../scripts/migrate-apps.mjs), the
same code and the same probe ordering the standalone migration uses. One file
may mix both shapes, so an existing `apps.json` can be pasted in whole rather
than converted first.

`$comment` is allowed on any entry and is stripped before anything is sent.

### It converges rather than duplicating

Applying twice is safe and is the intended workflow. Each item is compared
against what the server holds and reported as **created**, **updated**,
**skipped** or **failed**; an unchanged file is entirely skipped. So the way to
fix a partly-failed run is to fix the one item and run the same command again.

Exit status is non-zero if anything failed. A failure stops the run before the
next *section* — sections depend on each other in order (apps → icons →
instances → layout) — but everything already applied is listed by name, so a
partial application is always legible rather than silent.

A layout node naming an instance that neither the file nor the server defines
is rejected **before anything is written**, rather than half-arranging the
dashboard and failing at the end.

### Icons

`iconFile` is a path to a local image, resolved relative to the seed file, and
uploaded via `POST /api/apps/:id/icon`. **A missing file is skipped, not a
failure** — seed files get shared without their image assets, and a missing
decoration should not stop a dashboard from being seeded. A file that exists
but is rejected (wrong type, too large) *is* a failure.

Do not confuse it with `icon`, which is the bare filename already stored on the
app. `export` writes `icon`; only `iconFile` triggers an upload.

### Secrets are never exported and never overwritten

A widget config field named in `secretKeys` is encrypted server-side and stored
outside the config blob. **The API never returns it** — it returns the sentinel
`__haven_secret_set__`, meaning only "a value is set".

So the round trip holds this line, matching what the settings panel does in the
browser:

- `export` writes the sentinel. It never invents a value it cannot see, and
  never writes a placeholder that would overwrite a real credential.
- `apply` **omits** a key whose value is the sentinel, so the server keeps what
  it already has. Sending the sentinel back would store that literal string as
  the credential; sending `""` would delete it.
- To **set** a secret, put the real value in the file, apply once, then remove
  the line. To **clear** one deliberately, set it to `""`.

This means a seed file never needs to contain a credential, which is the whole
reason the tool is safe to keep in `config/` and to hand to someone else.
