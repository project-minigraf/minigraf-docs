---
title: Architecture
nav: Architecture
section: Reference
order: 20
---
## Module Structure

<!-- @until v3.0.0-alpha -->
```
src/
├── main.rs                     — binary entry point (interactive REPL)
├── lib.rs                      — public API exports
├── db.rs                       — public embedded API: Minigraf, OpenOptions, WriteTransaction; register_aggregate / register_predicate for UDFs; prepare(query_str) -> PreparedQuery
├── repl.rs                     — interactive Datalog REPL console
├── temporal.rs                 — UTC timestamp parsing (avoids chrono CVE GHSA-wcg3-cvx6-7396)
├── wal.rs                      — write-ahead log: WalWriter, WalReader, CRC32 entries
├── error.rs                    — structured error codes: MinigrafError, ErrorCategory, ErrorCode registry (PRS/QRY/STG/WAL/API/INT); matches docs/ERROR_REFERENCE.md
├── browser/                    — browser WASM backend (`browser` feature)
│   ├── buffer.rs               — BrowserBufferBackend: in-memory pages with dirty-page tracking
│   └── indexeddb.rs            — IndexedDB persistence for the browser backend
├── graph/
│   ├── types.rs                — Fact, Value, EntityId, Attribute, VALID_TIME_FOREVER
│   └── storage.rs              — FactStorage: in-memory EAV store with temporal query methods
├── query/datalog/
│   ├── parser.rs               — EDN/Datalog parser (incl. not / not-join / expr / window clauses with safety checks)
│   ├── executor.rs             — query executor with temporal filtering, not/not-join post-filters, eval_expr/is_truthy, apply_post_processing (aggregation + window)
│   ├── functions.rs            — FunctionRegistry: string-keyed aggregate/window/predicate registry; AggregateDesc, AggState, WindowOps; AggImpl discriminator (Builtin(WindowOps) vs Udf(UdfOps)); UdfOps (type-erased init/step/finalise closures via Box<dyn Any + Send>); PredicateDesc (Arc<dyn Fn(&Value) -> bool + Send + Sync>); register_aggregate / register_predicate / register_builtin_aggregate; all built-in aggregates registered at startup
│   ├── matcher.rs              — pattern matching engine with variable unification
│   ├── magic_sets.rs           — magic-sets rewriting for demand-driven recursive rules (not applied to rules with not/not-join)
│   ├── evaluator.rs            — RecursiveEvaluator + StratifiedEvaluator + evaluate_not_join + apply_expr_clauses_in_evaluator
│   ├── stratification.rs       — DependencyGraph, stratify(): negative edges + cycle detection
│   ├── rules.rs                — RuleRegistry: thread-safe rule management; stratify() on register
│   ├── optimizer.rs            — selectivity-based query plan optimizer (disabled under wasm); Expr clauses passed through unchanged
│   ├── prepared.rs             — PreparedQuery: parse-once/execute-many with named $slot bind slots; BindValue enum (Entity/Val/TxCount/Timestamp/AnyValidTime); prepare_query(), substitute(); 19 unit tests
│   └── types.rs                — EdnValue (incl. BindSlot), Pattern, DatalogQuery, AsOf (incl. Slot), ValidAt (incl. Slot), WhereClause, BinOp, UnaryOp, Expr (incl. Slot), WindowFunc, Order, WindowSpec, FindSpec::Window; WindowFunc::Udf(String) and UnaryOp::Udf(String) variants for user-defined functions (resolved at runtime)
└── storage/
    ├── mod.rs                  — StorageBackend trait, FileHeader v7, CommittedFactReader / CommittedIndexReader traits
    ├── persistent_facts.rs     — PersistentFactStorage: v7 save/load, auto-migration v1–v6→v7, CommittedFactLoaderImpl
    ├── index.rs                — EAVT/AEVT/AVET/VAET key types, FactRef, encode_value
    ├── btree.rs                — legacy paged-blob B+tree (v5 migration only)
    ├── btree_v6.rs             — on-disk B+tree: build_btree, OnDiskIndexReader, MutexStorageBackend
    ├── cache.rs                — LRU page cache: approximate-LRU, read-lock on hits
    ├── packed_pages.rs         — packed fact page format (~25 facts/4KB), MAX_FACT_BYTES
    └── backend/
        ├── file.rs             — FileBackend: single .graph file, cross-platform
        ├── memory.rs           — MemoryBackend: in-memory backend for testing
        └── fault_inject.rs     — FaultInjectingBackend: injects I/O errors for durability tests (test builds only)
```
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
Ordinary and window aggregates share exact numeric summation and the total
value comparator. Ordinary sum/sum-distinct skip nonnumbers, and min/max
compare every non-nil type. Distinct sum filters before retaining and charging
members; count-distinct retains all non-nil types. Ordered grouping admits
count/count-distinct/sum/avg, fixed-scalar extrema and Integer/nil distinct sums
when the grouping and argument proofs below succeed.

