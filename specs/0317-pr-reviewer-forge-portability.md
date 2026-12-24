---
id: "0317"
slug: pr-reviewer-forge-portability
status: implemented
complexity: standard
interaction-mode: AUTO
related-issue: 2137
version: 2.0.0
---

# Forge-portable pr-reviewer scripts and seat brief keys

## Intent

A reviewer seat can review a pull request or merge request on GitHub, GitLab or Gitea with the same six-step protocol. The three bundled scripts of the `pr-reviewer` skill (the CI preflight, the iteration label and the verdict post) read and write the forge that hosts the artifact, never a different forge that happens to share the pull request number, and the seat brief can name that forge and repository. A reviewer that is handed an artifact which is not the one its seat ticket names stops and says so instead of auditing an unrelated pull request. This closes the friction cluster of issue 2137: on a fork hosted on Gitea with GitHub as upstream, the reviewer no longer lands on an unrelated upstream pull request and no longer skips the scripts and the iteration label.

## Requirements

1. **R1 (forge resolution order).** Each of the three scripts `ci-preflight`, `iter-label` and `post-verdict` under `artifacts/core/skills/pr-reviewer/scripts/` SHALL resolve the forge, in this order: (a) an explicit `--forge <github|gitlab|gitea>` flag, together with the existing `--repo <path>` flag; (b) the `<pr>` positional when it is a forge URL, whose host names the forge, whose path names the repository and whose trailing number names the pull request; (c) the host of a git remote, named by `--remote <name>` and defaulting to `origin`; (d) `github`. When the remote cannot be read (no checkout, no such remote), step (d) SHALL apply and the behaviour SHALL equal the behaviour before this spec.
2. **R2 (URL shapes).** The URL form of R1(b) SHALL accept `/<owner>/<repo>/pull/<n>` (GitHub), `/<group>[/<subgroup>...]/<project>/-/merge_requests/<n>` (GitLab) and `/<owner>/<repo>/pulls/<n>` (Gitea). A URL of any other shape SHALL exit with the usage-error code of the script and name the accepted shapes.
3. **R3 (host to forge mapping).** The host-to-forge mapping SHALL equal the one of `scripts/lib/forge-detect.ts`: `github.com` is GitHub; `gitlab.com`, a host starting with `gitlab.` and a host listed in `CREWRIG_GITLAB_HOSTS` are GitLab; any other host is Gitea. A GitHub Enterprise host is therefore declared with `--forge github`, and the script documentation SHALL say so. A test SHALL compare the mapping of the three scripts with the `forge-detect.ts` mapping on a table of hosts.
4. **R4 (repository on GitHub).** On GitHub with neither `--repo` nor a URL, the scripts SHALL pass no repository to `gh`, leaving its own default-repository resolution untouched. On GitLab and Gitea the repository path SHALL come from `--repo`, the URL or the path of the remote URL, in that order; when none yields a path, the script SHALL exit with the usage-error code and name the three sources.
5. **R5 (never the wrong forge).** Once a forge is resolved, a script SHALL call only the CLI of that forge: `gh` for GitHub, `glab` for GitLab, `tea` for Gitea. In particular, when the `origin` remote is a Gitea host and another remote (for example `upstream`) is a GitHub host, a script run without a flag SHALL use `tea` against the `origin` repository and SHALL NOT call `gh`.
6. **R6 (CI preflight, GitLab).** On GitLab, `ci-preflight` SHALL read the merge request, then the jobs of its head pipeline, and map each job to the existing buckets: `success` is pass; `skipped` and `manual` are skipped; `failed` is fail unless the job allows failure, in which case it is pass; `canceled` is fail; any other status is pending. A merge request with no head pipeline SHALL report no checks and pass, as the GitHub path does when the forge reports no checks.
7. **R7 (CI preflight, Gitea).** On Gitea, `ci-preflight` SHALL read the pull request head commit, then the commit statuses grouped by context, and map `success` and `warning` to pass, `skipped` to skipped, `failure` and `error` to fail, and every other state, `pending` included, to pending. A `success` status described `Skipped`, which is how some Gitea releases report a skipped job, SHALL be skipped. A commit with no status SHALL report no checks and pass.
8. **R8 (CI preflight scope).** The ghost-check resolution of `ci-preflight` SHALL stay GitHub-only. The `--required` flag SHALL be GitHub-only: on another forge it SHALL be ignored, a warning finding SHALL say so, and the exit code SHALL be the one the unflagged run would give.
9. **R9 (iteration label, GitLab).** On GitLab, `iter-label` SHALL read the labels from the merge request and, to add `iter:<n>`, update the merge request with that label added, the forge creating the label when it is absent.
10. **R10 (iteration label, Gitea).** On Gitea, `iter-label` SHALL read the labels of the pull request and add `iter:<n>` by name. When the repository has no label of that name, it SHALL create the repository label first, because Gitea refuses an unknown name; when the label already exists, no creation SHALL be attempted.
11. **R11 (iteration label, failure).** On every forge, a failure to add the label SHALL keep the exit code and the finding that `iter-label` produces on GitHub today.
12. **R12 (verdict post, Gitea).** On Gitea, `post-verdict` SHALL compare the authenticated login with the pull request author login. When they differ it SHALL submit a formal review whose event is `APPROVED`, `REQUEST_CHANGES` or `COMMENT` according to the verdict; when they are the same it SHALL post an issue comment, with the `## Verdict: ...` header rule applied.
13. **R13 (verdict post, GitLab).** On GitLab, `post-verdict` SHALL always post a merge request note whose rung is `comment`, with the `## Verdict: ...` header rule applied whatever the identities are, because the GitLab review interface has no request-changes event. It SHALL NOT approve the merge request: approval stays an act of a human or of the merge rule.
14. **R14 (verdict post, invariants).** On every forge, `post-verdict` SHALL keep the existing size budget, the `--dry-run` behaviour (no write, the body printed) and the `denied` rung when the forge refuses the write, unchanged from the GitHub path.
15. **R15 (resolution block kept identical).** The forge resolution of R1 to R4 and the host binding of R23 SHALL be carried by the three scripts as one block, delimited by two marker comments and written identically in each, since a skill script cannot import a helper file (spec 0258, Decision D1). A test SHALL assert that the three blocks are byte-identical and SHALL fail with the name of the diverging script.
16. **R16 (seat ticket check).** `ci-preflight` SHALL accept `--seat-ticket <N>`. It SHALL read the pull request head branch, title and body from the resolved forge and SHALL pass when at least one of these holds: the head branch contains `N` as a whole decimal token, leading zeros tolerated, unless the head branch is under `spec/`, where the token is the spec id and SHALL NOT count (only the title or body references count); the title or the body contains `#N` not followed by a digit; the title or the body contains an issue URL ending in `/issues/N`. Otherwise it SHALL exit 3 with the rule `seat-mismatch`, and its `data` SHALL name the pull request, its head branch and the seat ticket. Without `--seat-ticket` the check SHALL NOT run and the behaviour SHALL be unchanged.
17. **R17 (seat mismatch protocol).** Step 1 of `artifacts/core/skills/pr-reviewer/SKILL.md` SHALL tell the reviewer to pass `--seat-ticket` and, on a `seat-mismatch` finding, to stop, post nothing and return the mismatch to the orchestrator. A spec pull request, whose head branch carries the spec id and not the ticket number, SHALL pass when its title or body references the ticket (`docs/logbook-issues.md`, Rule A).
18. **R18 (brief keys).** In addition to the keys of spec 0276 R4, which stays as written on `main` and which this spec takes precedence over where the two diverge, `scripts/lib/governance/seat-brief.ts` SHALL accept two optional keys: `forge`, whose value is one of `github`, `gitlab` and `gitea`, and `repo`, whose value is a repository path of the form `owner/repo` or `group/subgroup/project`. Both keys are references: a value that matches its pattern SHALL NOT be searched for the vocabulary of spec 0276 R6, and a value that does not match SHALL be a pattern-mismatch breach under spec 0276 R5. A brief that carries neither key SHALL keep passing, and the `--template` output SHALL be unchanged.
19. **R19 (reviewer use of the brief).** The `pr-reviewer` skill SHALL take the forge from the brief `forge` and `repo` keys or from the `artifact` forge URL, and SHALL pass them to the scripts as `--forge`, `--repo` or the URL. A forge URL as `artifact` SHALL remain valid and SHALL be the documented form when the repository lives on a host that the default remote does not name. The brief keys `forge` and `repo` SHALL carry no host: on a non-GitHub forge the host comes from the remote of the checkout (R1(c), R23), and when the repository lives on a host that no remote names, the `artifact` SHALL be the forge URL. A brief with neither falls to R1(c).
20. **R20 (skill and doc wiring).** Steps 1, 3 and 6 of `SKILL.md` and `references/step-3-fetch.md` SHALL give, for each forge, the read command equivalents for `gh`, `glab` and `tea`. Step 5 and `references/seat-obligations.md` SHALL state the seat-line placement for each transport (GitLab: a note only; Gitea: a review or a comment; GitHub: unchanged), so the body is composed for the right transport before it is linted. The Grounding head-ref file read and the cancelled-check annotation query of step 1 SHALL each have a `glab` and a `tea` equivalent, or, where none exists, an instruction to read the job log (for example `glab ci trace` or the Gitea Actions log). The `compatibility` field of the skill SHALL keep naming Node.js 24, `git` and `gh` (spec 0296 R19) and SHALL add `glab` and `tea` as optional, each needed only on its own forge. `docs/reviewer-seat.md` SHALL list the two optional keys in its linter paragraph and note the `glab` and `tea` equivalents of its dossier queries, with the rule text of *Instantiating a seated pass* unchanged (spec 0276 R7). The optional-key sentence of `artifacts/core/agents/pr-reviewer/AGENT.md` SHALL list `forge` and `repo`.
21. **R21 (versions and build).** The change SHALL bump `metadata.provenance.version` of the `pr-reviewer` skill and of its agent as `AGENTS.md` requires and SHALL rebuild the compiled outputs in the same commit.
22. **R22 (tests without network).** Tests SHALL run with fake `glab` and `tea` executables next to the existing fake `gh`, SHALL cover per script the unchanged GitHub path, a GitLab path and a Gitea path, the URL parsing of R2, the remote detection of R1(c) including the scenario of R5, the byte identity of R15, the argv and environment assertions of R23 (host binding per forge and CLI, including the no-login exit and `--forge github` with a remote on `ghe.example.com` giving `GH_HOST=ghe.example.com`), the mapping parity of R3, the pass and refusal cases of R16 (including a spec branch with a body referencing the ticket) and seat-brief fixtures carrying `forge` and `repo`. No test SHALL need network access or a real forge CLI.
23. **R23 (host binding).** The resolved forge SHALL carry a host: the URL host, else the host of the resolving remote. A non-GitHub forge with no host SHALL exit with the usage-error code, as in R4. The CLI SHALL be bound to that host so that a default login or default host of the machine is never used by fallback: `glab` SHALL always receive `--hostname <host>`; `tea` SHALL receive `--remote <name>` when a remote of the checkout has that host (the resolving remote first), otherwise `--login <name>` of the tea login whose URL host matches, read from `tea login list --output json`, and when no login matches the script SHALL exit 3 with a precondition finding naming the host; `gh` SHALL receive no change on `github.com` from a remote (R4); when the forge is GitHub and the host is not `github.com` (the host coming from a URL, or from the remote together with `--forge github`), `gh` SHALL run with `GH_HOST=<host>` in its environment and, when a repository path is known, with `--repo <host>/<path>`; and from a URL on any GitHub host `gh` SHALL receive `--repo <host>/<owner>/<repo>` and, on `gh api` calls, `--hostname <host>`.

