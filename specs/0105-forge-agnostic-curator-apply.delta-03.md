---
id: "0105"
slug: forge-agnostic-curator-apply
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2174
version: 1.3.0
---

# 0105 — forge-agnostic-curator-apply (delta-03)

This delta is driven by issue #2174, not by a review-loop finding against the
spec's original ticket (#671). The Harness Curator re-files friction clusters
that were already filed and closed: nine cluster keys on `crewrig/crewrig`
carry two to five `harness-feedback` issues (the latest, issue 2166, re-filed
issue 1673; both are one-report clusters citing the identical friction title).
Two mechanisms meet, and Requirement 5 is one of them.

1. `curate.py` skips a friction drawer that carries `opened_as: <url>`, but a
   missing stamp (the write-back failed before the verified write-back of
   [spec 0229](0229-curator-writeback-failure-detection.md), or the issue was
   opened outside `apply.py`) is never repaired.
2. R5 (as replaced by [delta-02](0105-forge-agnostic-curator-apply.delta-02.md))
   queries *open* issues only, so once the first issue is closed an unstamped
   drawer re-files the cluster.

The change makes the dedup lookup see closed issues too, and uses what it
finds to **repair the missing stamp** instead of merely hiding the cluster,
while keeping a genuine regression (a new, uncited drawer under the same
key) visible.

**Decisions and rationale.**

**D1 — How an issue cites a drawer: a hybrid.** Two ways were weighed.

- (A) Match the drawer's friction title inside the issue body. No format
  change and it works on every issue already filed, but it couples dedup to
  the body format of `compose_body()` and is ambiguous: a new drawer whose
  title merely repeats a closed issue's would be taken as cited, so a
  regression that re-uses the wording is swallowed.
- (B) A machine-readable drawer-id trailer in the issue body. Exact and
  sturdy, but it cannot repair the issues already filed without it, and
  those are the nine clusters motivating the ticket.

Chosen: **both, with a strict precedence.** New issues carry a trailer
(composed by `compose_body()`), the trailer is authoritative whenever the
issue body has one, and the friction-title match is a fallback used ONLY for
trailer-less (legacy) issues. (A) alone is the smaller change and would
satisfy the ticket's literal wording, but it leaves the regression-swallowing
ambiguity permanent for every future issue and keeps coupling to a format
that will keep evolving. (B) alone fails the primary fix. The hybrid removes
that ambiguity for every issue filed from this delta on (they carry a
trailer); it does not remove it for the legacy ones.

**Accepted residual risk.** For a trailer-less (legacy) issue, a new drawer
that repeats the closed issue's exact friction title is treated as cited by
it and is not re-filed (a stamp is written, the cluster skipped). This is
accepted: it is bounded to the closed, finite set of trailer-less issues,
the title rule is frozen to the historical body format (Requirement 12), and
narrowing it would need an issue-creation timestamp that the lookup does not
request. Trailer-bearing issues are never subject to it.

**D2 — Which issue wins.** When several matching issues cite the same
drawer, the oldest (lowest issue number) wins, so the stamp points at the
original issue rather than at a later duplicate.

**D3 — Decision table.** A closed-issue match alone never skips a cluster
(Requirement 14).

**D4 — Threshold and filed content.** The cluster threshold is NOT
re-evaluated on the uncited drawers, and the filed issue is the cluster as
composed by `curate.py` (Requirement 15). `apply.py` has no threshold or
severity logic, and re-deriving one there would be new surface that can only
swallow frictions, which R6's philosophy ("a missed friction is worse than a
duplicate") rejects. The transient inconsistency is accepted: before
repair, a cluster of one cited and one new medium-severity drawer qualifies
(size two) and files; once the cited drawer is stamped, curate filters it
and a lone new medium-severity drawer waits for a second report, as it
already does today.

**Version bump: MINOR (`1.2.0` → `1.3.0`).** Every input that previously
skipped (an open title match) still skips, and every input that previously
filed still files except the defect case, a cluster whose every drawer is
cited by an existing issue. The R5 text is widened and R7 gains a
clarification, following the same reading as delta-02's widening of R5; the
added requirements constrain previously unspecified cases (closed issues,
citation, repair). No behavior an in-flight implementation relied on is
removed, so the MAJOR trigger of `docs/spec-format.md` → *Delta-spec
convention → Versioning* does not fire.

## ADDED

Requirements continue the parent's numbering (R1–R8, R9 per
[delta-01](0105-forge-agnostic-curator-apply.delta-01.md)).