```
src/
├── main.rs                     — binary entry point (interactive REPL)
├── lib.rs                      — public API exports
├── db.rs                       — public embedded API: Minigraf, OpenOptions (incl. read_only), WriteTransaction, OwnedWriteTransaction, IntegrityReport; execute / query / fact_log / prepare / begin_write / begin_write_owned / checkpoint / verify / rebuild_indexes; register_aggregate / register_predicate and their fallible try_ forms (UdfError, QRY-014) for UDFs
├── cursor.rs                   — Cursor / Batch: owned, Send cursor returned by Minigraf::query and PreparedQuery::query
├── fact_log.rs                 — FactLog / FactFilter / FactRecord / FactOrder: every fact version, streamed without Datalog
├── log_writer.rs               — LogWriter: builds a new file from FactRecords, keeping their tx and valid time
├── repl.rs                     — interactive Datalog REPL console
├── temporal.rs                 — UTC timestamp parsing (avoids chrono CVE GHSA-wcg3-cvx6-7396)
├── wal.rs                      — write-ahead log (version 2 header with base generation), CRC32 entries; not built for wasm32
├── error.rs                    — structured error codes: MinigrafError, ErrorCategory, ErrorCode registry (PRS/QRY/STG/WAL/API/INT); matches docs/ERROR_REFERENCE.md
├── browser/                    — browser WASM backend (`browser` feature)
│   ├── buffer.rs               — BrowserBufferBackend: in-memory pages with dirty-page tracking
│   ├── indexeddb.rs            — IndexedDB persistence on main thread and workers
│   ├── backend.rs              — buffer/OPFS backend dispatch
│   └── opfs.rs                 — dedicated-worker sync access handle; one .graph file and a 256-page cache
├── graph/
│   ├── types.rs                — Fact, Value, EntityId, Attribute, VALID_TIME_FOREVER
│   └── storage.rs              — FactStorage: in-memory EAV store with temporal query methods
├── query/datalog/              — parser, executor (transact/retract/rule commands; opens every query on the engine), matcher (EDN → value), evaluator (rule limits), aggregate (accumulators and window values the engine uses), stratification, rules, functions, optimizer, prepared, magic_sets, types; the optimizer reorders on every build, the `wasm` feature is a deprecated no-op
├── query/engine/               — streaming query engine, which runs every query: plan (the operator tree of a query), scan (one pattern over key ranges), join (index nested-loop and hash joins), filter (expressions, pseudo-attributes), anti (`not` / `not-join`, hashed or per row from a seed), union and distinct (`or` / `or-join`, plus optional `:distinct` final tuples after aggregates/windows and before sorting/pagination), aggregate, window, relation and recursive (rules), meter (query memory), project (ids → values using bounded UUID batch hints), cells, batches and ids
└── storage/
    ├── mod.rs                  — StorageBackend trait, CommittedReader trait, LegacyHeaderV7 (v7 migration only)
    ├── persistent_facts.rs     — PersistentFactStorage: v8 save/load, copy-on-write checkpoint, v7 → v8 migration
    ├── meta.rs                 — meta pages A/B: the only commit point
    ├── page.rs                 — 24-byte common page header (type, count, CRC32, page id, generation), page allocator
    ├── freelist.rs             — free-list chain of reusable pages
    ├── keys.rs                 — byte-comparable keys: FDB integers, value tags, tx↓, FOREVER; pure scalar decoders with Kani proofs; MAX_VALUE_BYTES, MAX_IDENT_BYTES
    ├── node.rs                 — prefix-compressed leaves and shortest-separator internal nodes
    ├── btree.rs                — on-disk B+tree over byte keys: build_btree, cow_insert, LeafCursor (seek), prefix_scan, get
    ├── dict.rs                 — DICT tree: entity and ident ids, tx timestamps, long values; batched UUID resolution from the pinned dictionary (dense leaf walks, sparse/small exact reads); checkpoint-time Encoder
    ├── value_pages.rs          — append-only pages for strings over 64 bytes
    ├── reader.rs               — OnDiskReader: covering reads of committed facts; net-assert on index keys
    ├── verify.rs               — integrity walk for Minigraf::verify and the source choice for rebuild_indexes
    ├── index.rs                — in-memory keys of the pending (uncheckpointed) EAVT/AEVT indexes
    ├── cache.rs                — LRU page cache: approximate-LRU, read-lock on hits
    ├── dir_sync.rs             — fsyncs the parent directory after creating or deleting a file
    ├── packed_pages.rs         — v7 fact pages, read only to migrate a v7 file
    └── backend/
        ├── file.rs             — FileBackend: single .graph file, cross-platform
        ├── memory.rs           — MemoryBackend: in-memory backend for testing
        └── fault_inject.rs     — FaultInjectingBackend: injects I/O errors for durability tests (test builds only)
```

