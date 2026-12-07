# The Haven guide: content and API contract

The guide is a place inside Haven (`/guide`) that explains how a household runs:
the bills, the recurring jobs, the smart home, the machines. The **engine** is in
this repo and is public. The **content** is private and is never here: it lives in a
folder the server reads at request time (`HAVEN_GUIDE_DIR`, default
`./config/guide`). `config/guide.example/` is a made-up household that shows every
feature and is what the tests use.

This document is the contract between three things that are built separately: the
server (`server/src/guide/`), the client engine (`web/src/pages/guide/`) and
whatever writes the content. Read it before changing any of them.

## 1. The content folder

- **Layout:** folders are sections, `.md` files are items. The folder hierarchy is the
  URL hierarchy: `House/Bills/Water.md` is `/guide/house/bills/water`.
- **The root page** is `Start here.md`. It is also where the glossary and the map's
  machines are declared (§2).
- **A section's own page** is the note named like the folder, inside it
  (`House/House.md`). If there is none, the server makes one from the folder name.
- **Hidden:** a name starting `_` or `.` is never listed and never served as a page.
  Two are special: `_checks.yaml` (read by the server only, never sent anywhere,
  §4) and `_files/` (images, served only by the files route).
- **Slugs** come from names: NFKD, diacritics dropped, lowercase, `&` becomes `and`,
  apostrophes dropped, any other run of non-`[a-z0-9]` becomes `-`, dashes trimmed.
  `Smart home` is `smart-home`; `Example Broker.md` is `example-broker`. A `slug:` key
  overrides. A slug must match `^[a-z0-9][a-z0-9-]{0,63}$`. Two siblings with one
  slug: the first by name wins and the other is skipped with a notice. Maximum
  depth 6.
- **Reserved top-level slugs** are views, not content: `map`, `emergency`, `gaps`.
  Content that uses one is skipped with a notice.
- **Limits:** 256 KB per `.md`, 2,000 nodes, 5 MB per image.
- **The offline copy.** The folder is also an ordinary set of Obsidian notes, so the
  guide is still readable with Haven or the NAS down. The pages say where it is.

## 2. Front matter

YAML between `---` lines. Keys are kebab-case in the files and camelCase in the API.
The server copies an **allowlist** and nothing else: an unknown key is dropped and
reported in `notices` by key name and file, never by value. A bad value becomes
`null` plus a notice; it never fails the whole guide.

| Key | Type | Meaning |
|---|---|---|
| `title` | string, 80 | Display title. Default: the note name |
| `subtitle` | string, 140 | One line under the title |
| `icon` | key | An illustration key; unknown falls back to the area's default |
| `order` | number | Sort among siblings (default 100, then title) |
| `provider` | string | The company or service |
| `link` | https URL | The main "Open" button |
| `links` | list of `{label, url}` | More buttons (Pay, Manage, Help) |
| `money-from` | string | Which account pays: a name, **never a number** |
| `login-lives-in` | string | Where the login lives, **never the login** |
| `automatic` | string | What happens by itself |
| `cadence` | string | "monthly", "every 3 months" |
| `owner` | string, 40 | Who handles it today |
| `scope` | `flat` / `portable` | Tied to this home, or carries over on a move |
| `runs-on` | map node id | Which machine it runs on |
| `room` | string | Which room |
| `emergency` | boolean | Listed on the "Something wrong?" page |
| `keywords` | list of strings | Extra search words |
| `live-check` | check id | An id in `_checks.yaml` |
| `expect` | `up` / `down` / a value | Expected live state (default `up`) |
| `last-checked` | `YYYY-MM-DD` | When the facts were last checked |
| `review-every` | `N months` | How often (default 12) |
| `flow` | list of strings or `{from, to, label}` | A money or data flow |
| `glossary` | list of `{term, means, see}` | **`Start here` only.** `see` is a guide path |
| `map-nodes` | list of `{id, label, subtitle, icon, connects}` | **`Start here` only.** The machines on the map |

URLs must be `https:` (`mailto:` and `tel:` are also accepted in `links`), and a URL
with a username or password in it is refused.

