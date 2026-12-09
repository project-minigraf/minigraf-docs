# minigraf-docs design

Versioned documentation for Minigraf, indexed by Minigraf itself.

## Goals

- One site for every release from v2.0.0 on, plus the unreleased v3.0.0.
- Content shared between versions is written and stored once.
- Pages render on the server (at build time) so they work without JavaScript and are indexed.
- After load, the browser uses `@minigraf/browser` to switch versions in place, show what
  changed between two versions, and run Datalog against the docs index.
- Static output only. Hosted on GitHub Pages, but `dist/` works on any static host.

## Version time

Each release maps to a point on Minigraf's valid-time axis. Release dates cannot be used:
v2.x patches ship after v3.0.0 work starts, so a later v2.0.5 would fall inside v3's range.
Stable versions retain their existing mapping:

```
vMAJOR.MINOR.PATCH  →  (2000 + MAJOR)-01-01T00:00:00Z + MINOR days + PATCH seconds
v2.0.4              →  2002-01-01T00:00:04Z
v3.0.0              →  2003-01-01T00:00:00Z
```

Prereleases use the free milliseconds in the second before their stable version:

```
millis(vX.Y.Z-<stage><N>) = millis(vX.Y.Z) - 1000 + base(stage) + N
base(alpha) = 100; base(beta) = 400; base(rc) = 700
v3.0.0-alpha → 2002-12-31T23:59:59.100Z
v3.0.0-beta  → 2002-12-31T23:59:59.400Z
v3.0.0-rc1   → 2002-12-31T23:59:59.701Z
```

Accepted suffixes are `-alpha`, `-alpha2` … `-alpha99`, `-beta`, `-beta2` … `-beta99`,
and `-rc1` … `-rc9`. Bare alpha/beta use N = 0; 1 is rejected because the first release
uses the bare name. Leading zeroes, dotted suffixes, build metadata, and all other suffixes
are rejected. rc is limited to 9 because SemVer compares `rc10` before `rc2` as text.
Alpha/beta numbers use numeric order through 99 as specified by the version-time convention;
this deliberately differs from SemVer's lexical ordering for those multi-digit suffixes
(e.g. this site orders `alpha2 < alpha10`).

Each prerelease follows the previous stable version and precedes its own stable release.
This also holds at minor boundaries: `vX.Y.86399 < vX.(Y+1).0-alpha`. The parser bounds major
to 0–7000, minor to 0–300, and patch to 0–86399 so releases do not overlap on the time axis.
The builder and browser use the same mapping and preserve fractional milliseconds in queries.

A version range `[since, until)` becomes a valid-time window `[:valid-from since, :valid-to until)`.
A page at version V is whatever is valid at `:valid-at time(V)`. Version order is total, and a
later major includes everything from earlier ones unless a range ends, so one window per
fragment covers every case so far. A fragment valid in two disjoint ranges gets one entity per
range (both point at the same blob).

The versions themselves live in `site.toml` (tag, release date, released or not, optional git ref).
`/latest/` selects the newest released non-prerelease version. Published prereleases get
separate pages and a "prerelease" label in the picker and banner.

### v3 alpha rollout