The format-v8 scalar key decoders have Kani round-trip and bounded malformed-input proofs (#693). Differential tests compare their results, errors and cursor positions with the earlier reader, including string and set escape paths.
<!-- @end -->

<!-- @since v3.0.0-alpha -->
`BrowserDb.openOpfs(name)` uses the v8 copy-on-write commit directly on OPFS,
without a WAL. `close()` releases its exclusive handle and invalidates dependents
in every mode. Database `<name>` maps exactly to `<name>.graph`; its staging
file `<name>.graph-import` cannot be addressed by any database name. Import
admits an empty blob; a nonempty v8 image with a selectable meta and complete,
verified contents (including an empty v8 image); or a supported v7 image that
migrates completely. It stages a verified image before replacing anything, then
publishes and copies it with old-or-new recovery. OPFS alone accepts a sole valid
meta despite newer data pages; native STG-033 recovery is unchanged. See
[the browser durability contract](durability#browser-storage-modes).
<!-- @end -->

### Language bindings (separate repositories)

The bindings moved out of this repository in #231. Each one has its own repository and release pipeline, and is rebuilt when a new `minigraf` crate is published.

| Repository | Contents |
|---|---|
| [minigraf-python](https://github.com/project-minigraf/minigraf-python) | UniFFI bindings, `minigraf` on PyPI |
| [minigraf-java](https://github.com/project-minigraf/minigraf-java) | UniFFI bindings, `io.github.project-minigraf:minigraf-jvm` on Maven Central |
| [minigraf-android](https://github.com/project-minigraf/minigraf-android) | UniFFI bindings, `io.github.project-minigraf:minigraf-android` on Maven Central |
| [minigraf-swift](https://github.com/project-minigraf/minigraf-swift) | UniFFI bindings, `MinigrafKit` xcframework via Swift Package Manager |
| [minigraf-node](https://github.com/project-minigraf/minigraf-node) | napi-rs bindings, `minigraf` on npm |
| [minigraf-wasm](https://github.com/project-minigraf/minigraf-wasm) | `@minigraf/browser` and `@minigraf/wasi` on npm |
| [minigraf-c](https://github.com/project-minigraf/minigraf-c) | C FFI (cdylib + staticlib, `minigraf.h` via cbindgen) |

---

## Data Model

The unit of storage is a **Fact** — an Entity-Attribute-Value triple extended with bi-temporal metadata:

```rust
struct Fact {
    entity:    EntityId,   // Uuid
    attribute: Attribute,  // String, e.g. ":person/name"
    value:     Value,
    tx_id:     TxId,       // Uuid — transaction that asserted this fact
    tx_count:  u64,        // monotonic transaction counter (used for :as-of queries)
    valid_from: i64,       // Unix ms — when fact became valid in the real world
    valid_to:   i64,       // Unix ms — i64::MAX = open-ended (valid forever)
    asserted:  bool,       // true = assert, false = retract
}

enum Value {
    String(String),
    Integer(i64),
    Float(f64),
    Boolean(bool),
    Ref(Uuid),        // reference to another entity
    Keyword(String),  // e.g. ":status/active"
    Null,
}
```

<!-- @since v3.0.0-alpha -->
From v3.0.0-alpha `Value` is `#[non_exhaustive]` and has an eighth variant, `Set(ValueSet)`: a
finite set of the scalar values above, never of sets, kept in `Value`'s order with
duplicates removed (`#{...}` in Datalog). A `match` on `Value` outside the crate needs a
wildcard arm.

<!-- @end -->

`VALID_TIME_FOREVER = i64::MAX` is the sentinel for open-ended valid time.

---

## Storage Architecture

### Layered design

```
┌─────────────────────────────────────┐
│  Minigraf / WriteTransaction (db.rs)│  ← public API
├─────────────────────────────────────┤
│  FactStorage (graph/storage.rs)     │  ← in-memory EAV + index-driven scans
│  PersistentFactStorage              │  ← persistence layer
├─────────────────────────────────────┤
│  PageCache (storage/cache.rs)       │  ← LRU page cache (default 256 pages = 1MB)
├─────────────────────────────────────┤
│  StorageBackend trait               │  ← platform-agnostic page I/O
│  FileBackend / MemoryBackend        │
└─────────────────────────────────────┘
       ↕ WAL sidecar (wal.rs)
```

<!-- @until v3.0.0-alpha -->
Pending (uncommitted) facts live in memory. Committed facts are stored in packed pages on disk and resolved on demand via the `CommittedFactReader` trait — no load-all at startup. Index lookups go through `OnDiskIndexReader` (Phase 6.5), which traverses B+tree pages via the LRU cache; index memory usage is O(cache_pages), not O(facts).
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
Pending (uncheckpointed) facts live in memory, indexed by entity and by attribute. Committed facts live only in the on-disk covering indexes: every index entry is a whole fact, so a read touches index leaves, the dictionary pages that translate its ids, and a value page for a long string, all through the LRU cache (`OnDiskReader`, through the `CommittedReader` trait). Nothing is loaded at startup, and memory is O(cache pages), not O(facts).
<!-- @end -->

### Covering indexes

Four Datomic-style covering indexes are maintained for each committed fact:

| Index | Sort order | Best for |
|---|---|---|
| EAVT | entity → attribute → value → tx | entity lookups |
| AEVT | attribute → entity → value → tx | attribute scans |
| AVET | attribute → value → entity → tx | value equality lookups |
| VAET | value → attribute → entity → tx | reverse ref lookups |

<!-- @until v3.0.0-alpha -->
Each index entry is a `FactRef { page_id, slot_index }` — a pointer to the fact's location in the packed pages. Values are encoded with sort-order-preserving byte representation so range scans work correctly.

In v7, `EavtKey` and `AevtKey` carry no value, so two values of one attribute written in the same transaction share a key, and reads can return only one of them. This is known issue [#371](https://github.com/project-minigraf/minigraf/issues/371), fixed in v3.0.0-alpha.
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
Each index entry *is* the whole fact, as a byte-comparable key, so a query never reads a separate fact page. See [File format (v8)](#file-format-v8) for the key layout. Two values of one attribute written in the same transaction are separate keys, and an assertion and a retraction of the same value in one transaction stay apart.
<!-- @end -->

<!-- @since v3.0.0 -->
### Current reads after repeated updates

A key is an entity and an attribute, such as `[:job :cursor]`. A current
read has no `:as-of` bound. For each value of the key, the newest transaction
that mentions that value decides whether it is live. A retraction wins a tie.
The reader applies valid time afterwards, so a key can have several live
values and the answer can change as time passes.

Pending facts and facts staged in a small write transaction have in-memory
indexes for current reads. These let the reader skip retired values and
determine which checkpointed values the snapshot overrides. The first read
after staging also indexes the newly staged facts.

A [complete point lookup](performance-tuning#reading-a-frequently-updated-key)
can remember the live checkpointed values of a key if the walk skips at least
eight dead entries. Each later lookup still applies the snapshot's pending
and staged changes and its own valid time. Ordinary checkpoints carry the
remembered keys forward and apply the changes to them.

The active generation has a fixed **1 MiB** budget across all remembered
keys, separate from the page cache and outside `:query-memory-limit`. A lookup
can use up to another **1 MiB** while collecting a complete set. If a set
doesn't fit, the reader continues streaming the results without keeping a
partial set. Open snapshots retain their generation until released.
<!-- @end -->

<!-- @since v3.0.0-alpha -->
### Incoming-reference access

The write-transaction [incoming-reference lookup](cookbook-application-workflows#bounded-incoming-reference-discovery)
uses target-keyed access in every storage layer. Pending (uncheckpointed) facts
and small-transaction staged facts each maintain `RefPositions`, a
`HashMap<EntityId, Vec<usize>>` mapping a target UUID to positions of scalar Ref
facts. Positions are recorded at insertion, including WAL replay into pending
storage and accepted statements into staging. Lookup borrows those facts directly;
it does not clone all staged facts or build an index at lookup time. This also
covers in-memory transactions, which do not promote to large transactions.

Native bindings forward this lookup through their owned write transactions.
`BrowserWriteTransaction.incomingRefs` uses the same target-keyed walk over
committed, pending and staged facts in all three browser modes (in-memory,
IndexedDB and OPFS). It does not build the transaction query path's combined
staged view. The lookup starts no flush and remains available on readable state
after an IndexedDB flush failure. Browser transactions have neither a WAL nor
large-transaction promotion; their persistence boundary is the `commit()` promise.

For durable data and large-transaction working trees, a dedicated raw VAET walk
seeks the target prefix and inspects only that target's stored versions, charging
each inspected entry to the shared records budget before decoding it. Source
UUIDs and attributes are decoded through the selected reader's dictionary, so
entities and attributes first written in the working trees can be returned.
Successful promotion releases the staged facts and their position index; the
working trees supply committed, pending and earlier completed statement data.
Checkpoint publication replaces the pending store together with the committed
reader.

The lookup resolves the newest version per `(source, attribute)` with staged
facts over pending facts over durable facts, tied retractions winning and valid
time ignored. It resolves all participating target ranges before checking the
links budget, and returns either the complete set or exhaustion without a partial
list. Enumeration is confined to the target's own history; unrelated facts are
not scanned, copied or re-indexed for the lookup. Tree navigation, dictionary
lookups and prefix-end checks are outside `records_examined`, so that count is
a fact-version budget rather than a bound on page reads or elapsed time.
<!-- @end -->

---

<!-- @until v3.0.0-alpha -->
## File Format (v7)

The `.graph` file is page-based (4KB pages), endian-safe, cross-platform.

```
Page 0: FileHeader (84 bytes)
  bytes  0.. 4   magic "MGRF"
  bytes  4.. 8   version u32 LE (currently 7)
  bytes  8..16   page_count u64 LE
  bytes 16..24   node_count u64 LE  (fact count)
  bytes 24..32   last_checkpointed_tx_count u64 LE
  bytes 32..40   eavt_root_page u64 LE  (B+tree root for each covering index)
  bytes 40..48   aevt_root_page u64 LE
  bytes 48..56   avet_root_page u64 LE
  bytes 56..64   vaet_root_page u64 LE
  bytes 64..68   index_checksum u32 LE  (CRC32 of committed fact pages)
  byte  68       fact_page_format u8    (0x02 = packed)
  bytes 69..72   _padding [u8; 3]
  bytes 72..80   fact_page_count u64 LE  (new in v6, retained in v7)
  bytes 80..84   header_checksum u32 LE  (new in v7 — CRC32 of header bytes 0..80)

Pages 1+: Packed fact data pages (page_type = 0x02)
  12-byte page header:
    byte  0       page_type (0x02)
    byte  1       _reserved (0x00)
    bytes 2..4    record_count u16 LE
    bytes 4..12   next_page u64 LE  (0 = no overflow)
  Record directory: record_count × 4 bytes
    per entry: offset u16 LE | length u16 LE
  Record data: variable-length postcard-serialised Facts
    (written end-to-start within the page)

Index pages (after fact pages): proper on-disk B+tree nodes (btree_v6.rs)
  Internal node page: sorted keys + child page IDs
  Leaf node page: sorted (key, FactRef) pairs + next_leaf pointer
  Each B+tree node is exactly one 4KB page
```

**Serialisation**: facts use [postcard](https://github.com/jamesmunns/postcard) — lightweight, embedded-focused, endian-safe.

**Migration**: `from_bytes` auto-migrates v1/v2/v3/v4/v5/v6 headers on open. v6 databases migrate to v7 on first checkpoint (header_checksum field added).

<!-- @end -->
<!-- @since v3.0.0-alpha -->
## File Format (v8)

The `.graph` file is page-based (4KB pages), endian-safe, cross-platform. The design is in `docs/superpowers/specs/2026-10-05-v8-storage-format-design.md` (#374, #434, #388, #433).

**Layout.**

```
Page 0, 1   Meta pages A and B. Odd generations commit to page 0, even to page 1.
            magic "MGRF"/"META", version 8, CRC32 over the whole page, generation,
            page_count, fact_count, last_checkpointed_tx_count, five tree roots
            (EAVT, AEVT, AVET, VAET, DICT), free-list head and count, next_eid,
            next_iid, required_features. The only commit point.
Page 2+     Any mix of B+tree leaves (0x61) and internal nodes (0x62), value
            pages (0x51) and free-list pages (0x81). Each starts with a 24-byte
            header: type, count, CRC32, its own page id, the generation that
            wrote it. Every read checks all four.
Sidecar     <db>.wal, version 2: the header records the base generation.
```

**Covering keys.** Every index entry is a whole fact, encoded so that comparing bytes gives the logical order:

| Tree | Key |
|---|---|
| EAVT | `e a v tx↓ vf vt op` |
| AEVT | `a e v tx↓ vf vt op` |
| AVET | `a v e tx↓ vf vt op` |
| VAET | `v a e tx↓ vf vt op` (ref values only) |
| DICT | UUID ↔ entity id, ident ↔ ident id, `tx_count` → `tx_id`, long-value dedup |

- Entities and idents (attribute names and keyword values) are sequential ids from the DICT tree, assigned at checkpoint. The query layer still sees UUIDs and strings.
- Integers use the FoundationDB tuple encoding; `tx↓` is the complemented `tx_count`, so the newest transaction comes first; `vt = FOREVER` is one byte.
- Strings over 64 bytes are stored once (deduplicated) in value pages; the key holds a 32-byte prefix, a hash and a reference.
- A set has value tag `0x08`, after refs. Its key bytes are its elements' own key encodings, sorted: up to 64 bytes inline in the key, longer stored once in a value page as a long string is.
- Leaves are prefix-compressed with restart points; internal nodes hold shortest separators. There are no leaf sibling pointers: scans use a cursor with a parent stack and a forward `seek`.
- A query reads only index leaves, the DICT pages that translate its ids, and a value page for a long string. Committed results come back in id order.

**Checkpoints are copy-on-write.**
- A checkpoint writes only:
  - new value pages;
  - the touched leaves and their paths to the root, in each of the five trees;
  - a few free-list pages;
  - the other meta page.
- Pages freed by one checkpoint are reused by later ones. The free list is read only as far as it is needed, and new pages are pushed onto its head.
- A crash or torn write at any point leaves the previous checkpoint intact. Open never rebuilds an index.
- Checkpoint cost depends on how many pages changed:

| Checkpoint | 10k facts | 100k facts | 1M facts |
|---|---|---|---|
| after 1 new fact | 3.0 ms | 3.3 ms | 6.1 ms |

  One new fact at 100k facts writes 16 pages.

**Density.** On the 1.15M-fact dataset described in #433, the measured size was about 142 bytes per fact including history. The dataset had about 10 attributes per entity, with 20 % multi-valued and 10 % retracted and re-asserted. In the measurement for v7, the size was about 2 KB per fact.

**Integrity.**
- A damaged page fails the read or checkpoint that reaches it, with `STG-029` (CRC), `STG-030` (page id) or `STG-031` (generation). It never returns wrong or fewer rows.
- If the newest meta page is damaged after its WAL is gone, open fails with `STG-033` rather than silently opening an older generation.
- Unknown `required_features` bits fail with `STG-034`.
- A file shorter than its meta page's `page_count`, such as an interrupted copy or a partial download, fails at open with `STG-044`, read-write and read-only, and is not modified. Open does not fall back to the other meta page: a valid newer meta means that checkpoint happened. `verify()` reports a `page_count` past the end of the file as `STG-044` too.

**Limits.** String values up to 4,068 bytes; attribute names and keyword values up to 1,024 bytes; set values up to 4,068 bytes, counting each keyword element as 6 bytes and each ref as 10 (`WAL-003`).

**Migration.**
- v7 files (v2.x) upgrade automatically, one way, on first open.
- The upgrade is crash-safe, with a backup meta page. Old pages become free pages that later checkpoints reuse.
- A v7 fact page whose type byte is damaged fails the upgrade with `STG-014`, and the file is left as v7. v7 fact pages have no checksum, so other damage inside a page is not always caught: keep a copy of a v7 file until it has opened under v3.
- v1–v6 fail with `STG-028`: open them once with v2.x first.
- Development builds of v3.0.0 from before this format fail with `STG-032`.

**Checking a file.** `Minigraf::verify()` walks every committed page and reports logical damage that page checksums cannot see: indexes that disagree (`STG-038`), keys out of order or a page reached twice (`STG-039`), dictionary maps that disagree (`STG-040`), and leaked or doubly used pages (`STG-035`). `Minigraf::rebuild_indexes()` rebuilds the four indexes from an intact one and commits like a checkpoint; if none can serve as the source it fails with `STG-041` and writes nothing.
<!-- @end -->

<!-- @since v2.0.5 -->
**Short files.** A file of 1 to 4,095 bytes holds no whole page. It opens as a new database only when its bytes are zeros or a prefix of what a new database writes first, which is what a crash during creation can leave. Anything else, such as a database cut short by an interrupted copy or an unrelated file at the path, fails with `STG-045`, read-write and read-only, and the file is not modified. A zero-length file is a new database (#506).
<!-- @end -->

---

## WAL (Write-Ahead Log)

The WAL sidecar (`<db>.wal`) is present whenever there are uncommitted writes. It is replayed on open and deleted on checkpoint.

<!-- @since v2.0.5 -->
`checkpoint()` also removes a WAL whose entries are all in the file already, which a crash between a checkpoint's commit and its WAL delete leaves (#457). A handle opened with `wal_checkpoint_threshold(usize::MAX)` does not checkpoint at close: the WAL keeps its pending facts and the next open replays them (#476).
<!-- @end -->

<!-- @until v3.0.0-alpha -->
```
WAL file layout:
  Header: magic "MWAL", version u32 (1)
  Entries (repeated):
    checksum u32     — CRC32 of the rest of the entry
    tx_count u64     — transaction counter
    num_facts u64    — number of facts in this entry
    [ len u32 | postcard-bytes ]×num_facts
```
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
```
WAL file layout:
  Header (32 bytes): magic "MWAL", version u32 (2),
                     base_generation u64 (the meta generation the WAL extends), 16 reserved bytes
  Entries (repeated):
    checksum u32     — CRC32 of the rest of the entry
    tx_count u64     — transaction counter
    num_facts u64    — number of facts in this entry
    [ len u32 | postcard-bytes ]×num_facts
```

On open, the WAL is replayed only on top of the generation it was written against. A version 1 WAL from v2.x next to a file migrated from v7 is still replayed.

A WAL created after a later checkpoint than the file holds, as when a backup of the `.graph` is restored and the current WAL is left in place, fails at open with `STG-047`, read-write and read-only, and both files are left unmodified. Replaying it would apply the later transactions and silently miss the ones between the two checkpoints. A WAL with an older base generation, left by a crash between a checkpoint's commit and its WAL delete, replays as before.

**Large transactions.** Minigraf parses `transact` and `retract` one fact at a time, so parsing does not multiply the statement's memory use. On a file database, a transaction becomes *large* when its facts would pass one chunk: a larger statement passed to `execute`, or a `WriteTransaction` statement that takes its staged facts past that limit. Set the chunk size with `OpenOptions::transaction_chunk_facts` (65,536 facts by default). Smaller chunks use less memory and take longer. After the switch, the transaction holds at most one chunk of facts in memory:

- The WAL file is created, header only, before the transaction writes its first page; the transaction never writes a WAL entry.
- Its facts go, a chunk at a time, into copy-on-write trees that start as the committed generation's, together with the uncheckpointed facts of earlier transactions. Readers keep reading the committed generation.
- If a statement in a `WriteTransaction` is rejected, Minigraf restores the copy-on-write trees to their state before that statement. The transaction stays usable. A later statement that writes a fact an earlier statement wrote replaces it (the last statement decides each fact, as in a small transaction).
- Commit is a checkpoint: the next meta page is the commit point, then the WAL is deleted. The transaction's `tx_id` is the time it became large.
- A crash before the commit point leaves the database as it was: the WAL says which generation to open, even on a new file. A rollback leaves the file as it was too; the next checkpoint, like the first one after a WAL is found at open, writes a meta page before it deletes the WAL.

Queries inside a `WriteTransaction` read the committed indexes and uncheckpointed facts with the transaction's staged facts, or, once it is large, its working trees; they do not copy the database.
<!-- @end -->

CRC32-protected entries ensure partial writes (from crashes) are safely discarded. Every WAL write is followed by a flush to disk, controlled by `OpenOptions::synchronous` (see [Performance Tuning](performance-tuning#configuration-knobs)):

- **`SyncMode::Full`** (default) — `fdatasync` after every entry. Matches Minigraf's original always-fsync behavior; every committed `transact`/`retract` is durable immediately.
- **`SyncMode::Normal`** — no per-write flush. Entries are still `write_all()`'d (safe across an ordinary process crash) but not forced to disk until the next checkpoint (auto-threshold, explicit `checkpoint()`, or clean close). Data written since the last checkpoint is lost only on OS crash or power loss, not process death. Intended for bulk loaders that can safely re-run from a checkpoint position they recorded.

`checkpoint()` itself always fsyncs the main `.graph` file regardless of `synchronous` — it remains the hard durability boundary in both modes.

<!-- @since v3.0.0-alpha -->
The WAL writer keeps no mode: each entry is appended with its transaction's, which is `OpenOptions::synchronous` unless a `WriteTransaction` was begun with `begin_write_with(TxOptions::new().synchronous(..))`. One WAL can therefore hold synced and unsynced entries; a `Full` append syncs the whole file, earlier `Normal` entries included. A large transaction's WAL guard header is always synced.
<!-- @end -->

<!-- @since v2.0.5 -->
When opening a database for writing, Minigraf truncates the WAL after the last valid entry and syncs it before appending anything. WAL replay always reaches entries appended after that point. After a failed WAL write or sync, later writes through that handle fail with `WAL-007` until the database is reopened or a `checkpoint()` succeeds. The transaction whose write failed is not applied; after a reopen it is there in full or not at all.
<!-- @end -->

<!-- @range v3.0.0-alpha..v3.0.0 -->
A checkpoint that fails after it may have written (a failed write, a full disk, a failed `fsync`) is never retried on the same handle: after a failed `fsync` the kernel may have dropped the written pages, and the checkpoint's meta page may have reached the disk anyway. Every later write, checkpoint and index rebuild through the handle fails with `STG-046`, queries keep working, and the close-time checkpoint is skipped. Reopening recovers every committed transaction from the WAL.
<!-- @end -->
<!-- @updated v3.0.0 -->
A page write or sync failure in a checkpoint or large commit blocks later
writes, checkpoints and index rebuilds on the handle (`STG-046`). Reads
continue. An automatic checkpoint can fail after publication. A large
commit whose final sync failed is invisible on that handle but may be
present on reopen. Failure to delete the WAL after a save (`WAL-006`)
or, on Unix, to sync the parent directory afterward (`INT-000`)
leaves the commit visible and does not by itself block writes. Recovery
uses the newest valid checkpoint and surviving WAL entries. A power loss
can lose unsynced `Normal` writes. See
[Failures while running](durability#failures-while-running).
<!-- @end -->

<!-- @since v3.0.0 -->
## Derived writes and staged reads

Rust and native binding write transactions run literal updates through `execute`
and typed queries/updates through `execute_with` (or the binding's spelling).
Browser `BrowserWriteTransaction.executeWith` uses the same discovery and
validation path, with synchronous staging and persistence only at commit.
IndexedDB and OPFS support the same update contract; the browser has no WAL
or large-transaction promotion. The WASI package's auto-commit REPL has no
transaction handle and rejects updates with `API-028`.

A small transaction keeps an append-only staged fact buffer. Staging remains a
push, with scalar-Ref positions maintained separately for `incoming_refs`.
A lazy staged read cache builds query indexes only when needed: the first read
after staging indexes the suffix added since the last read, and repeated reads
reuse that cache. Retained snapshots keep their captured prefix even when later
reads extend the indexes. Rollback resets the cache; promotion moves reads to
large-transaction working trees.

This query cache is separate from incoming-reference `RefPositions`, which indexes
scalar Ref targets during staging and supports target-local incoming-link lookup.
An `incoming_refs` lookup does not need to populate the staged query cache.

An [update](datalog-reference#update) discovers and validates its entire delta
against one pre-statement view before applying it. A shared work counter is
attached to discovery across operators, rewound subplans and recursive rounds;
ordinary queries carry no counter. It charges inspected stored versions,
intermediate candidates, dictionary enumeration and template attempts. Applying
the accepted delta, promotion and commit are outside this counter.

Lazy cache catch-up is also outside both the work counter and query byte meter:
one update can make one unbudgeted pass over the newly staged suffix. Discovery
scans after catch-up remain charged. Query memory estimates retained operator,
binding, delta and deduplication state, not total memory; discovery temporaries
are bounded in entries by work, not bytes. Pending/staged same-attribute value
probes may inspect that attribute's pending/staged facts
([#762](https://github.com/project-minigraf/minigraf/issues/762)); durable and
large working-tree value probes remain target-local.
<!-- @end -->

---

## Query Execution Pipeline

1. **Parse** — EDN string → `DatalogQuery`; `not` / `not-join` / `Expr` clauses safety-checked at this stage; regex patterns in `matches?` validated at parse time
2. **Plan** — `optimizer.rs` selects an index hint and reorders join clauses by selectivity; `Expr` clauses are passed through unchanged (not reordered — ordering guaranteed by safety check)
<!-- @updated v3.0.0-alpha -->
3. **Execute** — the streaming engine (below) runs the query: one tree of operators reading the covering indexes, with `:as-of`, net-assert (decided on the index keys, before any fact is decoded) and valid time applied while reading. The latest assertion's window is a fact's only current valid-time window; earlier windows stay visible through `:as-of` (#435). Rules are evaluated by the same engine. The executor's own query path is gone ([#551](https://github.com/project-minigraf/minigraf/issues/551)).
<!-- @end -->
<!-- @until v3.0.0-alpha -->
3. **Execute** — `executor.rs` iterates patterns, resolves `FactRef`s via page cache, applies temporal filter:
   - Step 1: tx-time filter (`:as-of` counter or timestamp)
   - Step 2: net-assertion filter — per `(entity, attribute, value)` triple, keep only the latest `tx_count`; discard if that record is a retraction (`asserted = false`)
     (Known issue [#435](https://github.com/project-minigraf/minigraf/issues/435): v2.x keeps the latest record per valid-time window rather than per triple, so a later assertion of the same fact with a different window does not replace the earlier window. Fixed in v3.0.0-alpha.)
   - Step 3: valid-time filter (`:valid-at` or `:any-valid-time`)
   - Step 4: not / not-join post-filter — applied per candidate binding after pattern matching
   - Step 5: `Expr` clause evaluation (`apply_expr_clauses`) — filter predicates drop non-truthy rows; arithmetic bindings extend the binding with the result value; type mismatches and div/0 silently drop the row
   - Step 6: `apply_post_processing` — aggregates collapse rows (grouping by plain-variable `:find` specs via `FunctionRegistry`); window functions annotate per-row (sort within partition by `:order-by` key, walk accumulating window state, emit one output row per input row)
4. **Evaluate rules** — `StratifiedEvaluator` stratifies rules; for each stratum:
   - Positive rules evaluated via `RecursiveEvaluator` (semi-naive fixed-point iteration)
   - Mixed rules (containing `not` / `not-join` / `Expr`) run positive patterns first, then apply negation filters and expr clauses per binding
<!-- @end -->

<!-- @since v3.0.0-alpha -->
### Streaming engine

Every query runs on a streaming engine (`query/engine/`): patterns, expression clauses, `not` / `not-join`, `or` / `or-join` and rule invocations in `:where`, plain variables, aggregates and window functions in `:find`. The executor's query path, its pattern matcher and its rule evaluators are gone ([#551](https://github.com/project-minigraf/minigraf/issues/551)). Queries inside a `WriteTransaction` run on the engine too.

- **Plan.** Clauses run in the optimizer's order. The first pattern's constant and bound positions choose the index range: EAVT for a known entity, AVET for an attribute and value (`[?e :person/name "Alice"]` reads only the entries for `"Alice"`), AEVT for an attribute alone.
- **Expressions.** `=` and `!=` resolve literal keywords to their entity UUIDs when their filter or binding operator is built, then reuse those resolutions across rows and rewinds. This includes nested expressions, rule bodies and substituted prepared slots. The cache contains only literals from that expression; dynamic row values never enlarge it. Keyword/ref equivalence and the types of returned values are unchanged ([#774](https://github.com/project-minigraf/minigraf/issues/774)).
- **Joins.** For each pattern after the first, if a prior clause binds the entity variable, `IndexNestedLoopJoin` probes that entity's range for each row, including committed and uncheckpointed facts. If the entity variable is not bound but the value variable is and the attribute is constant, the engine can instead probe the AVET ranges for values equal under the join rules. It also checks matching uncheckpointed facts from data read once per query. An entity value probes its own Ref and any naming keyword already known to the query. If the attribute has live committed or uncheckpointed keyword values and the query knows no keyword naming the entity, the engine switches to `HashJoin` for that row and the rest. Joins that qualify for neither index probe, including joins on the attribute position and cross products, use `HashJoin` from the start. Its hash table holds the side with fewer estimated rows. For a cross product, the estimate for the outer input multiplies the estimates of its patterns. As a result, a chain with no shared variables keeps each small inner input in the table rather than the growing outer input. Join keys follow the [join rules](datalog-reference#join-rules).
- **Pseudo-attributes.** The parser names each per-fact pseudo-attribute's source pattern ([pseudo-attributes](datalog-reference#pseudo-attributes)); the source's scan or join fills a metadata column (valid from/to, tx count, tx id) from the fact's key, and the pseudo-attribute pattern binds or checks against it. A `:db/valid-at` pattern joins with every visible fact of its entity.
- **Negation.** `not` and `not-join` use `AntiJoin`. It keeps each outer row for which the body returns no rows, including duplicates. A body returns the same rows for every outer row when its expressions and pseudo-attributes read only variables bound by its own patterns. The engine runs such a body once and puts its shared-variable values in a hash set, unless its first pattern gets its entity from the outer row. For that exception and all other bodies, the engine runs the body once per outer row, binding the shared variables first and stopping at the first match. An entity-bound body needs one index probe per outer row and does not keep a table. Comparisons follow the [join rules](datalog-reference#comparing-with-the-outer-row).
- **Disjunction.** `or` and `or-join` use `Union` followed by `Distinct`. Each branch follows the same planning rules as a negation body. A branch that returns the same rows for every outer row runs once, unless its first pattern gets its entity from the outer row. The engine stores the rows of a once-run branch under its shared-variable values. All other branches run once per outer row, with the shared variables already bound. `Union` extends the outer row with every match across the branches. If the branches bind no new variables, it returns the outer row once, from the first branch that returns a row. `Distinct` removes duplicate rows. Comparisons follow the [branch rules](datalog-reference#how-branches-meet-the-outer-row).
- **Rules.** Before running the query body, the engine evaluates the rules the body calls one stratum at a time. For each predicate it stores a relation containing each distinct derived fact. The first round runs every rule over all facts. In each later round, the engine runs a rule once for each call to its own stratum: that call reads only facts derived in the previous round (semi-naive evaluation). If the rule reads the same stratum another way, such as in an `or` branch or through `[?x :p ?y]` or `[?x ?a ?v]`, the whole rule runs over all facts each round instead of the per-call runs. Evaluation stops when a round derives nothing new. Every pattern can see derived facts: scans read them after stored facts. Derived facts have no metadata. The query planner treats a rule call in the query body as a pattern over the predicate's relation.
- **In-memory ancestor joins.** An eligible positive three-pattern recursive body can start from a small derived relation and probe the stored edge attribute by entity, avoiding a whole-attribute value map. The engine reconsiders this alternative each round with a bounded pending-index count, preserving the same semi-naive ranges and head bindings. Populated committed generations keep AVET value probes. General value joins keep their existing behavior; no storage index or configuration is added ([#723](https://github.com/project-minigraf/minigraf/issues/723)).
- **Scan.** Reads the committed index keys of that range, deciding net-assert on the keys, then the uncheckpointed facts of the same range; a triple with uncheckpointed records is decided by them alone. `:as-of` and valid time are applied while reading. An `:as-of` time is a bound on the transaction counter when transaction times rise with the counter, and otherwise keeps the versions of the transactions at or before that time.
- **Result order.** At query open, a plain query can skip sorting if its pinned reader can establish that an AVET attribute range, or the existing EAVT entity-and-attribute range, delivers the full ascending result order. That range must contain no uncheckpointed or staged records. The attribute's committed history must contain a single value kind: integer, float, or Boolean. The engine keeps the original plan for mixed types, dictionary-ID order, tie columns it cannot verify, operators that change order, user callbacks, or `collect-set`. When the scan supplies the full order, `:offset` and `:limit` can stop it early.
- **Grouping.** A plain query can emit completed groups as it scans, keeping one active group and bounded batches. `count`, `count-distinct`, `sum`, and `avg` can do this when the engine can verify that the input puts each group's rows together in key order. `min` and `max` also require Integer/Float/Boolean/nil arguments; `sum-distinct` requires Integer/nil. The engine checks argument types using constants, metadata, or raw attribute history from the pinned reader, including retracted and future values. It excludes argument attributes with uncheckpointed or staged data. A single Integer/Boolean/Float key can qualify; mixed numeric groups still need the final numeric sort. A longer effective key must reduce to one varying Integer/Boolean slot, repetitions, and verified Integer/Boolean/nil constants. Hidden `:with` keys count toward the effective key, and any requested final `Sort` is kept for `:with`. The engine reads the full input for all-constant keys, `min` or `max` over arbitrary payloads, floating distinct sums, values whose origins it cannot verify, callbacks, `collect-set`, rules, and queries combining aggregates and windows. Streaming groups can still accumulate distinct members within one group. Checking eligibility adds startup work to small selective queries. Limits count only groups emitted after `min`/`max` drops; there is no bounded startup guarantee for a long run of dropped groups, and a remaining `Sort` reads all its input. As with ordered counts, a common result-buffer `QRY-012` failure can occur before a later unread source error. Registered aggregate finalizers that can raise aggregate-specific errors still require the engine to read all the input ([#781](https://github.com/project-minigraf/minigraf/issues/781)).
- **Windows.** A plain query can release one partition at a time if its built-in windows share one nonconstant partition key and the engine can verify from the committed source that all rows of each partition are consecutive. Its range must contain no uncheckpointed or staged records. Entity prefixes, numeric or Boolean value prefixes, and uniform Ref/Keyword dictionary prefixes can qualify. Dictionary order can keep a partition together but cannot replace final sorting or establish aggregate group order. The same evaluator handles each window's order, peers, frames, and neighbors. The engine retains one partition plus bounded lookahead and output batches. It drops temporary DICT lookups at internal input and result-conversion boundaries. Memory still depends on the largest partition, and surrounding `Sort` or `Distinct` operators can require more. The engine reads the full input for unpartitioned or incompatible windows, aggregate queries, callbacks, and `collect-set`. A limit can skip later input, but filling an output batch can still encounter an allocation or read error. The optional check for value-partition eligibility adds startup seeks to small selective queries. Window evaluation preserves its chosen input order; use a final `:order-by` for row order across physical plans ([#641](https://github.com/project-minigraf/minigraf/issues/641)).
- **Batches.** Operators pass columnar batches of up to 1,024 rows of entity and ident ids; ids become values only for the rows a query returns.
- **Memory.** Every operator that keeps state counts what it holds on one meter per query: a `HashJoin`'s table, a negation's or a branch's table, `Distinct`'s set, an aggregate's groups (including the exact-sum heap state retained by ordinary sum and avg), a window's rows, the facts the rules derive, and the query's entity and ident ids. Each entry costs an estimate for its value and retained string or set contents (including each set element and its strings), and tables grow with `try_reserve`. Shared payloads are counted for each entry retaining them. Over `OpenOptions::query_memory_limit` (off by default), or when the allocator refuses memory, the query fails with `QRY-012` and frees what it held. Batches passing between operators, parsed query text and resolved expression literals are not counted.
- **Cursors.** A `Cursor` pulls one batch from the operators when it runs out of rows. This bounds the returned batch, not all retained query state: sorts, windows, joins and recursive relations can hold more, as described above. Closing or dropping the cursor stops the work and releases its query state. A read error that happens after some rows of a `next_batch` call were gathered is returned by the next call. `execute` reads every batch at once and returns the same rows.

The engine returns the rows the executor returned, as a bag, except where a v3.0.0 change says otherwise (the CHANGELOG's breaking changes): until the executor's query path was removed, the test suite ran every query on both and compared the answers, and the answers of the suites that relied on that comparison are recorded in the repository (`tests/answers/`).
<!-- @end -->

### Rule Registration

`register_rule` calls `stratify()` after adding each rule. If the new rule creates a negative cycle in the dependency graph, `stratify()` returns `Err` and the rule is not registered. Non-recursive negation is always safe.

---

## File Locking

A `.graph` file is guarded by a kernel file lock taken on the file itself
(`std::fs::File::try_lock`: `flock` on Unix, `LockFileEx` on Windows). The lock
is released by the kernel whenever the holding process exits, however it exits,
so a crashed holder never leaves the database unopenable. Because `flock` and
OFD locks attach to the open file description rather than the process, a second
open within one process is refused too.

There is no lock file. A `.graph.lock` sidecar left behind by versions before
2.0 is ignored and never deleted, since a still-running old process may depend
on it. Running mixed versions against one file is not supported.

On a filesystem that cannot lock at all, `open()` fails rather than proceeding
unprotected. `OpenOptions::allow_unlocked(true)` overrides this, and accepts the
corruption risk that comes with it.

On Windows these locks are mandatory rather than advisory, and they exclude
every handle but the one holding them — including another handle in the same
process. While a database is open you cannot read its `.graph` file through a
second handle, your own included; the attempt fails with os error 33, "another
process has locked a portion of the file", even when that process is you.
Close the database first. On Unix the lock is advisory and such a read
succeeds.

A cross-process `WouldBlock` is retried with bounded backoff (10 attempts,
5ms doubling, capped at 50ms, ~375ms total) before being reported as a real
conflict, to ride out the transient window where a forked-but-not-yet-exec'd
subprocess holds a duplicate of someone else's lock — the same class of
problem SQLite's `busy_timeout` solves. A same-process conflict is not
retried; it fails immediately, since waiting could never help.

<!-- @since v3.0.0-alpha -->
**Read-only opens.** `OpenOptions::read_only(true)` takes the lock in shared mode instead. Any number of read-only handles, in this process or others, can hold the file at once; they exclude a read-write open and it excludes them (`STG-025` / `STG-026`). Nothing done through a read-only handle writes to the `.graph` file or its WAL: a WAL left by an earlier session is applied in memory only, a v7 file is read into memory instead of migrated, writes fail with `API-014`, and a missing file is `STG-042`.

<!-- @end -->
**One handle per file, per process.** A second `open` on a file this process
already has open is refused, naming the same-process case. This matters because
each `FileBackend` caches its own `header.page_count`, allocates new pages from
that count, and bounds-checks `read_page` against it — two handles on one file
give two page tables that diverge, which surfaces as
`Page N out of bounds (total pages: M)` and, past that, structural corruption.
`Minigraf` is cheap to clone and all clones share one database, so cloning the
existing handle is always the right move (#304).

---

## Thread Safety

<!-- @since v2.0.11 -->
Calling `checkpoint`, `prepare` or `PreparedQuery::execute` on a thread holding a
`WriteTransaction` returns `INT-001`; commit or roll back the transaction first.
The transaction stays usable after the refused call
([#734](https://github.com/project-minigraf/minigraf/issues/734)).
<!-- @end -->
<!-- @since v3.0.0-alpha -->
`Minigraf::begin_write_owned` / `begin_write_owned_with(TxOptions)` return an
`OwnedWriteTransaction`: `Send + 'static`, it keeps the database open and may
begin on one thread and run, commit, roll back or be dropped on another; every
native language binding's transaction is one
([#824](https://github.com/project-minigraf/minigraf/issues/824)). The write
lock is a mutex over the write context plus a flag and condition variable: while
an owned transaction holds it, every other writer (writes, checkpoints,
`verify`, `rebuild_indexes`, begins) waits. Queries do not take it. The calls a
`WriteTransaction` refuses on its thread are `INT-001` on the owned
transaction's begin thread (recorded per database) and on the thread running
one of its statements, so a user function that calls back gets `INT-001`.
<!-- @end -->
<!-- @since v3.0.0 -->
A cursor looks up its version on demand from its pinned committed
generation and the pending prefix it captured. The allocation counter can
advance before publication, and a checkpoint can save a counter above the
last recorded transaction. With no pending facts the lookup checks the
saved number in the dictionary. On a gap it looks back from that number in
doubling steps, so its cost follows the gap, and reads of one checkpoint
share the result. A checkpoint or index rebuild creates no new fact version.

In the native bindings, the call that reports the end of the rows also looks
the version up, keeps it and releases the cursor's snapshot. `BrowserCursor`
keeps its snapshot until `close()`.
<!-- @end -->

- Concurrent reads via `Arc<RwLock<FactStorage>>`
- Exclusive write via `Mutex<WriteTransaction>`
- One live handle per file per process, enforced by the kernel file lock (see File Locking above)
- Rule registry is independently `Arc<RwLock<RuleRegistry>>`
<!-- @until v3.0.0-alpha -->
- Function registry (`FunctionRegistry`) is `Arc<RwLock<FunctionRegistry>>` — shared between all query executions; built-in aggregates registered at startup; user-defined aggregates and predicates registered via `register_aggregate` / `register_predicate` (Phase 7.7b)
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
- Function registry: `Functions`, a `RwLock<Arc<FunctionRegistry>>` shared by every handle of a database. A query takes a snapshot (an `Arc` clone) when it opens and reads every function from it, so it holds no lock while a user function runs and user functions may call back into the database. Registration (`register_*`, `try_register_*`) copies the registry, inserts the function and swaps the copy in (#180)
<!-- @end -->
- Page cache uses read-lock on hits, write-lock only on misses — minimises contention for read-heavy workloads
- `BrowserDb` (`wasm32-unknown-unknown`) runs single-threaded — all `Arc`/`RwLock`/`Mutex` calls compile as single-threaded stubs under the `browser` feature; no WASM thread support
<!-- @range v2.0.6..v3.0.0-alpha -->
- A query on another thread sees each committed transaction whole, and all its patterns read the same state of the database: a commit adds its facts under one lock, a query does all its lookups under one lock (#554, #555). A checkpoint holds the store's write lock from its first page write until its new state is published, so queries wait for it rather than read it half-written (#558).
<!-- @end -->
<!-- @since v3.0.0-alpha -->
- `Cursor` (from `query()`) and `FactLog` (from `fact_log()`) are owned and `Send`: they borrow nothing from the handle and can move to another thread. Each reads one snapshot of the database: the committed generation, pinned, and the uncheckpointed facts at open. Checkpoints keep running while one is open, but the pages they free from a pinned generation stay off the reuse list until the last cursor or log on it is dropped, so the file grows meanwhile. Pins live only in memory: after a crash or reopen those pages are free at once.
<!-- @end -->
- `PreparedQuery` holds `Arc` clones of `FactStorage`, `RuleRegistry`, and `FunctionRegistry` — each `execute()` call re-reads live store state (new facts visible) while the query plan is reused