**Never put a secret in front matter or in the body**: no password, PIN, token, code
or account number. Say where it lives instead ("the password manager, under Example
Water Co"). A reader on the home network, a guest included, can open the guide.

## 3. The Markdown subset

Written in Obsidian, so Obsidian syntax is first-class.

- Headings (`#` is drawn as a second-level heading; nothing goes below a third),
  paragraphs, `---`, bullet, numbered and nested lists, task lists drawn as
  read-only step ticks, GFM pipe tables, fenced code as plain text.
- Inline: `**bold**`, `*em*` / `_em_`, `` `code` ``, `[text](url)`, `<https://…>`,
  `==highlight==`.
- **Gaps.** A highlight containing "to fill" (`==Owner to fill: the meter number==`)
  is drawn as a "Still to fill in" chip, and counted per page (`gaps`). It is how a
  note says "only a person knows this".
- **Wikilinks:** `[[Note name]]` and `[[Note name|label]]` link to that note's guide
  page, resolved by name. A name that is not in the guide is drawn as plain text.
- **Callouts:** `> [!note]`, `> [!tip]`, `> [!warning]`, `> [!danger]` (and
  `> [!emergency]`, drawn as danger), with an optional title. A plain `>` is a quote.
- **Images:** `![[name.png]]` is served from `_files/` by the files route. A remote
  `![alt](https://…)` is drawn as a link, never an `<img>`: opening the guide makes no
  request to anyone else.
- **Never markup.** Raw HTML is drawn as literal text. A link is made only for
  `https:`, `http:`, `mailto:`, `tel:` and same-origin `/guide…`; anything else
  (`javascript:`, `data:`, an entity-encoded form, a leading space) is drawn as plain
  text. External links open in a new tab with `rel="noopener noreferrer"`.

## 4. `_checks.yaml` (server only)

Internal addresses live here and nowhere else; the browser only ever sees a check
id and a state.

```yaml
# id: { kind, … }    an id matches ^[a-z0-9][a-z0-9-]{0,63}$
photos: { kind: app, app: example-photos }
photos-ml: { kind: http, url: 'http://ml.example.invalid:3003/ping', up-when: [200-399, 401, 403] }
hallway-light: { kind: ha, entity: light.example_hallway, show-value: true }
```

- `app`: reads that app's URLs from Haven's app registry and tries them in order
  (5 s each); up at the first answer.
- `http`: a GET with a 5 s timeout, at most 3 redirects, the body never read. Up if the
  status is in `up-when` (default 200-399, 401, 403).
- `ha`: one read of Home Assistant's states with the existing `HAVEN_HA_URL` and
  `HAVEN_HA_TOKEN`, cached 60 s and shared by every `ha` check. `unavailable` is down,
  `unknown` or missing is unknown. The state string is shown only with
  `show-value: true`, capped at 40 characters.
- **Links** are checked implicitly: every item's `link` (HEAD, falling back to a
  1-byte GET), at most once a day. Broken on 404 or 410 or a DNS failure.

## 5. API

All `GET`, all JSON unless noted. Missing, invalid and traversal paths all answer the
same `404 {"error":"NOT_FOUND"}`.

- **`/api/guide`**: the index, front matter only. `{configured, updatedAt, notices,
  root}`; a node is `{path, slug, name, source, type: "section"|"item", title, subtitle,
  icon, order, provider, link, links, moneyFrom, loginLivesIn, automatic, cadence,
  owner, scope, runsOn, room, emergency, keywords, liveCheck, expect, lastChecked,
  reviewEvery, flow, gaps, children?}`. Absent values are `null` (lists `[]`), so the
  client applies the defaults. `source` is the path inside the content folder, never a
  host path. With no folder: `{"configured": false, "hint": …}`.
- **`/api/guide/page?path=house/bills/water`**: `{path, node, children, breadcrumbs,
  body}` with the Markdown source as `body`. An empty `path` is the root.
- **`/api/guide/files/:name`**: image bytes from `_files/` only. The name must match
  `^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,120}\.(png|jpe?g|webp)$`; no SVG, no slash, no
  subfolder. `X-Content-Type-Options: nosniff`.
- **`/api/guide/live`**: `{checkedAt, checks: {<id>: {state: up|down|unknown, value?,
  checkedAt}}, links: {<path>: {state: ok|broken|unknown, checkedAt}}}`. **Never** a
  URL, hostname, IP, port, entity id or upstream error text. Service checks are cached
  60 s and link checks a day, answered from cache with a refresh behind it. A cold call
  waits at most 6 s and returns what finished; the rest is `unknown`. There is no
  server-side timer: checks run only when someone asks.

## 6. The client

Routes: `/guide` (landing), `/guide/<section>/…` (a section or item), `/guide/map` and
`/guide/map/<node>` (the machines), `/guide/emergency`, `/guide/gaps`.

`web/src/pages/guide/page.js` builds the page from a set of views,
`{landing, node, map, emergency, gaps, missing, notConfigured}`, each
`(target, model, ctx) => void`, plus an optional `transition(from, to, apply)` and
`onLive(target, model, ctx)`. `views/plain.js` is the unanimated set; a designed set
replaces it by changing one import in `page.js`. The `model` comes from the pure
`guide-model.js`: `nodeByPath`, `nodeByName`, `breadcrumbs`, `freshness(node)`
(`fresh` / `due` / `undated`), `drift(node)` (`none` / `down` / `link-broken` /
`unknown`), and the lists the special views need.
