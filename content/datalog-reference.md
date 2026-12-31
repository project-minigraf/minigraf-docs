---
title: Datalog Reference
nav: Datalog reference
section: Reference
order: 10
---
Minigraf uses a Datalog dialect with EDN (Extensible Data Notation) syntax.
The machine-checkable version of this grammar is `tests/grammar/grammar.pest`.

---

## Formal Grammar (EBNF)

<!-- @updated v3.0.0-alpha -->
The structural syntax accepted by the parser is on the [Grammar](grammar) page: EBNF
generated from the grammar the parser is tested against, so it matches each release.
Semantic constraints (safety checks, binding rules, compatibility rules) are documented
separately in the [Semantic Constraints](#semantic-constraints) section below.

<!-- @end -->
<!-- @until v3.0.0-alpha -->
The following EBNF specifies the **structural** syntax accepted by the parser.
Semantic constraints (safety checks, binding rules, compatibility rules) are documented
separately in the [Semantic Constraints](#semantic-constraints) section below.

```ebnf
(* ── Top level ────────────────────────────────────────────────────────── *)
command ::= transact-cmd | retract-cmd | query-cmd | rule-cmd

(* ── Transact / Retract ───────────────────────────────────────────────── *)
transact-cmd   ::= "(" "transact" (valid-time-map fact-vector | fact-vector) ")"
retract-cmd    ::= "(" "retract" fact-vector ")"
fact-vector    ::= "[" fact* "]"
fact           ::= "[" edn-value edn-value edn-value valid-time-map? "]"
valid-time-map ::= "{" (":valid-from" string | ":valid-to" string)* "}"

(* ── Query ────────────────────────────────────────────────────────────── *)
query-cmd    ::= "(" "query" query-vector ")"
query-vector ::= "[" query-section+ "]"
query-section ::=
    find-section | where-section | as-of-section |
    valid-at-section | any-valid-time-section | with-section |
    max-derived-facts-section | max-results-section

max-derived-facts-section ::= ":max-derived-facts" integer
max-results-section       ::= ":max-results" integer

find-section           ::= ":find" find-spec+
where-section          ::= ":where" where-clause+
as-of-section          ::= ":as-of" (integer | string | bind-slot)
valid-at-section       ::= ":valid-at" (string | ":any-valid-time" | bind-slot)
any-valid-time-section ::= ":any-valid-time"
with-section           ::= ":with" variable+

(* ── Find specs ───────────────────────────────────────────────────────── *)
find-spec      ::= variable | aggregate-expr | window-expr
aggregate-expr ::= "(" (op-sym | symbol) variable ")"
window-expr    ::= "(" (op-sym | symbol) (variable ":over" | ":over") over-clause ")"
over-clause    ::= "(" over-option* ")"
over-option    ::= (":partition-by" | ":order-by") variable | ":desc" | ":asc"

(* ── Where clauses ────────────────────────────────────────────────────── *)
where-clause ::=
    pattern-clause | expr-clause | not-clause | not-join-clause |
    or-clause | or-join-clause | rule-invocation

pattern-clause  ::= "[" edn-value edn-value edn-value "]"
expr-clause     ::= "[" expr variable? "]"
not-clause      ::= "(" "not" where-clause+ ")"
not-join-clause ::= "(" "not-join" join-vars where-clause+ ")"
or-clause       ::= "(" "or" or-branch+ ")"
or-join-clause  ::= "(" "or-join" join-vars or-branch+ ")"
join-vars       ::= "[" variable* "]"
or-branch       ::= and-branch | where-clause
and-branch      ::= "(" "and" where-clause+ ")"
rule-invocation ::= "(" symbol edn-value* ")"

(* ── Expressions ──────────────────────────────────────────────────────── *)
expr        ::= "(" (unary-op | op-sym | symbol) expr-arg ")"
              | "(" binary-op expr-arg expr-arg ")"
unary-op    ::= "string?" | "integer?" | "float?" | "boolean?" | "nil?"
binary-op   ::= "<" | ">" | "<=" | ">=" | "=" | "!=" | "+" | "-" | "*" | "/"
              | "starts-with?" | "ends-with?" | "contains?" | "matches?"
expr-arg    ::= expr | boolean | nil | integer | float | string
              | keyword | variable | bind-slot

(* ── Rule ─────────────────────────────────────────────────────────────── *)
rule-cmd    ::= "(" "rule" rule-vector ")"
rule-vector ::= "[" rule-head where-clause* "]"
rule-head   ::= "(" symbol variable* ")"

(* ── EDN values ───────────────────────────────────────────────────────── *)
edn-value ::= uuid | boolean | nil | float | integer | string | bind-slot
            | keyword | op-sym | variable | symbol | list | vector | map
list      ::= "(" edn-value* ")"
vector    ::= "[" edn-value* "]"
map       ::= "{" (edn-value edn-value)* "}"

(* ── Primitives ───────────────────────────────────────────────────────── *)
keyword   ::= ":" word-char+
op-sym    ::= "<=" | ">=" | "!=" | "<" | ">" | "=" | "+" | "*" | "/"
symbol    ::= (letter | "_") word-char*    (* except boolean and nil *)
            | "-" word-char+                 (* not followed by a numeral after "-" *)
variable  ::= "?" word-char*
boolean   ::= ("true" | "false")           (* not followed by a word-char *)
nil       ::= "nil"                        (* not followed by a word-char *)
integer   ::= "-"? digit+
float     ::= "-"? digit+ "." digit*
string    ::= '"' str-char* '"'
str-char  ::= "\" any-char                 (* \n \t \r \" \\ are escapes; before any other char, "\" is dropped *)
            | any-char-except-quote-backslash
uuid      ::= "#uuid" string
bind-slot ::= "$" (letter | numeral | "_" | "-")+

(* letter = a Unicode Alphabetic character, numeral = a character in Unicode's number
   categories (Nd, Nl, No), digits included; digit = [0-9] *)
(* word-char = letter | numeral | "?" | "_" | "-" | "/" *)
(* Whitespace (space, tab, newline, carriage return, comma) and comments (";" to the
   end of the line) are ignored between tokens. *)
```

<!-- @end -->

---

## Semantic Constraints

The following constraints are enforced by the parser **above** the structural grammar layer.
A syntactically valid input may be rejected for violating one of these rules.

### Not-safety

Every variable referenced in a `(not ...)` body must be bound by an outer clause
appearing **before** the `not` in the same `:where` or rule body:

```datalog
;; INVALID — ?banned is not bound before the (not ...)
(query [:find ?name
        :where [?e :person/name ?name]
               (not [?banned :person/role :admin])])   ; ?banned unbound

;; VALID — ?e is bound by the outer pattern
(query [:find ?name
        :where [?e :person/name ?name]
               (not [?e :person/banned true])])
```

For `not-join`, every variable listed in the **join-vars vector** must be bound by an outer clause.
Variables that appear only in the `not-join` body but are **not** in the join-vars are
existentially quantified and do not need prior binding:

```datalog
;; VALID — ?e is the join var (bound above); ?dept is existential (body-only)
(not-join [?e]
  [?e :dept ?dept]
  [?dept :status :bad])
```

### Nested not

`(not ...)` cannot appear directly inside another `(not ...)` or `(not-join ...)`.
`(or ...)` and `(or-join ...)` cannot appear inside `(not ...)` or `(not-join ...)`.

### Expression variable binding

All variables referenced in an expression filter `[(expr)]` must be bound by an **earlier**
clause in the same `:where` or rule body (forward-pass check):

```datalog
;; INVALID — ?salary used before it is bound
(query [:find ?name
        :where [?e :person/name ?name]
               [(> ?salary 50000)]          ; ?salary not yet bound
               [?e :emp/salary ?salary]])

;; VALID — ?salary bound before the filter
(query [:find ?name
        :where [?e :person/name ?name]
               [?e :emp/salary ?salary]
               [(> ?salary 50000)]])
```

A binding expression `[(expr) ?out]` adds `?out` to the bound set for subsequent clauses.

<!-- @since v3.0.0-alpha -->
### `:find` variables must be bound

Every variable in `:find` must be bound by the `:where` clauses; otherwise the query fails at parse time with `PRS-080`, naming the variable. This covers `execute()`, `query()` and `prepare()`, and a window function's argument, `:partition-by` and `:order-by` variables too. A variable counts as bound when it appears in a pattern, a rule call, an expression binding, an `or-join` join vector, or every branch of an `or`. One that appears only inside `not` / `not-join`, or a `?_` wildcard, does not.

```datalog
;; INVALID — ?nmae is a typo; nothing binds it (PRS-080)
(query [:find ?nmae :where [?e :person/name ?name]])
```

<!-- @end -->
<!-- @until v3.0.0-alpha -->
A `:find` variable that no `:where` clause binds is not rejected: the query returns no results, so a typo in `:find` looks the same as "no matching data". From v3.0.0-alpha this is an error (`PRS-080`).

<!-- @end -->
### Aggregate and `:with` binding

- Every variable appearing in an aggregate `(count ?x)` must be bound in `:where`.
- Every variable in `:with` must be bound in `:where`.
- `:with` requires at least one aggregate in `:find`.

### Window function compatibility

<!-- @until v3.0.0-alpha -->
| Function | Requires `:over` | Allowed without `:over` |
|----------|-----------------|------------------------|
| `avg`, `rank`, `row-number` | Yes | No |
| `count-distinct`, `sum-distinct` | No | Yes (not window-compatible) |
| `count`, `sum`, `min`, `max` | Optional | Yes |
| UDF names | Optional | Yes (runtime-resolved) |
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
| Function | Requires `:over` | Allowed without `:over` |
|----------|-----------------|------------------------|
| `rank`, `row-number` | Yes | No |
| `count-distinct`, `sum-distinct` | No | Yes (not window-compatible) |
| `count`, `sum`, `avg`, `min`, `max` | Optional | Yes |
| UDF names | Optional | Yes (runtime-resolved) |
| `lag`, `lead` | Yes as built-ins | Yes when registered as UDF aggregates |
<!-- @end -->

### UUID and timestamp validation

- `#uuid "..."` — the string must be a valid RFC 4122 UUID (e.g. `"550e8400-e29b-41d4-a716-446655440000"`).
<!-- @until v3.0.0-alpha -->
- `:as-of "..."`, `:valid-at "..."`, `:valid-from "..."`, `:valid-to "..."` — the string must be a
  parseable ISO 8601 UTC timestamp (e.g. `"2024-01-15T10:00:00Z"`).
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
- `:as-of "..."`, `:valid-at "..."`, `:valid-from "..."`, `:valid-to "..."` — the string must be
  exactly `YYYY-MM-DD` (midnight UTC), `YYYY-MM-DDTHH:MM:SSZ` or `YYYY-MM-DDTHH:MM:SS.fZ`
  (e.g. `"2024-01-15"`, `"2024-01-15T10:00:00Z"`, `"2024-01-15T10:00:00.250Z"`): a four-digit
  year 0000–9999, two digits for every other field, uppercase `T` and `Z`, and 1–9 fractional
  digits, truncated to milliseconds. Anything else fails with `INT-004`, including timezone
  offsets, lowercase `z`, a `UTC` suffix, whitespace, single-digit fields, two-digit or negative
  years and leap seconds (`:60`). Earlier releases also accepted some of these forms.
<!-- @end -->
- `:as-of N` — the integer counter must be non-negative.

### Bind slots in attribute position

<!-- @until v3.0.0 -->
`$slot` is not permitted in the **attribute** position of a pattern when the query is
used with `db.prepare()`. The query optimizer selects an index based on the attribute at
prepare time and cannot handle a parameterised attribute.
<!-- @end -->
<!-- @since v3.0.0 -->
A `$slot` in a `:where` pattern's attribute position is rejected with `API-023`,
by both `prepare` and transaction `execute_with`. An [update](#update) template's
attribute position accepts a slot bound to `BindValue::Val(Value::Keyword(...))`;
it must name a real attribute, not a pseudo-attribute.
<!-- @end -->


---

Minigraf uses a Datalog dialect with EDN (Extensible Data Notation) syntax, inspired by Datomic and XTDB.

## Commands

<!-- @until v3.0.0 -->
All interaction goes through `db.execute(string)` or the interactive REPL.
<!-- @end -->
<!-- @since v3.0.0 -->
Use `db.execute(string)` or the REPL for the commands below, except `update`,
which requires an explicit write transaction in Rust or a binding.
<!-- @end -->


```
(transact [ facts... ])                    — assert facts
(transact { options } [ facts... ])        — assert with valid-time options
(retract [ facts... ])                     — retract facts
(query [ :find vars :where clauses ])      — query
(rule [ (head args) body-clauses... ])     — define recursive rule
```

<!-- @since v3.0.0 -->
- `update` derives bounded assertions and retractions from a transaction-local
  match; see [Update](#update) and [typed transaction calls](#typed-transaction-calls).
<!-- @end -->

---

<!-- @since v3.0.0 -->
## Update

`update` derives writes from one pre-statement view, including earlier statements
in the transaction, never its own writes. Use Rust `WriteTransaction` or
`OwnedWriteTransaction`, or a write transaction in Python, JVM/Android, Swift,
Node.js, C or the browser. `execute` runs unslotted updates; typed transaction
methods accept queries and updates with bindings. Success is `QueryResult::Ok`
in Rust and `{"ok":true}` JSON in bindings, staged until commit. Database-level
`execute`, prepared entry points and the auto-commit REPL reject updates with
`API-028`. See [typed transaction calls](#typed-transaction-calls) for examples.

### Sections and templates

The form is `(update [...])`. `:where`, `:max-work` and `:max-writes` are required,
as is at least one template in `:assert` or `:retract`. Each section appears at
most once. Optional sections are `:valid-at`, `:any-valid-time`, `:valid-from`,
`:valid-to`, `:query-memory-limit`, `:max-derived-facts` and `:max-iterations`.
Query output sections (`:find`, `:with`, `:distinct`, `:order-by`, `:limit`,
`:offset`) and `:as-of` / `:max-results` are not accepted. `:where` accepts normal
patterns, built-in expressions, rules, negation and disjunction; registered
callbacks are rejected, including through rules (`QRY-019`). See the generated
[Grammar](grammar) for the formal syntax.

Templates are vectors of exactly `[E A V]`, without per-fact valid-time maps.
Every template variable must be bound in the outer `:where` scope. Stored value
types are preserved. Entities resolve to Refs or Keywords. Attributes resolve
to real Keywords: constants, slots bound to `Val(Value::Keyword(...))`, or
variables, including ones bound to Keywords in value positions. Pseudo-attributes
are rejected (`QRY-020`); `:where` attribute slots remain `API-023`.

Exact duplicate triples collapse. A triple appearing in both assertions and
retractions fails with `QRY-018`; this takes precedence over `QRY-017`, because
the write count is checked after discovery. Work, memory or other discovery
errors can still stop discovery first. There is no implicit replacement: retract
the old value and assert the new one. Asserting an existing triple creates history
as `transact` does.

For a transaction containing `[:task :status :draft]`, this mixed update leaves
only `[:task :status :ready]`. Run it through `tx.execute`, not the console:

```datalog
(update [:where [?e :status :draft]
         :retract [[?e :status :draft]] :assert [[?e :status :ready]]
         :max-work 100 :max-writes 2])
```

Retractions withdraw whole triples. Assertion windows come from statement-level
`:valid-from` / `:valid-to` (UTC timestamp strings or `Timestamp` slots), defaulting
to transaction time / forever. `:valid-at` / `:any-valid-time` select matched data
only; they neither set nor close assertion windows. An empty match stages nothing;
an otherwise empty transaction takes no transaction count.

### Work, writes and memory

The required budgets take non-negative integers, or slots bound to
`BindValue::Val(Value::Integer(n))` with `n >= 0`. Zero is a real limit:
`:max-work 0` may succeed if discovery inspects nothing, but an empty match may
still exhaust work; `:max-writes 0` permits only an empty delta.

`:max-work` counts inspected stored versions (including dead versions, lookahead,
setup and cost probes), examined intermediate candidates (including rejections
and repeated probes), dictionary enumeration entries and template attempts before
deduplication. One counter covers all operators, rewound subplans and recursive
rounds. Index routing, exact dictionary lookups, fixed prefix-end probes,
application of the accepted delta, promotion and commit are excluded. Counts may
differ by plan, representation and release; this is not a time, CPU or I/O limit.

Lazy staged-read catch-up is uncharged transaction maintenance: a first read may
make one unbudgeted pass over facts staged since the last read, outside both work
and the byte meter. Repeated reads reuse the cache; discovery scans remain charged.
Pending/staged value probes may inspect all pending/staged facts of that attribute
([#762](https://github.com/project-minigraf/minigraf/issues/762)); durable and large
working-tree probes remain target-local. See [staged reads](architecture#derived-writes-and-staged-reads).

`:max-writes` counts distinct assertions plus retractions after exact-triple
deduplication, including absent retractions. It is checked after discovery, so it
is neither an early-stop nor a memory bound.

`:query-memory-limit` uses the database limit if omitted (unlimited by default).
It estimates retained operator state, bindings, delta and deduplication state,
not total memory. Discovery temporaries are bounded in entries by charged work,
not bytes; payload sizes, simultaneous representations, container overhead and
fixed-batch exclusions also matter. Already-resident staging indexes and working
trees are not query memory. Optional `:query-memory-limit`, `:max-derived-facts`
and `:max-iterations` obey `OpenOptions::allow_overrides` (`API-025` if disallowed).
The required work/write budgets are not overrides. The default override list
excludes `:query-memory-limit`.

### Atomicity and errors

Parse, binding, validation and discovery errors stage no fact effects; lazy
read-cache catch-up may still have occurred. Storage failures during application,
promotion or finalization retain failed-handle semantics: a failed handle refuses
commit, rollback remains available, and no partial statement is committed.
Successful statements are staged until commit. Do not assume every error leaves
the transaction usable.

| Code | Meaning |
|---|---|
| `PRS-126` | Unsupported update syntax or section |
| `PRS-127` | Required section missing, section repeated, or no templates |
| `PRS-128` | Template is not exactly `[E A V]` |
| `PRS-129` | Template variable is not bound in outer `:where` |
| `QRY-016` | Work exhausted |
| `QRY-017` | Distinct write count exceeded |
| `QRY-018` | Exact triple asserted and retracted |
| `QRY-019` | Registered callback in match or called rule |
| `QRY-020` | Invalid instantiated entity, attribute or value |
| `API-028` | Update unavailable through database/autocommit, prepared entry points or the REPL |
| `API-029` | `execute_with` command is neither query nor update |

Other errors include `API-022` (missing binding), `API-023` (`:where` attribute
slot), `API-024` (wrong binding type, including a non-integer work/write cap
binding), `PRS-115` (negative or non-integer cap literal, or negative integer cap
binding), `QRY-012` (memory), and `API-019` (invalid assertion window). Plain `execute` does not fill
slots (`API-010`). `Minigraf::query(update)` returns `API-012`; read-only autocommit
returns `API-014`. See the [Error Reference](error-reference) for individual codes
and storage failures.
<!-- @end -->

## Facts

A fact is a triple `[entity attribute value]` — optionally extended with valid time.

```datalog
;; Basic triple
[:alice :person/name "Alice"]
[:alice :person/age 30]
[:alice :friend :bob]           ;; value is an entity ref

;; Optional 4th element: per-fact valid time override
[:alice :employment/status :active {:valid-from "2023-01-01" :valid-to "2024-01-01"}]
;; [entity attribute value {:valid-from ... :valid-to ...}]
```

### Value types

| Type | Example |
|---|---|
| String | `"Alice"` |
| Integer | `42`, `-7` |
| Float | `3.14` |
| Boolean | `true`, `false` |
| Entity ref | `:bob` (keyword that resolves to an entity) |
| Keyword | `:status/active` |
| Null | `nil` |

Entities are UUIDs internally; you can use keywords as shorthand in the REPL (they are resolved to stable UUIDs per session).

<!-- @since v3.0.0-alpha -->
A value can also be a **set** of the scalar values above, written `#{...}`:
`[:alice :user/scopes #{:scope/read :scope/write}]`. See [Sets](#sets).

<!-- @end -->

---

## Transact

```datalog
;; Assert multiple facts atomically
(transact [[:alice :person/name "Alice"]
           [:alice :person/age 30]
           [:alice :friend :bob]])

;; With transaction-level valid time (applies to all facts in the batch)
(transact {:valid-from "2023-01-01" :valid-to "2024-06-30"}
          [[:alice :employment/status :active]])

;; Per-fact valid time override (4th element map; overrides a transaction-level map)
(transact [[:alice :employment/status :active {:valid-from "2023-01-01" :valid-to "2024-01-01"}]
           [:alice :employment/status :contractor {:valid-from "2024-01-01" :valid-to "2025-01-01"}]])
```

<!-- @until v3.0.0-alpha -->
> **v2.x:** two values of one entity and attribute written in one `transact`, as in the last example, read back as one value ([#371](https://github.com/project-minigraf/minigraf/issues/371), fixed in v3.0.0-alpha). Write each in its own `transact`.
<!-- @end -->

Valid-time values are ISO 8601 strings (`"2024-01-15"` or `"2024-01-15T10:00:00Z"`). Omitting `:valid-to` leaves it open-ended (valid forever).

<!-- @since v3.0.0-alpha -->
### One current valid-time window per fact

At any transaction time, each `(entity, attribute, value)` has exactly one current valid-time window: the one from its latest `transact`. A later assertion of the same fact replaces the earlier window, which stays visible through `:as-of` of the earlier transaction. Closing, extending or reopening a window is a plain `transact` with the new bounds; `retract` withdraws the fact.

```datalog
(transact {:valid-from "2023-06-01"} [[:alice :works-at :startupco]])                       ;; open-ended
(transact {:valid-from "2023-06-01" :valid-to "2025-12-31"} [[:alice :works-at :startupco]])  ;; now closed

(query [:find ?co :valid-at "2026-03-01" :where [:alice :works-at ?co]])
;; => no rows: the closed window replaced the open one
```

A fact that was true over two separate periods cannot have both windows current at once. Model each period as its own entity, or read earlier periods with `:as-of`. Asserting one fact with two different windows in a single `transact` fails with `API-011` and writes nothing.

### Empty windows are rejected

A `transact` whose effective window for any fact ends at or before it starts fails with `API-019`, writes nothing and takes no transaction number. The effective window is the one after defaults, so `(transact {:valid-to "2020-01-01"} ...)` is rejected too: its `:valid-from` is the transaction time.
<!-- @end -->
<!-- @until v3.0.0-alpha -->
### Known issues with valid time in v2.x

- A later assertion of the same `(entity, attribute, value)` with a different window does not replace the earlier window: every window ever asserted stays current until a `retract` ([#435](https://github.com/project-minigraf/minigraf/issues/435)). To close or change a window, retract the fact first, then assert it with the new window (see [Closing an open-ended fact](cookbook-bitemporal-modeling#recipe-7--closing-an-open-ended-fact)).
- A window that ends at or before it starts is stored, never matches `:valid-at`, and still shows up under `:any-valid-time`.
- Two values of one attribute written in the same transaction can read back as one value ([#371](https://github.com/project-minigraf/minigraf/issues/371)). Write them in separate transactions.

All are fixed in v3.0.0-alpha. Every v2.x known issue is listed in [#421](https://github.com/project-minigraf/minigraf/issues/421).
<!-- @end -->

---

## Retract

```datalog
;; Retract a specific fact triple
(retract [[:alice :friend :bob]])

;; Retract multiple facts
(retract [[:alice :person/age 30]
          [:alice :employment/status :active]])
```

Retraction records a new fact with `asserted = false`. The original fact remains in history and is visible via time-travel queries.

---

## Query

```datalog
;; Basic find
(query [:find ?name
        :where [?e :person/name ?name]])

;; Multi-clause join
(query [:find ?friend-name
        :where [:alice :friend ?friend]
               [?friend :person/name ?friend-name]])

;; Bind a specific entity
(query [:find ?age
        :where [:alice :person/age ?age]])
```

<!-- @updated v3.0.0-alpha -->
### The query vector

A query vector is a run of sections, each a keyword and what follows it: `:find` and its
specs, `:where` and its clauses, `:with` and its variables, and the options `:as-of`,
`:valid-at`, `:any-valid-time`, `:max-derived-facts`, `:max-results`, `:order-by`,
`:limit`, `:offset` and `:distinct`. `:any-valid-time` and `:distinct` are bare flags;
the other options take arguments. Sections come in any order. A section with
nothing in it fails with `PRS-112`, a keyword the query does not know (such as `:foo`)
with `PRS-113`, and a value after an
option's argument with `PRS-061`: write `[:find ?a ?b :any-valid-time :where …]`, not
`[:find ?a :any-valid-time ?b :where …]`.

<!-- @end -->
### Variables

Variables start with `?`. They are unified across clauses — the same variable in two clauses constrains them to the same value.

### Repeated result rows

A query without aggregates returns one row per matching `:where` binding. Projecting
away a variable can therefore repeat a `:find` tuple: if `:e1` has two `:c` values
and `:e2` has one, `[:find ?e :where [?e :c ?v]]` returns three rows, including
`:e1` twice. This bag default also applies when the bindings come from rules.
`count-distinct` and `sum-distinct` apply to their aggregate argument only.

<!-- @until v3.0.0-alpha -->
There is no option to remove repeated output rows. Deduplicate in the caller, or
add an aggregate to group by the projected variables:

```datalog
(query [:find ?e (count ?v) :where [?e :c ?v]])
```

This returns one row per entity but adds a count column. `:with` changes aggregate
grouping; it does not enable distinct output.
<!-- @end -->

<!-- @since v3.0.0-alpha -->
### Distinct result rows

Add the bare `:distinct` flag to return one row per unique final `:find` tuple:

```datalog
(query [:find ?e :where [?e :c ?v] :distinct])
(query [:find ?v :where [?e :c ?v] :distinct :order-by [?v] :offset 1 :limit 10])
```

The flag takes no argument and can appear between complete query sections in any
order. Repeating it is `INT-012`; writing `:distinct true`, `:distinct 1` or
`:distinct $d` is `PRS-061`. Its grammar section is `distinct-section ::= ":distinct"`.

Distinct runs **after aggregates and windows, before ordering and pagination**.
It compares every output column, ignoring variables absent from `:find`. Aggregate
inputs, window peers and ranks, and `:with` grouping stay the same. Equal output
tuples from different `:with` groups or window partitions collapse. In particular,
`row-number` restarts in each partition and can repeat if no other output column
distinguishes the rows.

Equality follows aggregate grouping: an integer differs from a float, floating
zeros are equal, all NaNs are one value, and a keyword differs from a ref to its
named entity. Sets compare by their elements. Returned float zeros use `-0.0` and
NaNs use one canonical NaN, including inside sets, even for singleton results.
This makes their representation independent of which binding arrives first.
Without `:order-by`, the order of unique rows is unspecified.

The engine retains a key for every unique tuple encountered, charged to
`OpenOptions::query_memory_limit` (`QRY-012` when exceeded). This state spans cursor
batches. With `:order-by` and `:limit`, the sort retains only its best rows, but distinct
still retains all unique keys it encounters. Prepared queries, cursors and reads
inside write transactions support the same flag. Omitting it keeps bag output.
<!-- @end -->

### Where clauses

Each clause is `[entity attribute value]`. Any position can be a variable, a literal, or a keyword entity ref.

```datalog
[?e :person/name ?name]      ;; bind entity and name
[:alice :friend ?friend]     ;; bind friend of alice
[?e :person/age 30]          ;; find all entities aged 30
```

<!-- @range v2.0.11..v3.0.0-alpha -->
A float literal passed to a rule compares by IEEE `==`: `(xval ?e 0.0)` returns
both `0.0` and `-0.0` rows in every run
([#750](https://github.com/project-minigraf/minigraf/issues/750)).
<!-- @end -->

<!-- @updated v3.0.0-alpha -->
### Join rules

The answer of a join does not depend on the order the planner runs the patterns in:

- **Floats** are equal by IEEE `==` when a variable joins two patterns: `0.0` equals `-0.0`, and NaN equals nothing. A float *constant* in a pattern, written or bound to a `$slot`, matches equal floats only, with the same equality (#706).
- **Keyword or ref.** A keyword value equals a ref to the entity it names. When one variable is bound by several patterns, its value comes from the first of them in the `:where` text: `[?a :friend ?b] [?b :name "Bob"]` returns `?b` as the keyword `:friend` stored, and `[?b :name "Bob"] [?a :friend ?b]` as the entity's ref. Pseudo-attribute patterns (`:db/valid-at` included) never give the value, even when they run first.
- **Expression bindings unify.** An expression binding (`[(f …) ?v]`) whose variable another clause also binds keeps only the rows where its result equals that value, with the same equality, wherever it runs (see [Arithmetic bindings](#arithmetic-bindings)). Expressions count among the binders: the value comes from the first clause in the `:where` text that binds the variable.

The keyword-or-ref rule applies to the top-level `:where` of a query; `or` branches, `not` bodies and rule bodies keep the 2.x choice of kind. Expression unification applies everywhere.
<!-- @end -->

### Pseudo-attributes

<!-- @until v3.0.0-alpha -->
`:db/valid-from`, `:db/valid-to`, `:db/tx-count` and `:db/tx-id` (which need `:valid-at :any-valid-time`) read the metadata of a fact matched by another pattern on the same entity: `[?e :person/age ?a] [?e :db/tx-count ?t]` binds the tx-count of the `:person/age` fact. With several patterns on that entity, the fact comes from the last of them the planner runs before the pseudo-attribute pattern, so the answer can depend on the plan ([#594](https://github.com/project-minigraf/minigraf/issues/594)). A pseudo-attribute pattern with no such pattern before it matches every visible fact of its entity, one row each. `:db/valid-at` binds the query's valid time (`nil` under `:any-valid-time`), once per visible fact of the entity.
<!-- @end -->

<!-- @updated v3.0.0-alpha -->
`:db/valid-from`, `:db/valid-to`, `:db/tx-count` and `:db/tx-id` (which need `:valid-at :any-valid-time`) read the metadata of one fact: the fact matched by their **source**, the nearest pattern **before** them in the `:where` text with the same entity term and a stored attribute (a keyword, or a variable as in `[?e ?a _]`). `[?e :person/name ?n] [?e :person/age ?a] [?e :db/tx-count ?t]` binds the tx-count of the `:person/age` fact, whatever order the planner runs the patterns in.

- **Same entity term.** The same variable, the same `$slot`, or constants naming the same entity (`:alice` and its UUID). `?e` and `:alice` are not the same term even when `?e` is `:alice`; `_` and `?_x` are never the same as anything.
- **Scope.** The search starts in the pseudo-attribute's own clause list, then continues before each enclosing `not` or `or`. It crosses a `not-join` or `or-join` only for an entity variable listed in its join variables. It never searches a sibling `or` branch, and stops at a rule body: a rule never reads its caller's patterns.
- **Inside `not` / `or`.** A pseudo-attribute reads the outer fact: `[?e :person/name ?n] (not [?e :db/tx-count 1])` excludes the entities whose `:person/name` fact is from transaction 1.
- **No source** is a parse-time error, `PRS-081`. To read every fact of an entity, put `[?e ?a _]` before the pseudo-attribute pattern: one row per fact.
- The value position binds the metadata, or checks it when it is a constant or a variable bound elsewhere.
- **Derived facts.** A fact a rule derives has no metadata: when the source matched one, the pseudo-attribute binds `nil` (the row is kept) and a constant never matches it. `(reach ?x ?y) [?x :reach ?y] [?x :db/tx-count ?t]` gives `nil` for derived `:reach` facts and the tx-count of a stored one. Inside a rule body the source is a stored fact or a fact derived by another rule, read the same way.

`:db/valid-at` binds the query's valid time (`nil` under `:any-valid-time`), once per visible fact of the entity; it needs no source.
<!-- @end -->

---

<!-- @since v3.0.0-alpha -->
## Ordering and limiting results

```datalog
;; The ten people with the most friends, most first
(query [:find ?name (count ?f)
        :where [?p :person/name ?name] [?p :friend ?f]
        :order-by [(count ?f) :desc ?name]
        :limit 10])

;; The third page of ten, by name
(query [:find ?name ?age
        :where [?p :person/name ?name] [?p :person/age ?age]
        :order-by [?name]
        :offset 20
        :limit 10])
```

- `:order-by [k …]` orders the rows the query returns. Each entry is a `:find` element,
  a plain variable or an aggregate or window written as it appears in `:find`, optionally
  followed by `:asc` (the default) or `:desc`. Ties are broken by the other `:find`
  columns, in `:find` order, ascending, so every position of an ordered answer is decided
  and every plan returns the same list.
- Values compare as window functions and `min`/`max` compare them: numbers by value (an
  integer before an equal float, `-0.0` before `0.0`, NaN after every number), then
  strings, booleans, refs, keywords, `nil` and sets.
- `:limit N` returns at most `N` rows; `:limit 0` returns none. Without `:order-by`,
  which rows is unspecified and may differ between runs and plans (they are always rows
  of the whole answer), and the query stops reading once it has them: over ten million
  facts, `[:find ?e ?v :where [?e :a ?v] :limit 10]` reads one internal batch.
- `:offset N` skips the first `N` rows of the ordered answer, before `:limit`. It needs
  `:order-by` (`PRS-116`): without an order, pages could overlap or miss rows. To read a
  whole answer in pieces, use a cursor (`Minigraf::query`).
- With `:order-by`, the query normally reads its whole answer before it returns a row.
  Under a `:limit`, the final sort keeps only the best `offset + limit` rows as it
  reads. This bounds that sort's retained rows; upstream operators and the size of
  values in each row can still require more memory. A committed scalar range can skip sorting
  when the index proves the complete ascending order: for example,
  `[:find ?v :where [?e :score ?v] :order-by [?v] :limit 10]` can stop early when
  `:score`'s committed history has one value kind (integer, float, or Boolean) and that range
  has no pending writes. Mixed kinds, unproved tie columns and user callbacks keep the normal sort.
- They apply after aggregates and windows, and to rule queries, cursors and prepared
  queries: `:limit $n` and `:offset $o` take `BindValue::Val(Value::Integer(n))`, `n >= 0`.
  They do not change `:max-derived-facts` or what rules derive.
- Errors: a value that is not an integer `>= 0` or a slot is `PRS-115`; an `:order-by`
  entry that is not a `:find` element is `PRS-117` (a variable bound in `:where` but not
  in `:find` included); an `:order-by` that is not a non-empty vector, names an element
  twice, or has a misplaced or unknown keyword is `PRS-118`; a section given twice is
  `INT-012`, one with no value `INT-013`.

Inside a window's `:over`, `:order-by` is the window's own and is unchanged.

---

<!-- @end -->
## Bi-temporal Queries

Every fact has two time dimensions:

- **Transaction time** (`tx_count`) — when the fact was recorded in the database. Auto-managed, immutable, monotonic.
- **Valid time** (`valid_from` / `valid_to`) — when the fact was true in the real world. Set by the caller; can be backdated or pre-dated.

### `:as-of` — time travel by transaction time

```datalog
;; Query as of transaction counter 50
(query [:find ?status
        :as-of 50
        :where [:alice :employment/status ?status]])

;; Query as of an ISO 8601 timestamp (matches the tx_count recorded at that wall-clock time)
(query [:find ?status
        :as-of "2024-01-15T10:00:00Z"
        :where [:alice :employment/status ?status]])
```

### `:valid-at` — time travel by valid time

```datalog
;; Query facts that were valid on a specific date
(query [:find ?name
        :valid-at "2023-06-01"
        :where [:alice :person/name ?name]])
```

### `:max-derived-facts` and `:max-results` — per-query complexity limits

Override the database-level `OpenOptions` complexity limits for a single query:

```datalog
;; Run a transitive-closure query that would normally hit the 1M default
(query [:find ?ancestor
        :where (ancestor ?ancestor "abc123")
        :max-derived-facts 5000000])
```

Both keys are optional and order-independent. Values must be positive integers (≥ 1).
<!-- @until v3.0.0-alpha -->
Omitting a key falls back to the `OpenOptions` value for that limit.

- `:max-derived-facts N` — caps how many facts the recursive rule engine can derive
  internally before returning an error. Use when a legitimate recursive query exceeds
  the database default.
<!-- @end -->
<!-- @until v2.0.5 -->
- `:max-results N` — caps the facts the rule evaluator holds, **counting the database's
  own live facts**, so on a database with `N` or more live facts every rule query fails
  with `INT-020` (#528). Raise it above the live facts plus the derived ones. Queries
  without rules are not limited by this value.
<!-- @end -->
<!-- @updated v2.0.5 -->
<!-- @until v3.0.0-alpha -->
- `:max-results N` — caps how many facts the rules of a query may derive in total;
  the database's own facts do not count. Queries without rules are not limited by
  this value, and results are never truncated: the query fails with `INT-020`.
<!-- @end -->
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
There is one limit (#553):

- `:max-derived-facts N` — caps how many facts the rules of a query may derive in
  total, across iterations; the database's own facts do not count. A query that
  derives more fails with `INT-020`. Queries without rules are not limited by it,
  and results are never truncated.
- `:max-results N` — deprecated alias of `:max-derived-facts`. When both are given,
  the lower applies.

Either key replaces the `OpenOptions` limit for that query; with neither, the
`OpenOptions` limit applies. Before v3.0.0-alpha, `:max-derived-facts` capped the facts
derived in one iteration and `:max-results` the total.
<!-- @end -->
<!-- @since v3.0.0-alpha -->
The embedder can refuse these keywords: a database opened with
`OpenOptions::allow_overrides` not listing a keyword's `Overridable` variant refuses
any query using it with `API-025`, whatever its value (#869; see
[Performance Tuning](performance-tuning#configuration-knobs)). The default allows both,
and `:max-iterations` below.
<!-- @end -->
<!-- @since v3.0.0-alpha -->

### `:query-memory-limit` — per-query memory limit

`:query-memory-limit N` replaces `OpenOptions::query_memory_limit` (bytes) for one
query, up or down (#870). A query that would hold more fails with `QRY-012`.

```datalog
(query [:find ?dept (count ?e)
        :where [?e :employee/dept ?dept]
        :query-memory-limit 16777216])
```

`N` is a non-negative integer; a negative or non-integer value is `INT-015`, and
giving the key twice is `INT-012`. `:query-memory-limit 0` lets the query run only if
it holds no state: no join, aggregate, sort, distinct set or rule relation, and no
entity ids to resolve. Uncheckpointed facts and returned entities need ids, so in
practice only a query over checkpointed facts that returns values runs under 0.

Unlike the two keys above, this one is **not** allowed by default: its
`Overridable::QueryMemoryLimit` variant is left out of `Overridable::DEFAULTS`, so a
query using it is refused with `API-025` unless the embedder lists it. `BrowserDb`
always refuses it.

### `:max-iterations` — per-query round limit

`:max-iterations N` replaces `OpenOptions::max_iterations` for one query, up or down
(#861): the most rounds one stratum of the query's rules may run. A stratum still
deriving new facts after `N` rounds fails with `INT-020`, whose message says how to
raise the limit. Rounds are counted per stratum, not in total.

```datalog
(query [:find ?y :where (reachable :root ?y) :max-iterations 50000])
```

`N` is at least 1 (`INT-014`); a non-integer is `INT-015`, a missing value
`INT-013`, and giving the key twice `INT-012`. Its `Overridable::MaxIterations`
variant is in `Overridable::DEFAULTS`, so it works unless the embedder removes it.

The default is 1,000,000 rounds, equal to the `max_derived_facts` default. A stratum
starts another round only after deriving a new fact, so at the defaults the
derived-facts limit is reached first. Before v3.0.0-alpha the limit was 1,000 rounds and
could not be changed: a recursion over a chain of more than about 1,000 edges failed
with `INT-020`.

### Bind slots on the limit keys

`:max-derived-facts`, `:max-results`, `:max-iterations` and `:query-memory-limit` take a `$slot` in a
prepared query, filled with an integer (`BindValue::Val(Value::Integer(n))`):

```datalog
(query [:find ?x ?y :where (reach ?x ?y) :max-derived-facts $cap])
```

The bound value follows the literal form's range: at least 1 for
`:max-derived-facts`/`:max-results`/`:max-iterations` (`INT-014`), at least 0 for `:query-memory-limit`
(`INT-015`). Another value type is `API-024`, and a missing one `API-022`. `execute`
refuses a query with an unbound slot (`API-010`). `allow_overrides` gates the slot
form the same way: a refused key fails at `prepare`.
<!-- @end -->

The limits are applied for that query only and do not affect subsequent queries.

### Combined bi-temporal query

```datalog
;; Both axes at once: what did we record (tx time) about what was true (valid time)
(query [:find ?status
        :as-of "2024-01-15T10:00:00Z"
        :valid-at "2023-06-01"
        :where [:alice :employment/status ?status]])
```

### `:any-valid-time` — ignore valid-time filter

```datalog
;; Return facts regardless of valid time (see all versions)
(query [:find ?name :valid-at :any-valid-time :where [?e :person/name ?name]])
```

---

## Negation

### `not` — stratified negation

Exclude outer bindings where all body variables are pre-bound and the pattern matches.

```datalog
;; Exclude entities that have a :banned attribute
(query [:find ?e
        :where [?e :person/name ?name]
               (not [?e :banned true])])

;; Multi-clause not: exclude if BOTH patterns match
(query [:find ?e
        :where [?e :person/name ?name]
               (not [?e :role :admin]
                    [?e :active true])])

;; not in a rule body
(rule [(eligible ?x)
       [?x :applied true]
       (not (rejected ?x))])
```

All variables in a `not` body must be bound by outer clauses (safety / range-restriction). Nested `not` is rejected at parse time.

### `not-join` — existentially-quantified negation

Exclude the outer row if the body matches for any assignment to its local variables. The body receives only the explicitly listed `join_vars` from the outer row. Other body variables start unbound.

```datalog
;; Exclude ?e if there exists any ?tag such that (?e :has-tag ?tag) and (?tag :is-bad true)
(query [:find ?e
        :where [?e :person/name ?name]
               (not-join [?e]
                         [?e :has-tag ?tag]
                         [?tag :is-bad true])])

;; Multiple join variables
(query [:find ?e
        :where [?e :name ?n]
               [?e :role ?r]
               (not-join [?e ?r]
                         [?e :has-role ?r]
                         [?r :is-admin true])])

;; not-join in a rule body
(rule [(eligible ?x)
       [?x :applied true]
       (not-join [?x]
                 [?x :dep ?d]
                 [?d :status :rejected])])
```

**Contrast with `not`**: `not` requires all body variables to be pre-bound by outer clauses. `not-join` can use local variables such as `?tag` and `?d` without listing them in `join_vars` or binding them in the outer query.

**Safety constraint**: every variable in `join_vars` must be bound by an outer clause — enforced at parse time. Nesting `not-join` inside `not` or another `not-join` is rejected.

<!-- @updated v3.0.0-alpha -->
### Comparing with the outer row

A body takes from the outer row every variable it names (`not`) or its join variables (`not-join`), and compares them with the facts it matches as joins compare them (see [Join rules](#join-rules)): floats by IEEE `==`, so `0.0` equals `-0.0` and NaN equals nothing, and a keyword equals a ref to the entity it names. This holds whatever the body holds (patterns, expressions, rule calls) and wherever it appears (a query, an `or` branch, a rule body). A float *constant* written in the body matches equal floats only ([#706](https://github.com/project-minigraf/minigraf/issues/706)). A `:db/valid-at` pattern in a body binds the query's valid time, as it does outside.

An expression that fails on a body row (a type mismatch, a division by zero) drops that row, so it cannot exclude the outer row. An unknown predicate in a body fails the query with `QRY-007` when it opens. Before v3.0.0-alpha it failed on every body row, so the `not` kept every outer row ([#551](https://github.com/project-minigraf/minigraf/issues/551)).
<!-- @end -->
<!-- @until v3.0.0-alpha -->
A body whose only clauses are patterns compares the outer row's values as joins do. A body with an expression, a body in an `or` branch or rule, or one in a query that calls a rule, substitutes each outer value into its patterns as a constant, so an imported float matches within `f64::EPSILON` ([#546](https://github.com/project-minigraf/minigraf/issues/546)).
<!-- @end -->

### Stratification

Negation uses stratified evaluation (Datalog^¬). The rule dependency graph is analysed at registration time:

- Rules with `not` / `not-join` bodies referencing a predicate `p` create a *negative dependency* on `p`.
- If a negative cycle is detected (e.g. rule A negates rule B and rule B negates rule A), `register_rule` returns an error and the rule is not added.
- A `not-join` can call a recursive rule when there is no negative cycle. For example, a query can exclude a manager by looking for a closer shared manager in the full `ancestor` relation. See [Graph traversal, Recipe 5](cookbook-graph-traversal#recipe-5--common-ancestors-of-two-nodes).
<!-- @since v2.0.8 -->
- A rule that calls a rule with `not`, `not-join`, `or` or `or-join` is evaluated in a later stratum than the rule it calls, so it sees all of that rule's rows. Before v2.0.8 the caller could run first and return too few rows (#628). Recursion through such a rule, where the called rule calls back, is repeated until it derives nothing new; before v2.0.8 it stopped after one step and returned too few rows (#633).
<!-- @end -->

```datalog
;; This is REJECTED — negative cycle: p not→ q, q not→ p
(rule [(p ?x) (not (q ?x))])
(rule [(q ?x) (not (p ?x))])
;; Error: [INT-054] unstratifiable: predicate 'q' is involved in a negative cycle through 'p'
```

---

## Disjunction

### `or` — match any branch

```datalog
;; Succeeds if any branch matches.
(or clause1 clause2 ...)

;; Use (and ...) to group multiple clauses into one branch:
(or (and clause1 clause2 ...) clause3 ...)
```

All branches must introduce the same set of new variables.

### `or-join` — existentially-quantified disjunction

```datalog
;; join_vars are shared with the outer query.
;; Variables inside branches but not in join_vars are private (existential).
(or-join [?v1 ?v2] branch1 branch2 ...)
(or-join [?v1] (and [?v1 :a ?priv1]) (and [?v1 :b ?priv2]))
```

All `join_vars` must be bound by preceding clauses. Branch-private variables do not appear in query results.

### Branch contents

Each branch (or a single clause) may contain any `WhereClause`: `Pattern`, `RuleInvocation`, `not`, `not-join`, `Expr`, and nested `or`/`or-join`.

### Safety

- `or`: all branches must introduce the same set of new variable names. Mismatched sets → parse error.
- `or-join`: all `join_vars` must be bound by a preceding clause → parse error if not.

<!-- @updated v3.0.0-alpha -->
### How branches meet the outer row

Within a clause list, Minigraf sets aside `or`, `or-join` and any `not` that needs variables bound by an `or` or `or-join`. It runs the other clauses first, then runs `or` and `or-join` in written order. The deferred `not` clauses run afterward.

For each outer row, a branch takes from it every variable the branch names (`or`) or its join variables (`or-join`), and compares them with the facts it matches as joins compare them (see [Join rules](#join-rules)): floats by IEEE `==`, and a keyword equals a ref to the entity it names. The outer row's value is the one kept. A branch that does not name a variable constrains nothing about it: `(or-join [?e] [?x :a 1] [?e :b 2])` keeps every outer row when some entity has `:a 1`.

Both `or` and `or-join` return distinct rows. They keep one row when the values of all variables bound so far are equal. For this check, `0.0` and `-0.0` are equal, but a keyword never equals a ref, even when they match in a join.

Inside a branch, clauses run in the order they do in a `:where`, so a `not` or nested `or` in a branch sees a variable an expression of the branch binds. Over `[:x :n 1] [:y :n 2] [:z :n 5]`, `[:find ?e :where [?e :n ?v] (or-join [?e ?v] (and [(+ ?v 1) ?w] (not [?f :n ?w])) [?e :n 5])]` returns `:y` and `:z`. Before v3.0.0-alpha a branch ran its `not`s before its expressions, so that `not` saw `?w` unbound, matched any fact, and the query returned `:z` only ([#551](https://github.com/project-minigraf/minigraf/issues/551)).
<!-- @end -->
<!-- @until v3.0.0-alpha -->
A branch with no `not`, no expression reading an outer variable and no pseudo-attribute reading an outer pattern is evaluated alone and joined to the outer rows by exact value equality, so a keyword never meets a ref to the entity it names, branches naming different outer variables meet no outer row, and an `or-join` branch that does not bind every join variable matches nothing. Other branches start from each outer row and compare as joins do ([#546](https://github.com/project-minigraf/minigraf/issues/546)).
<!-- @end -->

---

## Aggregation

Scalar aggregates appear in the `:find` clause as `(func ?var)`. All aggregates skip `null` values silently (SQL semantics).

<!-- @until v3.0.0-alpha -->
**Supported functions**: `count`, `count-distinct`, `sum`, `sum-distinct`, `min`, `max`

`avg` requires `:over`; it is available only as a window function.
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
**Supported functions**: `count`, `count-distinct`, `sum`, `sum-distinct`, `avg`, `min`, `max`

`(avg ?v)` averages only Integer and Float values, skipping nil and every nonnumeric value. Its divisor is the numeric count; `(count ?v)` also counts nonnumeric values. The result is always Float when any number is present. An existing group with no numbers returns nil.

```datalog
(transact [[:a :score 10] [:b :score "unknown"] [:c :score 20]])
(query [:find (avg ?score) :where [?e :score ?score]])
;; => [[15.0]]
```
<!-- @end -->

```datalog
;; count — total number of non-null bindings
(query [:find (count ?e)
        :where [?e :person/name _]])

;; count-distinct — distinct non-null values
(query [:find (count-distinct ?tag)
        :where [?e :note/tag ?tag]])

;; sum / sum-distinct
(query [:find ?dept (sum ?salary)
        :where [?e :dept ?dept]
               [?e :salary ?salary]])

;; min / max — least / greatest timestamp
(query [:find (min ?ts)
        :where [?e :event/timestamp ?ts]])
```

### Grouping

When the `:find` clause mixes plain variables and aggregates, the plain variables are grouping keys — one output row per unique combination.

```datalog
;; One row per department: ("eng" 3), ("hr" 1), …
(query [:find ?dept (count ?e)
        :where [?e :dept ?dept]])
```

### `:with` clause

`:with` adds extra variables to the grouping key without including them in the output. This prevents two rows with the same `:find` values but different identities from collapsing into one group before aggregation.

```datalog
;; Without :with — two employees with same dept+salary form one group
;; With :with ?e  — each employee gets its own group (finer-grained)
(query [:find ?dept (sum ?salary)
        :with ?e
        :where [?e :dept ?dept]
               [?e :salary ?salary]])
```

### Empty-result semantics

| Aggregate | No bindings, no grouping vars | No bindings, with grouping vars |
|-----------|-------------------------------|---------------------------------|
| `count` / `count-distinct` | `[[0]]` | empty set |
| `sum` / `min` / `max` | empty set | empty set |

<!-- @since v3.0.0-alpha -->
A query containing `avg` also returns no rows when nothing matches, even alongside `count` or with `:with`. This differs from an existing group whose arguments are all nil or nonnumeric: its average is nil.
<!-- @end -->

### Type rules

<!-- @since v3.0.0-alpha -->
- `avg`: Float for any numeric population; nil for an existing group without numbers. Skip nil and nonnumeric arguments.
<!-- @end -->

<!-- @until v3.0.0-alpha -->
- `sum` / `sum-distinct`: Integer inputs → Integer result; any Float input → Float result (widening). Non-numeric, non-null values → runtime error.
- `min` / `max`: Comparable types (Integer, Float, String). Mixing Integer and Float → runtime error. Non-comparable types (Boolean, Ref, Keyword) → runtime error.
<!-- @end -->

<!-- @updated v3.0.0-alpha -->
- `sum` / `sum-distinct` take Integer and Float values and skip nil and every
  nonnumeric type. Integer-only input gives Integer; any numeric Float gives
  Float. An existing group without numbers gives Integer(0).
- `min` / `max` skip nil and compare all other values by the window total order:
  numbers by exact numeric value (Integer before an equal Float), then strings,
  booleans, refs, keywords, and sets. Sets compare lexicographically by their
  elements in that order. Mixed types are accepted.
- `count` counts all non-nil arguments, including repetitions; `count-distinct`
  counts their distinct values. Integer and Float are distinct types for both
  distinct variants, even when numerically equal. `sum-distinct` retains only
  numeric values, canonicalizing float zeros to +0.0 and NaNs to one NaN before
  summing. Thus its all-negative-zero result is +0.0.
- All-nil ordinary `min`/`max` groups are omitted, including when another
  aggregate in the same group has a result. Windows instead retain each source
  row and give nil for an empty extremum. No matching rows still means no rows
  for `sum`, `sum-distinct`, `min` or `max`; an existing group is different from
  an empty query. A count-only query without plain grouping variables returns
  a zero row, also with hidden `:with` variables.
- Ignoring an argument does not remove its source row or its position in a
  bounded window. Grouping, `:with`, and row multiplicity are unchanged.

For example, over arguments `10`, `"unknown"`, `20`, ordinary sum is 30,
min is 10 and max is `"unknown"`. The final cumulative window over the same
population gives those same values. The former type errors INT-041/043/044
are deprecated for these built-ins; memory, decoding and user-function errors
can still fail a query.

Eligible ordinary aggregates can release completed groups in index order
([ordered grouping](architecture#streaming-engine)). `:with` variables are part
of the effective grouping tuple even though they are hidden from `:find`; a
requested final Sort is retained for these queries. `:offset` and `:limit` count emitted
groups after min/max drops, and a retained Sort still reads all input. This
optimization does not change the aggregate value rules above.
<!-- @end -->

<!-- @since v3.0.0-alpha -->
### Exact, order-independent results

An aggregate's answer does not depend on the order in which the query produces its rows:

- `avg` uses the same numeric calculation as window `avg`: it adds integers and finite floats exactly, rounds the total once to the nearest Float (ties to even), then divides by the numeric count converted to Float. Integer totals are not saturated. The division rounds separately: this is not a correctly rounded exact rational mean. A finite total that overflows Float becomes infinity before division, so averaging two maximum finite floats yields infinity. NaN or both infinity signs yields NaN; one infinity sign yields that infinity. An all-negative-zero numeric population returns -0.0; exact cancellation returns +0.0. A negative nonzero total can also underflow to -0.0 during division.
- `sum` / `sum-distinct` over integers add exactly and saturate to the `i64` range once, at the end: `i64::MAX + 1 + -1` is `i64::MAX`.
- With any float, the sum is computed exactly and rounded once to the nearest float, so `1e16 + 1.0 + -1e16 + 1.0 + 0.5` is `2.5` in every order. A NaN, or both infinities, gives NaN; otherwise an infinity gives that infinity. Ordinary/window sum is `-0.0` only when every numeric value is `-0.0`; skipped values do not affect the sign. Distinct sum canonicalizes zeros to +0.0.
- `min` / `max` of floats: `-0.0` is below `0.0`, and NaN is above every other number.
- `count-distinct` / `sum-distinct` treat `0.0` and `-0.0` as one value, and all NaNs as one.
- A grouping variable likewise puts `0.0` and `-0.0` in one group, and all NaNs in one; the group returns the least of its values in that order, so `-0.0` when the group holds it.
- When several groups fail, the query reports the first failing aggregate (in `:find` order) of the first failing group (in output order).

A [custom aggregate](#custom-aggregate-functions) receives its values in the order the query produces them, which can depend on the query plan.

<!-- @end -->
---

## Window Functions

Window functions appear in the `:find` clause as `(func ?v :over (...))`. They annotate each result row with a computed value — unlike aggregates, they do **not** collapse rows.

### Syntax

```datalog
(func ?v :over (:partition-by ?p :order-by ?o))
(func ?v :over (:partition-by ?p :order-by ?o :desc))
(func ?v :over (:order-by ?o))          ;; no partition — whole result is one partition
(rank :over (:order-by ?o))             ;; no input variable for rank / row-number
(row-number :over (:order-by ?o))
```

`:partition-by` is optional. `:order-by` is required. `:desc` reverses the sort order (default is ascending).

### Supported window functions

| Function | Input variable | Semantics |
|---|---|---|
| `sum ?v :over (…)` | required | Cumulative sum from partition start to current row |
| `count ?v :over (…)` | required | Cumulative count from partition start to current row |
| `min ?v :over (…)` | required | Running minimum over rows seen so far in partition |
| `max ?v :over (…)` | required | Running maximum over rows seen so far in partition |
| `avg ?v :over (…)` | required | Running average over rows seen so far in partition |
| `rank :over (…)` | none | Rank within partition (ties share rank, next rank skips) |
| `row-number :over (…)` | none | Sequential 1-based row number within partition |

<!-- @until v3.0.0-alpha -->
`lag` and `lead` are not supported in this version.
<!-- @end -->
<!-- @since v3.0.0-alpha -->
`lag` and `lead` are also supported. `(lag ?v :over (:order-by ?o))` reads `?v` from the immediately preceding row in the ordered partition; `lead` reads the next row. Both require a value argument and return `nil` at a partition edge. They accept the same optional `:partition-by ?p` and `:desc` modifiers. There is no offset or explicit default argument in this release. Without `:over`, `(lag ?v)` and `(lead ?v)` remain names a user may register as ordinary aggregates. With `:over`, the built-in runs even if a user aggregate has the same name.
<!-- @end -->

<!-- @until v3.0.0-alpha -->
Frame semantics: all window functions use **unbounded-preceding** (accumulate from the first row in the partition up to and including the current row). Sliding frames (`:rows N preceding`) are deferred to a future release.

Rows with equal `:order-by` values keep the order the query produced them in, so their `row-number` and running values can depend on the query plan. Keywords, refs and booleans do not sort: any two of them compare equal.

<!-- @end -->
<!-- @updated v3.0.0-alpha -->
#### Order, ties and peers

Each partition is sorted by its `:order-by` value under one order of all values: numbers by numeric value (an integer before an equal float, `-0.0` before `0.0`, NaN after every other number), then strings, booleans (`false` first), refs, keywords (by text) and `nil`. `:desc` reverses it.

Rows with equal `:order-by` values are **peers**:

- `rank` gives peers the same rank; the next rank skips.
- `sum`, `count`, `min`, `max`, `avg` and custom window functions accumulate from the first row of the partition through the **last peer** of the current row, so peers get the same value (SQL's default frame). With `?s` of 1.5, 5, 10, 10, `(sum ?s :over (:order-by ?s))` gives 1.5, 6.5, 26.5, 26.5.
- `row-number` gives each peer its own number, in the order of the other variables `:find` names; peers equal in all of them are identical rows, so which gets which number does not show in the answer.
- `lag` and `lead` use that same row order, including the tie break. They read adjacent rows, even when those rows are peers. With `:desc`, the row `lag` reads has a higher or equal order key. A neighboring `nil` value also yields `nil`.

The answer is the same on every query plan.

<!-- @end -->

<!-- @since v3.0.0-alpha -->
#### Bounded row frames

Add `:rows N preceding` inside `:over` to include the current row and at most `N` preceding **physical rows** in the sorted partition. `N` is a nonnegative integer literal up to 9223372036854775807. `:rows 0 preceding` uses only the current row. Frames truncate at the start of a partition and reset for each partition. `:rows` and the other `:over` options can appear in any order.

```datalog
(avg ?v :over (:partition-by ?p :order-by ?o :rows 2 preceding))
```

Unlike the default peer frame, a bounded frame treats rows with equal `:order-by` values as separate positions. The existing tie break by named `:find` variables decides their order, including for `:desc`. `sum`, `count`, `min`, `max`, `avg`, and registered aggregate functions accept a bounded frame. `rank`, `row-number`, `lag`, and `lead` reject one with `PRS-125`; malformed or repeated frame options return `PRS-124`.

```datalog
;; Each employee's salary and average of their salary plus up to two earlier hires.
(query [:find ?e ?dept ?hire ?salary
              (avg ?salary :over (:partition-by ?dept :order-by ?hire :rows 2 preceding))
        :where [?e :employee/dept ?dept]
               [?e :employee/salary ?salary]
               [?e :employee/hire-date ?hire]])
```

Rows with `nil` or nonnumeric values still occupy positions. `count` skips `nil`; `sum` and `avg` skip nonnumbers; `min` and `max` skip `nil`. A registered aggregate receives every value, including `nil`. Built-in bounded windows run in linear time after sorting. Registered aggregates without an inverse replay each frame, taking up to `O(R × min(N + 1, R))` steps for `R` rows in a partition; a frame covering the whole prefix uses a linear running accumulator. Large middle-sized frames can invoke the user function many times. The engine memory limit accounts for retained window results and built-in state, but cannot account for memory allocated inside a user function.
<!-- @end -->

### Examples

<!-- @since v3.0.0-alpha -->
```datalog
;; Previous and next salary in each department, ordered by hire date.
(query [:find ?e ?dept ?hire ?salary
              (lag ?salary :over (:partition-by ?dept :order-by ?hire))
              (lead ?salary :over (:partition-by ?dept :order-by ?hire))
        :where [?e :employee/dept ?dept]
               [?e :employee/salary ?salary]
               [?e :employee/hire-date ?hire]])
```
<!-- @end -->

```datalog
;; Cumulative salary sum ordered by hire date, partitioned by department
(query [:find ?e ?dept (sum ?salary :over (:partition-by ?dept :order-by ?hire))
        :where [?e :employee/dept ?dept]
               [?e :employee/salary ?salary]
               [?e :employee/hire-date ?hire]])

;; Rank employees within each department by salary (highest first)
(query [:find ?e ?dept (rank :over (:partition-by ?dept :order-by ?salary :desc))
        :where [?e :employee/dept ?dept]
               [?e :employee/salary ?salary]])

;; Row number over all events ordered by tx-count (bi-temporal use case)
(query [:find ?e (row-number :over (:order-by ?tx))
        :any-valid-time
        :where [?e :event/type :login]
               [?e :db/tx-count ?tx]])

;; Mix aggregate and window in same query (aggregate collapses first, window annotates after)
(query [:find ?dept (count ?e) (rank :over (:order-by ?dept))
        :where [?e :employee/dept ?dept]])
```

### Mixed aggregate + window queries

When a `:find` clause contains both plain aggregates (e.g. `(count ?e)`) and window functions (e.g. `(rank :over (...))`), aggregation runs first — collapsing rows into one per group — and then window functions annotate the collapsed rows.

<!-- @updated v3.0.0-alpha -->
A window in such a query reads the grouped rows, which hold only the plain `:find` variables, so its argument, `:partition-by` and `:order-by` must be plain `:find` variables; anything else fails to parse with `PRS-082`. `:with` variables do not group when `:find` holds a window.

<!-- @end -->
<!-- @until v3.0.0-alpha -->
A window variable that is not a plain `:find` variable reads `nil` on every grouped row.

<!-- @end -->

### Type rules

- `sum`: Integer while every number so far is an integer, otherwise Float. `avg`: Float. Both skip values that are not numbers.
<!-- @until v3.0.0-alpha -->
- `min` / `max`: compare Integer, Float and String values; of two values they cannot compare, the first seen is kept.
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
- `min` / `max`: any values, by the order above.
<!-- @end -->
- `rank` / `row-number`: always return `Integer`.
- `count`: always returns `Integer`, counts non-null rows only.
<!-- @since v3.0.0-alpha -->
- `lag` / `lead`: return the adjacent row's value, of any type, or `nil` at a partition edge.
<!-- @end -->

---

## User-Defined Functions

Minigraf supports two categories of UDFs registered via the Rust API: **custom aggregate functions** and **custom predicate functions**. Both integrate with the standard query syntax.

### Custom Aggregate Functions

Register with `Minigraf::register_aggregate(name, init, step, finalise)`:

```rust
// Geometric mean: init = (product=1.0, count=0), step multiplies, finalise takes nth root
db.register_aggregate(
    "geomean",
    || Box::new((1.0f64, 0u64)),                         // init
    |state, val| {                                        // step
        let s = state.downcast_mut::<(f64, u64)>().unwrap();
        if let Value::Float(f) = val { s.0 *= f; s.1 += 1; }
        else if let Value::Integer(i) = val { s.0 *= *i as f64; s.1 += 1; }
    },
    |state| {                                             // finalise
        let s = state.downcast_ref::<(f64, u64)>().unwrap();
        if s.1 == 0 { Value::Null } else { Value::Float(s.0.powf(1.0 / s.1 as f64)) }
    },
)?;
```

Use in a `:find` clause exactly like any built-in aggregate:

```datalog
;; Grouping aggregate
(query [:find (geomean ?score)
        :where [?e :item/score ?score]])

;; With grouping variable
(query [:find ?dept (geomean ?score)
        :where [?e :employee/dept ?dept]
               [?e :employee/score ?score]])
```

Custom aggregates also work in `:over` window clauses:

```datalog
(query [:find ?e (geomean ?score :over (:partition-by ?dept :order-by ?score))
        :where [?e :employee/dept ?dept]
               [?e :employee/score ?score]])
```

<!-- @since v3.0.0-alpha -->
The names `lag` and `lead` are exceptions in a window clause: `:over` selects the built-in even if a custom aggregate with that name is registered. Their plain aggregate forms still call the registered function.
<!-- @end -->

### Custom Predicate Functions

Register with `Minigraf::register_predicate(name, f)`. The name must end with `?` by convention (not enforced):

```rust
db.register_predicate(
    "email?",
    |v| matches!(v, Value::String(s) if s.contains('@')),
)?;
```

Use in a `:where` clause as a single-argument filter:

```datalog
(query [:find ?e
        :where [?e :person/email ?addr]
               [(email? ?addr)]])
```

### Runtime Resolution

Unknown function names in `:find` aggregates, `:over` window clauses, and `[(name? ?var)]` filter expressions are **not rejected at parse time** — the parser emits `WindowFunc::Udf(name)`, `UnaryOp::Udf(name)`, etc. and defers validation to execution. If the name is not registered when the query runs, the executor returns an `Err` with a clear message.
<!-- @updated v3.0.0-alpha -->

Aggregate and window function names are resolved when the query starts, before any row is read: an unknown aggregate fails with `QRY-010` and an unknown window function with `QRY-011`, even on an empty database or when no row matches. So is every predicate the query names, at any depth (an `or` branch, a `not` / `not-join` body, an `or` branch of a rule the query evaluates): an unknown one fails with `QRY-007` ([#551](https://github.com/project-minigraf/minigraf/issues/551)).
<!-- @end -->
<!-- @until v3.0.0-alpha -->

An unknown aggregate or window function is only reported once a row reaches it (as `INT-029` / `INT-030`); a query where no row matches returns an empty result instead. An unknown predicate in an `or` branch is reported only when a row reaches it, and one in a `not` / `not-join` body makes the body match nothing, so the `not` keeps every outer row.
<!-- @end -->

This means queries referencing UDFs can be parsed and stored before the UDF is registered, and will succeed once registration occurs.
<!-- @since v3.0.0-alpha -->

### Functions That Can Fail

`Minigraf::try_register_predicate(name, f)` and `Minigraf::try_register_aggregate(name, init, step, finalise)` take closures that return a `Result`, with `UdfError` as the error type:

```rust
use minigraf::{UdfError, Value};

db.try_register_predicate("email?", |v| match v {
    Value::String(s) => Ok(s.contains('@')),
    _ => Err(UdfError::new("not a string")),
})?;
```

A call that returns `Err` fails the whole query with `QRY-014`, ``user function `email?` failed: not a string``. It is never read as `false` or `nil`, and no later call of any user function is made for that query. A cursor treats it as any other read error: it returns the rows of the batches the query finished before the failure, then the error, then no more rows. Functions registered with `register_predicate` / `register_aggregate` never fail this way.

### Registration Snapshots and Re-Entry

A query reads its functions from the registry as it was when the query opened. A function registered later is not visible to a query or cursor that is already open; every query opened afterwards sees it.

No database lock is held while a user function runs, so a function may call back into its own database:

| From inside a user function | Outer query is a plain read | Outer query runs in `WriteTransaction::execute` |
|---|---|---|
| `execute` (query), `query`, `prepare`, `PreparedQuery::execute` / `query`, `fact_log` | Runs, on its own snapshot | `INT-001` |
| `execute` (`transact` / `retract` / `rule`), `begin_write` | Runs; the outer query does not see the write | `INT-001` |
| `checkpoint`, `verify`, `rebuild_indexes` | Runs | `INT-001` |
| `register_predicate` / `register_aggregate` and their `try_` forms | Runs; the outer query does not see the new function | Runs |
| A nested query that calls another user function | Runs | `INT-001` (the nested query is refused) |

Before v3.0.0-alpha a user function that registered a function, or that ran a checkpoint inside a write transaction, deadlocked.

### In the Browser

`BrowserDb.registerPredicate(name, fn)` and `BrowserDb.registerAggregate(name, { init, step, finish })` register JavaScript functions, synchronously. Each value arrives as a `{ type, value }` object: `type` is `'string'`, `'integer'` (`value` a `bigint`), `'float'`, `'boolean'`, `'ref'` (an entity UUID string), `'keyword'`, `'null'` (no `value`) or `'set'` (`value` an array of these). A predicate returns a boolean. `init()` returns an accumulator, `step(acc, value)` returns the next one, and `finish(acc, count)` returns the result as a plain value or a `{ type, value }` form, as a prepared query's binding takes it. The three are called with no `this`.

```javascript
db.registerPredicate('adult?', (v) => v.type === 'integer' && v.value >= 18n);
db.registerAggregate('product', {
  init: () => 1n,
  step: (acc, v) => acc * v.value,
  finish: (acc) => ({ type: 'integer', value: acc }),
});
```

A function that throws fails the query with `QRY-014` and the error's `message` (else `String(e)`), and so does a predicate that returns anything but a boolean, or a `finish` result that is not a value.

<!-- @until v3.0.0 -->
From inside a function, `query`, `prepare` and the `register*` methods run at once; `execute`, `checkpoint` and `importGraph` return a promise that starts only after the outer query has returned.
<!-- @end -->
<!-- @updated v3.0.0 -->
From inside a function, `query`, `prepare`, `beginWrite` and the `register*` methods run at once; `execute`, `checkpoint` and `importGraph` return a promise that starts only after the outer query has returned. The outer query does not see what a transaction from `beginWrite` commits. While a transaction is open, `query`, `prepare` and `beginWrite` throw `INT-001`.
<!-- @end -->

See [the browser section](use-cases#user-functions) of the use cases.

### In the other bindings

Every binding registers predicates and aggregates written in its own language. A predicate is called as `[(name ?v)]`, and an aggregate is used as `(name ?v)` in `:find` or with `:over`; each group or window partition gets its own accumulator.

```python
class Adult(minigraf.Predicate):          # Python
    def test(self, value):
        return isinstance(value, minigraf.Value.INT64) and value.value >= 18

db.register_predicate("adult?", Adult())
db.register_aggregate("product", Product())  # Product.accumulator() returns a minigraf.Accumulator
```

```kotlin
object Adult : MiniGrafPredicate {           // Kotlin (JVM and Android); Java implements the same interfaces
    override fun test(value: MiniGrafValue) = value is MiniGrafValue.Int64 && value.value >= 18
}
db.registerPredicate("adult?", Adult)
db.registerAggregate("product", Product)   // MiniGrafAggregate.accumulator() returns a MiniGrafAccumulator
```

```swift
final class Adult: MiniGrafPredicate {       // Swift: the protocols are AnyObject, Sendable
    func test(value: MiniGrafValue) throws -> Bool {
        if case .int64(let age) = value { return age >= 18 }
        return false
    }
}
try db.registerPredicate(name: "adult?", predicate: Adult())
```

```js
db.registerPredicate('adult?', (v) => v.type === 'integer' && v.value >= 18n)   // Node.js
db.registerAggregate('product', { init: () => 1n, step: (acc, v) => acc * v.value, finish: (acc) => acc })
```

```c
/* C: SQLite-style function pointer, user_data and destructor; values as JSON */
minigraf_register_predicate(db, "adult?", adult, NULL, NULL);
minigraf_register_aggregate(db, "product", product_new, product_step, product_finish,
                            free, NULL, NULL);
```

- **Values.** Python, Java, Android and Swift pass a `MiniGrafValue` (`minigraf.Value` in Python) and `finish` returns one. Node.js passes a `FactValue` (`{ type, value }`, as in the browser) and reads `finish`'s result as a bind value. C passes the value as JSON text (`{"type":"integer","value":30}`) and takes the result through `minigraf_udf_result`.
- **Failures.** A callback that throws (or, in C, returns -1) fails the query with `QRY-014`, raised as `MiniGrafError.Query` in the UniFFI bindings. Throw `MiniGrafUdfError.Failed(msg)` (`minigraf.UdfError.Failed` in Python) to choose the message; any other exception fails the call too, with its text as the message. Java, whose lambdas cannot throw that checked Kotlin exception, throws an unchecked one. Registering a name twice is `INT-040`; predicates and aggregates have separate names.
- **Lifecycle.** The database keeps each function until it and every cursor and prepared query opened from it are released. There is no unregister. In C, `destroy(user_data)` runs then, and `acc_free(acc)` runs when the query drops an accumulator. A query sees the functions registered when it opened.
- **Threading.** A callback runs on the thread that calls `execute` or a cursor's `next_batch`. In Python, Java, Android, Swift and C, queries on different threads may call the same object at once, so it must be thread-safe; Python's callback re-acquires the GIL. In Node.js a function runs on the JavaScript thread that registered it.
- **Re-entry.** A callback may query its own database, open another cursor, write or register another function, with the [rules above](#registration-snapshots-and-re-entry); the binding does not hold its lock on the database while the core runs. A callback must not use the cursor whose batch is running it: Python, Java, Android, Swift and C hold that cursor's lock, so the call can deadlock. Each call crosses the FFI once, so a function over many rows costs one call per value.

Each binding's README has the full example and its language's details.
<!-- @end -->

---

## Arithmetic & Predicate Expressions

Expression clauses appear in `:where` as a vector whose first element is a list `(op ...)`.

### Filter predicates

A filter clause keeps the current binding if the expression evaluates to a truthy value. No new variable is introduced.

```datalog
;; Comparison filters
[(< ?age 30)]
[(>= ?salary ?min-salary)]
[(= ?status :active)]
[(!= ?role :admin)]

;; Type predicate filters
[(string? ?name)]
[(integer? ?count)]
[(float? ?ratio)]
[(boolean? ?flag)]
[(nil? ?maybe)]

;; String predicate filters
[(starts-with? ?tag "work")]
[(ends-with? ?file ".rs")]
[(contains? ?bio "engineer")]
[(matches? ?email "^[^@]+@[^@]+$")]   ;; regex validated at parse time
```

<!-- @since v2.0.11 -->
`=` and `!=` compare as joins do: a keyword equals a ref to the entity it names, so
`[(= ?friend :bob)]` keeps a row whose `?friend` is a ref to `:bob`'s entity, as the
pattern `[?x :friend :bob]` matches it ([#744](https://github.com/project-minigraf/minigraf/issues/744)).
A keyword still equals only the same keyword, and `<`, `>`, `<=` and `>=` on a keyword
or a ref keep no row.

<!-- @end -->

<!-- @updated v3.0.0-alpha -->
A filter is a list inside a vector. A bare list in `:where` is a rule call, and a rule's
name is a symbol that is neither a variable nor an operator, so `(< ?age 30)` without
the vector fails with `PRS-097`.

<!-- @end -->

### Arithmetic bindings

An arithmetic binding evaluates the expression and binds the result to an output variable.

```datalog
;; Basic arithmetic
[(+ ?price ?tax) ?total]
[(* ?price ?qty) ?subtotal]
[(- ?gross ?cost) ?profit]
[(/ ?total ?count) ?average]

;; Nested expressions
[(+ (* ?a 2) ?b) ?result]

;; Type predicate as binding (binds true or false)
[(integer? ?v) ?is-int]
[(string? ?v) ?is-str]
```

<!-- @updated v3.0.0-alpha -->
When another clause also binds the output variable, the binding is a test: the row is kept only if the result equals the variable's value (floats by IEEE `==`, so `0.0` equals `-0.0`; an integer never equals a float; NaN equals nothing), whatever order the planner runs the clauses in.

```datalog
;; [:a :age 30] [:b :age 40] [:p1 :score 41]
[:find ?a ?x :where [?e :age ?a] [:p1 :score ?x] [(+ ?a 1) ?x]]
;; => [40 41]

[(+ ?v 1) ?v]                     ;; never matches
[(* ?a 2) ?x] [(+ ?a ?a) ?x]      ;; both bind ?x: they must agree
```
<!-- @end -->

<!-- @until v3.0.0-alpha -->
An expression binding replaces the variable's value where the planner runs it, even when another clause also binds it.
<!-- @end -->

Combine with aggregation:

```datalog
(query [:find (sum ?total)
        :where [?e :order/price ?price]
               [?e :order/qty ?qty]
               [(* ?price ?qty) ?total]])
```

### Operators

**Comparison** (return `Boolean`): `<` `>` `<=` `>=` `=` `!=`

**Arithmetic** (return `Integer` or `Float`): `+` `-` `*` `/`

**String predicates** (return `Boolean`): `starts-with?` `ends-with?` `contains?` `matches?`

<!-- @until v3.0.0 -->
**Type predicates** (return `Boolean`): `string?` `integer?` `float?` `boolean?` `nil?`
<!-- @end -->
<!-- @since v3.0.0 -->
**Type predicates** (return `Boolean`): `string?` `integer?` `float?` `boolean?`
`nil?` `ref?` `keyword?`

`ref?` and `keyword?` inspect the representative value bound to a variable;
Keyword/Ref join equality is unchanged. A shared variable may represent a Ref
even when a matched edge stores a same-spelling Keyword. To select exact Ref
edges, bind the edge value to its own variable, guard it, then compare:
`[?c :reply-of ?edge] [(ref? ?edge)] [(= ?edge ?p)]`. The
[bounded cascade recipe](cookbook-application-workflows#cascade-delete-with-update)
executes this idiom. These are ordinary predicates usable in queries, rules and
prepared queries, including in bindings and the browser.
<!-- @end -->


<!-- @since v3.0.0-alpha -->
**Set predicates** (return `Boolean`): `in?` `not-in?` `any-in?` `all-in?` `none-in?` ([Sets](#sets))

<!-- @end -->

### Semantics

- `<` `>` `<=` `>=` require both operands to be numeric (`Integer` or `Float`); type mismatch → row silently dropped
- `=` / `!=` use structural equality; type mismatch returns `false` / `true` (not an error)
- `Integer + Float` → `Float` (widening promotion); integer `/` integer → integer (truncation)
- Division by zero → row silently dropped; NaN result → row silently dropped
- `is_truthy`: `Boolean(true)`, non-zero `Integer`, non-zero `Float` → true; everything else → false
- `matches?` pattern is validated at parse time; an invalid regex is a parse error
- Expressions inside `not` / `not-join` bodies are evaluated correctly

### Safety check

All `?var` references in an expression clause must be bound by earlier `:where` clauses. An unbound variable is a parse-time error.

---

<!-- @since v3.0.0-alpha -->
## Sets

### Set values

A set literal `#{...}` holds scalar literals: strings, numbers, booleans, `nil`, keywords
and `#uuid` refs. It is a value like any other: transact it, retract it, match it in a
pattern, compare it, join on it, group by it.

```datalog
(transact [[:alice :user/scopes #{:scope/read :scope/write}]
           [:bob   :user/scopes #{:scope/read}]])

(query [:find ?e :where [?e :user/scopes #{:scope/write :scope/read}]])
;; => alice — element order does not matter
```

- Duplicates are removed: `#{1 1 2}` is `#{1 2}`.
- Two elements are the same when they are equal values of the same type: `0.0` and
  `-0.0` are one element (`-0.0` is kept), every NaN is one element, `1` is not `1.0`,
  and a keyword is not a ref to the entity it names.
- A set cannot hold a set (`PRS-119`), and its elements are literals only: a variable,
  bind slot, vector, list or map inside is `PRS-120`. An unclosed `#{` is `PRS-121`.
- A stored set may take up to 4,068 bytes, counting each keyword element as 6 bytes and
  each ref as 10 (`WAL-003`). Sets in query text and bind values have no limit.
- Results show a set as `#{...}` in the REPL and as a JSON array in JSON output, in a
  fixed canonical order.

### Set predicates

| Predicate | Operands | True when |
|---|---|---|
| `(in? x S)` | value, set | `x` is an element of `S` |
| `(not-in? x S)` | value, set | `x` is not an element of `S` |
| `(any-in? A B)` | set, set | the sets share an element |
| `(all-in? A B)` | set, set | every element of `A` is in `B` |
| `(none-in? A B)` | set, set | the sets share no element |

```datalog
[(in? ?role #{:role/admin :role/owner})]          ;; filter
[(any-in? ?scopes #{:scope/write}) ?can-write]    ;; binds true or false
[(all-in? ?required ?granted)]                    ;; both operands variables
```

An operand can be a literal set, a set-valued attribute's variable or a bind slot.
Membership uses the element equality above. `in?` of an empty set is false and
`not-in?` true; `all-in?` and `none-in?` of an empty first set are true and `any-in?`
false. A set where a value is needed, or a value where a set is needed, is a type
mismatch: a filter drops the row and a binding binds nothing, so `not-in?` with a
second operand that is no set is never true. `contains?` stays a string predicate.
The five names cannot be registered as functions.

### `collect-set`

`[(collect-set ?e :attr) ?s]` binds, for each row, the set of the values of
`[?e :attr ?v]`: the values of a multi-valued attribute gathered into one set.

```datalog
(transact [[:alice :user/scope :scope/read] [:alice :user/scope :scope/write]
           [:bob   :user/scope :scope/read]])

(query [:find ?e
        :where [?e :user/role _]
               [(collect-set ?e :user/scope) ?s]
               [(in? :scope/write ?s)]])
;; => alice
```

- It reads the facts the pattern `[?e :attr ?v]` would match under the query's
  `:as-of` and `:valid-at`, retractions applied; it reads stored facts only, never a
  rule's derived ones.
- An entity with no value gives `#{}`, and the row is kept.
- `?e` must be bound by an earlier clause (`INT-018`); a keyword names its entity. The
  attribute is a keyword literal.
- It works in `:where`, rule bodies, `not-join` bodies and `or` branches. When `?s` is
  already bound, it keeps the rows where the two sets are equal.
- Missing output variable: `PRS-122`. Operands that are not a variable then an attribute
  keyword: `PRS-123`. A value found that is itself a set: `QRY-015` (match a set-valued
  attribute with a pattern instead). Inside another expression: `PRS-067`.
- The set counts toward `query_memory_limit` (`QRY-012`).

---
<!-- @end -->

## Recursive Rules

Rules define named relations that can be used in queries. They support recursion, enabling graph traversal.

```datalog
;; Define a rule
(rule [(reachable ?from ?to)
       [?from :connected ?to]])

;; Base + recursive case
(rule [(reachable ?from ?to)
       [?from :connected ?intermediate]
       (reachable ?intermediate ?to)])

;; Use the rule in a query
(query [:find ?dest
        :where (reachable :node-a ?dest)])
```

A rule invocation takes one or two arguments, for example `(tagged ?e)` or `(reachable ?a ?b)`. An invocation with more arguments fails at query time with `INT-028`.

<!-- @updated v3.0.0-alpha -->
A rule head is the rule's name followed by variables. A name that is a variable or an
operator fails with `PRS-105`, and a head argument that is not a variable, such as
`(rule [(r ?a :c) …])`, with `PRS-114`; bind the variable in the body instead,
`(rule [(r ?a ?x) [?a :edge ?x] [(= ?x :c)]])`.

The head's first argument is the entity of the fact the rule derives: it must bind a ref
or a keyword (which names an entity), or the query fails with `QRY-013`; the second
argument may bind any value. A head variable the body does not bind fails with `INT-022`.
Both hold for rules with `not`, `not-join`, `or` or `or-join` too, which before v3.0.0-alpha
dropped such rows silently. An `or` branch in a rule body can use predicates registered
with `register_predicate`, as the rest of the body can.

<!-- @end -->

Rules use semi-naive fixed-point evaluation. Cycles in the graph are handled correctly — the evaluator converges on the fixed point without infinite loops.

When a query binds at least one argument to a recursive rule, Minigraf automatically applies **magic sets rewriting** — the query is rewritten top-down to propagate bound values into the recursion, avoiding full-relation scans. No user action is required; the optimisation is transparent. Note: mutual recursion through negation is not rewritten and falls back to bottom-up evaluation.

### Family tree example

```datalog
(rule [(ancestor ?a ?d) [?a :parent ?d]])
(rule [(ancestor ?a ?d) [?a :parent ?m] (ancestor ?m ?d)])

(query [:find ?ancestor
        :where (ancestor :charlie ?ancestor)])
```

---

## Prepared Statements (Rust API)

Parse and validate a query once; execute it many times with different bind values — including temporal filters — without re-parsing it on each call. Each execution substitutes the values and plans the query with them.

### Syntax

`$identifier` tokens (dollar sign + identifier) are **bind slots** — named parameters substituted at execute time:

```datalog
;; Entity slot, as-of slot, valid-at slot
(query [:find ?status
        :as-of $tx
        :valid-at $date
        :where [$entity :employment/status ?status]])
```

### Bind slot positions and permitted types

<!-- @until v3.0.0-alpha -->
| Position | Permitted `BindValue` variants |
|---|---|
| Entity in pattern (`[$entity :attr ?v]`) | `Entity(Uuid)` |
| Value in pattern (`[?e :attr $val]`) | `Val(Value)` |
| `:as-of $tx` | `TxCount(u64)`, `Timestamp(i64)` |
| `:valid-at $date` | `Timestamp(i64)`, `AnyValidTime` |
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
| Position | Permitted `BindValue` variants |
|---|---|
| Entity in pattern (`[$entity :attr ?v]`) | `Entity(Uuid)`, `Val(Value::Ref(Uuid))` |
| Value in pattern (`[?e :attr $val]`), expression, rule argument | `Val(Value)`, `Entity(Uuid)` (as `Value::Ref`) |
| `:as-of $tx` | `TxCount(u64)`, `Timestamp(i64)` |
| `:valid-at $date` | `Timestamp(i64)`, `AnyValidTime` |

A missing bind value is `API-022`, a bind slot in an attribute position `API-023` (from `prepare`), and a bind value of the wrong kind for its slot `API-024`. Before v3.0.0-alpha these were `INT-033`, `INT-034` and `INT-035`.
<!-- @end -->

**Attribute position is not parameterisable** — the attribute decides which index a pattern reads, so it must be known when the query is prepared.

### API

```rust
use minigraf::{OpenOptions, BindValue, EntityId};

let db = OpenOptions::new().path("agents.graph").open()?;

// Prepare once — parses and validates the query
let pq = db.prepare(
    "(query [:find ?belief
             :as-of $tx
             :where [$entity :belief/value ?belief]])"
)?;

// Keywords map to UUIDv5 IDs in the OID namespace, including the leading colon.
let alice_id = EntityId::new_v5(&EntityId::NAMESPACE_OID, b":alice");
let bob_id = EntityId::new_v5(&EntityId::NAMESPACE_OID, b":bob");

// Execute many times — the bind values are substituted and the query runs
let r1 = pq.execute(&[
    ("tx",     BindValue::TxCount(50)),
    ("entity", BindValue::Entity(alice_id)),
])?;

let r2 = pq.execute(&[
    ("tx",     BindValue::TxCount(75)),
    ("entity", BindValue::Entity(bob_id)),
])?;
```

### Notes

- `PreparedQuery` holds `Arc` clones of the live fact store — each `execute()` sees the current state (including facts transacted after `prepare()`)
- `db.execute(str)` string API is unchanged — no breaking change
- `BindValue::AnyValidTime` is the programmatic equivalent of writing `:any-valid-time` in the query string
<!-- @since v3.0.0-alpha -->
- In the browser, `BrowserDb.prepare(text)` returns a `BrowserPreparedQuery` with `execute(bindings)` (JSON, like `execute`) and `query(bindings)` (a `BrowserCursor`). Bindings are an object of slot name to a boolean, a `number` (an integer when `Number.isInteger`, else a float), a `bigint`, a string, `null`, or a `{ type, value }` form for the other kinds: `{ type: 'float', value: 2 }`, `'keyword'`, `'ref'`, `'entity'`, `'txCount'`, `'timestamp'` and `{ type: 'anyValidTime' }`. See [Tutorial 8](tutorial-08-prepared-queries#in-the-browser).
<!-- @end -->
<!-- @since v3.0.0-alpha -->

### Cursors

`db.query(str)` and `pq.query(&binds)` return a `Cursor` that hands rows back in batches: `vars()`, `next_batch(max_rows)`, `close()`, and an iterator over rows. The answer is fixed when the cursor opens, so writes that commit while it is open do not change it. A cursor borrows nothing from the database handle: it can outlive it and move to another thread. Rows are computed as you ask for batches, under the same limits as `execute()`, so a later batch can fail after earlier ones succeeded. Closing the cursor stops the remaining work.

```rust
let mut cursor = db.query("(query [:find ?n :where [?e :person/name ?n]])")?;
while let Some(batch) = cursor.next_batch(1000)? {
    for row in batch.rows() {
        // ...
    }
}
```

`query()` accepts only queries: `transact`, `retract` and `rule` fail with `API-012`, and `db.query()` with bind slots fails with `API-010` (use `prepare()`). In the browser, `BrowserDb.query(datalog)` returns a `BrowserCursor` with `vars()`, `nextBatch(maxRows)` and `close()`.
<!-- @end -->

<!-- @since v3.0.0 -->
In Rust, `cursor.snapshot_version()?` returns the newest transaction number
that recorded a fact in the snapshot, or 0 for an empty history. Both
`db.query(...)` and `pq.query(...)` select the snapshot when the query opens.
Asking later, even after the last batch, gives the same version. The lookup
can fail without advancing the cursor. A later batch can still fail.
See [Comparing reads and commits](datalog-reference#comparing-reads-and-commits),
and [the same methods in the bindings and the browser](datalog-reference#read-and-commit-versions-in-the-bindings).
<!-- @end -->

---

## Explicit Transactions (Rust API)

```rust
let mut tx = db.begin_write()?;
tx.execute(r#"(transact [[:alice :person/age 31]])"#)?;
tx.execute(r#"(retract [[:alice :person/age 30]])"#)?;
tx.commit()?;   // or tx.rollback()
```

All operations within a `WriteTransaction` are atomic. On rollback or drop without commit, all changes are discarded.

<!-- @updated v3.0.0-alpha -->
When several statements in one `WriteTransaction` write the same `(entity, attribute, value)`, in any mix of `transact` and `retract`, the last of them decides it at commit. A fact retracted and then asserted again in one transaction is live after `commit()`, as it reads inside the transaction. Two windows of one fact in separate statements commit the later window. Two windows of one fact inside one `transact` fail with `API-011`; `tx.execute()` stages nothing for that statement and the transaction stays usable.
<!-- @end -->
<!-- @until v3.0.0-alpha -->
Known issue ([#477](https://github.com/project-minigraf/minigraf/issues/477)): the commit stamps every record with one transaction number, and a retraction always wins. A fact retracted and then asserted again in one `WriteTransaction` reads as live before `commit()` and is gone after it. Fixed in v3.0.0-alpha.
<!-- @end -->

<!-- @since v3.0.0 -->
### Typed transaction calls

`execute_with` parses each call; it is not a prepared statement. Binding names
omit `$`; unused names are ignored and duplicate names use the last binding.
Only `query` and `update` are accepted, even when the binding slice is empty.
Use `execute` for literal `transact`, `retract` and rule registration. Queries
through `execute_with` may call registered functions; updates may not.

This Rust example replaces a status, checks a slotted query, commits, then checks
the stored result (one `:ready` value):

```rust
use minigraf::{BindValue, Minigraf, QueryResult, Value};

fn main() -> Result<(), minigraf::MinigrafError> {
    let db = Minigraf::in_memory()?;
    let mut tx = db.begin_write()?;
    tx.execute("(transact [[:task :status :draft]])")?;
    tx.execute_with(
        "(update [:where [?e :status :draft]
                  :retract [[?e :status :draft]] :assert [[?e :status $next]]
                  :max-work 100 :max-writes 2])",
        &[("next", BindValue::Val(Value::Keyword(":ready".into())))],
    )?;
    let QueryResult::QueryResults { results, .. } = tx.execute_with(
        "(query [:find ?status :where [?e :status ?status] [(= ?status $wanted)]])",
        &[("wanted", BindValue::Val(Value::Keyword(":ready".into())))],
    )? else {
        panic!("expected query results");
    };
    assert!(results == vec![vec![Value::Keyword(":ready".into())]]);
    tx.commit()?;
    let QueryResult::QueryResults { results, .. } =
        db.execute("(query [:find ?status :where [:task :status ?status]])")?
    else {
        panic!("expected query results");
    };
    assert!(results == vec![vec![Value::Keyword(":ready".into())]]);
    Ok(())
}
```

`OwnedWriteTransaction::execute_with` has the same contract and may run on any
thread. A callback that reenters the database receives `INT-001`; a poisoned write
lock returns `API-001`. See the
[Rust API](https://docs.rs/minigraf/^3.0.0-alpha/minigraf/db/struct.WriteTransaction.html#method.execute_with)
for the shared contract and executable example.

### Comparing reads and commits

Use `commit_with_version()` on a `WriteTransaction` or `OwnedWriteTransaction`
when you need the number of your own write. `Some(v)` gives the `tx_count`
of all the facts it recorded, even a retraction of an absent fact. `None`
means the commit succeeded with no facts to record and used no number.
Use `commit()` as before if you do not need the number.

```rust
use minigraf::{Minigraf, MinigrafError};

fn main() -> Result<(), MinigrafError> {
    let db = Minigraf::in_memory()?;
    db.execute("(transact [[:alice :age 30]])")?;
    let query = "(query [:find ?age :as-of 1 :where [?e :age ?age]])";
    let before = db.query(query)?;

    let mut tx = db.begin_write()?;
    tx.execute("(transact [[:bob :age 42]])")?;
    let v = tx.commit_with_version()?.unwrap();

    let after = db.query(query)?;
    assert!(before.snapshot_version()? < v);
    assert!(after.snapshot_version()? >= v);
    Ok(())
}
```

Both queries return only Alice's age. The second read's history includes
Bob's age even though `:as-of 1` hides it. Within one open database, including
its clones, and before counter exhaustion, a read's version is at least `v`
exactly when its history includes that commit. Compare versions only within
that open database. A number can be reused after reopening.

Rules, registered functions and the default valid-time clock can change
answers without changing the version. Reads inside a write transaction
also see staged facts and have no public version.

A version does not verify durability. A read can see a commit before its
call returns or even if the call returns an error. An error gives no
version. See [Failures while running](durability#failures-while-running)
before retrying an uncertain write.

## Binding Transactions

### Typed updates in the bindings

Each example uses the binding's existing prepared-query values. The attribute
slot is a Keyword; the two budget slots are integers. With three draft tasks,
the update returns `{"ok":true}` and the typed query returns three `:ready`
values. These calls parse each statement, read earlier staging and leave all
changes staged until an explicit commit. On failure nothing is staged by that
statement; earlier statements stay, so a corrected retry can succeed.

**Python** — mapping and keyword arguments share the prepared-query conversion;
keyword arguments override the mapping:

```python
import json
import minigraf

UPDATE = """(update [:where [?e :task/status :draft]
    :retract [[?e :task/status :draft]] :assert [[?e $attr $next]]
    :max-work $work :max-writes $writes])"""
BINDINGS = dict(attr=minigraf.Value.KEYWORD(":task/status"),
                next=minigraf.Value.KEYWORD(":ready"), work=1000, writes=6)

db = minigraf.open("updates.graph")
with db.begin_write() as tx:
    tx.execute("(transact [[:a :task/status :draft] [:b :task/status :draft] [:c :task/status :draft]])")
    assert json.loads(tx.execute_with(UPDATE, BINDINGS, writes=6)) == {"ok": True}
    result = tx.execute_with("(query [:find ?s :where [?e :task/status ?s] [(= ?s $wanted)]])",
                             wanted=minigraf.Value.KEYWORD(":ready"))
    assert json.loads(result)["results"] == [[":ready"]] * 3
    tx.commit()
```

**Kotlin (JVM and Android)** — with an open `MiniGrafDb` named `db` and
`io.github.project_minigraf.minigraf.*` imported, the same vararg call works
on both platforms:

```kotlin
val update = """(update [:where [?e :task/status :draft]
    :retract [[?e :task/status :draft]] :assert [[?e ${'$'}attr ${'$'}next]]
    :max-work ${'$'}work :max-writes ${'$'}writes])"""
db.beginWrite().use { tx ->
    tx.execute("(transact [[:a :task/status :draft] [:b :task/status :draft] [:c :task/status :draft]])")
    tx.executeWith(update, "attr" to MiniGrafValue.Keyword(":task/status"),
        "next" to MiniGrafValue.Keyword(":ready"), "work" to 1000L, "writes" to 6L)
    tx.executeWith(
        "(query [:find ?s :where [?e :task/status ?s] [(= ?s ${'$'}wanted)]])",
        mapOf("wanted" to MiniGrafBindValue.Value(MiniGrafValue.Keyword(":ready"))))
    tx.commit()
}
```

**Swift** — with `MinigrafKit` imported and an open `MiniGrafDb` named `db`:

```swift
let update = """
    (update [:where [?e :task/status :draft]
        :retract [[?e :task/status :draft]] :assert [[?e $attr $next]]
        :max-work $work :max-writes $writes])
    """
let bindings: [String: (any MinigrafBindable)?] = [
    "attr": MiniGrafValue.keyword(value: ":task/status"),
    "next": MiniGrafValue.keyword(value: ":ready"), "work": 1000, "writes": 6,
]
try db.withWriteTransaction { tx in
    _ = try tx.execute(datalog: "(transact [[:a :task/status :draft] [:b :task/status :draft] [:c :task/status :draft]])")
    _ = try tx.executeWith(update, bindings)
    _ = try tx.executeWith("(query [:find ?s :where [?e :task/status ?s] [(= ?s $wanted)]])",
        ["wanted": MiniGrafValue.keyword(value: ":ready")])
    try tx.commit()
}
```

Python `with`, Kotlin `use` and Swift `withWriteTransaction` roll back on scope
exit unless explicitly committed.

**Node.js** — with an open `MiniGrafDb` named `db`; both methods return JSON strings:

```js
const UPDATE = `(update [:where [?e :task/status :draft]
  :retract [[?e $attr :draft]] :assert [[?e $attr $status]]
  :max-work $work :max-writes $writes])`
const bindings = {
  attr: { type: 'keyword', value: ':task/status' },
  status: { type: 'keyword', value: ':ready' },
  work: 1000,
  writes: 6
}
const tx = db.beginWrite({ chunkFacts: 2 })
try {
  tx.execute('(transact [[:a :task/status :draft] [:b :task/status :draft] [:c :task/status :draft]])')
  tx.executeWith(UPDATE, bindings)
  const ready = JSON.parse(tx.executeWith('(query [:find ?s :where [?e :task/status $status] [?e :task/status ?s] [(keyword? ?s)]])', bindings)).results
  tx.commit()
} finally {
  tx.rollback()
}
```

**C** — after staging the three draft tasks in an open `MiniGrafTx *tx`,
pass the existing JSON bind forms. A successful call clears the transaction's
last error; `NULL` bindings mean an empty map. The caller owns the result:

```c
const char *update_statement =
    "(update [:where [?e :task/status :draft]"
    " :retract [[?e $attr :draft]] :assert [[?e $attr $status]]"
    " :max-work $work :max-writes $writes])";
const char *update_bindings =
    "{\"attr\":{\"type\":\"keyword\",\"value\":\":task/status\"},"
    "\"status\":{\"type\":\"keyword\",\"value\":\":ready\"},\"work\":1000,\"writes\":6}";
char *result = minigraf_tx_execute_with(tx, update_statement, update_bindings);
if (result == NULL) {
    fprintf(stderr, "%s\n", minigraf_tx_last_error(tx));
} else {
    puts(result);
    minigraf_string_free(result);
}
```

The update remains staged; call `minigraf_tx_commit(tx)` to persist it, or
`minigraf_tx_rollback(tx)` to discard it, and release the handle with
`minigraf_tx_free(tx)`.

**Browser** — with an open `BrowserDb` named `db` (IndexedDB on the main thread,
or OPFS in a dedicated worker). Typed execution is synchronous; commit returns
a Promise:

```js
const UPDATE = `(update [:where [?e :task/status :draft]
  :retract [[?e :task/status :draft]] :assert [[?e $attribute $status]]
  :max-work $work :max-writes $writes])`
const bindings = {
  attribute: { type: 'keyword', value: ':task/status' },
  status: { type: 'keyword', value: ':ready' },
  work: 1000,
  writes: 6,
}

const tx = db.beginWrite()
tx.execute('(transact [[:a :task/status :draft] [:b :task/status :draft] [:c :task/status :draft]])')
const result = tx.executeWith(UPDATE, bindings)
const ready = JSON.parse(tx.executeWith(
  '(query [:find ?s :where [?e :task/status ?s] [(= ?s $wanted)] [(keyword? ?s)]])',
  { wanted: { type: 'keyword', value: ':ready' } },
)).results
await tx.commit()
```

The same lifecycle checks apply to typed execution: reentry from a callback
(or a JavaScript binding getter) is `INT-001`, and a finished or closed handle
is `API-018`, before binding conversion. Both budgets are mandatory; an
attribute slot needs a Keyword, while budget slots need nonnegative integers.
The [update errors](#atomicity-and-errors) and atomicity contract are shared with Rust.
The WASI npm package is the auto-commit REPL and cannot run updates (`API-028`);
use Rust compiled for WASI or a transaction-capable binding instead.

### Read and commit versions in the bindings

Every binding with write transactions has both methods, from v3.0.0. The
v3.0.0-alpha packages do not. The numbers mean the same as
[in Rust](#comparing-reads-and-commits), with the same limits.

| Language | Read version | Commit version | Nothing to record |
|---|---|---|---|
| Python | `cursor.snapshot_version()` → `int` | `tx.commit_with_version()` | `None` |
| Kotlin (JVM, Android) | `cursor.snapshotVersion()` → `ULong` | `tx.commitWithVersion()` | `null` |
| Java | `Minigraf.snapshotVersion(cursor)` → `BigInteger` | `Minigraf.commitWithVersion(tx)` | `null` |
| Swift | `cursor.snapshotVersion()` → `UInt64` | `tx.commitWithVersion()` | `nil` |
| Node.js | `cursor.snapshotVersion()` → `bigint` | `tx.commitWithVersion()` | `null` |
| C | `minigraf_cursor_snapshot_version(cursor, &read)` | `minigraf_tx_commit_with_version(tx, &has_version, &committed)` | `has_version` is false, `committed` is 0 |
| Browser | `cursor.snapshotVersion()` → `bigint` | `await tx.commitWithVersion()` | `undefined` |

Each example assumes an open, writable database named `db`. It writes a balance
and checks whether a later read includes that commit.

**Python**

```python
with db.begin_write() as tx:
    tx.execute("(transact [[:alice :balance 90]])")
    version = tx.commit_with_version()

with db.query("(query [:find ?b :where [:alice :balance ?b]])") as cursor:
    rows = list(cursor)
    included = version is not None and cursor.snapshot_version() >= version
```

**Kotlin (JVM and Android)**, with `io.github.project_minigraf.minigraf.*`
imported:

```kotlin
val version = db.beginWrite().use { tx ->
    tx.execute("(transact [[:alice :balance 90]])")
    tx.commitWithVersion()
}

db.query("(query [:find ?b :where [:alice :balance ?b]])").use { cursor ->
    val included = version != null && cursor.snapshotVersion() >= version
}
```

**Java** uses static methods, because it cannot call methods that return a
Kotlin `ULong`. Import `java.math.BigInteger` and
`io.github.project_minigraf.minigraf.*`, and catch or declare
`MiniGrafException`:

```java
try (MiniGrafWriteTransaction tx = db.beginWrite()) {
    tx.execute("(transact [[:alice :balance 90]])");
    BigInteger version = Minigraf.commitWithVersion(tx);
    try (MiniGrafCursor cursor = db.query("(query [:find ?b :where [:alice :balance ?b]])")) {
        boolean included = version != null && Minigraf.snapshotVersion(cursor).compareTo(version) >= 0;
    }
}
```

**Swift**, with `MinigrafKit` imported:

```swift
let version = try db.withWriteTransaction { tx in
    _ = try tx.execute(datalog: "(transact [[:alice :balance 90]])")
    return try tx.commitWithVersion()
}

let cursor = try db.query(datalog: "(query [:find ?b :where [:alice :balance ?b]])")
if let version, try cursor.snapshotVersion() >= version {
    // This read includes the commit.
}
```

**Node.js**

```js
const tx = db.beginWrite()
let version
try {
  tx.execute('(transact [[:alice :balance 90]])')
  version = tx.commitWithVersion()
} finally {
  tx.rollback()
}

const cursor = db.query('(query [:find ?b :where [:alice :balance ?b]])')
const rows = [...cursor]
const included = version !== null && cursor.snapshotVersion() >= version
```

**C**, with `minigraf.h` included. Both functions return 0 on success and -1 on
error, and an error leaves the outputs unchanged. Check each statement before
committing: a failed one stages nothing, and the commit can still succeed.

```c
bool included = false;
MiniGrafTx *tx = minigraf_begin_write(db, NULL);
char *result = tx ? minigraf_tx_execute(tx, "(transact [[:alice :balance 90]])") : NULL;
bool has_version;
uint64_t committed, read;
if (result && minigraf_tx_commit_with_version(tx, &has_version, &committed) == 0 && has_version) {
    MiniGrafCursor *cursor = minigraf_query(db, "(query [:find ?b :where [:alice :balance ?b]])");
    included = cursor && minigraf_cursor_snapshot_version(cursor, &read) == 0 && read >= committed;
    minigraf_cursor_free(cursor);
}
minigraf_string_free(result);
minigraf_tx_free(tx);
```

**Browser**

```js
const tx = db.beginWrite()
let version
try {
  tx.execute('(transact [[:alice :balance 90]])')
  version = await tx.commitWithVersion()
} finally {
  tx.rollback()
}

const cursor = db.query('(query [:find ?b :where [:alice :balance ?b]])')
const included = version !== undefined && cursor.snapshotVersion() >= version
cursor.close()
```

The read version stays available after the last row. While rows remain, a failed
lookup can be retried. If the lookup made at the end of the rows fails, the
native bindings return that error from then on; the rows are not affected.

Asking for the version of a closed cursor is `API-018`:

- In Python, Swift, Node.js and the browser, after `cursor.close()`.
- In Kotlin and Java, after `cursor.release()`.
- In C, Node.js and the browser, also after the database is closed.

A freed C handle, a browser object after `free()`, and a Kotlin or Java object
after `close()` or `use` are gone, not closed. Do not call them.

In the native bindings, a registered function that asks for the version of the
cursor running it gets the error "the cursor is already reading a batch". In the
browser the call throws too, and unless the function catches the error the query
fails with `QRY-014`.

In the browser, `commitWithVersion()` settles as `commit()` does. When you call
`importGraph()`, discard every earlier commit number, including one from a
`commitWithVersion()` that is still pending, even if the import rejects.

Once an import has replaced the data, every query prepared before it, and any
query derived from one, fails with `API-018`. Call `prepare()` again to read the
imported data. In memory and IndexedDB modes, a cursor that was already open
keeps returning its rows from the old data, but its `snapshotVersion()` is
`API-018`. Both apply even if the import rejects because its IndexedDB write
failed. In OPFS mode the import closes earlier cursors too.

The WASI npm package has no cursors or transaction handles, so it has no
versions.
<!-- @end -->

---

## REPL Commands

Run `cargo run --bin minigraf` to start the interactive REPL.

```
minigraf> (transact [[:alice :person/name "Alice"]])
minigraf> (query [:find ?name :where [?e :person/name ?name]])
minigraf> (rule [(friend-of-friend ?a ?c) [?a :friend ?b] [?b :friend ?c]])
```

Multi-line input is supported — press Enter on an incomplete expression to continue on the next line. Lines starting with `;` are comments. `Ctrl-D` exits.

---

## Constraints and Limits

<!-- @until v3.0.0-alpha -->
- **Max fact size (file-backed)**: 4 080 serialised bytes per fact. Facts that exceed this are rejected at insertion with a clear error. In-memory databases have no limit.
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
- **Max value sizes (file-backed)**: a string value up to 4,068 bytes, whatever the rest of the fact; an attribute name or keyword value up to 1,024 bytes. Both are checked when the transaction is written and fail with `WAL-003`, which names the value. In-memory databases have no limit.
<!-- @end -->
- **Entities**: UUIDs internally; keywords in the REPL resolve to stable per-session UUIDs.
- **Timestamps**: UTC only (`"2024-01-15T10:00:00Z"` or date-only `"2024-01-15"`).
- **Rule arity**: rule invocations take one or two arguments (`INT-028` otherwise).
- **Stratified negation** (`not` / `not-join`) supported.
<!-- @until v3.0.0-alpha -->
- **Scalar aggregation** (`count`, `count-distinct`, `sum`, `sum-distinct`, `min`, `max`, `:with`) supported.
<!-- @end -->
<!-- @updated v3.0.0-alpha -->
- **Scalar aggregation** (`count`, `count-distinct`, `sum`, `sum-distinct`, `avg`, `min`, `max`, `:with`) supported.
<!-- @end -->
- **Arithmetic & predicate expressions** (`[(< ?v 100)]`, `[(+ ?a ?b) ?c]`, string/type predicates) supported.
- **Disjunction** (`or` / `or-join`) supported — see [Disjunction](#disjunction) above.
- **User-defined aggregate functions** (`register_aggregate`) usable in `:find` grouping and `:over` window clauses — see [User-Defined Functions](#user-defined-functions) above.
- **User-defined predicate functions** (`register_predicate`) usable in `[(name? ?var)]` `:where` clauses — see [User-Defined Functions](#user-defined-functions) above.
- **Prepared statements** (`db.prepare(str)` → `PreparedQuery`) — parse once, execute many times with named `$slot` bind values — see [Prepared Statements](#prepared-statements-rust-api) above.
