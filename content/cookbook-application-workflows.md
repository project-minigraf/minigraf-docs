---
title: Application Workflow Patterns
nav: App workflows
section: Cookbook
order: 4
---
End-to-end recipes for common Minigraf deployment scenarios. Rust API snippets appear
where the native API is required; all other recipes use the Datalog REPL syntax.

← [Bitemporal Modeling](cookbook-bitemporal-modeling) | [Home →](home)

---

## Agent memory

---

### Recipe 1 — Store, update, and retract beliefs

**Problem:** Implement an agent belief lifecycle — assert, correct, and retract beliefs while preserving the full decision audit trail.

```datalog
;; Agent records a belief
(transact [[:agent-session-1 :belief/sky-color "blue"]])  ;; tx 1

;; Belief is corrected
(retract [[:agent-session-1 :belief/sky-color "blue"]])
(transact [[:agent-session-1 :belief/sky-color "red"]])   ;; tx 3

;; Current belief
(query [:find ?color
        :where [:agent-session-1 :belief/sky-color ?color]])
;; => "red"

;; What did the agent believe before the correction?
(query [:find ?color
        :as-of 1
        :valid-at :any-valid-time
        :where [:agent-session-1 :belief/sky-color ?color]])
;; => "blue"
```

**Notes:**
- Assert multiple beliefs in a single transaction: `[[:agent :belief/A "x"] [:agent :belief/B "y"]]` — all receive the same tx-count
- Store the tx-count alongside decisions: `(transact [[:decision-42 :decision/belief-tx 1]])` — use it later as the `:as-of` handle for audits
- One `.graph` file per agent instance; each agent's memory is private (see Recipe 9)