- **R10. Trailer.** `compose_body()` SHALL end every issue body it composes with
    one machine-readable trailer line, as the last non-empty line of the body,
    that lists the `_drawer_id` of every
    friction of the cluster that carries one, as an HTML comment
    (`<!-- curator-drawers: <id> <id> … -->`, ids whitespace-separated) so it
    is invisible when the body is rendered on GitHub, GitLab or Gitea. A
    cluster with no `_drawer_id` at all SHALL still emit the trailer with an
    empty list, so that "trailer present" never means "ids present". A
    drawer id that contains whitespace or the sequence `--` SHALL be left out
    of the trailer and is then treated as having no `_drawer_id` for citation
    purposes. A reader SHALL recognise the trailer only as the last non-empty
    line of the issue body (surrounding whitespace ignored) and only in
    exactly that format; the same text anywhere else in the body (for
    example inside reporter-supplied titles, evidence or suggestions) is
    not a trailer and SHALL be ignored. This changes only the composed body text, not clustering,
    routing or target-repository selection.
- **R11. Citation.** For each issue returned by the lookup whose title matches
    under R5 (open or closed), a cluster drawer is *cited* by that issue when:
    (a) the issue body has a trailer (R10, recognised only as its last
    non-empty line) and the drawer's id is listed
    in it; or (b) ONLY when the body has no trailer, the legacy rule of
    R12 matches the drawer's friction title. A body that contains a trailer
    SHALL NOT be searched by rule (b), even when the trailer omits the drawer.
- **R12. Legacy rule, frozen.** Rule (b) of R11 matches when the issue body has a
    line of the form `<n>. **<friction title>**` (a decimal number, a period,
    a space, the title in bold, nothing else on the line), the format
    `compose_body()` produced before this delta. The format is historical:
    the rule SHALL NOT be extended to other shapes, and a change to
    `compose_body()` MUST NOT require changing it.
