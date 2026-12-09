# minigraf-docs

Documentation for [Minigraf](https://github.com/project-minigraf/minigraf), for every release
from v2.0.0 on, at **https://project-minigraf.github.io/minigraf-docs/**.

The site is indexed by Minigraf itself. Each release is a point on Minigraf's valid-time axis,
and each section of each page is a fact with a valid-time window. A page at a version is a
`:valid-at` query. Pages are rendered at build time, so they work without JavaScript. In the
browser, `@minigraf/browser` loads the same index into memory to switch versions in place, show
what changed between two versions, search the docs of the version being read, and run Datalog
in a console. [DESIGN.md](DESIGN.md) explains
how it works.

## Editing pages

Pages are Markdown files in `content/`. The file name is the page's URL slug.

```markdown
---
title: Datalog Reference
nav: Datalog reference      # sidebar label (optional)
section: Reference          # sidebar group, see site.toml
order: 10                   # position within the group
since: v3.0.0               # optional: first version with this page
until: v3.0.0               # optional: first version without it
---
Text shared by every version.

<!-- @until v3.0.0 -->
Text for versions before v3.0.0.
<!-- @end -->
<!-- @updated v3.0.0 -->
Revised description of the same feature.
<!-- @end -->
<!-- @since v3.0.0 -->
Description of a feature introduced in v3.0.0.
<!-- @end -->
<!-- @range v2.0.3..v3.0.0 -->
Text for v2.0.3 up to (not including) v3.0.0.
<!-- @end -->
```

- Versions accept `vMAJOR.MINOR.PATCH` and the suffixes `-alpha`, `-alpha2` through
  `-alpha99`, `-beta`, `-beta2` through `-beta99`, and `-rc1` through `-rc9`.
  Dotted suffixes, build metadata, and other suffixes are rejected.
- Annotate changes with the first version that ships them, including its prerelease suffix.
  `@since v3.0.0-alpha` includes alpha and later versions; `@since v3.0.0` starts at the
  final release and excludes all its prereleases. `@until` and `@range` ends are exclusive.
- Annotations go on their own lines and wrap whole blocks (paragraphs, lists, tables, code
  blocks). A table or list cut in half by an annotation renders as two. To change one row of a
  table, put the whole table in both variants.
- Use `@since` for additions. It gives a feature introduced after the page an “Added in”
  badge. Use `@updated` for a revised list entry, table, example or description. It selects
  the new wording from that version onward. If the feature itself has an introduction
  date, wrap both wording variants in its original `@since` block to keep that badge.
- Link to another page by slug: `[negation](datalog-reference#negation)`. Link to the site's
  tools with `site:`: `[What changed](site:diff/)`. The build fails if a link names a page or
  heading that does not exist in some version that shows the link.

`CHANGELOG.md` and `docs/ERROR_REFERENCE.md` are not copied here: the build reads them from the
minigraf repository at each version's git ref (`[[snapshot]]` in `site.toml`).

## Adding a release

Add a `[[version]]` entry to `site.toml` with the tag and release date. For an unreleased
version, set `released = false` and `git_ref` to its branch (e.g. `origin/main`); when it ships,
remove both and add the date. A published prerelease gets its own entry with the immutable
tag and date, alongside the development preview. Add it only once the tag is available in
the source clone: snapshot reads require it. `/latest/` follows the newest released stable
version; prereleases are labelled in the picker and banner. See [DESIGN.md](DESIGN.md) for
the v3 branch move and alpha rollout.

## Building

```sh
cargo run -- build --source-repo ../minigraf   # writes dist/
python3 -m http.server -d dist 8000           # any static server works
```

`--source-repo` must be a clone of minigraf with its tags and branches fetched.

End-to-end tests (Chromium via Playwright) run against `dist/`:

```sh
cd e2e && npm ci && npx playwright install chromium && npm test
```

CI builds and tests every pull request, and deploys `main` to GitHub Pages. It also rebuilds
daily, so the snapshot pages follow the minigraf repository.

## Upgrading the Minigraf version

The builder (`minigraf` in `Cargo.toml`) and the vendored browser package
(`assets/vendor/minigraf-browser/`) must read the same file format. Upgrade both together; see
the vendor directory's README.

## License

MIT OR Apache-2.0, like Minigraf.