## Scenarios

### Happy path

**Scenario:** Fork on Gitea with GitHub upstream

Given a checkout whose `origin` remote is a Gitea host, whose `upstream` remote is `github.com/crewrig/crewrig`, and fake `tea` and `gh` executables where `gh` records every call
When `ci-preflight`, `iter-label` and `post-verdict` run for pull request 130 with no `--forge` flag
Then each script calls `tea` with `--remote origin` against the `origin` repository, `gh` is never called, the CI state is read from the commit statuses, the label `iter:1` is added and the verdict is posted.

**Scenario:** Forge URL as positional

Given the positional `https://gitlab.com/group/sub/project/-/merge_requests/7` and a fake `glab`
When `ci-preflight` runs
Then it reads merge request 7 of `group/sub/project` through `glab` with `--hostname gitlab.com`, whatever the remotes of the checkout are.

**Scenario:** Gitea label missing

Given a Gitea pull request with no `iter:1` label defined in the repository
When `iter-label` adds `iter:1`
Then the repository label is created first and then attached to the pull request.

**Scenario:** GitHub unchanged

Given an `origin` remote on `github.com` and a fake `gh`
When any of the three scripts runs as before this spec
Then the `gh` calls, exit codes and output equal the ones before this spec.

**Scenario:** Spec pull request passes the seat check

