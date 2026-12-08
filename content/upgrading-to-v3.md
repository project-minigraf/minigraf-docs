---
title: Upgrading to v3
nav: Upgrading to v3
section: Start
order: 5
since: v3.0.0-alpha
---
This checklist covers upgrading from v2.0.12 to v3.0.0-alpha: format v8, changes to query results, and changes to application code. It follows the alpha release notes in the [changelog](changelog#v300-alpha--2026-12-08). [What changed](site:diff/?from=v2.0.12&to=v3.0.0) compares v2.0.12 with the v3 development preview.

v2.x gets all bug fixes, with no new features, until 12 months after v3.0.0 final. The alpha does not start that clock. An alpha bug is fixed in the next prerelease; there is no separate alpha patch line. `/latest/` continues to show stable v2 documentation until v3.0.0 final.

## Breaking changes

### Files and recovery

- **Back up the `.graph` file and any `.wal` before the first read-write open** (#287, #371). Opening a v7 file from v2.0.12 re-indexes it into v8 automatically, including through bindings. Migration is crash-safe but one-way: v2.x refuses v8 with `STG-006`. Keep the v7 backup for rollback and run `verify()` after migration; follow [the upgrade procedure](durability#upgrading). `OpenOptions::read_only(true)` instead loads v7 into memory without changing it, so memory use grows with the file.
- **Convert older files with v2 first.** Formats v1–v6 fail with `STG-028`; open them with v2.0.12 to migrate to v7, then with v3. Files from development builds before the final v8 layout fail with `STG-032`; do not treat a development file as a supported v7 upgrade source.
- **Propagate damaged-page errors** (#433). Indexed reads no longer fall back to a scan after `STG-029`, `STG-030` or `STG-031`. Handle the read failure and use [checking and repair](durability#checking-and-repairing-a-file), or restore a backup. A missing dictionary entry is `STG-036`; conflicting timestamps for one transaction are `STG-037`.
- **Validate byte lengths per value** (#433). File-backed writes now allow a string up to 4,068 bytes and an attribute name or keyword up to 1,024 bytes, replacing the 4,080-byte limit on a whole serialized fact. Update validation and handle `WAL-003` for oversized values. In-memory databases do not impose these storage limits.

### Rust and binding code

- **Add a wildcard arm to external matches on `Value`** (#316). It is now `#[non_exhaustive]` and includes `Value::Set`; handle sets where your application accepts them.
- **Enable `uuid/v4` directly if you call `Uuid::new_v4()`** (#439). Minigraf no longer enables that dependency feature for consumers.
- **Update Kotlin and Java package references on JVM and Android.** Replace `uniffi.minigraf_ffi` with `io.github.project_minigraf.minigraf` in imports, fully qualified names and reflection lookups.
- **Catch UniFFI API errors as `MiniGrafError.Api`** (#181). Python, Java, Android and Swift previously classified `API-` errors as `MiniGrafError.Other`. Change handlers for those errors and add the `Api` case to exhaustive Kotlin `when` and Swift `switch` statements.
- **Match bind errors by their new codes** (#181). Missing values are `API-022`, attribute-position slots are `API-023`, and wrong-kind values are `API-024`, replacing `INT-033`, `INT-034` and `INT-035`. Update code-based handlers; the messages are unchanged.
- **Remove the deprecated `wasm` Cargo feature from build configuration** (#594, #596). It no longer disables query reordering. Use an explicit query order where callers need one.

### Results and clause bindings

- **Control duplicate rows and result order** (#493, #433). Both v2.0.12 and v3 return bags: different bindings can yield repeated `:find` tuples. Add `:distinct` for set results and check counts and pagination accordingly. Committed facts now use internal dictionary IDs, so scan order can change. Without `:order-by`, result order is unspecified; use [ordering and limiting results](datalog-reference#ordering-and-limiting-results) or sort in application code.
- **Handle the value kind from the first binding clause** (#545, #606). A variable shared by a keyword-valued pattern and the entity that keyword names returns the keyword or ref from its first real binding clause in `:where` text, independent of the query plan. A pseudo-attribute does not force its entity variable to a ref. Update decoding that assumed the planner chose the kind. Float joins equate `0.0` and `-0.0`; NaN equals nothing.
- **Use a fresh output variable for a computed replacement** (#596). An expression such as `[(+ ?v 1) ?x]` now constrains an already-bound `?x` to equal its result; it no longer overwrites it. Two expressions binding one variable must agree, and `[(+ ?v 1) ?v]` never matches.
- **Review negation and disjunction workarounds** (#546, #551). Negation compares outer values by join equality; use an explicit tolerance predicate if approximate float matching is intended. `or` branches join on the outer variables each branch names, keywords join with refs to their entities, and an `or-join` branch that leaves a join variable unbound does not constrain it. Nested `not` and `or` clauses see expression-bound variables from their branch. Update expected rows and remove workarounds for the former path-dependent answers; an `or` still removes duplicate branch rows.
- **Put the intended source pattern before each per-fact pseudo-attribute** (#594). `:db/valid-from`, `:db/valid-to`, `:db/tx-count` and `:db/tx-id` read the nearest preceding stored-attribute pattern with the same entity term. With no source they fail with `PRS-081`. To inspect every fact of an entity, put `[?e ?a _]` before the pseudo-attribute. Include the entity variable in enclosing `not-join` or `or-join` vectors when the source is outside them. Rows differing in source metadata are no longer merged by `or`; review metadata-sensitive results.

### Timestamps and valid-time windows

- **Normalize timestamps to the accepted UTC forms** (#900). Use `YYYY-MM-DD`, `YYYY-MM-DDTHH:MM:SSZ`, or `YYYY-MM-DDTHH:MM:SS.fZ` with 1–9 ASCII fractional digits and years 0000–9999. Fractions are truncated to milliseconds, including before 1970. Lowercase `z`, `UTC`, whitespace, short fields or years, negative years, leap seconds, empty or comma fractions, and more than nine fractional digits now fail with `INT-004`. Handle that input error and `INT-005` when formatting a timestamp outside the year range.
- **Model disjoint current periods as separate entities** (#435). A later `transact` of the same `(entity, attribute, value)` replaces its current valid-time window. Earlier windows remain visible through `:as-of`, but are no longer simultaneously current. To close, extend or reopen a window, transact the new bounds. One `transact` with two different windows of the same fact fails with `API-011` and writes nothing. See [one current valid-time window per fact](datalog-reference#one-current-valid-time-window-per-fact).
- **Require `valid_to > valid_from` after defaults** (#436). Empty or inverted windows fail with `API-019` and write nothing. If only `:valid-to` is supplied, the default start is transaction time; supply an explicit earlier start when needed. Validate statements and handle errors at `WriteTransaction::commit()` too, where the commit time supplies defaults.
- **Order write statements so the intended final state is last** (#477). Within one write transaction, the last statement writing a triple decides its assertion, retraction and window at commit. Retract then re-assert now keeps the fact; separate statements with different windows commit the later window. Use separate transactions if every intermediate version must remain in history.

### Aggregates and windows

- **Validate numeric inputs yourself if mixed data must be rejected** (#777, #789). Ordinary `sum` and `sum-distinct` skip nil and nonnumeric values; an existing group without numbers sums to integer zero. `min` and `max` compare all non-nil types under the window total order, including mixed integers and floats; all-nil groups remain omitted. Count variants keep their non-nil counting. Do not rely on `INT-041`, `INT-043` or `INT-044` from these built-ins. Ordinary `(avg ?v)` is accepted and returns a float, or nil for an existing group without numbers; no matching rows yields no rows.
- **Update expected sums and extrema** (#547). Floating sums add exactly and round the total once; integer sums saturate once at the end. Window integer sums no longer lose low digits above 2^53. Float extrema order `-0.0` before `0.0` and NaN after other numbers. Float grouping keys use a canonical representative rather than the first input. A registered aggregate still receives values in input order, so make it order-independent when reproducible results matter.
- **Review window peers and grouped projections** (#547). Equal window `:order-by` values are peers: `rank` gives them one rank, and cumulative aggregates give every peer the result at the last peer. `row-number` breaks ties using other projected variables. In an aggregate query, a window's argument, partition keys and order keys must be plain `:find` variables or parsing fails with `PRS-082`; add those projections or rewrite the query. See [window functions](datalog-reference#window-functions).

### Rule limits and query overrides

- **Set `OpenOptions::max_iterations(1_000)` to retain the old round cap** (#861). The default is now 1,000,000 rounds per stratum, so queries that formerly hit `INT-020` after 1,000 rounds can succeed. The option, `:max-iterations` and the prepared-query setter let you choose another cap.
- **Budget all derived facts, not each round** (#553). `max_derived_facts` now limits the total across iterations and strata; stored facts do not count. `max_results` is a deprecated alias and the lower limit applies. Replace uses of `max_results` with `max_derived_facts`, particularly when raising the default 1,000,000 cap. Use `:limit` to cap output rows. Recheck long recursions that previously stayed below a per-round cap.
- **Include every permitted override in a custom `allow_overrides` list** (#869). The list replaces the defaults, which allow `MaxDerivedFacts`, `MaxResults` and `MaxIterations`. A disallowed keyword fails with `API-025` before execution, including during `prepare`. To allow `:query-memory-limit`, add `Overridable::QueryMemoryLimit`; prepared-query setters are ungated. `BrowserDb` uses the defaults and always refuses that keyword. Handle `API-025` as a query configuration error.
- **Bind rule-head entities to refs or keywords** (#548). A string, number, boolean or nil in the head's entity position now fails with `QRY-013`, instead of `INT-022` or a silently dropped derived row. An unbound head variable is `INT-022` on the negation/disjunction path too. Correct the rule body instead of relying on dropped rows.
- **Accept nil for derived-fact metadata** (#548). Per-fact pseudo-attributes on derived facts now return nil; constants never match their metadata. Read an explicit stored source fact when its transaction or valid-time metadata is needed. `:db/valid-at` still reports the query's valid time.

### Parsing and function errors

- **Bind every projected variable in the permitted scope** (#406). An unbound `:find` or window variable now fails with `PRS-080` instead of returning no rows. Remove misspelled projections or bind them in `:where`; a variable local to negation does not bind an outer projection.
- **Register functions before opening or preparing queries** (#414, #551). Unknown aggregates, windows and predicates fail with `QRY-010`, `QRY-011` and `QRY-007`, even on empty data or in branches no row reaches. Handle these errors at query open instead of waiting for a data-dependent failure or treating a failed negation predicate as false.
- **Update parser error handlers** (#643). Former `INT-019` input errors now use `PRS-083`–`PRS-107` without the `datalog parser: ` prefix. Retract arity uses `PRS-090` instead of `INT-000`. Match parser codes or the Parser category rather than Internal for malformed input.
- **Correct formerly accepted malformed query text** (#651). Use expression vectors such as `[(< ?a ?b)]`, fixed names for rules and functions, variables in rule heads, and nonempty `:find`, `:where` and `:with` sections. Do not append values after query options, use unknown option keywords, or leave strings or keyword names unfinished. These forms now fail with `PRS` codes; check the [grammar](grammar) and [error reference](error-reference).

## Other results and recovery checks

- **Check same-transaction multi-value results** (#371). Every query path now returns both values of an attribute written in one transaction; retracting several values in one call hides all of them. Remove workarounds for a query path returning only one value.
- **Restore matching database and WAL files** (#497, #535). A file shorter than its recorded page count fails at open with `STG-044`. A WAL from a later checkpoint fails with `STG-047`; neither file is modified. Handle these open errors and restore a consistent backup rather than retrying the mismatched pair.
- **Reopen after a failed checkpoint** (#390). Later writes, checkpoints and index rebuilds on that handle fail with `STG-046`; reads remain available. Correct the storage problem and reopen to recover committed work from the WAL. A damaged v7 fact-page type fails migration with `STG-014` rather than silently losing its facts (#496).
- **Check browser persistence failures** (#440, #894). IndexedDB open writes migrated v8 pages back, so stored v7 data upgrades once. As in v2.0.12, a failed IndexedDB write reports `STG-048`; later durable work fails with `STG-046`. Reopen to recover the successful prefix. Exported in-memory data can include a rejected write and is not proof of durability. See [browser storage modes](durability#browser-storage-modes).

## Install the alpha

<!-- @since v3.0.0-alpha -->
For an embedded Rust application, update `Cargo.toml`:

```toml
[dependencies]
minigraf = "3.0.0-alpha"
```

For the CLI and tutorial sources, follow [tutorial setup](tutorial-setup). [Use cases](use-cases) gives the prerelease install commands for Python, npm, JVM, Android, Swift and C. Unversioned installs can still select stable v2 packages.
<!-- @end -->

## APIs to consider after upgrading

- Use `Minigraf::query()` and `PreparedQuery::query()` to consume [cursors](datalog-reference#cursors) in batches. `execute()` still collects the result. Review `query_memory_limit` when adding stateful operations; exceeding it returns `QRY-012`.
- Use [prepared queries](tutorial-08-prepared-queries) and [user functions](datalog-reference#in-the-other-bindings) in the language bindings, including the browser. Rust entity and ref bind values now fit each other's slots. A failing user callback returns `QRY-014`; handle errors during cursor iteration as well as query creation.
- Use `:distinct` to remove duplicate rows, `:order-by` to sort results, and `:offset` and `:limit` to select which rows to return. Use [sets](datalog-reference#sets) for set-valued facts and membership tests, and `lag`, `lead` or bounded row frames for [window calculations](datalog-reference#window-functions).
- Use owned write transactions when a transaction must cross threads. `TxOptions` selects sync mode and chunk size for one transaction. File-backed large transactions use bounded memory; browser transactions stage multiple statements for one commit. See [application workflows](cookbook-application-workflows).
- Use [database tools](database-tools) for read-only open, the fact log, `LogWriter`, verification and index rebuilding. Checkpoints are copy-on-write and update changed pages; revisit a checkpoint schedule chosen to avoid full-file rebuilds. See [performance tuning](performance-tuning).
- Choose [OPFS storage](use-cases) explicitly when a browser worker should access one `.graph` file directly. It has no automatic fallback to IndexedDB; follow the [durability contract](durability#browser-storage-modes) for close, import and failed commits.

Known v3 prerelease issues are tracked in each repository's `v3.0.0` milestone, including the [core milestone](https://github.com/project-minigraf/minigraf/milestone/1). The pinned v2 issue list is not the v3 prerelease tracker.