The unreleased `v3.0.0` entry followed `origin/v3` until the core branch move (#937). Since that
move only its `git_ref` changed, to `origin/main`, so it remains a development preview.
Once the `v3.0.0-alpha` tag exists and is fetched, add a separate `[[version]]` entry with
that tag and its actual release date. Leave `released` at its default (`true`) and omit
`git_ref`, which defaults to the immutable tag. A missing snapshot tag fails the build, so
the alpha entry must stay out of `site.toml` until then. The newest stable v2 release continues
to supply `/latest/` until a stable v3 release is listed.

Before enabling the alpha entry, audit the v3 content against the tag and change applicable
`@since v3.0.0` / `@until v3.0.0` boundaries to `v3.0.0-alpha`. Check page front matter,
range endpoints, and snapshot `since` fields as well. This content migration is separate
from generator support.

## Content sources

### Authored pages (`content/*.md`)

One file per page, with a front-matter block:

```
---
title: Datalog Reference
section: Reference
order: 20
since: v2.0.0        # optional, default: first version
until: v3.0.0        # optional, default: open
---
```

Parts that differ between versions are wrapped in annotations, each on its own line:

```
<!-- @since v3.0.0 -->     ... <!-- @end -->
<!-- @updated v3.0.0 -->   ... <!-- @end -->
<!-- @until v3.0.0 -->     ... <!-- @end -->
<!-- @range v2.0.3..v3.0.0 --> ... <!-- @end -->
```

Annotations nest (windows intersect). They are ignored inside code fences. They should wrap
whole Markdown blocks: a list split by an annotation renders as two lists.

`@since` and `@range` supply an introduction date for the “Added in” badge. `@updated`
sets only the lower bound of the text's visibility window. A revision inside an existing
`@since` block retains the enclosing introduction date.

Use the first prerelease that ships a change as its boundary, for example
`<!-- @since v3.0.0-alpha -->`. Boundaries are strict: `@since v3.0.0` excludes all of
3.0.0's prereleases and is appropriate only for work first shipped in the final release.
`@until v3.0.0-alpha` stops before alpha; `@range v3.0.0-alpha..v3.0.0` covers the
prereleases but excludes the final release. The same syntax applies to front matter and
snapshot `since` fields.

Links between pages use the target's slug: `[negation](datalog-reference#negation)`. The builder
rewrites them to `../datalog-reference/#negation` (so they stay in the current version) and fails
the build when a link points at a page or heading that does not exist in that version. Links to the site's tools use `site:`, e.g. `[What changed](site:diff/)`.

### Snapshot pages (`snapshots.toml`)

Some pages already exist per release in the main repository (`CHANGELOG.md`,
`docs/ERROR_REFERENCE.md`). The builder reads them with `git show <ref>:<path>` for each version,
so they are never copied by hand. Each version's text is split into fragments; identical
fragments hash to the same blob, and a fragment's window covers the consecutive versions in
which it appears at the same position.

## Fragments and blobs

A page is split into fragments at `##`/`###` headings and annotation boundaries. Each fragment is
rendered to HTML once (pulldown-cmark, GitHub-style heading ids, Datalog highlighting) and
stored as `blobs/<hash>.html`, where `<hash>` is the first 16 hex digits of the SHA-256 of the
HTML. A fragment that is the same in v2 and v3 is one blob.

## The index: `docs.graph`

A Minigraf file (format v7, readable by `@minigraf/browser` 2.0.x) built natively by the builder
through Datalog `transact` statements:

| Entity | Attributes | Valid time |
|---|---|---|
| version | `:version/tag`, `:version/line`, `:version/at`, `:version/date`, `:version/released` | forever (queried with `:any-valid-time`) |
| page | `:page/slug`, `:page/title`, `:page/section`, `:page/order` | the page's window |
| fragment | `:frag/page` (slug), `:frag/order`, `:frag/blob`, `:frag/heading`, `:frag/since` | the fragment's window |

A page at a version is one query:

```
(query [:find ?order ?blob
        :valid-at "2003-01-01T00:00:00Z"
        :where [?f :frag/page "architecture"]
               [?f :frag/order ?order]
               [?f :frag/blob ?blob]])
```

The fragments that changed between two versions are those whose window starts or ends between
them, read with `:any-valid-time` and the `:db/valid-from` / `:db/valid-to` pseudo-attributes.

Each build writes the graph from scratch. Keeping transaction-time history across builds (so
`:as-of` shows the docs as published on an earlier date) is a possible follow-up.

## Output (`dist/`)

```
index.html                 → redirects to latest/
<tag>/<slug>/index.html    one page per version (v2.0.0 … v2.0.5, v3.0.0)
latest/<slug>/index.html   copy of the newest released stable version
diff/index.html            "what changed" view (client-side)
console/index.html         Datalog console (client-side)
blobs/<hash>.html          fragment HTML
docs.graph                 the index
docs.graph.gz              the same, gzipped (GitHub Pages does not compress .graph)
search-<id>.graph(.gz)     the search index, named by build id
assets/                    CSS, JS, vendored @minigraf/browser
404.html
```

Every page is complete HTML. The version selector is a list of links, so it works without
JavaScript.

## Browser behaviour

On the first page load, the tab imports `docs.graph` into a `BrowserDb.openInMemory()` handle.
Initialization starts when the browser is idle or when a view first needs the database. All
views share the same initialization promise, including navigation during the initial import.
A full reload starts a fresh instance and revalidates the graph with `cache: "no-cache"`.

For internal links, `assets/navigation.js` fetches the destination's generated HTML and mounts
the article, diff, or console in the current document. Search results use the same navigation
path. Back and Forward restore the view for the URL. Each generated page carries the hash of
its build's checkpointed graph. If the destination names a different revision or the fetch
fails, the browser opens the destination normally. Direct links and JavaScript-free visits
continue to use the generated HTML.

- **Version switch:** query the current page at the new version, keep fragments whose blob is
  unchanged, fetch the others, swap them in, update the sidebar and URL (`history.pushState`),
  and keep the reader's position. Changed fragments are briefly highlighted. A page that does not
  exist in the target version links to that version’s home page.
- **Page navigator:** the builder lists each page's `##` headings (with their `###` headings
  nested) as "On this page". Screens 1280px wide or more show it as a column beside the page;
  narrower screens show it as a collapsed box under the title. In the browser, `app.js` marks the
  section being read and opens its `###` list. After a version switch, `assets/toc.js` rebuilds
  the list from the page's headings. The builder and `toc.js` each build the list, so an
  end-to-end test compares the two on every page of every version.