**Visualize:** [Open this recipe in the time travel visualizer →](https://project-minigraf.github.io/minigraf-visualizer/#data=KHRyYW5zYWN0IFtbOmFnZW50LXNlc3Npb24tMSA6YmVsaWVmL3NreS1jb2xvciAiYmx1ZSJdXSkKKHJldHJhY3QgW1s6YWdlbnQtc2Vzc2lvbi0xIDpiZWxpZWYvc2t5LWNvbG9yICJibHVlIl1dKQoodHJhbnNhY3QgW1s6YWdlbnQtc2Vzc2lvbi0xIDpiZWxpZWYvc2t5LWNvbG9yICJyZWQiXV0p&title=Store%2C+update%2C+and+retract+beliefs&vt=any&e=:agent-session-1&view=map)

---

### Recipe 2 — Audit a past decision

**Problem:** Reconstruct exactly what an agent knew at the moment it made a specific decision.

```datalog
;; Store the tx-count when a decision was made
(transact [[:decision-42 :decision/made-at-tx 7]
           [:decision-42 :decision/choice     :route-A]])

;; Retrieve the tx-count for decision-42
(query [:find ?tx
        :where [:decision-42 :decision/made-at-tx ?tx]])
;; => 7

;; Reconstruct the agent's belief state at tx 7
(query [:find ?belief
        :as-of 7
        :valid-at :any-valid-time
        :where [:agent :belief/value ?belief]])
```

**Notes:**
- `:as-of 7` freezes the database to what was known after tx 7 — this is the agent's exact knowledge state at decision time
- Combine with `:valid-at` to also restrict which real-world facts were considered valid at that moment
- The tx-count stored in `:decision/made-at-tx` is the durable link between a decision record and its knowledge context

**Visualize:** [See a similar audit in the time travel visualizer: what an agent believed when it made a recommendation →](https://project-minigraf.github.io/minigraf-visualizer/#sample=agent-memory&tx=3&vt=any&e=:user-ana)

---

### Recipe 3 — High-frequency belief queries with prepared statements

**Problem:** Run the same query thousands of times per session with different entity IDs and transaction snapshots, without parsing it again each time.

```rust
use minigraf::{OpenOptions, BindValue};

let db = OpenOptions::new().path("agent.graph").open()?;

// Prepare once at session startup — parse and plan happen here
let pq = db.prepare(
    "(query [:find ?belief
             :as-of $tx
             :where [$entity :belief/value ?belief]])"
)?;

// Execute thousands of times — query plan is reused, only bind values differ
for (entity_id, tx) in agent_queries {
    let results = pq.execute(&[
        ("tx",     BindValue::TxCount(tx)),
        ("entity", BindValue::Entity(entity_id)),
    ])?;
    // process results...
}
```

**Notes:**
- `$tx` and `$entity` are named bind slots; `prepare()` parses and plans once; `execute()` substitutes values and runs
- `BindValue::TxCount(u64)` for `:as-of`-style tx bindings; `BindValue::Entity(uuid::Uuid)` for entity IDs; `BindValue::Val(Value::String(..))` for string values
- `PreparedQuery` is `Send + Sync`; safe to share across threads — each `execute()` call is independent

---

### Recipe 4 — GraphRAG pattern (architecture)

**Problem:** Combine a vector store for fuzzy retrieval with Minigraf for structured graph and bitemporal navigation.

The two layers serve complementary roles:

| Layer | Tool | Job |
|---|---|---|
| Fuzzy retrieval | Vector store (Chroma, Qdrant, Pinecone…) | Find entities similar to the query embedding |
| Graph + temporal backbone | Minigraf | Follow relationships, audit facts, rewind to past states |

**Pattern:**
1. Store the Minigraf entity UUID alongside its embedding in the vector store
2. On a query, retrieve top-k matching entity UUIDs from the vector store
3. Use those UUIDs as entry points into Minigraf for graph traversal and temporal queries

```datalog
;; Entry-point UUID retrieved from vector store
;; Follow relationships and fetch bitemporal metadata from Minigraf
(query [:find ?title ?approver ?approved-at
        :where [#uuid "550e8400-e29b-41d4-a716-446655440000" :doc/title      ?title]
               [#uuid "550e8400-e29b-41d4-a716-446655440000" :doc/approved-by ?approver-id]
               [?approver-id :person/name ?approver]
               [#uuid "550e8400-e29b-41d4-a716-446655440000" :doc/approved-at ?approved-at]])
```

**Notes:**
- Minigraf has no vector search — the vector store does fuzzy retrieval; Minigraf handles graph traversal and temporal queries
- Entity UUIDs are stable across time; they are the durable link between the two systems
- The vector store answers "which entities are relevant?"; Minigraf answers "what are their relationships and history?"

---

## Offline-first

---

### Recipe 5 — Record facts offline, correct on sync

**Problem:** Record a fact on a device offline, then retroactively correct it after the user reviews the data on sync.

```datalog
;; Device records a health measurement on 2025-06-01 (recorded offline)
(transact {:valid-from "2025-06-01"}
          [[:user :health/weight-kg 82.5]])  ;; tx 1

;; After sync, user notices a mis-entry and corrects it
(retract [[:user :health/weight-kg 82.5]])
(transact {:valid-from "2025-06-01"}
          [[:user :health/weight-kg 80.5]])  ;; tx 3 — corrected, same valid-from

;; Current value: corrected
(query [:find ?w :where [:user :health/weight-kg ?w]])
;; => 80.5

;; What was originally recorded (before correction)?
(query [:find ?w
        :as-of 1
        :valid-at :any-valid-time
        :where [:user :health/weight-kg ?w]])
;; => 82.5
```

**Notes:**
- The original measurement is preserved in tx history — the correction is auditable
- `valid-from "2025-06-01"` reflects when the measurement was *taken*, not when the device synced — this is valid-time modeling
- This pattern works identically whether the device was online or offline when recording; Minigraf does not distinguish

**Visualize:** [Open this recipe in the time travel visualizer →](https://project-minigraf.github.io/minigraf-visualizer/#data=KHRyYW5zYWN0IHs6dmFsaWQtZnJvbSAiMjAyNS0wNi0wMSJ9CiAgICAgICAgICBbWzp1c2VyIDpoZWFsdGgvd2VpZ2h0LWtnIDgyLjVdXSkKKHJldHJhY3QgW1s6dXNlciA6aGVhbHRoL3dlaWdodC1rZyA4Mi41XV0pCih0cmFuc2FjdCB7OnZhbGlkLWZyb20gIjIwMjUtMDYtMDEifQogICAgICAgICAgW1s6dXNlciA6aGVhbHRoL3dlaWdodC1rZyA4MC41XV0p&title=Record+facts+offline%2C+correct+on+sync&vt=any&e=:user&view=map)

---

### Recipe 6 — Detect what changed since last sync

**Problem:** Find all facts added after a known sync checkpoint so they can be pushed to a central store.

```datalog
;; Store the tx-count of the last successful sync
(transact [[:app/state :sync/last-tx-count 12]])

;; Retrieve it before each sync
(query [:find ?last-tx
        :where [:app/state :sync/last-tx-count ?last-tx]])
;; => 12

;; Find all weight facts recorded since tx 12
(query [:find ?value ?tx
        :valid-at :any-valid-time
        :where [:user :health/weight-kg ?value]
               [:user :db/tx-count      ?tx]
               [(> ?tx 12)]])
```

**Notes:**
- Store the last-sync tx-count as a fact; update it after each successful sync with `retract` + `transact`
- Replace the hard-coded `12` with the retrieved `?last-tx` value (or use a prepared query with a bind slot — see Recipe 3)
- To detect changes across multiple attributes, enumerate them with `or`: `(or [?e :health/weight-kg ?v] [?e :health/steps ?v])`

---

## Task and dependency graphs

---

### Recipe 7 — Model a task DAG

**Problem:** Model a project task graph and find all tasks that are transitively blocked by a given task.

```datalog
;; Task graph: tasks and their blocking relationships
(transact [[:task-a :task/name "Design API"]
           [:task-b :task/name "Implement endpoint"]
           [:task-c :task/name "Write tests"]
           [:task-d :task/name "Deploy"]
           [:task-a :task/blocks :task-b]
           [:task-b :task/blocks :task-c]])
(transact [[:task-b :task/blocks :task-d]])  ; a second :task/blocks of :task-b in its own transact (v2.x, #371)

;; Recursive rule: all tasks transitively blocked by a given task
(rule [(blocked-by ?blocker ?blocked)
       [?blocker :task/blocks ?blocked]])
(rule [(blocked-by ?blocker ?blocked)
       [?blocker :task/blocks ?mid]
       (blocked-by ?mid ?blocked)])

;; What does completing :task-a unblock (transitively)?
(query [:find ?name
        :where (blocked-by :task-a ?t)
               [?t :task/name ?name]])
;; => "Implement endpoint", "Write tests", "Deploy"
```

**Notes:**
- Model blocking as `:task/blocks` (A blocks B = B cannot start until A completes)
- The recursive rule finds all transitive dependents; Minigraf detects fixed points and terminates safely on cycles
- Add a `:task/status` attribute and filter with `(not [?t :task/status :complete])` to find only currently-blocked tasks

**Visualize:** [Open this recipe in the time travel visualizer →](https://project-minigraf.github.io/minigraf-visualizer/#data=KHRyYW5zYWN0IFtbOnRhc2stYSA6dGFzay9uYW1lICJEZXNpZ24gQVBJIl0KICAgICAgICAgICBbOnRhc2stYiA6dGFzay9uYW1lICJJbXBsZW1lbnQgZW5kcG9pbnQiXQogICAgICAgICAgIFs6dGFzay1jIDp0YXNrL25hbWUgIldyaXRlIHRlc3RzIl0KICAgICAgICAgICBbOnRhc2stZCA6dGFzay9uYW1lICJEZXBsb3kiXQogICAgICAgICAgIFs6dGFzay1hIDp0YXNrL2Jsb2NrcyA6dGFzay1iXQogICAgICAgICAgIFs6dGFzay1iIDp0YXNrL2Jsb2NrcyA6dGFzay1jXQogICAgICAgICAgIFs6dGFzay1iIDp0YXNrL2Jsb2NrcyA6dGFzay1kXV0pCihydWxlIFsoYmxvY2tlZC1ieSA_YmxvY2tlciA_YmxvY2tlZCkKICAgICAgIFs_YmxvY2tlciA6dGFzay9ibG9ja3MgP2Jsb2NrZWRdXSkKKHJ1bGUgWyhibG9ja2VkLWJ5ID9ibG9ja2VyID9ibG9ja2VkKQogICAgICAgWz9ibG9ja2VyIDp0YXNrL2Jsb2NrcyA_bWlkXQogICAgICAgKGJsb2NrZWQtYnkgP21pZCA_YmxvY2tlZCldKQ&title=Task+DAG&vt=any)

---

### Recipe 8 — Query task DAG at a historical tx snapshot

**Problem:** Reconstruct which tasks were unblocked at a specific point in the project's history.

```datalog
;; At tx 5, :task-a was marked complete
;; What tasks became unblocked at that point that are not yet done?
(query [:find ?name
        :as-of 5
        :where [:task-a :task/status :complete]
               (blocked-by :task-a ?t)
               (not [?t :task/status :complete])
               [?t :task/name ?name]])
```

**Notes:**
- The `blocked-by` rule must be defined in the current REPL session before running this query — see Recipe 7 for the two-clause rule definition
- `:as-of 5` ensures the query sees the database state after tx 5, including the `:complete` status update
- The `blocked-by` rule is evaluated within the `:as-of 5` snapshot — only edges that existed at tx 5 are traversed
- Use this for retrospective sprint planning: "why was :task-d still blocked at the end of sprint 3?"

---

## Multi-tenant and fleet patterns

---

### Recipe 9 — One `.graph` file per agent or user (architecture)

**Problem:** Scale an agent fleet or multi-user application without a shared database.

**Pattern:** Each agent instance or user session maintains its own `.graph` file. There is no shared database.

```
agent-instance-1/  →  session-abc.graph
agent-instance-2/  →  session-def.graph
agent-instance-3/  →  session-ghi.graph
```

**When this is the right model:**
- Each agent handles one session, task, or conversation
- Memory is private and does not need to be shared across instances
- The `.graph` file travels with the agent (container volume, device storage, cloud object store)

```rust
use minigraf::OpenOptions;

// Each session gets its own file — no coordination needed
std::fs::create_dir_all("sessions")?;
let db = OpenOptions::new().path(format!("sessions/{session_id}.graph")).open()?;
```

**When to use a different approach:**
- Multiple agents need shared state → use a distributed database for that layer; Minigraf remains the per-agent L1 reasoning cache
- See the [Worker-local reasoning (L1 cache) pattern](use-cases#ai-agents) in Use-Cases for the fleet architecture

**Notes:**
- Each `.graph` file is completely self-contained; no server, no coordination, no network calls
- `OpenOptions::new().path(path).open()` creates the file if it doesn't exist, opens it otherwise
- `MiniGrafDb` is `Arc<Mutex<…>>` internally — the handle is `Send + Sync` but concurrent calls are serialized

<!-- @since v3.0.0-alpha -->
## Bounded incoming-reference discovery

Before a cascading delete, use `incoming_refs` inside the write transaction to
discover references to the target UUID across all attributes. This API is available
on Rust's `WriteTransaction` and `OwnedWriteTransaction` (native and WASI), and
on write transactions in Python, JVM/Android, Swift, Node.js, C and the browser.
In the browser, call `incomingRefs` on `BrowserWriteTransaction`, returned by
`BrowserDb.beginWrite()`; the database itself has no lookup method.

**Require a complete result before deleting, and run discovery before staging the
deletes.** Discovery stages nothing. Exhaustion does not undo writes you already
staged: retry with larger budgets or abandon the delete. Apply any deletes in the
same transaction after complete discovery; the lookup itself does not perform a
cascade or enforce referential integrity.

### What counts as a live link

A live link is a unique `(source, attribute)` pair whose stored triple
`(source, attribute, Value::Ref(target))` has an assertion as its newest version
in the current write view. Staged facts override pending (uncheckpointed) facts,
which override durable facts; a large transaction reads its working trees.
Earlier completed statements are visible, the last statement writing a triple
wins, and a retraction wins a tie within one transaction version. Rejected
statements contribute nothing. Self-references count, and two attributes on one
source are two links. Result order is unspecified.

Only a scalar, top-level `Value::Ref` counts. A Keyword alias of the target, a
String containing its UUID, a Ref inside a set, and a rule-derived fact do not.
**Valid time is ignored:** future-dated and expired assertions are included;
retractions hide older assertions regardless of their windows. This differs
from a default query, which filters by the current valid time. A query with a
row limit is not a substitute for this bounded, exact-typed lookup.

A target needs no facts of its own: references to it still count. An unknown
target returns a complete empty list without allocating a dictionary id, even
with both budgets zero. A target with only retracted history can still exhaust
the records budget at zero. A staged retraction hides a committed assertion of
the same triple.

### Budgets and outcomes

`IncomingRefLimits::new(max_links, max_records)` takes two `usize` budgets:

- `max_links` caps distinct live pairs in a complete result. Exceeding it returns
  `IncomingRefs::Exhausted` with `IncomingRefBudget::Links` and no link list.
- `max_records` caps stored fact versions inspected in total across all layers,
  including retractions, superseded versions and any lookahead used to resolve
  versions or detect overflow. If completeness cannot be established within this
  budget, the outcome is `Exhausted` with `IncomingRefBudget::Records`, also with
  no link list.

Both outcomes report `records_examined`, which never exceeds `max_records`.
Tree navigation, dictionary lookups and the check for the end of the target's
range are not examined records. Counts can differ between pending, checkpointed
and working-tree representations of the same links; browser flushes can also
change the count without changing the link set. See the
[lookup's storage access](architecture#incoming-reference-access).

Zero is a real limit, not unlimited: `max_links = 0` can complete only with no
live links; `max_records = 0` can complete empty only if no record needs inspection.
Exactly reaching a budget can still produce `Complete`. Limits do not reserve
memory up front. Links exhaustion requires establishing more than `max_links`
live pairs; the implementation resolves the target's history before checking
that cap, so records exhaustion can occur first, even with few live links.

### Rust usage

This borrowed-transaction example discovers references without applying deletes:

```rust
use minigraf::{EntityId, IncomingRefLimits, IncomingRefs, Minigraf};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db = Minigraf::in_memory()?;
    let target: EntityId = "550e8400-e29b-41d4-a716-446655440000".parse()?;
    let mut tx = db.begin_write()?; // WriteTransaction<'_>
    tx.execute(r#"(transact [[:source :item/parent
        #uuid "550e8400-e29b-41d4-a716-446655440000"]])"#)?;

    match tx.incoming_refs(target, IncomingRefLimits::new(100, 10_000))? {
        IncomingRefs::Complete { links, records_examined } => {
            println!("{} links; {records_examined} records examined", links.len());
            for link in &links {
                println!("{} {}", link.source, link.attribute);
            }
            // Only here may the application stage its planned deletes in tx.
        }
        IncomingRefs::Exhausted { budget, records_examined } => {
            eprintln!("{budget:?} exhausted after {records_examined} records");
            // Retry with larger limits or abandon the delete. No partial list.
        }
        _ => {} // IncomingRefs is non-exhaustive; do not delete on an unknown outcome.
    }
    tx.rollback(); // This example only discovers links.
    Ok(())
}
```

For an owned transaction, use `begin_write_owned()` on the same `db`; the method,
limits and outcomes are identical. The transaction can move to another thread.
For example, after the borrowed transaction has ended:

```rust
use minigraf::OwnedWriteTransaction;

let mut tx: OwnedWriteTransaction = db.begin_write_owned()?;
match tx.incoming_refs(target, IncomingRefLimits::new(100, 10_000))? {
    IncomingRefs::Complete { links, records_examined } => {
        println!("{} links; {records_examined} records examined", links.len());
        // Plan and stage any deletes here, using the complete links in this tx.
    }
    IncomingRefs::Exhausted { budget, records_examined } => {
        eprintln!("{budget:?} exhausted after {records_examined} records");
    }
    _ => {} // Do not delete on an unknown outcome.
}
tx.rollback();
```

Rust returns `Result<IncomingRefs, MinigrafError>`: lock, I/O and decode failures
are errors, never complete-empty or exhausted outcomes. The owned form can return
`API-001` for a poisoned write mutex. A previous write failure alone does not
prevent this read, though its own reads may still fail. Both complete and exhausted
lookups leave the transaction usable, stage no facts, write no WAL entry, take no
transaction counter, and cause no promotion or checkpoint.

### JVM usage

With an open `MiniGrafDb db`, Java callers use typed outcomes and links:

```java
import io.github.project_minigraf.minigraf.*;

try (MiniGrafWriteTransaction tx = db.beginWrite()) {
    IncomingRefs result = tx.incomingRefs(
        "550e8400-e29b-41d4-a716-446655440000", 100L, 10_000L);
    if (result instanceof IncomingRefs.Complete) {
        IncomingRefs.Complete complete = (IncomingRefs.Complete) result;
        for (IncomingRef link : complete.getLinks()) {
            String source = link.getSource(); // canonical UUID string
            String attribute = link.getAttribute();
            // Plan deletes using the complete set, then stage them in this tx.
        }
        long examined = complete.getRecordsExamined();
    } else if (result instanceof IncomingRefs.Exhausted) {
        IncomingRefs.Exhausted exhausted = (IncomingRefs.Exhausted) result;
        IncomingRefBudget budget = exhausted.getBudget(); // LINKS or RECORDS
        long examined = exhausted.getRecordsExamined();
        // Retry with larger budgets or abandon the delete; there are no links.
    }
} // Closing without commit rolls back; this example only discovers links.
```

### Kotlin usage (JVM and Android)

Android shares the JVM Kotlin package and this example. With an open
`MiniGrafDb db`, `incomingRefs(target: String, maxLinks: Long, maxRecords: Long)` returns
`IncomingRefs`:

```kotlin
import io.github.project_minigraf.minigraf.IncomingRefs

db.beginWrite().use { tx ->
    when (val result = tx.incomingRefs(
        "550e8400-e29b-41d4-a716-446655440000", 100L, 10_000L
    )) {
        is IncomingRefs.Complete -> {
            println("${result.links.size} links; ${result.recordsExamined} records examined")
            for (link in result.links) println("${link.source} ${link.attribute}")
            // Only here may the application stage its planned deletes in tx.
        }
        is IncomingRefs.Exhausted -> {
            // result.budget is IncomingRefBudget.LINKS or .RECORDS.
            println("${result.budget} exhausted after ${result.recordsExamined} records")
            // Abandon the delete; scope exit without commit rolls back.
        }
    }
} // This example only discovers links; no commit.
```

### Python usage

With an open `MiniGrafDb db`, call
`tx.incoming_refs(target: str, max_links: int, max_records: int) -> IncomingRefs`:

```python
from minigraf import IncomingRefs

with db.begin_write() as tx:
    result = tx.incoming_refs("550e8400-e29b-41d4-a716-446655440000", 100, 10_000)
    if isinstance(result, IncomingRefs.COMPLETE):
        print(len(result.links), "links;", result.records_examined, "records examined")
        for link in result.links:
            print(link.source, link.attribute)
        # Only here may the application stage its planned deletes in tx.
    elif isinstance(result, IncomingRefs.EXHAUSTED):
        # result.budget is IncomingRefBudget.LINKS or .RECORDS.
        print(result.budget, "exhausted after", result.records_examined, "records")
        # Abandon the delete; scope exit without commit rolls back.
# This example only discovers links; no commit.
```

`IncomingRef` and `IncomingRefBudget` are also exported from `minigraf`.
The lookup works outside `with` too; explicitly commit or roll back that
transaction. Python integers outside the signed 64-bit range, including `2**63`,
raise `MiniGrafError` with `API-017` on an open transaction.

### Swift usage

With an open `MiniGrafDb db`, call
`try tx.incomingRefs(target: String, maxLinks: Int64, maxRecords: Int64) -> IncomingRefs`:

```swift
import MinigrafKit

try db.withWriteTransaction { tx in
    switch try tx.incomingRefs(
        target: "550e8400-e29b-41d4-a716-446655440000",
        maxLinks: 100, maxRecords: 10_000
    ) {
    case .complete(let links, let recordsExamined):
        print(links.count, "links;", recordsExamined, "records examined")
        for link in links { print(link.source, link.attribute) }
        // Only here may the application stage its planned deletes in tx.
    case .exhausted(let budget, let recordsExamined):
        // budget is IncomingRefBudget.links or .records.
        print(budget, "exhausted after", recordsExamined, "records")
        // Abandon the delete; returning without commit rolls back.
    }
} // This example only discovers links; no commit.
```

### Node.js usage

With an open `MiniGrafDb db`,
`tx.incomingRefs(target: string, maxLinks: number, maxRecords: number)` returns
the `IncomingRefs` discriminated union synchronously. Branch on `status`; the
result is a plain object, with no JSON decoding:

```js
const tx = db.beginWrite();
try {
    const result = tx.incomingRefs(
        '550e8400-e29b-41d4-a716-446655440000', 100, 10_000);
    if (result.status === 'complete') {
        console.log(result.links.length, 'links;', result.recordsExamined, 'records examined');
        for (const link of result.links) console.log(link.source, link.attribute);
        // Only here may the application stage its planned deletes in tx.
    } else if (result.status === 'exhausted') {
        // result.budget is 'links' or 'records'; there is no links property.
        console.log(result.budget, 'exhausted after', result.recordsExamined, 'records');
        // Abandon the delete; finally rolls back.
    }
} finally {
    tx.rollback(); // This example only discovers links.
}
```

### C usage

`minigraf_tx_incoming_refs(tx, target, max_links, max_records)` takes a
`MiniGrafTx *`, a UUID `const char *` and two `int64_t` budgets. It returns an
owned `MiniGrafIncomingRefs *`, or `NULL` on error. Given an open database:

```c
#include <stdio.h>
#include "minigraf.h"

void inspect_incoming(MiniGrafDb *db) {
    MiniGrafTx *tx = minigraf_begin_write(db, NULL);
    if (tx == NULL) {
        const char *error = minigraf_last_error(db);
        fprintf(stderr, "%s\n", error ? error : "Could not begin transaction");
        return;
    }
    MiniGrafIncomingRefs *result = minigraf_tx_incoming_refs(
        tx, "550e8400-e29b-41d4-a716-446655440000", 100, 10000);
    if (result == NULL) {
        fprintf(stderr, "%s\n", minigraf_tx_last_error(tx));
    } else if (minigraf_incoming_refs_kind(result) == MINIGRAF_INCOMING_REFS_COMPLETE) {
        size_t count = minigraf_incoming_refs_link_count(result);
        printf("%zu links; %zu records examined\n", count,
               minigraf_incoming_refs_records_examined(result));
        for (size_t i = 0; i < count; ++i) {
            printf("%s %s\n", minigraf_incoming_refs_source(result, i),
                   minigraf_incoming_refs_attribute(result, i));
        }
        /* Only here may the application stage its planned deletes in tx. */
    } else if (minigraf_incoming_refs_kind(result) == MINIGRAF_INCOMING_REFS_EXHAUSTED) {
        MiniGrafIncomingRefBudget budget = minigraf_incoming_refs_budget(result);
        fprintf(stderr, "%s exhausted after %zu records\n",
                budget == MINIGRAF_INCOMING_REF_BUDGET_LINKS ? "links" : "records",
                minigraf_incoming_refs_records_examined(result));
        /* Abandon the delete; freeing the open transaction rolls back. */
    }
    minigraf_incoming_refs_free(result); /* Also accepts NULL. */
    minigraf_tx_free(tx); /* This example only discovers links; no commit. */
}
```

Check the outcome before the link count: zero links can mean complete-empty or
exhausted. The result owns its source and attribute strings until
`minigraf_incoming_refs_free`; never pass them to `minigraf_string_free`.
It remains readable after commit, rollback, transaction free or database close.
A `NULL` transaction returns `NULL` without setting an error; a `NULL`, invalid
UTF-8 or non-UUID target on an open transaction reports `API-017`.

### Browser usage

With an open `BrowserDb db` from `@minigraf/browser`,
`tx.incomingRefs(target: string, maxLinks: number, maxRecords: number)` returns
the same `IncomingRefs` discriminated union as Node.js, synchronously. It works
with in-memory, IndexedDB and OPFS databases:

```js
const tx = db.beginWrite();
try {
    const result = tx.incomingRefs(
        '550e8400-e29b-41d4-a716-446655440000', 100, 10_000);
    if (result.status === 'complete') {
        console.log(result.links.length, 'links;', result.recordsExamined, 'records examined');
        for (const link of result.links) console.log(link.source, link.attribute);
        // Only here may the application stage its planned deletes in tx.
        // To save them, await tx.commit().
    } else if (result.status === 'exhausted') {
        // result.budget is 'links' or 'records'; there is no links property.
        console.log(result.budget, 'exhausted after', result.recordsExamined, 'records');
        // Abandon the delete; finally rolls back.
    }
} finally {
    try { tx.rollback(); } finally { tx.free(); }
}
```

This example only discovers links. The lookup starts no flush, and it can read
on a new transaction even after an IndexedDB flush failure has refused further
writes. Browsers have no WAL or large-transaction promotion. To persist changes,
await the `commit()` promise; the transaction is already finished as soon as
`commit()` is called, so a lookup during the in-flight commit reports `API-018`.
Other `BrowserDb` reads and writes during an open transaction still report
`INT-001`. See [browser transaction rules](use-cases#write-transactions-in-every-binding).

### Binding budgets and errors

All targets are UUID strings; returned source UUIDs are canonical lowercase
strings and attributes are strings. Both budgets are mandatory exact caps,
with no default or unlimited sentinel:

| Binding | Budget arguments | Accepted range (inclusive) |
|---|---|---|
| Python | `int` | 0 to `min(2^63-1, usize::MAX)` |
| JVM / Android | `Long` | 0 to `min(2^63-1, usize::MAX)` |
| Swift | `Int64` | 0 to `min(2^63-1, usize::MAX)` |
| C | `int64_t` | 0 to `min(INT64_MAX, SIZE_MAX)` |
| Node.js | finite integer `number` | 0 to `Number.MAX_SAFE_INTEGER`, also fitting native `usize` |
| Browser | finite integer `number` | 0 to `2^32-1` (4,294,967,295) |

For the signed 64-bit APIs, the maximum is `2^63-1` on 64-bit targets and
`2^32-1` on 32-bit targets, including Android's 32-bit ABIs. Node.js likewise
cannot exceed `2^32-1` on a 32-bit target. Node.js and the browser reject
fractions, NaN, infinities, negatives and out-of-range values with `API-017`;
`-0` counts as zero. Complete, exhausted and invalid-argument lookups leave an
open transaction usable, and exhaustion leaves earlier staged writes intact.

Invalid UUIDs, negative budgets and counts that cannot fit the native platform
raise `API-017`. Calling a committed or rolled-back transaction raises `API-018`,
checked before argument validation. Callback reentry raises `INT-001` before
locking or validation. Lock, I/O and decoding failures remain errors rather than
empty results or exhaustion. See the [Error Reference](error-reference).

### WASI

The `@minigraf/wasi` REPL cannot perform incoming-reference discovery: it is
auto-commit and has no transaction handles or transaction commands. Use Rust
compiled for WASI, with `WriteTransaction::incoming_refs` or
`OwnedWriteTransaction::incoming_refs`, or a transaction-capable binding above.
<!-- @end -->

<!-- @since v3.0.0 -->
## Cascade delete with update

Use `update` when the cascade follows known attributes and rules and the database
should derive the whole delta inside one write transaction. Use
[`incoming_refs`](#bounded-incoming-reference-discovery) when discovering Ref links
on **every** attribute: it ignores valid time and returns a bounded complete list
for the application to process. Neither API enforces referential integrity.
Rust, Python, JVM/Android, Swift, Node.js, C and browser write transactions
support this operation; database-level calls and the WASI REPL do not.

The recursive `reach` rule below selects the root message and message descendants
connected by scalar Ref `:reply-of` edges. Each edge gets its own `?edge` variable,
guarded by `ref?` before equality with the parent; a Keyword alias does not prove
an edge is a Ref. The update retracts all facts of reached messages, plus inbound
scalar Ref links on **`:likes` and `:tags` only**, each guarded on its own value.
`:any-valid-time` includes expired and future assertions in discovery. Retractions
withdraw whole triples, not just the matched time windows.

The fixture's assertions are expired. After deletion exactly six facts remain:
the alias message's kind and Keyword reply edge, the Keyword like and tag,
the unrelated text, and the audit's Ref on `:mentions`. That last link is outside
this recipe's inbound-attribute scope and deliberately remains. A schema that
requires removing it must include it in its deletion policy or use `incoming_refs`.
Same-spelling Keyword aliases and unrelated facts stay intact.

```rust
use minigraf::{BindValue, Minigraf, QueryResult, Value};
use uuid::Uuid;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let db = Minigraf::in_memory()?;
    let root = Uuid::new_v5(&Uuid::NAMESPACE_OID, b":root");
    let child = Uuid::new_v5(&Uuid::NAMESPACE_OID, b":child");
    db.execute(&format!(
        r#"(transact {{:valid-from "2000-01-01" :valid-to "2001-01-01"}} [
            [:root :kind :message] [:root :text "post"]
            [:child :kind :message] [:child :reply-of #uuid "{root}"]
            [:leaf :kind :message] [:leaf :reply-of #uuid "{child}"]
            [:alias :kind :message] [:alias :reply-of :root]
            [:fan :likes #uuid "{root}"] [:fan :likes :root]
            [:tag :tags #uuid "{child}"] [:tag :tags :child]
            [:outside :text "unrelated"]
            [:audit :mentions #uuid "{root}"]])"#
    ))?;
    db.execute("(rule [(reach ?p ?p) [?p :kind :message]])")?;
    db.execute(
        "(rule [(reach ?p ?m) [?p :kind :message]
                [?c :reply-of ?edge] [(ref? ?edge)] [(= ?edge ?p)]
                (reach ?c ?m)])",
    )?;
    let mut tx = db.begin_write()?;
    tx.execute_with(
        "(update [:where (reach $root ?m)
            (or
                (and [?m ?a ?v] [(ref? ?m)] [?e :kind :message] [(= ?e ?m)])
                (and [?e :likes ?v] [(ref? ?v)] [(= ?v ?m)]
                     [?e ?a ?v] [(= ?a :likes)])
                (and [?e :tags ?v] [(ref? ?v)] [(= ?v ?m)]
                     [?e ?a ?v] [(= ?a :tags)]))
            :retract [[?e ?a ?v]] :any-valid-time
            :max-work 10000 :max-writes 100])",
        &[("root", BindValue::Entity(root))],
    )?;
    tx.commit()?;
    let QueryResult::QueryResults { mut results, .. } = db.execute(
        "(query [:find ?e ?a ?v :where [?e ?a ?v] :any-valid-time])",
    )? else {
        panic!("expected query results");
    };
    let mut expected: Vec<_> = [
        (":alias", ":kind", Value::Keyword(":message".into())),
        (":alias", ":reply-of", Value::Keyword(":root".into())),
        (":fan", ":likes", Value::Keyword(":root".into())),
        (":tag", ":tags", Value::Keyword(":child".into())),
        (":outside", ":text", Value::String("unrelated".into())),
        (":audit", ":mentions", Value::Ref(root)),
    ]
    .into_iter()
    .map(|(e, a, v)| {
        vec![
            Value::Ref(Uuid::new_v5(&Uuid::NAMESPACE_OID, e.as_bytes())),
            Value::Keyword(a.into()),
            v,
        ]
    })
    .collect();
    results.sort();
    expected.sort();
    assert!(results == expected, "cascade must preserve exactly the six listed facts");
    Ok(())
}
```

### Python variant

This runs the same expired fixture and Ref-guarded rules through the Python
binding. `Entity(root)` binds the root as an entity rather than a String;
explicit commit persists the deletion. The assertion checks all six remaining
facts, including the out-of-scope `:mentions` link:

```python
import json
import uuid
import minigraf

root = uuid.uuid5(uuid.NAMESPACE_OID, ":root")
child = uuid.uuid5(uuid.NAMESPACE_OID, ":child")
db = minigraf.MiniGrafDb.open_in_memory()
db.execute(f'''(transact {{:valid-from "2000-01-01" :valid-to "2001-01-01"}} [
    [:root :kind :message] [:root :text "post"]
    [:child :kind :message] [:child :reply-of #uuid "{root}"]
    [:leaf :kind :message] [:leaf :reply-of #uuid "{child}"]
    [:alias :kind :message] [:alias :reply-of :root]
    [:fan :likes #uuid "{root}"] [:fan :likes :root]
    [:tag :tags #uuid "{child}"] [:tag :tags :child]
    [:outside :text "unrelated"]
    [:audit :mentions #uuid "{root}"]])''')
db.execute("(rule [(reach ?p ?p) [?p :kind :message]])")
db.execute("""(rule [(reach ?p ?m) [?p :kind :message]
    [?c :reply-of ?edge] [(ref? ?edge)] [(= ?edge ?p)]
    (reach ?c ?m)])""")
with db.begin_write() as tx:
    result = tx.execute_with(
        """(update [:where (reach $root ?m)
            (or
                (and [?m ?a ?v] [(ref? ?m)] [?e :kind :message] [(= ?e ?m)])
                (and [?e :likes ?v] [(ref? ?v)] [(= ?v ?m)]
                     [?e ?a ?v] [(= ?a :likes)])
                (and [?e :tags ?v] [(ref? ?v)] [(= ?v ?m)]
                     [?e ?a ?v] [(= ?a :tags)]))
            :retract [[?e ?a ?v]] :any-valid-time
            :max-work 10000 :max-writes 100])""",
        root=minigraf.Entity(root),
    )
    assert json.loads(result) == {"ok": True}
    tx.commit()
remaining = json.loads(db.execute(
    "(query [:find ?e ?a ?v :where [?e ?a ?v] :any-valid-time])"
))["results"]
expected = [
    [str(uuid.uuid5(uuid.NAMESPACE_OID, entity)), attribute, value]
    for entity, attribute, value in [
        (":alias", ":kind", ":message"),
        (":alias", ":reply-of", ":root"),
        (":fan", ":likes", ":root"),
        (":tag", ":tags", ":child"),
        (":outside", ":text", "unrelated"),
        (":audit", ":mentions", str(root)),
    ]
]
assert sorted(remaining) == sorted(expected)
```

`QRY-016` (work) or `QRY-017` (writes) means no part of this update was staged.
Retry the statement with larger budgets or abandon the delete and roll back;
earlier statements in the transaction remain staged. These budgets are not
elapsed-time or total-memory limits; lazy staged-read catch-up is uncharged.
Storage failures can fail the handle, so do not retry those as budget failures.
See [update budgets and atomicity](datalog-reference#work-writes-and-memory).
<!-- @end -->

---

← [Bitemporal Modeling](cookbook-bitemporal-modeling) | [Home →](home)

Reference: [Prepared queries](datalog-reference#prepared-statements-rust-api), [Bi-temporal queries](datalog-reference#bi-temporal-queries), [Use Cases](use-cases)
