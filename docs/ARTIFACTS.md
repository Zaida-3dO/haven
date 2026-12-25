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

The first folder level (`Videos`) is the section on the page, unless the
manifest says otherwise. Below an artifact folder, everything belongs to that
artifact. Folders starting with `.` or `_` are not scanned.

## The manifest

```json
{
  "id": "3f0c1f6e-8b1a-4f2e-9a3d-1c2b3a4d5e6f",
  "title": "Launch clip",
  "description": "Widescreen and phone cuts.",
  "section": "Videos",
  "tags": ["promo"],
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
| Web page | html htm | a button that opens it in a new tab |

## Publishing

```sh
node scripts/publish-artifact.mjs --root <artifacts dir> \
  --folder Videos/launch-clip --title "Launch clip" --tags promo \
  wide.mp4=Widescreen tall.mp4=Phone --source edit-project.json
```

It copies the files (and whatever an HTML file points at with relative paths),
makes a thumbnail when `ffmpeg` is installed, and writes the manifest.
Publishing to the same folder again updates it and keeps its id.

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