- **Diff view:** for two versions, list pages added, removed and changed; within a changed page,
  show removed and added fragments with unchanged runs collapsed. The Datalog used is shown.
- **Console:** run Datalog against `docs.graph`, with a version picker that fills in `:valid-at`.
- **Search:** see below.

## Search

Design: [docs/specs/2026-10-12-search-design.md](docs/specs/2026-10-12-search-design.md).

- **Index.** `search-<id>.graph` is a second Minigraf file. Each entity is a term chunk:
  `:term/text` and `:term/blobs`, a string `"<blob>:<weight> …"` of at most 3,000 bytes (format
  v7 limits a fact to 4,080). Weight is 1 per occurrence plus 10 per occurrence in a heading.
  Blob entities hold `:blob/hash` and `:blob/anchor` (the id of the heading the blob starts with).
  The index includes text from all versions. A join with `docs.graph` at the selected `:valid-at` value filters the results.
  One entity per term chunk was chosen over one per (term, blob): 8 MB and 23–51 ms against
  47 MB and 320+ ms (benchmark in the spec).
- **Text and tokens.** `render()` collects each fragment's text and heading text from the
  Markdown events (raw HTML skipped). `src/tokenize.rs` and `assets/tokenize.js` are the same
  tokenizer: ASCII lower-case, words of alphanumerics and `-`, parts of two or more characters
  that are not stopwords, plus the hyphenated whole. Both are tested against
  `tests/tokenize.json`, and a Rust test checks the two stopword lists are equal.
- **Pairing.** The build id is a hash of the index content. It names the search file and is
  stored in both graphs (`:build/id`). The browser reads it from the `docs.graph` it loaded and
  fetches that exact file, so it never pairs files from two builds; a deploy in between gives a
  404 and a "reload the page" message. The build fails unless both graphs hold the id and the
  search index's blobs equal `docs.graph`'s `:frag/blob` values.
- **Browser.** `assets/search.js` loads the search file on first focus of the field (or `/`),
  into a second in-memory database. Every query token is an exact term lookup except the last,
  matched with `starts-with?` while it is being typed; results must contain every token and are
  ordered by summed weight, then page order. The field is a WAI-ARIA combobox; it is hidden
  without JavaScript.

## Wiki retirement

After launch, each wiki page is replaced by a short stub linking to its `latest/` permalink.
GitHub wikis cannot send HTTP redirects.

## Upgrading the index format

The builder pins the `minigraf` crate to the same major version as the vendored
`@minigraf/browser`. When v3.0.0 ships (format v8), both move together.
