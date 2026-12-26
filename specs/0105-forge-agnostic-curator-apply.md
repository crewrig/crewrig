---
id: "0105"
slug: forge-agnostic-curator-apply
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 671
version: 1.4.0
---

# Forge-agnostic curator apply step

## Intent

When the harness curator opens a feedback issue for a friction cluster, the
issue lands on whichever forge actually hosts the offending component's
canonical repository, instead of always assuming a single forge. A cluster
whose canonical repository lives on a forge other than the framework's own no
longer misroutes or fails silently — both the duplicate check that prevents
re-opening the same issue and the issue that is finally filed reach the
correct forge — so the automated feedback loop covers every component the
project's multi-forge policy already allows.

## Requirements

1. The apply step SHALL select the forge command-line tool from the host of
   the cluster's target (canonical) repository URL: a `github.com` host
   selects `gh`; a `gitlab.com` host, a host whose name begins with
   `gitlab.`, or a host configured as a self-hosted GitLab instance selects
   `glab`; any other host selects `tea` (Gitea) — consistent with
   `AGENTS.md` → *Forge Access* and spec 0103 R9.
2. The issue-creation invocation SHALL use the selected tool's own
   subcommand and flag names — `gh issue create --body` for GitHub, `glab
   issue create --description` for GitLab, `tea issues create --description`
   for Gitea — passing the cluster title, the cluster body, and the cluster
   labels (at minimum `harness-feedback`, plus any `room:` and `severity:`
   labels the cluster carries) through the flag each tool expects.