Given a pull request whose head branch is `spec/0317-pr-reviewer-forge-portability` and whose body contains `Refs #2137`
When `ci-preflight --seat-ticket 2137` runs
Then the seat check passes.

**Scenario:** Brief with forge keys

Given a brief with the required keys plus `forge: gitea` and `repo: owner/project`
When `check-seat-brief` runs on it
Then it exits 0.

### Failure path

**Scenario:** Spec branch without ticket reference

Given a pull request whose head branch is `spec/0317-pr-reviewer-forge-portability` and whose title and body contain no `#317`
When `ci-preflight --seat-ticket 317` runs
Then it exits 3 with the rule `seat-mismatch`, the branch token not counting under `spec/`.

**Scenario:** No tea login for the host

Given the positional `https://git.example.org/owner/repo/pulls/5`, no remote of the checkout on `git.example.org` and a `tea login list --output json` with no login on that host
When a script runs
Then it exits 3 with a precondition finding naming `git.example.org` and makes no `tea api` call.

**Scenario:** Wrong artifact for the seat

Given a pull request whose head branch is `feat/0130-other-thing` and whose title and body do not reference `#131`
When `ci-preflight --seat-ticket 131` runs
Then it exits 3 with the rule `seat-mismatch`, naming the pull request, its head branch and ticket 131, and the reviewer posts nothing.