- **R13. Repair.** After the lookup, for each cluster drawer that has a
    `_drawer_id` and is cited by at least one matching issue, the apply step
    SHALL stamp `opened_as: <url>` on it through the verified write-back of
    [spec 0229](0229-curator-writeback-failure-detection.md) (R2, R3, R5,
    R6; the parent's R8 only preserves the #69 write-back), where `<url>` is
    the URL of the oldest citing issue, "oldest" meaning the lowest `number`
    (the `iid` or `index` on GitLab and Gitea) that R5 requests; an issue
    whose number is not readable sorts after every numbered one, and equal
    keys are ordered by URL, so the choice is deterministic. The apply step
    SHALL NOT re-read a drawer to learn whether it is already stamped:
    `curate.py` drops every drawer carrying `opened_as` before clustering
    (`curate.py:242`), so a cluster never contains one. A repair that fails
    verification counts as a write-back failure exactly like a failed
    post-create stamp: it is counted in the same aggregate, reported by the
    same stderr line, and leads to the same exit status as a failed
    post-create stamp (and a create failure still takes precedence, as in
    spec 0229). Such a drawer has had its repair *attempted* and SHALL NOT
    be stamped again in the same run (R15): it stays unstamped, cited by an
    older issue, and the next run retries the repair. Repair runs whenever
    `--dedup` is on and the lookup succeeded, including when the cluster is
    then skipped, so a plain `--dedup` run performs the stamp backfill for
    existing drawers. Closing duplicate issues stays a manual operation and is
    not performed by the apply step.
- **R14. Decision table.** With `--dedup` on and a successful lookup, the apply
    step SHALL decide each cluster as follows, evaluated in order:
    1. at least one title-matching issue is open: skip the cluster (R5
       preserved), after performing the R13 repair of the drawers that issue
       or any other matching issue cites;
    2. otherwise, every friction of the cluster has a `_drawer_id` and is
       cited by a matching (closed) issue: skip the cluster, all its drawers
       having been repaired;
    3. otherwise (at least one friction is uncited, or has no `_drawer_id`,
       and no matching issue is open): file the cluster. A closed-issue match
       alone SHALL NOT skip a cluster.

    A friction without `_drawer_id` can be neither proven cited nor stamped,
    so it counts as uncited (the warning of R8 for it is unchanged). A
    cluster with no frictions is decided by row 3. If the lookup as a whole
    fails (R6), no row applies: nothing is repaired, the cluster is filed and
    every drawer is stamped after creation. A failed repair stamp (R13) is a
    write-back failure, not a lookup error, and does not change the decision.
- **R15. Filing after repair.** When row 3 files the cluster, the issue SHALL be
    the cluster exactly as composed by `curate.py` (title, body and labels,
    including the cited frictions and the trailer of R10), and the cluster
    threshold SHALL NOT be re-evaluated on the uncited drawers. The
    post-create write-back SHALL stamp only the drawers for which no R13
    repair was attempted in the same run, whether that repair succeeded or
    failed, so no drawer is stamped, logged or counted twice (spec 0229 R3,
    "exactly once per drawer") and a drawer whose repair failed is never
    stamped with the URL of the newly created issue.
- **R16. Dry run.** With `--dedup` on, `--dry-run-apply` SHALL perform the same
    read-only lookup, SHALL NOT write any drawer, and SHALL emit, for each
    cluster, after the existing three outputs, one JSON object line
    `{"would_repair_drawers": [{"drawer": <id>, "url": <url>}, …],
    "cluster_key": <key>}` (empty list when nothing would be repaired). The
    `dedup_match` value SHALL be the URL of the lowest-numbered open matching
    issue (ordered as in R13) when R14 row 1 applies; when row 2 applies, the
    URL of the lowest-numbered issue among the issues that cite at least one
    cluster drawer (drawers with different oldest citing issues are each
    reported per drawer in `would_repair_drawers`); and null otherwise. `would_update_drawers` SHALL list the drawers the create
    path would stamp, so it excludes drawers that would be repaired; for a
    cluster in which no drawer is cited it is identical to today's output.
- **R17. Closed-issue state.** An issue counts as open only when its reported
    state, case-insensitively, begins with `open` (`OPEN`, `opened`, `open`);
    any other value, or an unreadable state, counts as not open, which errs
    toward filing (R6's direction). A matching issue whose body cannot be read
    cites nothing but still takes part in the title-only open-skip of R14
    row 1.

### Scenarios

**Scenario:** Closed issue cites the drawer by legacy title — stamp and skip

```text
Given dedup is enabled, a one-friction cluster whose drawer D has no
      opened_as, and a closed harness-feedback issue #1673 (no trailer)
      whose title matches "Friction cluster: <key> (" and whose body has the
      line "1. **<D's friction title>**"
When  the apply step runs
Then  it stamps opened_as: <url of #1673> on D through the verified
      write-back, skips the cluster, and opens no issue
```

**Scenario:** Closed issue cites the drawer by trailer — stamp and skip

```text
Given dedup is enabled, a cluster whose drawer D has no opened_as, and a
      closed matching issue whose body ends with
      "<!-- curator-drawers: D -->"
When  the apply step runs
Then  it stamps opened_as on D with that issue's URL and skips the cluster
```

**Scenario:** Trailer is authoritative over a repeated title

```text
Given a closed matching issue whose body has a trailer listing only drawer
      D1 and also the line "1. **T**", and a cluster drawer D2 whose
      friction title is also T
When  the apply step evaluates citation
Then  D2 is uncited (the legacy rule is not applied to a body with a
      trailer) and the cluster is filed
```

**Scenario:** Closed issue plus a new uncited drawer — file

```text
Given a closed matching issue citing drawer D1, and a cluster of D1 and a
      new drawer D2 cited by no issue, with no open matching issue
When  the apply step runs
Then  D1 is stamped with the closed issue's URL, the cluster is filed as
      composed by curate.py, the post-create write-back stamps only D2, and
      D1 is not stamped a second time
```

**Scenario:** Open matching issue — skip as before

```text
Given an open matching issue for the cluster key
When  the apply step runs
Then  the cluster is skipped, no issue is opened, and any drawer that the
      open issue (or another matching issue) cites is stamped
```

**Scenario:** Several issues cite the same drawer — oldest wins

```text
Given closed matching issues #891 and #932 (in any list order) that both
      cite drawer D
When  the apply step repairs D
Then  D receives opened_as with the URL of #891
```

**Scenario:** Lookup error — fail open

```text
Given dedup is enabled and the all-states lookup fails (tool error or
      unparseable output)
When  the apply step evaluates the lookup result
Then  it treats it as no-match, repairs nothing, files the cluster, and
      stamps every drawer after creation
```

**Scenario:** Repair stamp fails verification

```text
Given a closed issue citing drawer D and a write-back for D that fails its
      verified re-read
When  the apply step runs
Then  the failure is counted in the write-back-failure aggregate, the
      stderr line is printed, and the exit status is the one of a failed
      post-create stamp (a create failure still takes precedence)
```

**Scenario:** Failed repair in a filed cluster — no second stamp

```text
Given closed issue #891 citing drawer D1, a cluster of D1 and a new uncited
      drawer D2 with no open matching issue, and a repair write-back for D1
      that fails its verified re-read
When  the apply step runs
Then  the cluster is filed, the post-create write-back stamps only D2 (with
      the new issue's URL), D1 is never stamped with the new issue's URL,
      D1 is logged and counted as a write-back failure exactly once, and the
      next run retries D1's repair
```

**Scenario:** Trailer-like text inside the body is not a citation

```text
Given a closed matching issue whose body has, in the middle (for example in
      a friction's evidence), the line "<!-- curator-drawers: D -->" and
      whose last non-empty line is a different trailer or none, and a
      cluster drawer D
When  the apply step evaluates citation
Then  the mid-body line is ignored: D is cited only through the real
      last-line trailer or, if the body has no trailer, the legacy rule
```

**Scenario:** Several open issues and differing oldest citers — deterministic output

```text
Given --dry-run-apply, open matching issues #932 and #891, and no cluster
      drawers cited
When  the apply step runs
Then  dedup_match is the URL of #891
```

**Scenario:** GitHub state-all query shape

```text
Given dedup is enabled on a GitHub-hosted target
When  the lookup argv is built
Then  the gh invocation carries --state all, --label harness-feedback and
      --json title,url,body,state,number; it does not carry --state open
```

**Scenario:** Dry run reports would-be repairs without writing

```text
Given --dry-run-apply with --dedup and a closed issue citing drawer D
When  the apply step runs
Then  no drawer is written; the output contains the unchanged argv line, the
      would_update_drawers line without D, the dedup_match line, and
      {"would_repair_drawers": [{"drawer": D, "url": <issue url>}],
      "cluster_key": <key>}
```

**Scenario:** Argv unchanged apart from the body trailer

```text
Given a GitHub-hosted cluster whose body field is B
When  --dry-run-apply emits the argv
Then  it is byte-identical to the pre-delta argv for the same input and
      carries B, including any trailer, only as the --body value
```

**Scenario:** GitLab and Gitea state-all query shapes

```text
Given dedup is enabled on a GitLab-hosted and a Gitea-hosted target
When  the lookup argv is built
Then  the glab invocation carries its all-states flag, --label
      harness-feedback and --output json; the tea invocation carries
      --state all, a --fields list that includes the body column, and
      --output json; neither carries --state open
```

**Scenario:** State unreadable — errs toward filing

```text
Given a matching issue whose state field is missing and which cites none of
      the cluster's drawers
When  the apply step runs
Then  the issue is treated as not open, so it does not skip the cluster
```

### Out of scope

- The one-off operational backfill of the drawers behind the nine listed
  cluster keys and the closing of the later duplicate issues with a pointer:
  run separately by an operator. R13 makes a plain `--dedup` run perform the
  stamp backfill, but closing duplicates is never automated here.
- The runtime fs-mutation guard for test runs (#1722).
- Concurrency between two curator runs (already accepted in the current dedup
  design).
- Pagination beyond the existing result limit of the lookup: a cluster key
  with more matching issues than the limit can miss a citing issue, which
  fails toward a duplicate, never a lost friction.

### Open questions

- [AUTO-PARKED] The `tea issues list --fields` column name for the issue
  body is not verified against a live Gitea instance by this spec; the
  implementation plan SHALL confirm it and, if tea cannot return a body in
  JSON, the Gitea path degrades to R6's fail-open (no citation, filing as
  today).

## MODIFIED

1. **Requirement 5 is replaced** so the lookup covers open and closed issues
   and returns each issue's body and state, while the title-prefix matching,
   its two positions and the `(` anchor stay exactly as delta-02 set them.

   - Original text (as replaced by delta-02, quoted verbatim):

     > **5.** The duplicate-detection lookup SHALL query open
     > `harness-feedback` issues on the selected forge through that tool's
     > own list or search invocation and SHALL decide the skip on the
     > canonical title prefix `Friction cluster: <key> (`, matched at
     > either of two positions in a candidate title: (a) at the very start
     > of the title — the original, unconditionally-preserved behavior, so
     > every issue opened before this delta keeps matching exactly as
     > before — or, only when (a) does not match, (b) immediately after
     > stripping one leading run of non-word, non-whitespace characters
     > followed by whitespace (an optional single-token Gitmoji prefix,
     > for example `🐛` followed by a space, that spec 0228 now composes
     > into new titles). The trailing `(` (preceded by a space) anchor
     > SHALL be preserved unchanged at whichever position produces the
     > match — it is what prevents a substring collision between sibling
     > cluster keys such as `yq` and `yq-merge`, and relaxing the
     > leading-token position MUST NOT weaken it. The skip decision MUST
     > NOT depend on any forge-specific field beyond the issue title, and
     > MUST NOT depend on the per-forge search or list query string
     > (`_dedup_list_cmd`) matching or excluding the Gitmoji — those query
     > strings are unaffected by this delta and remain unanchored
     > substring/keyword searches.

   - Replacement text:

     > **5.** The duplicate-detection lookup SHALL query `harness-feedback`
     > issues in every state, open and closed, on the selected forge through
     > that tool's own list or search invocation, requesting for each issue
     > its title, URL, body, state and number (the per-forge shapes below),
     > and SHALL decide whether an issue matches the cluster on the
     > canonical title prefix `Friction cluster: <key> (`, matched at
     > either of two positions in a candidate title: (a) at the very start
     > of the title — the original, unconditionally-preserved behavior, so
     > every issue opened before delta-02 keeps matching exactly as
     > before — or, only when (a) does not match, (b) immediately after
     > stripping one leading run of non-word, non-whitespace characters
     > followed by whitespace (an optional single-token Gitmoji prefix,
     > for example `🐛` followed by a space, that spec 0228 now composes
     > into new titles). The trailing `(` (preceded by a space) anchor
     > SHALL be preserved unchanged at whichever position produces the
     > match — it is what prevents a substring collision between sibling
     > cluster keys such as `yq` and `yq-merge`, and relaxing the
     > leading-token position MUST NOT weaken it. Whether a matching issue
     > causes the cluster to be skipped is decided by R14, from the
     > issue's state and from which drawers its body cites (R11); the
     > title match itself MUST NOT depend on any forge-specific field
     > beyond the issue title, and MUST NOT depend on the per-forge search
     > or list query string (`_dedup_list_cmd`) matching or excluding the
     > Gitmoji — those query strings remain unanchored substring/keyword
     > searches. The per-forge state selection is: `gh issue list
     > --state all` with `--json title,url,body,state,number`; `glab issue
     > list` with its all-states flag (`--all`, since glab lists open
     > issues by default) and `--output json`, reading `web_url`,
     > `description`, `state` and `iid`; `tea issues list --state all` with
     > `--fields` extended with the body column and `--output json`. The
     > existing `--label harness-feedback` and result-limit arguments are
     > unchanged.

   The existing unit test `scripts/tests/harness-curator-apply-units.test.ts`
   (case G10, which asserts the gh lookup as exactly `--json title,url`, and
   the parity table of spec 0265 that pins it) asserts the old shape; the
   implementation plan SHALL update it to the new shape.

2. **Requirement 7 gains a clarification** (its text otherwise unchanged) so
   the trailer of R10 does not contradict it.

   - Original text (quoted verbatim from the parent spec):

     > **7.** `--dry-run-apply` SHALL emit the resolved forge argv for each
     > cluster so the selected tool and its arguments are inspectable
     > without contacting any forge, and the emitted argv for a
     > GitHub-hosted canonical MUST remain byte-for-byte unchanged from the
     > current output (no regression to existing behavior or tests).

   - Replacement text:

     > **7.** `--dry-run-apply` SHALL emit the resolved forge argv for each
     > cluster so the selected tool and its arguments are inspectable
     > without contacting any forge, and the emitted argv for a
     > GitHub-hosted canonical MUST remain byte-for-byte unchanged from the
     > current output (no regression to existing behavior or tests): the apply
     > step's argv is built from the cluster's `target_repo`, `title`, `body`
     > and `labels` fields only, so the trailer
     > of R10, which `curate.py` places inside the cluster's `body` before
     > the apply step runs, appears in the argv only as part of that `body`
     > value and does not alter the argv's structure, flag order or any other
     > element. With `--dedup` off, `--dry-run-apply` still contacts no
     > forge; with `--dedup` on it performs the read-only lookup of R5 (as it
     > already did) and the extra output of R16.

## REMOVED

(None. R1–R4, R6, R8 and R9 remain in
force; the parent's scenarios remain in force, with the "open issue" dedup
scenario now a special case of R14 row 1.)
