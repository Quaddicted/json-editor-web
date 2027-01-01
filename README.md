# quaddicted-data web editor

A single-page, no-backend web app to **create and edit JSON package files** for
[Quaddicted/quaddicted-data](https://github.com/Quaddicted/quaddicted-data) —
the data behind [quaddicted.com](https://www.quaddicted.com/).

Everything runs locally in your browser:

- **No server-side state.

**Canonical deployment:** <https://spirit.enjoys.it/fart2/> — this branch
(`dc0baf2` and later) is the source of truth; the deployed site is built from
it, and all ongoing development continues here.** This is a static page; there is no backend.
- The current draft and your optional GitHub PAT are stored in `localStorage` only.
- Archives you pick are hashed and scanned in the browser; nothing is uploaded.
- All data is rendered via `textContent` only — no `innerHTML` anywhere.
- CSP meta restricts `connect-src` to `api.github.com`, `raw.githubusercontent.com`
  and `www.quaddicted.com` (the read-only Quaddicted API v1). CodeMirror 6
  injects its stylesheet as a runtime `<style>` element; app.js stamps a CSP
  nonce onto every `<style>` it creates, so `style-src` needs neither
  `'unsafe-inline'` nor a hash. Script sources remain strictly `'self'`.

Asset caching: `index.html` references `style.css` and all `js/` scripts
with a `?v=YYYYMMDDNN` cache-buster. **Bump the version on every reference**
whenever any stylesheet or script changes (a smoke test fails if a reference
is missing the parameter or the versions drift apart).

The CodeMirror 6 bundle in `js/vendor/codemirror6.bundle.js` was built with
esbuild from `codemirror` (basicSetup, EditorView), `@codemirror/lang-json`,
plus `@codemirror/language` (`HighlightStyle`, `syntaxHighlighting`) and
`@lezer/highlight` (`tags`) for the JSON token colors defined in `js/app.js`
(`jsonHighlightStyle`):
`esbuild cm6-entry.mjs --bundle --format=iife --global-name=QeCM --minify`.

## Usage

Serve the directory statically over https:// or localhost and open `index.html`:

```
python3 -m http.server
```

Hashing uses the platform's Web Crypto API (`crypto.subtle`), which requires a
secure context (https:// or localhost); the page is not expected to work when
opened directly via `file://`.

The layout is intrinsically responsive: the two panes wrap into a single
column when the screen is too narrow for them side by side (no media query), and the
whole UI uses quaddicted.com's color palette (page `#0d0b05`, content
`#201b0e`, panels `#363020`/`#443e2c`, links `#CCCC99`) with WCAG-checked
contrast.

### Flows

- **New package from file**: pick the archived file (`.zip`, `.pak`, anything).
  It is SHA-256-hashed (Web Crypto) with a progress display while reading and
  scanned (zip/pak, including **nested zip and pak archives**). The Quaddicted
  API is **always checked** for existing metadata for the file's sha256 — if
  found, that metadata is loaded for editing; otherwise a starter package is
  built with `json_version` prefilled, a `filename=` tag and the by-sha256 URL.
  A file with zip/pak magic bytes that fails to scan is treated as **corrupt**:
  nothing is loaded, the editor resets, and the status line explains why.
- **Open by sha256**: fetches existing metadata from the
  [Quaddicted API v1](https://discuss.quaddicted.com/t/the-quaddicted-api-v1/8136)
  (`https://www.quaddicted.com/api/v1/`). A **Reload metadata from API** button
  re-fetches the metadata for the currently loaded sha256. A `#sha256=<sha256>`
  URL hash parameter auto-loads the metadata on page open (the hash is kept in
  sync with the loaded package, so URLs are shareable).
- **Open JSON file / Paste JSON**: load an existing package JSON.
- **Guided entry**: a step-by-step wizard for the usual package data —
  basics (title, author, release_date, description), classification (type and
  game_mode checkboxes, then fields relevant for the picked types: startmap
  picked from the scanned archive's maps, map_size, theme with autocompletion,
  etc.) and a review with live validation before applying everything to the
  form. Single-value fields are combos: the usual corpus values are one click
  away, and any custom value can be typed directly. The
  per-type field selection and the closed value vocabularies (dropdowns/
  checkboxes) come from the corpus profiles in `js/tagdata.js`
  (`TYPE_PROFILES` / `KNOWN_VALUES`); Cancel restores the pre-wizard state.
  The underlying step/widget engine (`runGuide` in `js/app.js`) is reusable
  for future interactive guides.
- **Clear / reset everything**: returns the site to a pristine state (package,
  form, raw view, draft, paste panel and PR log; a saved PAT is kept).
- **Extractmapping autocompletion**: the rule source inputs in the Install
  section and in the visual editor suggest paths from the package's `files`
  map (files and directories, matched anywhere in the path); picking a
  suggestion renames the rule source.
- **Visual extract mapping editor**: a modal ("Visual extract mapping editor" in
  the Install section) for editing `install.extractmapping` with a live preview:
  the rule list on top, all included archive files on the left (each annotated
  with the rule that matched it, or marked "not installed"/"ignored"), and the
  resulting installation paths on the right (with collision warnings when
  several files land on the same target). Rule semantics per the
  [quaddicted-data wiki](https://github.com/Quaddicted/quaddicted-data/wiki/WIP:-Installation-extraction-instructions):
  the most specific (longest) matching rule wins, exact-file rules rename
  verbatim, directory rules preserve the sub-path after the match (so
  `/foo` -> `/fart` maps `/foo/baz/boop` to `/fart/baz/boop`), and
  empty (null) targets ignore the matched files.
- **Form editor**: Package (bytes and sha256 shown read-only — they come from
  the loaded file; description with live Markdown preview; json_version is not
  shown in the form, use the JSON editor for it), Tags (rows with autocompletion
  datalist, an "Add tag" button appending a normal blank tag field, per-row
  hints below the input, and a "Copy tags from sha256"
  button that pulls another package's tags from the API), URLs (incl. one-click
  by-sha256 URL), Files (read-only collapsible tree view with metadata under
  each entry; the map is generated by "scan uploaded archive"), Install
  (extractmapping rows + legacy extract), Notes (a list of note entries,
  matching the repo's `notes` array format). Tags and URLs are removed via a
  small X in front of each row. The editor automatically downloads the `tags`
  of all packages (paged `q=*&fl=sha256,tags`) when the suggestions cache is
  missing or older than a week,
  counts key=value pair frequencies in the browser, and caches the **500 most
  common tags** in `localStorage` as one flat list. This refresh happens
  automatically when the editor loads if the cache is missing or older than
  in the background; failures only show a status message. Every tag field
  offers
  matching tags (plus the static tagdata examples) as tappable suggestion
  buttons below the input while you type — most common first, with package
  counts shown. This works on phones too, where `<datalist>` is unreliable.
  Escape hides the suggestions. The static tag hints from
  tagdata.js always remain as a fallback; the fetch is user-initiated.
  current sha256 in a new tab at the Quaddicted API, in the quaddicted-data
  GitHub repo, and in the Quaddicted database (`/db/v2/canonical`).
- **Raw JSON editor**: a [CodeMirror 6](https://codemirror.net/) editor with
  JSON syntax highlighting, line numbers and **folding while you edit** —
  collapse/expand mappings and lists via the gutter markers at any time, with
  no mode or view switching. Two-way synced with the form (debounced).
- **Validation**: live port of the CI validators
  ([Quaddicted/tools](https://github.com/Quaddicted/tools)
  `validate_dir_of_jsons.py`): errors (red) vs warnings (yellow), including the
  filename-vs-`sha256` path check. `json_version` is **never auto-changed**; it
  is prefilled only for brand-new packages.
- **Export**: download as `<sha256>.json`, copy to clipboard, or create a PR.

### Submitting packages

**Option A — Submit via Quaddicted (no PAT):** the "Submit via Quaddicted"
panel POSTs `{title, username, packages: [<the package>]}` to
`quaddicted.com/db/json_upload`, which opens the pull request against
`Quaddicted/quaddicted-data` for you. The PR title is prefilled from the
package (title=/filename= tag + sha prefix) and stays editable until you
touch it; the username (commit footer, defaults to "Anonymous") is remembered
in `localStorage`. Note that you grant Quaddicted.com/Spirit all rights to
the submitted JSON data.

**Option B — GitHub PR with your own PAT:**

Enter a GitHub PAT (classic PAT with `repo` scope, or a fine-grained PAT with
Contents:write and Pull requests:write on all your repositories). The app then:

1. ensures you have a fork of `Quaddicted/quaddicted-data` (creating one if needed),
2. syncs the fork with upstream (best effort),
3. pushes a branch `quaddicted-web-editor/<sha12>-<ts>` with the canonical JSON at
   `json/by-sha256/<xx>/<sha256>.json`,
4. opens a pull request against `Quaddicted/quaddicted-data:main`
   (`maintainer_can_modify: true`), with a log panel and result link.

The PAT is only ever sent to `api.github.com`. "Save PAT" stores it in
`localStorage`; "Forget PAT" removes it.

## Canonical JSON format

Output is byte-identical to Python's

```python
json.dump(obj, f, indent=1, sort_keys=True, ensure_ascii=False)
f.write("\n")
```

with the top-level `tags` array sorted alphabetically (repo convention). String
escaping is plain `JSON.stringify` (non-ASCII stays raw UTF-8); key sorting
uses JavaScript's default string order, which matches Python for all BMP
characters. Astral-plane characters and exotic number edge cases are accepted
as known 99%-case trade-offs — the CI validator only checks content, not
formatting, so this passes validation regardless.
Note: some existing files in quaddicted-data escape non-ASCII (`ensure_ascii=True`)
and lack the final trailing newline; this editor writes raw UTF-8 plus the
trailing newline, which may show as cosmetic diffs on such files.

## Repository layout

```
index.html        single page (CSP meta, classic scripts in order)
style.css
js/serialize.js   python-exact canonical serializer (UMD)
js/tagdata.js     known tags/keys metadata (UMD)
js/validate.js    port of the CI validators (UMD)
js/scan.js        zip/pak scanner incl. nested archives (UMD)
js/github.js      GitHub API / PR creation (UMD)
js/app.js         UI application (IIFE)
js/vendor/pako_inflate.min.js   vendored inflate (pako 2.2.0, MIT/Zlib)
js/vendor/codemirror6.bundle.js vendored CodeMirror 6 bundle (core + JSON language, MIT)
tests/            node test suite + python fixture generator + run_all.sh
```

## Tests

Requires node >= 18 and python3:

```
sh tests/run_all.sh
```

The suite regenerates deterministic fixtures (a zip with deflate/stored entries,
an explicit directory entry, a nested zip and a nested pak) with
`tests/make_fixtures.py`, then runs:

1. `test_serialize.js` — serializer vs Python `json.dump` byte-for-byte;
   round-trip identity.
2. `test_validate.js` — cases ported from Quaddicted/tools' pytest suite plus
   package-level checks (bytes/sha256, unknown keys, urls, path mismatch,
   cardinality, files tree, extractmapping).
3. `test_scan.js` — scan results vs Python-expected tree byte-for-byte.
4. `test_github.js` — repo path layout, base64 UTF-8 vs Python, PR title/body,
   full `createPullRequest` against a mocked fetch.
5. `test_pipeline.js` — full "new from file" pipeline vs a Python-produced
   expected package, byte-for-byte.
6. `test_ui_smoke.js` — minimal DOM shim; boot, paste flow, raw sync, draft
   saving, parse-error surfacing, fold lines.
7. `test_ids.js` — every `$("id")` in app.js exists in index.html; all script
   srcs exist; script order; no innerHTML.