3. The repository reference passed to the selected tool SHALL be derived from
   the canonical URL so each tool receives a reference it accepts —
   `owner/repo` for `gh`, a reference `glab` resolves (covering self-hosted
   hosts and subgroups) for GitLab, `owner/repo` for `tea` — after first
   stripping any `/blob/…` or `/tree/…` file-URL suffix (the existing issue
   #63 defensive normalization) and, for a target that selects `glab`, everything
   from the first `/-/`, the separator that GitLab puts between a project and
   its pages, so that a file URL of a project in a subgroup leaves its whole path.
4. The `harness-feedback` label name SHALL be identical on every forge; the
   apply step MUST NOT vary the label name by forge (a single
   forge-independent wire label, per spec 0103 R3).
5. The duplicate-detection lookup SHALL query `harness-feedback`
   issues in every state, open and closed, on the selected forge through
   that tool's own list or search invocation, requesting for each issue
   its title, URL, body, state and number (the per-forge shapes below),
   and SHALL decide whether an issue matches the cluster on the
   canonical title prefix `Friction cluster: <key> (`, matched at
   either of two positions in a candidate title: (a) at the very start
   of the title — the original, unconditionally-preserved behavior, so
   every issue opened before titles carried a Gitmoji keeps matching
   exactly as before — or, only when (a) does not match, (b) immediately
   after stripping one leading run of non-word, non-whitespace characters
   followed by whitespace (an optional single-token Gitmoji prefix,
   for example `🐛` followed by a space, that spec 0228 now composes
   into new titles). The trailing `(` (preceded by a space) anchor
   SHALL be preserved unchanged at whichever position produces the
   match — it is what prevents a substring collision between sibling
   cluster keys such as `yq` and `yq-merge`, and relaxing the
   leading-token position MUST NOT weaken it. Whether a matching issue
   causes the cluster to be skipped is decided by R14, from the
   issue's state and from which drawers its body cites (R11); the
   title match itself MUST NOT depend on any forge-specific field
   beyond the issue title, and MUST NOT depend on the per-forge search
   or list query string (`_dedup_list_cmd`) matching or excluding the
   Gitmoji — those query strings remain unanchored substring/keyword
   searches. The per-forge state selection is: `gh issue list
   --state all` with `--json title,url,body,state,number`; `glab issue
   list` with its all-states flag (`--all`, since glab lists open
   issues by default) and `--output json`, reading `web_url`,
   `description`, `state` and `iid`; `tea issues list --state all` with
   `--fields` extended with the body column and `--output json`. The
   existing `--label harness-feedback` and result-limit arguments are
   unchanged.
6. Parsing the list output for the matched issue URL SHALL read the URL
   defensively across the forges' differing JSON shapes, and the lookup MUST
   fail open — treating any error as no-match and letting the cluster's issue
   be opened — preserving the current behavior that a missed friction is
   worse than a duplicate.
7. `--dry-run-apply` SHALL emit the resolved forge argv for each
   cluster so the selected tool and its arguments are inspectable
   without contacting any forge, and the emitted argv for a
   GitHub-hosted canonical MUST remain byte-for-byte unchanged from the
   current output (no regression to existing behavior or tests): the apply
   step's argv is built from the cluster's `target_repo`, `title`, `body`
   and `labels` fields only, so the trailer
   of R10, which `curate.py` places inside the cluster's `body` before
   the apply step runs, appears in the argv only as part of that `body`
   value and does not alter the argv's structure, flag order or any other
   element. With `--dedup` off, `--dry-run-apply` still contacts no
   forge; with `--dedup` on it performs the read-only lookup of R5 (as it
   already did) and the extra output of R16.
8. Every existing apply-step behavior for a GitHub-hosted canonical SHALL be
   preserved: the `opened_as` drawer write-back (issue #69), the `/blob/` and
   `/tree/` normalization warning (issue #63), the missing-`_drawer_id`
   warnings, and the run summary.

9. R1's third forge-selection clause — a host configured as a
   self-hosted GitLab instance selects `glab` — SHALL be realized
   deterministically from environment configuration: a default-unset
   allowlist of self-hosted GitLab host names, supplied to the apply step
   out of band, whose presence marks a host as GitLab. A canonical
   repository URL whose host appears in that allowlist SHALL select `glab`;
   no interactive prompt and no heuristic host probing (auto-detecting an
   unrecognized host's forge kind) is implied or required by R1's third
   clause. When the allowlist is unset — its default — no host is treated
   as a self-hosted GitLab instance on this basis, and R1's remaining
   clauses (the `github.com`, `gitlab.com`, and `gitlab.`-prefix rules,
   then the `tea` default) decide the tool unchanged. This mirrors spec
   0103 R9's "a host the environment is already configured to
   treat as a self-hosted GitLab instance" and stays consistent with
   `AGENTS.md` → *Forge Access*. The concrete environment mechanism — the
   variable name and how it is parsed — is an implementation detail owned
   by the plan and DEV stages, not fixed by this spec.
10. `compose_body()` SHALL end every issue body it composes with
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
11. For each issue returned by the lookup whose title matches
    under R5 (open or closed), a cluster drawer is *cited* by that issue when:
    (a) the issue body has a trailer (R10, recognised only as its last
    non-empty line) and the drawer's id is listed
    in it; or (b) ONLY when the body has no trailer, the legacy rule of
    R12 matches the drawer's friction title. A body that contains a trailer
    SHALL NOT be searched by rule (b), even when the trailer omits the drawer.
12. Rule (b) of R11 matches when the issue body has a
    line of the form `<n>. **<friction title>**` (a decimal number, a period,
    a space, the title in bold, nothing else on the line), the format
    `compose_body()` produced before the trailer existed. The format is
    historical:
    the rule SHALL NOT be extended to other shapes, and a change to
    `compose_body()` MUST NOT require changing it.
13. After the lookup, for each cluster drawer that has a
    `_drawer_id` and is cited by at least one matching issue, the apply step
    SHALL stamp `opened_as: <url>` on it through the verified write-back of
    [spec 0229](0229-curator-writeback-failure-detection.md) (R2, R3, R5,
    R6; the parent's R8 only preserves the #69 write-back), where `<url>` is
    the URL of the oldest citing issue, "oldest" meaning the lowest `number`
    (the `iid` or `index` on GitLab and Gitea) that R5 requests; an issue
    whose number is not readable sorts after every numbered one, and equal
    keys are ordered by URL, so the choice is deterministic. The apply step
    SHALL NOT re-read a drawer to learn whether it is already stamped:
    `curate.py` drops every drawer carrying `opened_as` before clustering, so a cluster never contains one. A repair that fails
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
14. With `--dedup` on and a successful lookup, the apply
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
15. When row 3 files the cluster, the issue SHALL be
    the cluster exactly as composed by `curate.py` (title, body and labels,
    including the cited frictions and the trailer of R10), and the cluster
    threshold SHALL NOT be re-evaluated on the uncited drawers. The
    post-create write-back SHALL stamp only the drawers for which no R13
    repair was attempted in the same run, whether that repair succeeded or
    failed, so no drawer is stamped, logged or counted twice (spec 0229 R3,
    "exactly once per drawer") and a drawer whose repair failed is never
    stamped with the URL of the newly created issue.
16. With `--dedup` on, `--dry-run-apply` SHALL perform the same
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
17. An issue counts as open only when its reported
    state, case-insensitively, begins with `open` (`OPEN`, `opened`, `open`);
    any other value, or an unreadable state, counts as not open, which errs
    toward filing (R6's direction). A matching issue whose body cannot be read
    cites nothing but still takes part in the title-only open-skip of R14
    row 1.

## Scenarios

**Scenario:** GitHub-hosted canonical — apply resolves to gh, argv unchanged

```text
Given a friction cluster whose target (canonical) repository URL host is
      github.com
When  the apply step resolves the forge invocation for that cluster
Then  it builds a gh issue create invocation and the resolved argv is
      byte-for-byte identical to the current GitHub output
```

**Scenario:** GitLab-hosted canonical — apply resolves to glab

```text
Given a friction cluster whose canonical repository URL host is gitlab.com or
      a host whose name begins with gitlab.
When  the apply step resolves the forge invocation for that cluster
Then  it builds a glab issue create --description invocation with the cluster
      labels passed, not a gh invocation
```

**Scenario:** Gitea-hosted canonical — apply resolves to tea

```text
Given a friction cluster whose canonical repository URL host is neither
      github.com nor a recognized GitLab host (a self-hosted Gitea instance)
When  the apply step resolves the forge invocation for that cluster
Then  it builds a tea issues create --labels invocation, not a gh invocation
```

**Scenario:** Dedup on a non-GitHub target — skip decided on the title prefix

```text
Given dedup is enabled and an open harness-feedback issue already exists on a
      GitLab- or Gitea-hosted target repository whose title starts with
      "Friction cluster: <key> ("
When  the apply step runs the duplicate-detection lookup for that cluster
Then  it queries the target through the selected tool's own list invocation
      and skips the cluster on the title-prefix match, independent of the
      forge's URL field name
```

**Scenario:** Dedup lookup errors on the target — fail open

```text
Given dedup is enabled and the duplicate-detection lookup against the target
      forge fails (a tool error or unparseable output)
When  the apply step evaluates the lookup result
Then  it treats the failure as no-match and still opens the cluster's issue
```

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
Then  it is byte-identical to the argv for the same input without the trailer and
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

## Out of scope

- `setup-labels.sh` (which provisions the `harness-feedback` label through
  the GitHub-only `gh label create`) and `schedule-curator.sh` (whose
  messaging and status-check calls are GitHub-only). A fully multi-forge
  curator also needs these two scripts made forge-agnostic; that is a
  **separate follow-up ticket**, not covered by this spec.
- Multi-login disambiguation when several authenticated logins exist
  for the same forge kind, and **non-deterministic** host resolution
  — auto-probing an unrecognized host to guess its forge kind, or any
  interactive or otherwise ambiguous host resolution — remain out of
  scope. The manual path's "prefer the already-established login" is
  agent judgment (spec 0103 R9) and does not apply to this automated,
  deterministic path. The deterministic, default-unset,
  environment-configured self-hosted-GitLab host allowlist that R9
  blesses is **in scope** and is NOT excluded here: it is a
  deterministic input to the R1 host rule, not the ambiguous-host
  resolution this bullet excludes. The concrete environment mechanism
  that carries that allowlist (its variable name and parsing) is an
  implementation detail owned by the plan and DEV stages, not fixed by
  this spec.
- The auto-fix mode (issue #42) and any change to `curate.py` clustering,
  routing, or target-repository selection. This spec changes only how the
  apply step files against the target `curate.py` has already chosen.
- The one-off operational backfill of the drawers behind the cluster keys
  re-filed under #2174 and the closing of the later duplicate issues with
  a pointer: run separately by an operator. R13 makes a plain `--dedup`
  run perform the stamp backfill, but closing duplicates is never
  automated here.
- The runtime fs-mutation guard for test runs (#1722).
- Concurrency between two curator runs (already accepted in the current
  dedup design).
- Pagination beyond the existing result limit of the lookup: a cluster key
  with more matching issues than the limit can miss a citing issue, which
  fails toward a duplicate, never a lost friction.

## Open questions

- Accepted, not verified: `apply.py` requests the column `body` (`tea issues list --fields
  index,title,state,url,body`). No live Gitea instance
  confirmed it; if tea returns no body, the Gitea path degrades to R6's
  fail-open (no citation, filing as today).