**Scenario:** GitLab verdict never approves

Given a GitLab merge request authored by another user and a verdict of Approve
When `post-verdict` runs
Then a merge request note with the `## Verdict: APPROVE` header is posted at rung `comment` and no approval call is made.

**Scenario:** Unknown URL shape

Given the positional `https://example.org/owner/repo/tree/main`
When any script runs
Then it exits with the usage-error code and names the accepted URL shapes.

**Scenario:** No repository path on a non-GitHub forge

Given `--forge gitea`, no `--repo`, a positional that is a bare number and a checkout with no readable remote
When a script runs
Then it exits with the usage-error code and names `--repo`, the URL and the remote as the sources.

**Scenario:** Required flag off GitHub

Given a Gitea pull request and the `--required` flag
When `ci-preflight` runs
Then a warning finding says the flag applies to GitHub only and the exit code equals the one of the run without the flag.

**Scenario:** Malformed brief key

Given a brief carrying `forge: bitbucket`
When `check-seat-brief` runs on it
Then it exits 1 with a pattern-mismatch breach naming the `forge` line.

## Out of scope

- Forges other than GitHub, GitLab and Gitea, and the self-hosted GitHub Enterprise host inference (declared with `--forge github`).
- Approving a GitLab merge request, and a GitLab review event stronger than a note.
- Changing the six-step protocol, the verdict format, the size budget or the rung names of the `pr-reviewer` skill.
- Merging the three scripts into one, or a shared helper file (see the Decision record).
- Forge-portability of other skills or scripts (ticket pickup adapters already apply the same host rule).
- Changing the references-only rule text of `docs/reviewer-seat.md` or the vocabulary rules of spec 0276 R6.
- Ghost-check resolution and `--required` on GitLab and Gitea.
- Spec 0276 stays as written on `main`: this spec amends its R4 key set prospectively and takes precedence where the two diverge, as spec 0033 does for its parent.

## Open questions

- [AUTO-PARKED] GitLab instances whose CI status is only reported on the external-status interface and not as pipeline jobs would report no checks and pass; whether to treat that as pending is not derivable from the repository.
- [AUTO-PARKED] Gitea instances that report CI both as commit statuses and as an Actions run list may show a different state in the two; the spec follows the commit statuses, as the friction evidence did.

## Decision record

**Decision D1: the forge-resolution block is duplicated and tested.** *Adopted:* R15. *Rejected:* (i) a helper file of the skill loaded with a relative import, rejected by spec 0258 Decision D1 (iii) (fails under a commonjs package type); (ii) importing `scripts/lib/forge-detect.ts`, rejected by spec 0258 Decision D1 (i) (a copied skill cannot reach it); (iii) merging the three scripts into one, which changes the six-step protocol contract and widens the blast radius for no gain.

**Decision D2: the transport is the `api` subcommand of each forge CLI.** *Adopted:* R5 to R13, the same transport as the forge assignment tool. *Rejected:* each CLI's high-level subcommands, whose output shapes differ by version and offer no check-state read on Gitea.

**Decision D3: GitLab verdicts are always notes.** *Adopted:* R13. *Rejected:* a note plus the approve endpoint on Approve, which adds a second write and whose effect varies with the approval rules of each instance.

**Decision D4: the seat check lives in `ci-preflight` and accepts a body reference.** *Adopted:* R16, R17: it is the first forge read of every pass, so no extra call is added, and spec branches are named `spec/<spec-id>-<slug>` (`AGENTS.md`), so the reporter's head-branch-only rule would refuse every spec pull request; `docs/logbook-issues.md` Rule A already requires the body to reference the feature issue. *Rejected:* a fourth script (one more call per pass) and a prose-only rule (the friction itself).

**Decision D5: a new spec widens the key set of spec 0276 R4.** *Adopted:* R18 states "in addition to the keys of spec 0276 R4". Precedent: spec 0033 amends a runtime contract of an earlier spec prospectively and takes precedence where the two diverge, with the earlier spec left as written on `main`. *Rejected:* a delta-spec of spec 0276, which is reserved for `spec`-class review findings of that spec's own review loop and would bind the forge work to a spec that is already implemented.
