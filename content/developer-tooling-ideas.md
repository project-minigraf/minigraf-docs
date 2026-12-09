---
title: Developer Tooling Ideas
nav: Tooling ideas
section: Reference
order: 45
---
This page collects ideas for developer tools that could be built on Minigraf. None of them exist as official tools. Each section describes the problem, why Minigraf fits, a fact schema to start from, and queries you can run in the REPL today. If you build one of these, or something like it, tell us in an [issue](https://github.com/project-minigraf/minigraf/issues).

For the main deployment targets (AI agents, mobile, browser), see [Use Cases](use-cases).

## What these ideas share

These tools record facts about code, commits or runs. Store two times for each fact:

- **Valid time** is when something was true in the code or in the world: a commit, a release, the minute of an incident.
- **Transaction time** is when the tool learned it.

A vulnerability can be disclosed months after a release ships. A bisect can identify a bad commit weeks after it merged. A deploy log can arrive after the alert it explains. Record both times so you can query the earlier state and what the tool knew about it then.

Each example below runs in a fresh REPL session, in order. Transaction numbers in `:as-of` count from 1 in that session.

<!-- @until v3.0.0-alpha -->
> **v2.x:** two values of one entity and attribute written in one `transact` read back as one value ([#371](https://github.com/project-minigraf/minigraf/issues/371)). The examples on this page never do that, so they run on every version. Keep it in mind when you extend them.
<!-- @end -->

## Git sidecar

A bi-temporal sidecar for git repositories. It sits beside git, keyed by commit hash, and adds what git lacks: history by code entity instead of by line, facts learned after a commit, a durable record of branch moves, and help with merge conflicts. Several other ideas on this page attach their facts to the same commit and entity index.

**Why keep Git.** The sidecar would store these facts separately from version control. Teams can keep using their existing Git host, CI and editors.

**Git's real blind spots.** Git is not simply "one time axis". Its history is a graph of snapshots, and each commit has an author date and a committer date. The gaps are elsewhere:

- **The history of the history is lost.** Branches are pointers that move. After a force-push or a rebase, the old state of a branch is gone from the shared repository. The reflog keeps it on one machine only, and it expires.
- **Facts learned later have no good home.** "This commit introduced bug 812" is learned weeks after the commit. Git notes can hold it, but they are rarely pushed and have no history of their own.
- **Git tracks lines, not things.** It has no idea what a function is. It guesses renames and moves.
- **Search is slow and text-only.** `git log -S`, `git log -L`, `--grep` and `blame` scan history on every query, cannot be combined, and lose a function that moves to another file.

### Conflict help

This is the pain developers feel every day. A sidecar cannot change how git merges, but it can plug in through merge drivers, `git mergetool` and hooks, and supply the knowledge a merge lacks.

- **Early warnings.** Index every pushed branch and the functions it touches. Warn when two open branches change the same function, before either merges.
- **Semantic conflicts.** Branch A renames a function. Branch B adds a call to the old name. Git sees no conflict, both branches pass CI on their own, and the merged build breaks. With a call graph per branch, this is one query.
- **Shared resolution memory.** Git's `rerere` remembers resolutions on one machine only. Store each conflict and its resolution, keyed by content hash, and share them across the team and CI. If a resolution later proves wrong, record that, so it is no longer offered, while the history stays.
- **Reviewable resolutions.** Code written while resolving a conflict hides in the merge commit, and reviewers rarely look there. Record what each resolution changed beyond picking a side. Later, ask which bugs trace back to a conflict resolution.
- **Moves across files.** Syntax-aware merge drivers such as Mergiraf already handle many cases inside one file. The sidecar adds identity across files, so an edit can follow a function that moved.

Rebasing long stacks of commits is a different problem. Jujutsu solves it properly by treating conflicts as first-class objects. A sidecar can soften it with shared resolutions, and can work alongside Jujutsu.

### History index

Build the index once, one commit at a time, so queries never scan history. It answers questions git cannot:

- Every change to this function, across renames and moves between files.
- When did this function's signature last change, and which callers changed in the same commit? Which did not?
- Which files or functions always change together?
- Which commits added an `unsafe` block, a new dependency or a new public API?
- When did this error message first appear, and where is it used now?
- Whose changes still survive in this code?

MergeStat runs SQL over git history, Sourcegraph searches diffs, and CodeQL analyses one snapshot deeply. None of them combine entity identity, history and facts learned later.

### Knowledge layer

- **Facts learned later.** Bugs introduced, reverts and their reasons, advisories, review status. Valid time is the commit; transaction time is when the fact was learned.
- **Ref history.** A server hook records every branch move, so a force-push no longer erases shared history.

### Where the facts come from

Use three sources, and record which tool produced each fact:

- **Tree-sitter for all of history.** Cheap, works on code that no longer builds, good enough for structure and function boundaries.
- **SCIP indexers in CI for main-branch commits.** SCIP was built to index commits for code navigation. Indexers exist for Rust (`rust-analyzer scip`), Java, TypeScript, Python, C, C++ and more. They give compiler-quality references, call graphs and stable symbol names.
- **The developer's language server for their own branch.** It is already running. An editor plugin or a git hook sends facts for the branch on each commit or push. This is what makes early conflict warnings possible.

A live language server is a poor fit for history: it works on one checkout, needs time to start for each commit, and needs the project to build, which old commits often no longer do.

When a new indexer reprocesses an old commit, it records new facts for the same valid time and a later transaction time. Use `:as-of` to recover what the old indexer reported.

### Example

A function moves to another file. Each fact's valid time starts at the commit that made it true.

```datalog
(transact {:valid-from "2026-01-10"} [[:fn-parse-header :fn/name "parse_header"]])
(transact {:valid-from "2026-01-10" :valid-to "2026-03-02"} [[:fn-parse-header :fn/file "src/http.rs"]])
(transact {:valid-from "2026-03-02"} [[:fn-parse-header :fn/file "src/http/header.rs"]])

;; Where has this function lived, and since when?
(query [:find ?file ?from
        :valid-at :any-valid-time
        :where [:fn-parse-header :fn/file ?file]
               [:fn-parse-header :db/valid-from ?from]])
;; => "src/http.rs"        1768003200000   (2026-01-10)
;;    "src/http/header.rs" 1772409600000   (2026-03-02)
```

Two open branches, indexed against main. One renames the function, the other adds a call to it:

```datalog
(transact [[:chg-1 :change/branch "feature/rename-parser"]
           [:chg-1 :change/renames :fn-parse-header]
           [:chg-2 :change/branch "feature/retry"]
           [:chg-2 :change/adds-call-to :fn-parse-header]])

;; Semantic conflicts between open branches
(query [:find ?renamed-on ?called-on ?fn
        :where [?a :change/renames ?f]
               [?b :change/adds-call-to ?f]
               [?a :change/branch ?renamed-on]
               [?b :change/branch ?called-on]
               [?f :fn/name ?fn]])
;; => "feature/rename-parser" "feature/retry" "parse_header"
```

A bisect finds, weeks later, that a commit introduced a bug. The fact is about the commit, so its valid time is the commit's:

```datalog
(transact {:valid-from "2026-03-02"} [[:c-4f1a :commit/sha "4f1a9c2"]
                                      [:c-4f1a :commit/touches :fn-parse-header]])
(transact {:valid-from "2026-03-02"} [[:c-4f1a :commit/introduced :bug-812]
                                      [:bug-812 :bug/title "Header values cut at 1 KB"]])

;; What did we know before the bisect (transaction 5)?
(query [:find ?sha ?bug
        :as-of 5
        :where [?c :commit/introduced ?b]
               [?c :commit/sha ?sha]
               [?b :bug/title ?bug]])
;; => no results

;; What do we know now?
(query [:find ?sha ?bug
        :where [?c :commit/introduced ?b]
               [?c :commit/sha ?sha]
               [?b :bug/title ?bug]])
;; => "4f1a9c2" "Header values cut at 1 KB"
```

### Design issues

- **Scale.** A snapshot per commit explodes. Store only changes: each version of a function is valid from one commit until the next change. A large monorepo can still reach billions of facts.
- **History is a graph; valid time is a line.** Branches and merges do not map to one timeline. A practical start is the main branch's first-parent history as the valid-time axis, with other branches as overlays, as in the example above. This needs real design work.
- **Symbol identity.** Symbol names from SCIP or a language server stay stable only while the name does. Renames and moves need matching, for example by comparing function bodies. Store each match with a confidence score, so a wrong match can be corrected later.
- **Never replay a resolution blindly.** The code around it may have changed. Offer it, run the tests, and never apply it silently.
- **Server-side work.** Watching every pushed branch means running next to the git host, not only on laptops.
- **Not everything needs two time axes.** Early warnings and cross-file merges mostly need the graph. Shared resolutions, facts learned later and ref history are where the two axes earn their place.

## Supply chain history

Store each release's full dependency tree, and add vulnerability and license findings as they are published:

- **Valid time** is when a release contained a package version.
- **Transaction time** is when you learned something about that package.

For example, an advisory can arrive after the affected release has shipped.

**Questions it answers**

- Which releases shipped with this package version, directly or through another package?
- When the release shipped, did we already know the version was vulnerable?
- How long did each affected release stay in use after the advisory was known?

**Queries.** Use a recursive rule to follow transitive dependencies. Query `:as-of` to see what you knew at ship time, and `:valid-at` to see what was in the release. A tracker could read dependencies from CycloneDX or SPDX SBOMs and lockfiles and read vulnerability findings from OSV advisories. It could link releases to commits in the [Git sidecar](#git-sidecar).

**Schema sketch.** Releases and packages share one `:depends-on` attribute, so one rule follows the whole tree. Advisories carry `:advisory/affects`.

```datalog
;; Transactions 1 and 2: release 1.4.0 ships on 2026-02-01.
(transact {:valid-from "2026-02-01"} [[:app-1-4 :release/tag "1.4.0"]
                                      [:app-1-4 :depends-on :http-2-3]])
(transact {:valid-from "2026-02-01"} [[:http-2-3 :package/name "http 2.3"]
                                      [:http-2-3 :depends-on :log-2-14]
                                      [:log-2-14 :package/name "log 2.14"]])

;; Transaction 3: months later, an advisory is published. The flaw
;; existed since the package's own release, so that is its valid time.
(transact {:valid-from "2025-11-01"} [[:adv-77 :advisory/id "ADV-2026-077"]
                                      [:adv-77 :advisory/affects :log-2-14]])

(rule [(dep ?a ?b) [?a :depends-on ?b]])
(rule [(dep ?a ?b) [?a :depends-on ?m] (dep ?m ?b)])

;; Did we know at ship time?
(query [:find ?tag ?pkg ?adv
        :as-of 2
        :valid-at "2026-02-01"
        :where [?r :release/tag ?tag]
               (dep ?r ?p)
               [?a :advisory/affects ?p]
               [?a :advisory/id ?adv]
               [?p :package/name ?pkg]])
;; => no results

;; Was the release affected, as we know now?
(query [:find ?tag ?pkg ?adv
        :valid-at "2026-02-01"
        :where [?r :release/tag ?tag]
               (dep ?r ?p)
               [?a :advisory/affects ?p]
               [?a :advisory/id ?adv]
               [?p :package/name ?pkg]])
;; => "1.4.0" "log 2.14" "ADV-2026-077"
```

## Test impact and flaky tests

Store which tests cover which code, and every test result per commit. Large CI systems build this in-house. A small team could keep it in one file.

**Questions it answers**

- Which tests must run for this change? This is reverse reachability from the changed functions.
- Is this test flaky, or did it start failing at a real commit?
- Which code had no covering test in a given release?

**Why Minigraf fits.** Test selection is a graph traversal from changed code to the tests that reach it, through call edges. Telling flaky from broken needs result history across commits. Coverage and calls come from the [git sidecar](#git-sidecar) index.

**Schema sketch.** `:covers` links a test to a function; `:calls` links functions. Each run is an entity with `:run/test`, `:run/commit` and `:run/outcome`.

```datalog
(transact [[:fn-auth :fn/name "check_token"]
           [:fn-cart :fn/name "add_to_cart"]
           [:fn-cart :calls :fn-auth]
           [:t-login :test/name "test_login"]
           [:t-login :covers :fn-auth]
           [:t-cart :test/name "test_cart"]
           [:t-cart :covers :fn-cart]
           [:fn-fmt :fn/name "format_price"]
           [:t-fmt :test/name "test_format"]
           [:t-fmt :covers :fn-fmt]])

(rule [(calls ?a ?b) [?a :calls ?b]])
(rule [(calls ?a ?b) [?a :calls ?m] (calls ?m ?b)])
(rule [(reaches ?t ?f) [?t :covers ?f]])
(rule [(reaches ?t ?f) [?t :covers ?m] (calls ?m ?f)])

;; check_token changed. Which tests must run?
(query [:find ?test
        :where [?f :fn/name "check_token"]
               (reaches ?t ?f)
               [?t :test/name ?test]])
;; => "test_login", "test_cart"

(transact [[:run-1 :run/test :t-cart]
           [:run-1 :run/commit "4f1a9c2"]
           [:run-1 :run/outcome "pass"]
           [:run-2 :run/test :t-cart]
           [:run-2 :run/commit "4f1a9c2"]
           [:run-2 :run/outcome "fail"]
           [:run-3 :run/test :t-login]
           [:run-3 :run/commit "4f1a9c2"]
           [:run-3 :run/outcome "fail"]])

;; Tests that both passed and failed on the same commit
(query [:find ?test ?commit
        :where [?a :run/test ?t]
               [?a :run/commit ?commit]
               [?a :run/outcome "pass"]
               [?b :run/test ?t]
               [?b :run/commit ?commit]
               [?b :run/outcome "fail"]
               [?t :test/name ?test]])
;; => "test_cart" "4f1a9c2"
```

`test_login` failed but never passed on that commit, so it is broken, not flaky.

## AI code provenance

Record the code an AI agent wrote, the task and model it used, and each later human edit. Keep earlier versions queryable.

**Questions it answers**

- Which code in this release is still unedited agent output?
- Which bugs trace back to code written for a given task or by a given model?
- Who last changed this function, and what did it look like before?

**Queries.** A query can list edits by joining edit records to a code unit. A tool could link units from the [Git sidecar](#git-sidecar) to tasks, commits and bug reports, and correlate exported records with [decision telemetry](#decision-telemetry) and agent records using the same IDs.

**Schema sketch.** A code unit carries `:unit/name`, `:unit/author`, `:unit/model` and `:unit/task`. Each edit is an entity with `:edit/unit` and `:edit/author`. Bugs carry `:bug/traced-to`.

```datalog
(transact [[:u-1 :unit/name "billing::apply_discount"]
           [:u-1 :unit/author "agent"]
           [:u-1 :unit/model "model-a"]
           [:u-1 :unit/task "TASK-118"]
           [:u-2 :unit/name "billing::round_total"]
           [:u-2 :unit/author "agent"]
           [:u-2 :unit/model "model-a"]
           [:u-2 :unit/task "TASK-118"]
           [:u-3 :unit/name "billing::tax_rate"]
           [:u-3 :unit/author "dana"]])
(transact [[:edit-1 :edit/unit :u-2]
           [:edit-1 :edit/author "dana"]])
(transact [[:bug-9 :bug/title "Discount applied twice"]
           [:bug-9 :bug/traced-to :u-1]])

;; Agent-written code that no person has edited
(query [:find ?name
        :where [?u :unit/author "agent"]
               [?u :unit/name ?name]
               (not-join [?u] [?e :edit/unit ?u])])
;; => "billing::apply_discount"

;; Trace a bug back to the task and model that wrote the code
(query [:find ?bug ?task ?model
        :where [?b :bug/traced-to ?u]
               [?b :bug/title ?bug]
               [?u :unit/task ?task]
               [?u :unit/model ?model]])
;; => "Discount applied twice" "TASK-118" "model-a"
```

## Migration tracker

Track a long refactor, such as moving every call site off an old API. A scanner finds each call site on every commit and records it with its file and owner. The store holds the whole history of the migration.

**Questions it answers**

- How many call sites remain per team, and how has that changed over time?
- Did anyone add new uses of the old API after the migration started?
- Which sites remain right now?

**Queries.** Use `:valid-at` to count remaining call sites at each commit and `:as-of` to see what the scanner knew at the time. Join call sites to files and owners when assigning work. The tracker could import call sites from the [Git sidecar](#git-sidecar) index.

**Schema sketch.** A call site carries `:site/file`, `:site/owner` and `:site/api`. Its valid time is the time the call existed in the code: a migrated site gets a `:valid-to`.

```datalog
;; The migration starts on 2026-05-01. Site s-1 is migrated on 2026-06-10.
(transact {:valid-from "2026-05-01"}
          [[:s-1 :site/file "src/pay/charge.rs"]
           [:s-1 :site/owner "payments"]
           [:s-1 :site/api "old_client" {:valid-from "2026-05-01" :valid-to "2026-06-10"}]
           [:s-2 :site/file "src/search/index.rs"]
           [:s-2 :site/owner "search"]
           [:s-2 :site/api "old_client"]
           [:s-3 :site/file "src/pay/refund.rs"]
           [:s-3 :site/owner "payments"]
           [:s-3 :site/api "old_client"]])

;; On 2026-07-01, someone adds a new use.
(transact {:valid-from "2026-07-01"}
          [[:s-4 :site/file "src/pay/payout.rs"]
           [:s-4 :site/owner "payments"]
           [:s-4 :site/api "old_client"]])

;; Remaining sites per team on 2026-06-15
(query [:find ?owner (count ?s)
        :valid-at "2026-06-15"
        :where [?s :site/api "old_client"]
               [?s :site/owner ?owner]])
;; => "payments" 1, "search" 1

;; Uses added after the migration started
(query [:find ?file ?from
        :valid-at :any-valid-time
        :where [?s :site/file ?file]
               [?s :site/api "old_client"]
               [?s :db/valid-from ?from]
               [(> ?from 1777593600000)]])   ;; 2026-05-01 in Unix ms
;; => "src/pay/payout.rs" 1782864000000
```

## Architecture rules over history

Write architecture rules as Datalog, such as "the domain layer may not depend on the web layer, directly or through any chain", and check them against the module graph of every commit. Tools such as ArchUnit check one snapshot. With history, you also see when a rule was first broken and how the graph drifted.

**Questions it answers**

- Which forbidden dependency paths exist right now?
- At which commit did each violation first appear?
- How has coupling between two areas grown over the last year?

**Why Minigraf fits.** "Directly or through any chain" is reachability, which recursive rules handle well. Valid time per commit gives the history without storing a copy of the graph per commit.

**Schema sketch.** A module carries `:module/name` and `:module/layer`; `:imports` links modules. Each import is valid from the commit that added it until the commit that removed it.

```datalog
(transact {:valid-from "2026-01-05"}
          [[:m-web :module/name "web"]
           [:m-web :module/layer "web"]
           [:m-web :imports :m-domain]
           [:m-domain :module/name "domain"]
           [:m-domain :module/layer "domain"]
           [:m-domain :imports :m-util]
           [:m-util :module/name "util"]
           [:m-util :module/layer "shared"]])

;; A commit on 2026-04-02 makes a shared helper import the web layer.
(transact {:valid-from "2026-04-02"} [[:m-util :imports :m-web]])

(rule [(depends ?a ?b) [?a :imports ?b]])
(rule [(depends ?a ?b) [?a :imports ?m] (depends ?m ?b)])

;; Domain code that reaches the web layer, the day before
(query [:find ?from ?to
        :valid-at "2026-04-01"
        :where [?a :module/layer "domain"]
               (depends ?a ?b)
               [?b :module/layer "web"]
               [?a :module/name ?from]
               [?b :module/name ?to]])
;; => no results

;; The same rule, the day after
(query [:find ?from ?to
        :valid-at "2026-04-03"
        :where [?a :module/layer "domain"]
               (depends ?a ?b)
               [?b :module/layer "web"]
               [?a :module/name ?from]
               [?b :module/name ?to]])
;; => "domain" "web"
```

Run the rule at each commit's valid time. The first commit with results introduced the violation, even though the import that broke the rule was in another module.

## Codebase map

Keep a small map of a codebase's components next to the code, and compare it with the real code at every commit. The main goal is to help people learn a new codebase. The hard part of a new codebase is often the mess of links between components, not any single file.

Most teams have an architecture. It lives in someone's head or in an old wiki diagram. The code drifts away from it one shortcut at a time. Nothing fails when that happens, so nobody notices. A map that the build checks cannot drift without someone seeing it.

Each component gets a short block in the repository:

```
component billing
  purpose: Turns usage records into invoices
  owns:    src/billing/**
  parent:  payments
  uses:    accounts
  writes:  invoices
```

A scanner reads each commit and records the real links: imports, calls, tables read or written, events sent or received. The tool then compares the two graphs. This is the reflexion model idea from Murphy, Notkin and Sullivan (1995). It gives three lists:

- **Expected and found.** The map and the code agree.
- **Found but not expected.** The code has a link the map does not declare. This list is a map of the spaghetti.
- **Expected but missing.** The map declares a link the code does not have. The map is out of date, or the work is not done.

For a newcomer, this is a good way to learn. Guess the structure, write it down, and let the tool show where the guess is wrong.

**Questions it answers**

- What does this component do, and what does it talk to?
- Which links exist in the code but not in the map?
- Which declared links have no code behind them?
- Which components share a table or an event, with no import between them?
- Which components in one subsystem depend on components in another?
- When did an undeclared link first appear?
- Which parts of the map has nobody checked yet?

**How this differs from [architecture rules](developer-tooling-ideas#architecture-rules-over-history).** Rules can forbid a path between layers. The map describes components, their purpose and their owners. Compare it with dependencies found in the code. Architecture rules can use those same facts.

**Why Minigraf fits.**

- The declared map and the extracted links are both facts in one store. The three lists are joins, and the two "not" lists use `not-join`.
- Use a recursive rule to find a component's parents. That lets readers view dependencies at the subsystem level or inspect the individual components they connect.
- Valid time is the commit where a link or a map entry became true, so you can see how the code and the map drifted apart.
- Transaction time is when the tool or a person learned a fact. A runtime trace found this week can add a link that was true for months. A fix to the map keeps the old belief, so you can see what the team thought the structure was at any point.

**Schema sketch.** A component carries `:component/name`, `:component/purpose`, an optional `:component/parent`, `:component/uses` refs to the components it may use, and `:component/source` (`"llm-draft"` or `"confirmed"`). A module (a file or package) carries `:module/path` and `:module/owner`, and the scanner adds `:imports` refs and the tables it reads or writes. Each fact is valid from the commit that added it. The three blocks in this section run in one session, in order.

```datalog
;; Transaction 1: the map
(transact {:valid-from "2026-01-05"}
          [[:c-payments :component/name "payments"]
           [:c-payments :component/source "llm-draft"]
           [:c-billing :component/name "billing"]
           [:c-billing :component/purpose "Turns usage records into invoices"]
           [:c-billing :component/parent :c-payments]
           [:c-billing :component/uses :c-accounts]
           [:c-billing :component/source "llm-draft"]
           [:c-refunds :component/name "refunds"]
           [:c-refunds :component/parent :c-payments]
           [:c-refunds :component/uses :c-billing]
           [:c-refunds :component/source "llm-draft"]
           [:c-reports :component/name "reports"]
           [:c-reports :component/uses :c-billing]
           [:c-reports :component/source "llm-draft"]
           [:c-accounts :component/name "accounts"]
           [:c-accounts :component/source "llm-draft"]])

;; Transaction 2: what the scanner found in the code
(transact {:valid-from "2026-01-05"}
          [[:m-invoice :module/path "src/billing/invoice.rs"]
           [:m-invoice :module/owner :c-billing]
           [:m-invoice :imports :m-lookup]
           [:m-invoice :module/writes "invoices"]
           [:m-lookup :module/path "src/accounts/lookup.rs"]
           [:m-lookup :module/owner :c-accounts]
           [:m-refund :module/path "src/refunds/refund.rs"]
           [:m-refund :module/owner :c-refunds]
           [:m-refund :imports :m-invoice]
           [:m-monthly :module/path "src/reports/monthly.rs"]
           [:m-monthly :module/owner :c-reports]
           [:m-monthly :module/reads "invoices"]])

;; Transaction 3: a commit on 2026-04-02 makes refunds call accounts directly
(transact {:valid-from "2026-04-02"} [[:m-refund :imports :m-lookup]])

;; Transactions 4 and 5: a person checks the billing entry
(retract [[:c-billing :component/source "llm-draft"]])
(transact {:valid-from "2026-01-05"} [[:c-billing :component/source "confirmed"]])

;; A link between two components, found in the code
(rule [(link ?a ?b) [?m :imports ?n]
                    [?m :module/owner ?a]
                    [?n :module/owner ?b]
                    [(!= ?a ?b)]])

;; Found but not expected, the day before and the day after
(query [:find ?from ?to
        :valid-at "2026-04-01"
        :where (link ?a ?b)
               (not-join [?a ?b] [?a :component/uses ?b])
               [?a :component/name ?from]
               [?b :component/name ?to]])
;; => no results

(query [:find ?from ?to
        :valid-at "2026-04-03"
        :where (link ?a ?b)
               (not-join [?a ?b] [?a :component/uses ?b])
               [?a :component/name ?from]
               [?b :component/name ?to]])
;; => "refunds" "accounts"

;; Expected but missing
(query [:find ?from ?to
        :valid-at "2026-04-03"
        :where [?a :component/uses ?b]
               (not-join [?a ?b] (link ?a ?b))
               [?a :component/name ?from]
               [?b :component/name ?to]])
;; => "reports" "billing"

;; A hidden link: one component writes a table another reads, with no import either way
(query [:find ?table ?writer ?reader
        :valid-at "2026-04-03"
        :where [?w :module/writes ?table]
               [?r :module/reads ?table]
               [?w :module/owner ?a]
               [?r :module/owner ?b]
               [(!= ?a ?b)]
               (not-join [?a ?b] (link ?a ?b))
               (not-join [?a ?b] (link ?b ?a))
               [?a :component/name ?writer]
               [?b :component/name ?reader]])
;; => "invoices" "billing" "reports"
```

The two lists explain each other. The map says reports uses billing, but no import backs it up. The shared table shows why: reports reads the invoices table directly. That is a real link the import graph cannot see, and the place to look first.

**Drilling down.** Roll links up to the top level to see how large areas talk to each other. Count the inner components behind each link to see how much of one area leans on another.

```datalog
;; The top-level area that holds a component (a component holds itself)
(rule [(inside ?c ?top) [?c :component/name ?n] [?top :component/name ?n]])
(rule [(inside ?c ?top) [?c :component/parent ?p] (inside ?p ?top)])

(query [:find ?from ?to (count ?a)
        :valid-at "2026-04-03"
        :where (link ?a ?b)
               (inside ?a ?x)
               (inside ?b ?y)
               [(!= ?x ?y)]
               (not-join [?x] [?x :component/parent ?p])
               (not-join [?y] [?y :component/parent ?q])
               [?x :component/name ?from]
               [?y :component/name ?to]])
;; => "payments" "accounts" 2
```

On 2026-04-01 the same query returns 1: only billing talked to accounts. The shortcut in refunds doubled the payments area's reach into accounts.

**Who checked the map.** An LLM can write the first map from an existing codebase. It is good at reading code, guessing boundaries and writing a one-line purpose for each box. A person then fixes the map, and a deterministic tool enforces it. The source fact shows which parts a person has checked.

```datalog
;; The map entries still unchecked, before and after the review
(query [:find ?name
        :as-of 3
        :where [?c :component/source "llm-draft"]
               [?c :component/name ?name]])
;; => "payments", "billing", "refunds", "reports", "accounts"

(query [:find ?name
        :where [?c :component/source "llm-draft"]
               [?c :component/name ?name]])
;; => "payments", "refunds", "reports", "accounts"
```

**Hidden links.** Imports show only the easy links. The real tangle often hides in links a static scan cannot see: two components that use one table, events on a message bus, global state, dependency injection, and config files that switch behavior. Record tables and events as facts, as the example does. For the rest, runtime traces (for example OpenTelemetry spans) can add found links, with a later transaction time than the commit they apply to.

**Precedents.** ArchUnit (Java), import-linter (Python) and dependency-cruiser (JavaScript) check architecture rules against one snapshot. Bazel visibility rules and Rust crate boundaries enforce some links at build time. C4 diagrams and Structurizr give a zoomable map, but nothing checks it against the code. Model Driven Architecture is a lesson in what to avoid: its models grew as large as the code and cost more to keep up than they saved.

**Limits.** Static analysis can miss runtime links, so a dependency on the "expected but missing" list might still exist. Keep the map to a few dozen components with one line of purpose each. Assign an owner and have CI flag differences between the map and the detected dependencies.

**Later.** A tool could generate implementation code from the map and check it against specified interfaces, state transitions, contracts and tests. The map does not depend on code generation.

## API and schema evolution

Store each version of an API or database schema as a graph of types and fields, and record which clients use which fields. Then compare versions and see who a change affects.

**Questions it answers**

- Which fields were removed, and when?
- Is this change breaking for any known client?
- Which clients used a field when it was removed?

**Queries.** Follow nested type references with a recursive rule. Record schema versions in valid time so you can compare them without separate database copies. Buf can already check Protobuf compatibility. This tool would also show when a change landed and which clients used the type at the version where it changed.

**Schema sketch.** A field carries `:field/name` and `:field/of` (its type). A client carries `:client/name` and `:client/uses`. A removed field's window ends at the version that removed it.

```datalog
(transact {:valid-from "2026-01-01"}
          [[:t-order :type/name "Order"]
           [:f-total :field/name "total"]
           [:f-total :field/of :t-order]])

;; coupon_code exists from v1 (2026-01-01) until v2 (2026-04-01).
(transact {:valid-from "2026-01-01" :valid-to "2026-04-01"}
          [[:f-coupon :field/name "coupon_code"]
           [:f-coupon :field/of :t-order]])

(transact {:valid-from "2026-02-01"}
          [[:client-ios :client/name "ios-app"]
           [:client-ios :client/uses :f-coupon]
           [:client-web :client/name "web-app"]
           [:client-web :client/uses :f-total]])

;; Removed fields, and the clients that used them
(query [:find ?client ?field ?removed
        :valid-at :any-valid-time
        :where [?f :field/name ?field]
               [?f :db/valid-to ?removed]
               [(< ?removed 9223372036854775807)]   ;; skip open-ended fields
               [?c :client/uses ?f]
               [?c :client/name ?client]])
;; => "ios-app" "coupon_code" 1775001600000   (2026-04-01)
```

## Incident timelines

Store deploys, config changes, feature flags and alerts as facts, for incident response and postmortems. Logs often arrive late, and early reports often get corrected. The two time axes keep both stories:

- **Valid time** is when something actually happened.
- **Transaction time** is when the team learned about it.

**Questions it answers**

- What did the on-call engineer see at 14:02?
- What was actually true at 14:02, now that the late data has arrived?
- Which deploys, configs and flags were live for this service, or anything it depends on, when the error rate rose?

These answers differ in most real incidents. Most tools keep only one of them.

**Queries.** Use transaction time for when an incident record arrived and valid time for when the event happened. Follow service dependencies to find upstream deploys and alerts. Keep each incident in its own file so you can attach it to a postmortem.

**Schema sketch.** A service carries `:service/name` and `:service/depends-on`. Deploys carry `:deploy/service` and `:deploy/version`; alerts carry `:alert/service` and `:alert/name`. Raw logs and metrics stay in their own stores; only events go in.

```datalog
;; Transaction 1: the service graph
(transact {:valid-from "2026-01-01"}
          [[:svc-api :service/name "api"]
           [:svc-api :service/depends-on :svc-auth]
           [:svc-auth :service/name "auth"]])

;; Transaction 2: the auth deploy at 13:55, recorded on time
(transact {:valid-from "2026-09-03T13:55:00Z"}
          [[:dep-41 :deploy/service :svc-auth]
           [:dep-41 :deploy/version "auth 2.8.1"]])

;; Transaction 3: the alert at 14:02
(transact {:valid-from "2026-09-03T14:02:00Z"}
          [[:alert-7 :alert/service :svc-api]
           [:alert-7 :alert/name "error rate above 5%"]])

;; Transaction 4: the api deploy at 14:00, whose log arrived late
(transact {:valid-from "2026-09-03T14:00:00Z"}
          [[:dep-88 :deploy/service :svc-api]
           [:dep-88 :deploy/version "api 4.12.0"]])

;; A service, and everything it depends on
(rule [(in-scope ?a ?b) [?a :service/name ?n] [?b :service/name ?n]])
(rule [(in-scope ?a ?b) [?a :service/depends-on ?m] (in-scope ?m ?b)])

;; What the on-call engineer could see when the alert fired
(query [:find ?version
        :as-of 3
        :valid-at "2026-09-03T14:02:00Z"
        :where [?api :service/name "api"]
               (in-scope ?api ?s)
               [?d :deploy/service ?s]
               [?d :deploy/version ?version]])
;; => "auth 2.8.1"

;; What was actually live at 14:02
(query [:find ?version
        :valid-at "2026-09-03T14:02:00Z"
        :where [?api :service/name "api"]
               (in-scope ?api ?s)
               [?d :deploy/service ?s]
               [?d :deploy/version ?version]])
;; => "auth 2.8.1", "api 4.12.0"
```

The on-call engineer suspected the auth deploy, because the api deploy was not visible yet. The postmortem can show both views side by side, which explains the decisions made during the incident.

## Decision telemetry

Record the outcome of each `if`, ternary and `switch`, along with the values it read. Store each run in its own Minigraf file. Compare two runs to find the first branch with a different outcome and the preceding input differences.

The trace can help an on-call engineer debug unfamiliar code, including code generated by an AI agent. [decision_telemetry](https://github.com/project-minigraf/decision_telemetry) provides a Java proof of concept as a compiler plugin. Other languages can record runs for the same tools using its [run schema](https://github.com/project-minigraf/decision_telemetry/blob/main/docs/SCHEMA.md).

**The problem it solves.** The same checkout runs twice. The only difference is how fast a background loyalty lookup is. Nothing fails, but the totals differ: 12150 in one run, 13500 in the other. A diff of the two runs points to a cache lookup that found nothing in the slow run, so the customer lost a discount, and to the lookup's latency as the likely cause.

**Why Minigraf fits.**

- Keep each run in one file so you can attach it to a bug report.
- Link call paths and branch outcomes to the values each branch read.
- Use Datalog rules to trace an outcome back to its inputs.
- The code version is stored with each run, so you can ask how a decision behaved across releases.
- Runs follow a language-neutral schema, so any language with Minigraf bindings can produce them.

**Schema sketch.** A run holds nodes. A node is a frame (one call of a traced function, with its arguments) or a branch (one decision, with its condition text and outcome). Each node has `:node/id`, `:node/kind`, `:node/site` (a stable name for the place in the code) and a `:node/parent` ref. Branches add `:node/outcome`. Inputs are entities of their own, with a name and a rendered value. Node ids count up in the order nodes were recorded, so a lower id happened earlier.

```datalog
(transact [[:n-1 :node/id 1]
           [:n-1 :node/kind "frame"]
           [:n-1 :node/site "Checkout#handle(Order,int)"]
           [:n-2 :node/id 2]
           [:n-2 :node/kind "frame"]
           [:n-2 :node/site "CustomerCache#tierOf(String)"]
           [:n-2 :node/parent :n-1]
           [:n-3 :node/id 3]
           [:n-3 :node/kind "ternary"]
           [:n-3 :node/site "CustomerCache#tierOf(String)/ternary#1"]
           [:n-3 :node/outcome "false"]
           [:n-3 :node/parent :n-2]
           [:n-4 :node/id 4]
           [:n-4 :node/kind "if"]
           [:n-4 :node/site "Checkout#handle(Order,int)/if[gold]"]
           [:n-4 :node/outcome "false"]
           [:n-4 :node/parent :n-1]
           [:n-5 :node/id 5]
           [:n-5 :node/kind "frame"]
           [:n-5 :node/site "Pricing#total(Order,long)"]
           [:n-5 :node/parent :n-1]])

(rule [(ancestor ?a ?d) [?d :node/parent ?a]])
(rule [(ancestor ?a ?d) [?d :node/parent ?m] (ancestor ?a ?m)])
(rule [(decision ?b) [?b :node/kind "if"]])
(rule [(decision ?b) [?b :node/kind "ternary"]])
(rule [(decision ?b) [?b :node/kind "switch"]])

;; Decisions made by the callers of node 5, before node 5 ran
(query [:find ?site ?out
        :where [?t :node/id 5] (ancestor ?a ?t)
               [?b :node/parent ?a] (decision ?b)
               [?b :node/id ?bid] [(< ?bid 5)]
               [?b :node/site ?site] [?b :node/outcome ?out]])
;; => "Checkout#handle(Order,int)/if[gold]" "false"
```

The ternary in `tierOf` is not listed: it ran inside another call, not in one of node 5's callers.

**Design points worth copying.**

- Keep a run only when an exception escaped, the code reported an anomaly, or a sample rate picked it. Most healthy runs are dropped.
- Never store a value marked as sensitive. Store a placeholder instead.
- Pass the run ID to thread-pool work so its events go into the same trace.
- Cap the nodes per run, and record how many were dropped.
- Compare two runs by site and position, never by node id: ids and timing differ between runs of the same code.
- Store values as stable display strings. Identity hashes, addresses and timestamps fill a diff with noise.

**Limits.** Diffing two runs reads two files, so it happens in the tool, not in one query. Tracing every decision has a cost, so it suits targeted tracing, tests and sampled production runs.

## Actor state

Give each actor its own Minigraf file and make the actor its only writer. Store state and transitions as facts so other actors and tools can query them. For a finite state machine (FSM) actor, Facts and Datalog rules can express most transition criteria.

**Questions it answers**

- What state was this actor in when message M arrived?
- Which message moved it from `pending` to `approved`, and which transition fired?
- Which messages has it received but not acted on yet?
- Which actors are in `on-hold` right now, before we change the logic for that state?

**Why Minigraf fits.**

- An actor handles one message at a time, and Minigraf allows one writer at a time. The actor never waits on the lock.
- One actor per file matches Minigraf's one file per unit.
- A supervisor restarts an actor that crashed. Minigraf replays its WAL when the file opens, so the restart needs no recovery code.
- Other actors read the state with a shared handle. They send no message and do not wait in the mailbox.
- "What did this actor know at time T?" is one `:as-of` query. Event-sourced actors answer it by replaying events into a new instance.
- Messages arrive late. Valid time records when an event happened, and transaction time records when the actor learned it, so a late correction changes the past and keeps the old belief.

**A central log as the source of truth.** For actors spread across machines, keep a durable log (for example Kafka, partitioned by actor id) as the source of truth. Each actor's file is then a local view that can be rebuilt from the log at any time. Minigraf needs no replication or merge for this. If the log holds raw facts, a rebuild copies facts and runs no actor code. A change to the actor's code cannot break a rebuild, which is a common pain with event-sourced actors.

<!-- @updated v3.0.0-alpha -->
The actor commits as usual, then reads its new records with the [fact log](database-tools#the-fact-log) and appends them to the central log. A transaction counts as done only once its records are in the log. To rebuild, [`LogWriter`](database-tools#building-a-database-from-records) builds a new file from those records and keeps each one's `tx_count`, `tx_id` and valid-time window, so the rebuilt file has the same history as the one it replaces.
<!-- @end -->
<!-- @until v3.0.0-alpha -->
On v2.x every commit takes its transaction time from the clock, so a rebuilt file has the right facts but new transaction times. Record the log offset or the event time as a fact if you need the original order.
<!-- @end -->

**What stays in code.** Datalog cannot send a message or call an API. A transition names its action (`"send-approval"`), and a small table in the host code maps each name to a function. The actor itself becomes a generic loop:

1. Receive a message and transact it as facts.
2. Query the transitions the message may fire.
3. If none fires, keep the message. If one fires, transact a run that records it. If more than one fires, the rules need a priority.
4. Run the named action.
5. Offer kept messages again.

The same loop serves every FSM actor. Only the graph differs.

**Schema sketch.** States carry `:state/name`. A transition carries `:tr/from`, `:tr/on` (the message type), `:tr/to`, `:tr/guard` and `:tr/action`. Messages carry `:msg/actor`, `:msg/type` and `:msg/offset` (the log offset). Each step the actor takes is a run, with `:run/actor`, `:run/seq`, `:run/msg`, `:run/transition` and `:run/to`. Runs are only ever added, never changed, so the history needs no extra logging. The example is an insurance claim that waits for review and goes on hold while a dispute is open.

```datalog
;; Transaction 1: the FSM definition, shared by every claim actor
(transact [[:st-pending :state/name "pending"]
           [:st-on-hold :state/name "on-hold"]
           [:st-approved :state/name "approved"]
           [:g-always :guard/kind "always"]
           [:g-no-dispute :guard/kind "no-open-dispute"]
           [:t-hold :tr/from :st-pending]
           [:t-hold :tr/on "dispute-opened"]
           [:t-hold :tr/to :st-on-hold]
           [:t-hold :tr/guard :g-always]
           [:t-hold :tr/action "notify-team"]
           [:t-resume :tr/from :st-on-hold]
           [:t-resume :tr/on "dispute-closed"]
           [:t-resume :tr/to :st-pending]
           [:t-resume :tr/guard :g-no-dispute]
           [:t-resume :tr/action "notify-team"]
           [:t-approve :tr/from :st-pending]
           [:t-approve :tr/on "review-passed"]
           [:t-approve :tr/to :st-approved]
           [:t-approve :tr/guard :g-no-dispute]
           [:t-approve :tr/action "send-approval"]])

;; Transaction 2: the actor starts, from log offset 100
(transact [[:msg-0 :msg/actor :claim-17]
           [:msg-0 :msg/type "created"]
           [:msg-0 :msg/offset 100]
           [:run-1 :run/actor :claim-17]
           [:run-1 :run/seq 1]
           [:run-1 :run/msg :msg-0]
           [:run-1 :run/to :st-pending]])

;; Current state: the target of the latest run
(rule [(current ?a ?s)
       [?r :run/actor ?a] [?r :run/seq ?n] [?r :run/to ?s]
       (not-join [?a ?n]
                 [?r2 :run/actor ?a] [?r2 :run/seq ?n2] [(> ?n2 ?n)])])

;; A dispute is open until a message closes it
(rule [(open-dispute ?a)
       [?d :dispute/actor ?a]
       (not-join [?d] [?d :dispute/closed-by ?m])])

;; Guards, checked for the actor that got message ?m
(rule [(guard-ok ?m ?t)
       [?t :tr/guard ?g] [?g :guard/kind "always"]
       [?m :msg/type _]])
(rule [(guard-ok ?m ?t)
       [?t :tr/guard ?g] [?g :guard/kind "no-open-dispute"]
       [?m :msg/actor ?a]
       (not-join [?a] (open-dispute ?a))])
```

A guard can query any recorded actor state. The `no-open-dispute` guard checks whether the claim has an unresolved dispute. Now the claim gets messages:

```datalog
;; Transaction 3: a dispute opens
(transact [[:msg-1 :msg/actor :claim-17]
           [:msg-1 :msg/type "dispute-opened"]
           [:msg-1 :msg/offset 101]
           [:d-1 :dispute/actor :claim-17]])

;; What may message 101 do?
(query [:find ?to ?action
        :where [?m :msg/offset 101]
               [?m :msg/actor ?a] [?m :msg/type ?type]
               (current ?a ?s)
               [?t :tr/from ?s] [?t :tr/on ?type]
               (guard-ok ?m ?t)
               [?t :tr/to ?to-s] [?to-s :state/name ?to]
               [?t :tr/action ?action]])
;; => "on-hold" "notify-team"

;; Transaction 4: the actor takes it, then runs "notify-team"
(transact [[:run-2 :run/actor :claim-17]
           [:run-2 :run/seq 2]
           [:run-2 :run/msg :msg-1]
           [:run-2 :run/transition :t-hold]
           [:run-2 :run/to :st-on-hold]])

;; Transaction 5: the review passes while the claim is on hold
(transact [[:msg-2 :msg/actor :claim-17]
           [:msg-2 :msg/type "review-passed"]
           [:msg-2 :msg/offset 102]])

;; What may message 102 do?
(query [:find ?to ?action
        :where [?m :msg/offset 102]
               [?m :msg/actor ?a] [?m :msg/type ?type]
               (current ?a ?s)
               [?t :tr/from ?s] [?t :tr/on ?type]
               (guard-ok ?m ?t)
               [?t :tr/to ?to-s] [?to-s :state/name ?to]
               [?t :tr/action ?action]])
;; => no results: nothing fires, so the actor keeps the message

;; Transaction 6: the dispute closes
(transact [[:msg-3 :msg/actor :claim-17]
           [:msg-3 :msg/type "dispute-closed"]
           [:msg-3 :msg/offset 103]
           [:d-1 :dispute/closed-by :msg-3]])

;; Transaction 7: message 103 fires :t-resume
(transact [[:run-3 :run/actor :claim-17]
           [:run-3 :run/seq 3]
           [:run-3 :run/msg :msg-3]
           [:run-3 :run/transition :t-resume]
           [:run-3 :run/to :st-pending]])

;; Messages no run has used yet
(query [:find ?type ?offset
        :where [?m :msg/actor :claim-17]
               [?m :msg/type ?type] [?m :msg/offset ?offset]
               (not-join [?m] [?r :run/msg ?m])])
;; => "review-passed" 102

;; The actor offers kept messages again after each transition
;; What may message 102 do?
(query [:find ?to ?action
        :where [?m :msg/offset 102]
               [?m :msg/actor ?a] [?m :msg/type ?type]
               (current ?a ?s)
               [?t :tr/from ?s] [?t :tr/on ?type]
               (guard-ok ?m ?t)
               [?t :tr/to ?to-s] [?to-s :state/name ?to]
               [?t :tr/action ?action]])
;; => "approved" "send-approval"

;; Transaction 8
(transact [[:run-4 :run/actor :claim-17]
           [:run-4 :run/seq 4]
           [:run-4 :run/msg :msg-2]
           [:run-4 :run/transition :t-approve]
           [:run-4 :run/to :st-approved]])
```

The review arrived while the claim was on hold, so the actor kept it. The kept message is a fact, so it survives a restart. Once the dispute closed, the review fired.

The history needs no extra logging:

```datalog
;; Which message moved the claim to approved?
(query [:find ?type ?offset
        :where [?r :run/actor :claim-17]
               [?r :run/to ?s] [?s :state/name "approved"]
               [?r :run/msg ?m]
               [?m :msg/type ?type] [?m :msg/offset ?offset]])
;; => "review-passed" 102

;; In which transaction did message 102 arrive?
(query [:find ?tx
        :valid-at :any-valid-time
        :where [?m :msg/offset 102] [?m :db/tx-count ?tx]])
;; => 5

;; What state was the claim in then?
(query [:find ?name
        :as-of 5
        :where (current :claim-17 ?s) [?s :state/name ?name]])
;; => "on-hold"

;; Where to resume reading the log after a restart
(query [:find (max ?o)
        :where [?m :msg/actor :claim-17] [?m :msg/offset ?o]])
;; => 103
```

An invariant is a query that should always return nothing. Run it after each transaction:

```datalog
;; Invariant: no claim is approved while a dispute is open
(query [:find ?a
        :where (current ?a ?s) [?s :state/name "approved"]
               (open-dispute ?a)])
;; => no results
```

**What a framework gains.** Event sourcing with snapshots already exists (Akka Persistence, Orleans, Proto.Actor). The gains here are elsewhere:

- **State you can see.** Hidden state and hard debugging are the two most common complaints about actor systems. A query answers "what does this actor know?" without asking the actor.
- **What-if checks.** Change a guard, then run it against past `:as-of` states to see which transitions would now go another way.
- **Impact before a deploy.** Before you change the logic for a state, query which actors are in that state now.
- **Code version as a fact.** Tag each run with the code version that made it. Then ask which decisions version 1.4 made.

The meaning of old facts still needs care when the code changes, for example when a state is renamed or split in two. Fix that with correcting facts or with rules that map old names to new ones. Messages in flight still need a versioned format.

**Link to decision telemetry.** The actor would record its transition choices in the run records in its state file. [Decision telemetry](#decision-telemetry) could trace the code that runs actions or converts messages into facts. Those traces describe what the code did; they would live in a separate file, not the actor's state file or the central log. An application could read both files and match records by message ID, then follow causation IDs across actors.

**Where to build it.**

- Keep the core independent of the actor runtime. The core would expose two operations: list the transitions a message can trigger and commit the chosen run with its log offset. A runtime adapter would call them.
- In Rust, Ractor or Kameo, on one node, is the quickest way to try the idea.
- On the JVM, Apache Pekko has cluster sharding (one owner per actor), passivation, persistence with a pluggable journal, and an FSM style. Vert.x has no sharding, so that hard part would be yours to build.
- For agents in Python, Ray's named actors give one owner per name.

**Limits.**

- Calls block, and by default every commit is `fsync`'d. On an async runtime, run them on a blocking thread. Never hold a `WriteTransaction` across an `.await`.
- Committing every message is slow. Drain the mailbox into one transaction.
- A query is slower than reading a field. Keep hot-path state in memory, and use the graph for history and rules.
- Millions of short-lived actors means millions of files. Use in-memory databases for those, or skip the graph.
- A question across many actors means asking each file. A global view belongs in a different store fed from the same log.
- Log compaction keeps only the last value per key and destroys the history. The log needs full retention.
- A rebuild must make the same entity ids. Derive them from the actor id and sequence number, never from a clock or a random source.
- Rules are not stored in the file yet ([#241](https://github.com/project-minigraf/minigraf/issues/241)), so the actor registers them each time it opens the file.
- When a guard fails, the query returns nothing and says nothing about why.

## Sync debugger

Record every CRDT operation a replica receives, and what the replica showed after each merge. Store each replica in its own Minigraf file. Then ask what a replica knew when a user saw a value, which operations were still on the way, and which deleted data every replica has seen.

A CRDT library such as Automerge or Yjs merges the operations. Minigraf does not merge or sync them. Each replica records the operations it receives in its own Minigraf file. As with [actor state](#actor-state), each file has one writer. Other processes can query the records.

**Example.** A user on replica B sees the title "Draft" at 10:05. A user on replica C wrote "Final" at 10:01 (valid time). B's transaction time records when B received the write. Assuming comparable replica clocks, the example distinguishes late delivery from a merge error: B received the write after 10:05 and then selected "Final".

**Questions it answers**

- When replica B showed this value, which operations had it seen?
- Which operations were written before then, but had not reached B yet?
- Which operations on the same key are concurrent with this one?
- Which deletes has every replica seen, so their tombstones are safe to drop?

**Why Minigraf fits.**

- **Valid time** is when an operation was made on the replica that made it.
- **Transaction time** is when this replica received it.
- The gap between the two is the sync delay. Most CRDT tools keep only the first.
- Causal order is a graph. "Did A happen before B, directly or through a chain?" is a recursive rule. Two operations are concurrent when neither rule matches.
- A tombstone is safe to drop when every replica has seen it. "Every replica" is a negation over the replicas still waiting, which `not-join` handles.
- The CRDT library applies an operation and updates its view in one step. Minigraf records both in one ACID transaction, so a crash never leaves half a merge in the file.

**Schema sketch.** This file belongs to replica B. An operation carries `:op/id`, `:op/origin` (the replica that made it), `:op/seq` (its number on that replica), `:op/key`, `:op/kind` and `:op/value`. `:op/after` links an operation to an earlier operation its origin had seen when it made it. `:view/value` is what B showed after each merge. An ack carries `:ack/replica`, `:ack/origin` and `:ack/next`: the replica has seen every operation from that origin below `:ack/next`. Acks are only ever added, never changed. The blocks in this section run in one session, in order.

```datalog
;; Transaction 1: the replicas
(transact [[:r-a :replica/name "A"]
           [:r-b :replica/name "B"]
           [:r-c :replica/name "C"]])

;; Transaction 2: A's write reaches B. B shows "Draft".
(transact {:valid-from "2026-10-01T10:00:00Z"}
          [[:op-a1 :op/id "A:1"]
           [:op-a1 :op/origin :r-a]
           [:op-a1 :op/seq 1]
           [:op-a1 :op/key "doc-9/title"]
           [:op-a1 :op/kind "set"]
           [:op-a1 :op/value "Draft"]
           [:view-title :view/value "Draft" {:valid-from "2026-10-01T10:00:02Z"}]])

;; Transactions 3 and 4: C's write, made at 10:01, reaches B late.
;; Last writer wins, so B now shows "Final".
(retract [[:view-title :view/value "Draft"]])
(transact {:valid-from "2026-10-01T10:01:00Z"}
          [[:op-c1 :op/id "C:1"]
           [:op-c1 :op/origin :r-c]
           [:op-c1 :op/seq 1]
           [:op-c1 :op/key "doc-9/title"]
           [:op-c1 :op/kind "set"]
           [:op-c1 :op/value "Final"]
           [:view-title :view/value "Final" {:valid-from "2026-10-01T10:06:00Z"}]])

;; Transactions 5 and 6: A deletes the title after it has seen C's write.
(retract [[:view-title :view/value "Final"]])
(transact {:valid-from "2026-10-01T10:10:00Z"}
          [[:op-a2 :op/id "A:2"]
           [:op-a2 :op/origin :r-a]
           [:op-a2 :op/seq 2]
           [:op-a2 :op/key "doc-9/title"]
           [:op-a2 :op/kind "delete"]
           [:op-a2 :op/after :op-c1]])
```

First, the user's question. What had B seen at 10:05, and what had been written by then?

```datalog
;; What B had received by transaction 2, for 10:05
(query [:find ?id ?value
        :as-of 2
        :valid-at "2026-10-01T10:05:00Z"
        :where [?op :op/key "doc-9/title"]
               [?op :op/id ?id]
               [?op :op/value ?value]])
;; => "A:1" "Draft"

;; What had been written by 10:05, as B knows now
(query [:find ?id ?value
        :valid-at "2026-10-01T10:05:00Z"
        :where [?op :op/key "doc-9/title"]
               [?op :op/id ?id]
               [?op :op/value ?value]])
;; => "A:1" "Draft", "C:1" "Final"

;; What B showed, before and after C's write arrived
(query [:find ?v :as-of 2 :where [:view-title :view/value ?v]])
;; => "Draft"
(query [:find ?v :as-of 4 :where [:view-title :view/value ?v]])
;; => "Final"
```

C:1 is in the second answer but not the first. It was written before 10:05 and reached B after. That is a late sync, not a merge bug.

Next, causal order. Which operations on the same key could the merge not order by cause?

```datalog
(rule [(before ?a ?b) [?b :op/after ?a]])
(rule [(before ?a ?b) [?b :op/after ?m] (before ?a ?m)])

;; Operations on the same key that are concurrent with C:1
(query [:find ?id
        :where [?x :op/id "C:1"]
               [?x :op/key ?k]
               [?o :op/key ?k]
               [(!= ?o ?x)]
               (not-join [?o ?x] (before ?o ?x))
               (not-join [?o ?x] (before ?x ?o))
               [?o :op/id ?id]])
;; => "A:1"
```

A:2 is not listed. It came after C:1, because A had seen C:1 when it made the delete. A:1 and C:1 are concurrent, so the merge rule (here, last writer wins) picked between them.

Last, cleanup. A delete leaves a tombstone. The tombstone is safe to drop only when every replica has seen the delete.

```datalog
;; Transaction 7: B learns what each replica has seen from A
(transact [[:ack-1 :ack/replica :r-a]
           [:ack-1 :ack/origin :r-a]
           [:ack-1 :ack/next 3]
           [:ack-2 :ack/replica :r-b]
           [:ack-2 :ack/origin :r-a]
           [:ack-2 :ack/next 3]
           [:ack-3 :ack/replica :r-c]
           [:ack-3 :ack/origin :r-a]
           [:ack-3 :ack/next 2]])

(rule [(acked ?r ?op)
       [?op :op/origin ?o] [?op :op/seq ?s]
       [?k :ack/replica ?r] [?k :ack/origin ?o] [?k :ack/next ?n]
       [(< ?s ?n)]])
(rule [(waiting ?op ?r)
       [?op :op/seq _] [?r :replica/name _]
       (not-join [?r ?op] (acked ?r ?op))])

;; Deletes that some replica has not seen yet
(query [:find ?id ?replica
        :where [?op :op/kind "delete"]
               (waiting ?op ?r)
               [?op :op/id ?id]
               [?r :replica/name ?replica]])
;; => "A:2" "C"

;; Transaction 8: C catches up
(transact [[:ack-4 :ack/replica :r-c]
           [:ack-4 :ack/origin :r-a]
           [:ack-4 :ack/next 3]])

;; Tombstones safe to drop
(query [:find ?id
        :where [?op :op/kind "delete"]
               (not-join [?op] (waiting ?op ?r))
               [?op :op/id ?id]])
;; => "A:2"
```

Acks also arrive late. B learns what C has seen only when C syncs with it. The ack's transaction time records when B learned it, so you can ask why a tombstone stayed so long.

**Precedents.** Automerge keeps the full history of a document and can show it at any past point. Yjs can take snapshots, but drops deleted content by default. Neither records when each operation reached each replica, and neither answers questions across many documents. That second time axis is the gain here.

**Limits.**

- Minigraf does not merge, sync or resolve conflicts. The CRDT library does all of that.
- Text editing makes one operation per keystroke. Store the library's change batches (Automerge changes, Yjs updates), not single characters.
- Valid time comes from the clock on the replica that made the operation. Clocks drift. Use a hybrid logical clock, and use `:op/after` for causal order, never valid time.
- Each replica has its own file. A question across replicas means reading several files, so it happens in the tool, not in one query.
- The cleanup check is only as good as the acks this replica has. A replica that leaves for good must be removed from the replica list, and all replicas must agree on that. That step needs coordination.
- Derive entity ids from the origin and sequence number (`:op-a1` for A:1). Then a file rebuilt from the sync log gets the same ids.

## Verification results

Formal verifiers such as Verus, Creusot, Kani and Dafny prove properties of code for every input. Most of them keep nothing between runs, or keep only a cache keyed by a hash of each proof obligation. A key-value file does that job well. What gets thrown away is the history:

- **Results across versions.** Which functions were proved, failed or unresolved at each commit, and when that changed.
- **Dependencies between proofs.** Modular verification proves a caller using its callees' contracts, not their bodies. Some proofs also rest on contracts that are assumed, not proved, such as a contract on a system call. Together these form a graph.
- **Counterexamples.** The inputs that broke a proof, and the commit that fixed it.
- **Solver behaviour.** Proof time and timeouts per obligation over time.

**Questions it answers**

- This contract changed. Which proofs must run again, directly or through a chain?
- When the release shipped, which proved functions rested on a contract nobody proved?
- Which obligations got slower over the last 50 commits? Rising proof times warn of a proof that will soon time out.

**Why Minigraf fits.** Valid time is the commit a result is about. Transaction time is when the verifier ran. Reverse dependencies are a recursive rule. One file per repository is easy to build in CI and keep with the build artifacts.

**Schema sketch.** A proof entity per function and commit: `:proof/function`, `:proof/status`, `:proof/uses` (another proof whose contract it relies on), `:proof/trusts` (an assumed contract), plus duration and counterexample values. Contracts carry `:contract/function`.

```datalog
(transact {:valid-from "2026-06-01"}
          [[:p-inc :proof/function "inc"]
           [:p-inc :proof/status "verified"]
           [:p-inc2 :proof/function "inc_twice"]
           [:p-inc2 :proof/status "verified"]
           [:p-inc2 :proof/uses :p-inc]
           [:p-add3 :proof/function "add_three"]
           [:p-add3 :proof/status "verified"]
           [:p-add3 :proof/uses :p-inc2]
           [:p-avg :proof/function "average_reading"]
           [:p-avg :proof/status "verified"]
           [:p-avg :proof/trusts :k-sensor]
           [:k-sensor :contract/function "read_sensor"]])

(rule [(relies ?p ?q) [?p :proof/uses ?q]])
(rule [(relies ?p ?q) [?p :proof/uses ?m] (relies ?m ?q)])

;; The contract of inc changed. Which proofs must run again?
(query [:find ?caller
        :where [?q :proof/function "inc"]
               (relies ?p ?q)
               [?p :proof/function ?caller]])
;; => "inc_twice", "add_three"

;; On the release date, which proofs rested on an assumed contract?
(query [:find ?proved ?assumed
        :valid-at "2026-06-15"
        :where [?p :proof/trusts ?k]
               [?p :proof/status "verified"]
               [?p :proof/function ?proved]
               [?k :contract/function ?assumed]])
;; => "average_reading" "read_sensor"
```

**How to feed it.** No verifier needs to change. An adapter reads the verifier's machine-readable output after each CI run and writes facts. Keep large blobs, such as the obligation formulas, out of the graph: store them as files and reference them by hash.

**Limits.** The solver does not use Minigraf. The database only stores its results. Use a key-value store for a proof cache and a time-series database for high-volume timing data. An importer can also read other machine-readable CI results. For agent-generated proofs, record failed attempts and their counterexamples so reviewers can see what changed.

## Access control

A maintainer can read a file through a role, a group that owns its parent folder, or an exception on the file itself. An authorization service can store those relationships in Minigraf and use Datalog to decide which grants count.

**Questions it answers**

- Which permissions does Alice inherit from her role?
- Does a deny on a folder override an explicit allow on a file inside it?
- Could Alice read the handover file last Tuesday? What did the service believe before someone corrected the grant?

**Why Minigraf fits.** Recursive rules follow role, group and resource hierarchies. Valid time records when a grant applies. Transaction time preserves what the service had recorded when it made a decision. For an audit, keep the version of the policy rules used for that decision too.

### Role-based access control (RBAC)

Assign users to roles and permissions to roles. A role inherits every permission of its parent roles. Both rule bodies derive a permission from a positive fact.

```datalog
;; Transaction 1
(transact [[:alice :user/role :maintainer]
           [:maintainer :role/inherits :editor]
           [:editor :role/inherits :viewer]
           [:editor :role/grants "write"]
           [:viewer :role/grants "read"]])

(rule [(permits ?role ?perm) [?role :role/grants ?perm]])
(rule [(permits ?role ?perm) [?role :role/inherits ?parent] (permits ?parent ?perm)])

(query [:find ?perm :where [:alice :user/role ?role] (permits ?role ?perm)])
;; => "read", "write"
```

### Cascading group permissions

Put each grant on a resource and name its *principal*, the user or group receiving it. Alice belongs to the team, the team belongs to staff, and staff can read the root. A read on the file therefore succeeds through two group links and two resource links.

```datalog
;; Transaction 2
(transact {:valid-from "2026-07-01"}
          [[:alice :user/name "Alice"] [:alice :in-group :team] [:team :in-group :staff]
           [:root :node/name "root"]
           [:folder :node/name "folder"] [:folder :parent :root]
           [:file :node/name "file"] [:file :parent :folder]
           [:handover :node/name "handover"]
           [:root-allow :ace/principal :staff] [:root-allow :ace/resource :root]
           [:root-allow :ace/permission "read"] [:root-allow :ace/effect "allow"]])

(rule [(within ?r ?r) [?r :node/name _]])
(rule [(within ?r ?a) [?r :parent ?p] (within ?p ?a)])
(rule [(member ?u ?g) [?u :in-group ?g]])
(rule [(member ?u ?g) [?u :in-group ?p] (member ?p ?g)])

(rule [(principal ?u ?u) [?u :user/name _]])
(rule [(principal ?u ?p) (member ?u ?p)])
(rule [(read-allow ?p ?a) [?e :ace/principal ?p] [?e :ace/resource ?a]
                          [?e :ace/permission "read"] [?e :ace/effect "allow"]])
(rule [(granted-read ?u ?r) (principal ?u ?p) (within ?r ?a) (read-allow ?p ?a)])

(query [:find ?name :where [?u :user/name "Alice"] (granted-read ?u ?r) [?r :node/name ?name]])
;; => "root", "folder", "file"
```

The first `within` body includes the resource itself. The two `principal` bodies match Alice herself or any of her groups. Using that helper inside a later `not-join` lets a deny match either kind of principal without putting an `or` in the negation.

### Expiry, audit and corrections

The handover file sits outside the root tree. Give Alice a direct grant that expires on July 10. The end of a valid-time window is exclusive, so the check stops succeeding at that boundary without a cleanup job.

```datalog
;; Transaction 3
(transact {:valid-from "2026-07-01" :valid-to "2026-07-10"}
          [[:temp :ace/principal :alice] [:temp :ace/resource :handover]
           [:temp :ace/permission "read"] [:temp :ace/effect "allow"]])

(query [:find ?name :valid-at "2026-07-10"
        :where (granted-read :alice :handover) [:handover :node/name ?name]])
;; => no results
```

Later the service learns that the grant should have ended on July 7. Correct the window on its permission fact. The other three fields identify the entry, but it takes all four fields to grant a read.

```datalog
;; Transactions 4 and 5
(retract [[:temp :ace/permission "read"]])
(transact {:valid-from "2026-07-01" :valid-to "2026-07-07"}
          [[:temp :ace/permission "read"]])

;; Could Alice read it on Tuesday, July 7, according to transaction 3?
(query [:find ?name :as-of 3 :valid-at "2026-07-07"
        :where (granted-read :alice :handover) [:handover :node/name ?name]])
;; => "handover"

;; Same date, after the correction
(query [:find ?name :valid-at "2026-07-07"
        :where (granted-read :alice :handover) [:handover :node/name ?name]])
;; => no results
```

### Access control lists (ACLs)

Each access control entry (ACE) above already has a principal, resource, permission and effect. Add a group deny on the folder, an individual allow on that same folder, and an individual allow on the file. The service now needs a precedence policy.

```datalog
(transact [[:group-deny :ace/principal :staff] [:group-deny :ace/resource :folder]
           [:group-deny :ace/permission "read"] [:group-deny :ace/effect "deny"]
           [:folder-allow :ace/principal :alice] [:folder-allow :ace/resource :folder]
           [:folder-allow :ace/permission "read"] [:folder-allow :ace/effect "allow"]
           [:file-allow :ace/principal :alice] [:file-allow :ace/resource :file]
           [:file-allow :ace/permission "read"] [:file-allow :ace/effect "allow"]])

(rule [(read-deny ?p ?d) [?e :ace/principal ?p] [?e :ace/resource ?d]
                         [?e :ace/permission "read"] [?e :ace/effect "deny"]])
```

**Deny overrides.** Start with a matching allow. Discard the resource if *any* applicable principal has a read deny on the resource or an ancestor. Alice's personal allow on the file loses to the staff deny on the folder.

```datalog
(query [:find ?name
        :where [?u :user/name "Alice"] [?r :node/name ?name]
               (granted-read ?u ?r)
               (not-join [?u ?r] (within ?r ?d) (principal ?u ?p) (read-deny ?p ?d))])
;; => "root"
```

**Nearest entry wins.** Keep an allow at `?a` if there is no matching deny between the requested resource and `?a`, inclusive. In a tree, the two `within` calls locate that segment without counting levels. The folder still loses its tie, but the file's own allow is closer than the folder deny.

```datalog
(query [:find ?name
        :where [?u :user/name "Alice"] [?r :node/name ?name]
               (within ?r ?a) (principal ?u ?p) (read-allow ?p ?a)
               (not-join [?u ?r ?a]
                 (within ?r ?d) (within ?d ?a)
                 (principal ?u ?other) (read-deny ?other ?d))])
;; => "root", "file"
```

**Break inheritance.** A flag on the folder can also stop its subtree from inheriting entries above it. Use this version of `within` for every ancestry check in the chosen policy, including the deny checks. The base case keeps entries on the boundary itself. The recursive step checks the flag before following the parent edge.

```datalog
(transact [[:folder :break-inheritance true]])
(rule [(scoped-within ?r ?r) [?r :node/name _]])
(rule [(scoped-within ?r ?a) [?r :parent ?p] (not [?r :break-inheritance true])
                             (scoped-within ?p ?a)])

;; Which nodes can supply entries for the file now?
(query [:find ?name :where [?r :node/name "file"] (scoped-within ?r ?a) [?a :node/name ?name]])
;; => "file", "folder"
```

**Limits.** Minigraf stores policy facts. The application defines the rules, runs a check on each request and enforces the answer. It has no built-in authorization check API like SpiceDB or OpenFGA. Measure check latency with realistic tree depths and nested group sizes before putting it on a hot path. Each database file supports one writer, so give one authorization service ownership of the `.graph` file.
