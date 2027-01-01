# Artifacts

`/artifacts` is a page for finished things that have no other home: infographics,
videos, comparison pages, reports. `/artifacts/<id>` shows one.

## The folder

Haven reads a folder on the server (`HAVEN_ARTIFACTS_DIR`, default
`config/artifacts`). **An artifact is any folder in it that holds an
`artifact.json`.** Everything else is ignored: drafts and scratch files can sit
beside artifacts without appearing anywhere.

```
artifacts/
  Videos/
    launch-clip/
      artifact.json
      wide.mp4
      tall.mp4
      thumb.jpg
      _source/        never listed, never served: keep what you edit from here
```

Folders are only for keeping the library tidy on disk: how the page groups
things comes from each manifest's categories. Below an artifact folder,
everything belongs to that artifact. Folders starting with `.` or `_` are not
scanned.

## The manifest

```json
{
  "id": "3f0c1f6e-8b1a-4f2e-9a3d-1c2b3a4d5e6f",
  "title": "Launch clip",
  "description": "Widescreen and phone cuts.",
  "categories": ["Promo", "Product"],
  "created": "2026-01-31",
  "thumbnail": "thumb.jpg",
  "files": [
    { "path": "wide.mp4", "label": "Widescreen" },
    { "path": "tall.mp4", "label": "Phone" }
  ]
}
```

`id` (a UUID), `title` and `files` are required. Paths are relative to the
folder, with `/`. The first file decides the artifact's type:

| Type | Extensions | Shown as |
|---|---|---|
| Image | png jpg jpeg gif webp avif svg | the picture |
| Video | mp4 webm mov m4v | a player |
| Audio | mp3 wav ogg m4a | a player |
| PDF | pdf | the document |
| Web page | html htm | a picture of the page and a button that opens it in a new tab |

A file may name a `preview`, a picture of it in the artifact's folder. Web
pages use it for that large picture.

A manifest may also carry `altOf`: the id of another artifact, which makes this
one an **alternative version** of it. An alternative is a whole artifact with
its own page, but it never appears on the all-artefacts page — it is listed at
the bottom of the page of the one it belongs to, which links to it like any
other entry. That suits, say, a screenshot of an infographic as the main
artifact with the HTML it was captured from stored beside it as an alternative.
`--alt-of <id>` sets it when publishing, and a republish keeps it.

## The page

The list is grouped by category (an artifact with several appears under each) or
by type, and can be searched, sorted and narrowed to some categories or types.
All of that is in the address, for example
`/artifacts?group=type&category=Promo`, so a bookmark or a refresh comes back to
the same view.

## Categories

On an artifact's own view, categories can be added and removed. That rewrites
its `artifact.json`, so **the folder has to be writable by Haven**. With a
read-only folder everything else works and saving says it did not save.

Anyone who can open the dashboard can change categories; it is the only thing
about an artifact that can be changed from the browser.

## Publishing

```sh
node scripts/publish-artifact.mjs --root <artifacts dir> \
  --folder Videos/launch-clip --title "Launch clip" --categories Promo,Product \
  wide.mp4=Widescreen tall.mp4=Phone --source edit-project.json
```

It copies the files (and whatever an HTML file points at with relative paths),
makes a thumbnail when `ffmpeg` is installed, and writes the manifest.
Publishing to the same folder again updates it and keeps its id and its
categories.

Previews of web pages need a browser that Playwright can drive (its own
Chromium, or an installed Edge or Chrome). Without one the pages are published
without previews.

A page may only pull in files from its own folder. If it points further, say
`../images/`, publishing stops and lists them; `--reach <folder>` allows that
folder too. Check what it lists first: everything copied is served. An artifact
cannot sit inside another, or around one.

## HTML artifacts

Every file except a PDF is served with a sandbox that gives it an origin of its
own, so a page's scripts run but cannot read the dashboard or its API, and the
server refuses writes from it. In return a page has no storage of its own: Haven gives each page a memory-only `localStorage` and
`sessionStorage`, so anything it tries to remember is forgotten on reload.
Cookies and IndexedDB are not available. Module scripts and `fetch` of the
artifact's own files work.
