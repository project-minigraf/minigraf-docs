---
title: Comparison
nav: Comparison
section: Reference
order: 50
---
## Feature matrix

For parameter APIs, see [XTDB](https://docs.xtdb.com/xtql/tutorials/introducing-xtql.html#parameters-in-sql) and [Cozo](https://github.com/cozodb/cozo/blob/481af058abac9444ea8c9c52c78f096ed4b5bfc4/cozo-core/src/lib.rs#L200-L217). Neo4j documents [an embedded JVM deployment](https://neo4j.com/docs/java-reference/current/java-embedded/setup/). The on-disk database row describes the main database, not every file a running process may use: [Minigraf](architecture#wal-write-ahead-log) and [SQLite](https://www.sqlite.org/wal.html#the_wal_file) can use WAL sidecars.

<!-- @until v3.0.0-alpha -->
| Feature | Minigraf | XTDB | Cozo | Neo4j | SQLite |
|---|---|---|---|---|---|
| **Query language** | Datalog | SQL and XTQL (2.x); Datalog (1.x) | Datalog | Cypher | SQL |
| **On-disk database** | `.graph` file | Storage and transaction log depend on deployment | SQLite file or RocksDB directory, depending on backend | Database directory | SQLite file |
| **Bi-temporal** | ✅ Yes | ✅ Yes | ⚠️ Time travel | ❌ No | ❌ No |
| **In-process option** | Yes | [JVM node](https://docs.xtdb.com/drivers/clojure.html) | Yes | Embedded in the JVM | Yes |
| **Relationships in queries** | Reference facts and recursive Datalog rules | Table joins (2.x); Datalog joins (1.x) | Relations and recursive Datalog rules | Nodes and relationships in Cypher | Joins and recursive CTEs |
| **Window Functions** | ✅ Yes | ✅ Yes | ✅ Yes | ⚠️ Limited | ✅ Yes |
| **User-Defined Functions** | ✅ UDF aggregates + predicates (v0.17.0) | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Query parameters** | `$slot` bindings for temporal values (v0.18.0) | Bind parameters in 2.x | Named script parameters | Cypher parameters | SQL bind parameters |
| **Rust** | ✅ Yes | ❌ Clojure | ✅ Yes | ❌ Java | ❌ C |
| **WebAssembly support** | ✅ Yes (browser, WASI) | ❌ No | ⚠️ Limited | ❌ No | ✅ Yes |
| **Platform support** | Tier 1: Rust, Python. Tier 2 (experimental): WASM, WASI, Android, iOS, Node.js, Java, C | JVM only | Native, WASM (limited) | JVM only | Native, WASM |
| **Maturity** | Young (v1.0 in 2026). Known data-integrity issues on v2.x, fixed in v3.0.0-alpha | Mature | Pre-1.0 | Mature | Decades of production use |

Minigraf's bindings are split into [support tiers](https://github.com/project-minigraf/minigraf/blob/main/PHILOSOPHY.md#support-tiers). Before adopting v2.x, read the [known issues in the current release](https://github.com/project-minigraf/minigraf/issues/421).
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
| Feature | Minigraf | XTDB | Cozo | Neo4j | SQLite |
|---|---|---|---|---|---|
| **Query language** | Datalog | SQL and XTQL (2.x); Datalog (1.x) | Datalog | Cypher | SQL |
| **On-disk database** | `.graph` file | Storage and transaction log depend on deployment | SQLite file or RocksDB directory, depending on backend | Database directory | SQLite file |
| **Bi-temporal** | ✅ Yes | ✅ Yes | ⚠️ Time travel | ❌ No | ❌ No |
| **In-process option** | Yes | [JVM node](https://docs.xtdb.com/drivers/clojure.html) | Yes | Embedded in the JVM | Yes |
| **Relationships in queries** | Reference facts and recursive Datalog rules | Table joins (2.x); Datalog joins (1.x) | Relations and recursive Datalog rules | Nodes and relationships in Cypher | Joins and recursive CTEs |
| **Window Functions** | ✅ Yes; `lag`/`lead` (v3.0.0-alpha) | ✅ Yes | ✅ Yes | ⚠️ Limited | ✅ Yes |
| **User-Defined Functions** | ✅ UDF aggregates + predicates (v0.17.0) | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Query parameters** | `$slot` bindings for temporal values (v0.18.0) | Bind parameters in 2.x | Named script parameters | Cypher parameters | SQL bind parameters |
| **Set values** | ✅ `#{...}` values, membership predicates, `collect-set` (v3.0.0-alpha) | ✅ Yes | ⚠️ Lists | ⚠️ Lists | ❌ No |
| **Ordered, bounded results** | ✅ `:order-by`, `:limit`, `:offset`, top-k (v3.0.0-alpha) | ✅ Yes | ✅ Yes | ✅ Yes | ✅ Yes |
| **Rust** | ✅ Yes | ❌ Clojure | ✅ Yes | ❌ Java | ❌ C |
| **WebAssembly support** | ✅ Yes (IndexedDB; OPFS in dedicated workers; WASI) | ❌ No | ⚠️ Limited | ❌ No | ✅ Yes |
| **Platform support** | Tier 1: Rust, Python, browser WASM (OPFS backend starts at Tier 2). Tier 2 (experimental): WASI, Android, iOS, Node.js, Java, C | JVM only | Native, WASM (limited) | JVM only | Native, WASM |
| **Maturity** | Young (v1.0 in 2026); v3.0.0-alpha brings file format v8 and data-integrity fixes | Mature | Pre-1.0 | Mature | Decades of production use |

Minigraf's bindings are split into [support tiers](https://github.com/project-minigraf/minigraf/blob/main/PHILOSOPHY.md#support-tiers).

<!-- @end -->
<!-- @since v3.0.0-alpha -->
Rust, Python, JVM/Android, Swift, Node.js, C and browser write transactions support
[bounded incoming-reference discovery](cookbook-application-workflows#bounded-incoming-reference-discovery)
before staging deletes. The lookup returns either all live scalar Ref links or
exhaustion without partial links; retry or abandon on exhaustion. It ignores
valid time and does not provide cascading deletes or referential integrity.
The WASI REPL is auto-commit only and has no lookup; use Rust compiled for WASI
or a transaction-capable binding.
<!-- @end -->

<!-- @since v3.0.0 -->
Direct and prepared query cursors and explicit write transactions expose
[read and commit versions](datalog-reference#comparing-reads-and-commits) in Rust,
[every binding with transactions and the browser](datalog-reference#read-and-commit-versions-in-the-bindings).
The WASI npm package does not.
<!-- @end -->

<!-- @since v3.0.0-alpha -->
Minigraf window aggregates also support bounded `:rows N preceding` frames, including registered aggregate functions. Built-in framed aggregates use linear evaluation after sorting; registered aggregates replay each bounded frame unless it covers the whole prefix.
<!-- @end -->

---

## XTDB (formerly Crux)

Minigraf runs in the application. A native file-backed database stores the graph in a `.graph` file. XTDB runs on the JVM and tracks valid time and system time (called transaction time in XTDB 1.x). XTDB 1.x used Datalog and inspired Minigraf's temporal model; [XTDB 2.x uses SQL and XTQL](https://docs.xtdb.com/concepts/key-concepts.html).

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## Cozo

Minigraf tracks transaction time and valid time separately. [Cozo's time travel](https://docs.cozodb.org/en/latest/timetravel.html) uses a `Validity` key with a timestamp and an assertion or retraction flag. Cozo offers [vector search](https://docs.cozodb.org/en/latest/vector.html) and, when built with the graph algorithms feature, [graph algorithms](https://docs.cozodb.org/en/latest/algorithms.html). Its [storage backends](https://docs.cozodb.org/en/latest/stored.html) include SQLite and RocksDB, so the on-disk layout depends on the backend.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## Datomic

Minigraf borrows Datomic's EAV model, covering indexes and temporal query semantics. A native file-backed Minigraf database stores its data in a `.graph` file. In [a persistent Datomic Pro deployment](https://docs.datomic.com/operation/deployment.html), the Peer library can run in the application, but the deployment also uses a transactor and a storage service.

Minigraf returns repeated projected rows by default; Datomic's `:find` has set
semantics. See [repeated result rows](datalog-reference#repeated-result-rows).

<!-- @since v3.0.0-alpha -->
Minigraf's optional [`:distinct`](datalog-reference#distinct-result-rows) removes
repeated final tuples while preserving the bag default.
<!-- @end -->

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## GraphLite

[GraphLite](https://github.com/GraphLite-AI/GraphLite#features) is an embedded Rust database that uses GQL for graph pattern matching. Minigraf uses Datalog with recursive rules and tracks both valid and transaction time.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## petgraph

Use [petgraph](https://docs.rs/petgraph/latest/petgraph/algo/index.html) for algorithms such as Dijkstra or topological sorting on an in-memory graph. Use Minigraf to store a graph and query its history. An application can load a subgraph into petgraph, run an algorithm, and write the results back to Minigraf.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## IndraDB

[IndraDB](https://github.com/indradb/indradb) stores vertices and edges with properties and offers in-memory and RocksDB backends. Minigraf represents data as entity, attribute and value facts and queries their valid and transaction times in Datalog.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## SurrealDB

SurrealDB supports graph, document and relational queries in SurrealQL. It can run as a server or [inside a Rust application](https://surrealdb.com/docs/reference/rust). With versioned SurrealKV, [`SELECT … VERSION`](https://surrealdb.com/docs/reference/query-language/statements/select#the-version-clause) can retrieve a record at an earlier write time. Minigraf tracks that recording time separately from the time the fact is valid, and runs in the application.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## InfluxDB / Prometheus / TimescaleDB (time-series databases)

These are frequently confused with temporal databases. They are different categories.

| | **Temporal database** (Minigraf) | **Time-series database** (InfluxDB, Prometheus, TimescaleDB) |
|---|---|---|
| **Primary question** | "What was the state of entity X at time T?" | "What was the reading of metric M during window [T1, T2]?" |
| **Data unit** | Version-controlled entity history (like Git commits) | High-frequency measurement or event stream |
| **Time model** | Valid time and transaction time on facts | Timestamps on measurements; update rules vary by database |
| **Query style** | Datalog time-travel across linked entity histories | Aggregation, downsampling, windowed statistics |
| **Common uses** | Point-in-time queries over linked facts, including earlier recorded versions | Metric rollups, dashboards and alerts |
| **Not suited for** | High-frequency sensor/metric ingestion | Entity history, time travel, graph traversal |

Use Minigraf when you need to ask *"what did my data look like at a point in the past?"* across linked entities — agent beliefs, audit records, knowledge graphs, correction histories. Use InfluxDB or Prometheus when you need to ingest thousands of IoT readings per second and visualise trends or set alerts.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## DuckDB

DuckDB runs analytical SQL over columnar data. Its [DuckPGQ community extension](https://duckdb.org/community_extensions/extensions/duckpgq) adds graph queries over relational data. Minigraf uses Datalog to follow references and query their history. For reporting, export the results of a Minigraf snapshot query into DuckDB and aggregate them there.

**Try it:** [See bi-temporal Datalog in your browser — no install needed →](https://minigraf-playground.vercel.app/)

---

## Summary

Minigraf runs in-process and queries valid and transaction time in Datalog. Its native file-backed database uses a `.graph` file. Its temporal model draws on XTDB; its deployment resembles SQLite's.
