---
id: "0112"
slug: spec-id-reservation
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 726
version: 1.2.0
---

# Two tickets picked up at the same moment never receive the same spec id

## Intent

A session that picks up a ticket walks away with a spec id no other session can
walk away with, decided at pickup time and before anything is written down. Two
maintainers, two agents, two machines, or two command-line interfaces starting
work at the same instant end up with two different ids. The failure this
replaces is not a lint error but a misdirected one: today the collision is
discovered by an unrelated third pull request, after both offending specs have
already merged, and repairing it means renaming a file whose id is by then
carried by an issue, a branch name, a pull-request title, and a logbook.

## Requirements

1. Two sessions allocating an id concurrently SHALL obtain distinct ids.
   Exactly one session SHALL win any given id; there SHALL be no interval
   during which both observe success, and the losing session SHALL be able to
   retry without human intervention.
2. The id SHALL be secured before the spec file is written and before the spec
   branch is created, so that the branch name, the filename, and the
   frontmatter `id` agree from the first commit.
3. For the **upstream** corpus, the set of unavailable ids SHALL be
   the union of the upstream ids already present on the reference branch and
   the upstream ids secured by sessions whose spec has not yet merged.
   Allocation SHALL read that union, never the merged ids alone. Org
   reservations SHALL NOT appear in that union, per requirement 15.
4. The mechanism SHALL operate identically on GitHub, GitLab, and Gitea, and
   SHALL NOT require any credential beyond those the contributor already holds
   for `git` and for the forge's own command-line tool, consistent with
   `AGENTS.md` → *Forge Access*.
5. An abandoned reservation SHALL be harmless. No expiry, no reclamation pass,
   and no release protocol SHALL be required, and a gap in the numeric sequence
   SHALL be an accepted outcome — `docs/spec-format.md` → *Naming convention*
   already states that spec ids are never reused.
6. `artifacts/core/skills/spec-author/SKILL.md` → *ID allocation* SHALL stop
   prescribing an unsynchronised `max(existing) + 1` computation over the local
   working tree, and SHALL instead consume an id obtained under requirement 1.
   The corresponding agent source SHALL be updated in the same change.
7. A check SHALL run in continuous integration on every pull request that adds
   or renames a non-delta spec file **outside `specs/org/`**, and SHALL fail
   when that spec's id was never secured, or was secured for a different
   ticket. The check SHALL read the authoritative record of secured ids rather
   than any local copy that may lag behind it. A specification under
   `specs/org/` SHALL NOT fail this check, consistent with the exclusion
   `specs/0071-org-specs-lint-exclusion.md` establishes for upstream validation
   of org-owned content.
8. `task spec:lint` SHALL remain executable offline and SHALL NOT acquire a
   network dependency. The cross-file duplicate-id guard introduced by
   `specs/0098-spec-linter-cross-file-id-uniqueness.md` SHALL remain in place
   as a backstop and SHALL NOT be weakened by this change.
9. When the author holds no write access to the reference repository — working
   offline, or contributing from a forked repository — the author SHALL be able
   to allocate an id locally and proceed, and the resulting spec SHALL carry an
   explicit, machine-readable mark stating that its id is unsecured.
10. The check of requirement 7 SHALL discriminate by pull-request origin: a
    pull request opened from the reference repository SHALL fail when its id is
    unsecured, whereas a pull request opened from a forked repository SHALL
    report the condition without blocking. A maintainer SHALL secure the id
    before merging such a pull request, and the mark of requirement 9 SHALL be
    removed in the same act.
11. Delta-specs SHALL be exempt. A delta-spec reuses its parent's id by
    construction, secures nothing, and SHALL NOT be failed by the check of
    requirement 7.
12. The allocation tool SHALL be invocable directly by a human contributor with
    no agent involved, and SHALL print the id it secured on success and the
    reason on failure.
13. Any continuous-integration capability added by this change SHALL be
    declared in `ci/ci-capabilities.yml` so that the GitLab pipeline generated
    from it stays in agreement, and any script added SHALL be reflected in
    `docs/cli-matrix.md` per `AGENTS.md` → *CLI Matrix Maintenance*.
14. The reservation mechanism SHALL expose the securing of a
    caller-supplied identifier, treating that identifier as an **opaque
    string** and asserting nothing about its shape, length, or numeric
    content. The atomicity guarantee of requirement 1 SHALL apply to it
    identically.
15. An identifier belonging to a specification under `specs/org/` SHALL
    be securable through requirement 14, and org reservations SHALL occupy a
    reservation namespace **disjoint** from the one holding upstream
    reservations, so that no org identifier can collide with an upstream
    identifier and no read of one corpus can return a reservation belonging to
    the other.
16. Computation of the next free identifier SHALL remain confined to the
    upstream corpus. The mechanism SHALL NOT attempt to derive, infer, or
    validate the next org identifier, because the org numbering convention is
    deliberately unknown to upstream per
    `specs/0071-org-specs-lint-exclusion.md`. An organization selects its own
    org identifier and secures it through requirement 14.
17. When `scripts/reserve-spec-id.sh` is invoked without `--id` (the
    ordinary `--issue <N>`-only path) for an issue that already holds a
    secured reservation within the set of unavailable ids for its corpus
    (requirement 3), the tool SHALL return that existing id and SHALL make no
    additional push to secure a new one. The invocation SHALL still report
    success (the id is, and remains, secured).
18. Requirement 17 SHALL hold identically regardless of how the
    issue's existing reservation was secured: by an earlier `--issue`-only
    invocation for the same issue, or by a separate `--id <ID> --issue <N>`
    invocation made on that issue's behalf — for example, an orchestrator
    pre-allocating an id for a sibling session before that sibling ever runs
    its own `--issue`-only invocation. The tool SHALL NOT distinguish these
    two origins when deciding whether to reuse.
19. An orchestrating agent or session that declares, in a kickoff
    brief or any equivalent artifact handed to a sibling session, that a
    specific spec id is "reserved" for that sibling's ticket SHALL secure
    that id on the remote via
    `scripts/reserve-spec-id.sh --id <ID> --issue <N>` in the same step in
    which it creates the sibling's branch or spawns the sibling session, and
    SHALL do so before the "reserved" claim is communicated to the sibling or
    written into any brief. The claim SHALL NOT be asserted from a merely
    computed or predicted id that no invocation of the tool has secured.
20. `artifacts/core/skills/spec-author/SKILL.md` and its paired
    `artifacts/core/agents/spec-author/AGENT.md` SHALL document the reuse
    behavior of requirements 17 and 18 at the point where the skill or agent
    invokes `scripts/reserve-spec-id.sh --issue <N>`, so a drafting session
    understands why calling `--issue <N>` alone remains safe and sufficient
    even when a parent orchestrator has pre-secured an id on the issue's
    behalf. This documentation SHALL NOT change the skill's or agent's own
    contract: per the existing text at `SKILL.md` → *ID allocation*, the
    skill SHALL continue to never pass `--id` and never compute an id from
    the local working tree.
21. The orchestrator obligation of requirement 19 SHALL be
    documented in `docs/spec-pr-workflow.md` → *Reserving the spec id* — the
    document that already states the reservation contract and the analogous
    maintainer obligation to secure a fork contribution's id before merge —
    with a cross-reference from `docs/agent-team-protocol.md` →
    *Worktree Isolation*, the section that governs the orchestrator's
    per-ticket kickoff moment (branch and worktree creation) at which a
    sibling's id would be pre-allocated. Documenting it in one place only
    would leave it undiscoverable from whichever document a future
    orchestrator reads first.

## Scenarios

**Happy path — concurrent pickup.**
Given the reference branch carries specs `0001` through `0111` and no id beyond
`0111` is secured, when two sessions pick up two different tickets within the
same second and each requests an id, then one session receives `0112` and the
other receives `0113`, neither session is left waiting on the other, and both
proceed to write their spec file immediately.

**Happy path — offline authoring.**
Given a contributor with no network access, when that contributor authors a
spec, then allocation succeeds locally, the spec carries the unsecured-id mark
of requirement 9, and the contributor is told plainly that the id must be
secured before the pull request can merge.

**Failure path — unsecured id from the reference repository.**
Given a pull request opened from a branch of the reference repository that adds
`specs/0114-<slug>.md`, and given `0114` was never secured, when continuous
integration runs, then the check of requirement 7 fails, and its message names
the offending file, the unsecured id, and the command that secures one.

**Failure path — id secured by another ticket.**
Given `0114` was secured for issue #800, when a pull request for issue #801
adds `specs/0114-<slug>.md`, then the check fails and its message names both
the ticket holding the id and the ticket attempting to use it, so the collision
is attributed to the right author before merge rather than after.

**Failure path — fork contribution.**
Given a pull request opened from a forked repository whose author cannot write
to the reference repository, and given the spec carries the unsecured-id mark,
when continuous integration runs, then the check reports the unsecured id
without failing the pipeline, and the pull request remains mergeable only after
a maintainer secures the id and the mark is removed.

**Scenario — an org identifier is secured.**
Given an organization whose specs under `specs/org/` use an identifier form
upstream has never seen, when a contributor secures one of those identifiers,
then the reservation succeeds, a concurrent attempt on the same identifier is
refused, and no upstream identifier is affected.

**Scenario — two corpora, one numeric suffix.**
Given an upstream identifier and an org identifier whose numeric portions
coincide, when both are secured, then both succeed, and a read of the upstream
allocated set does not report the org reservation.

**Scenario — orchestrator pre-secures, sibling reuses.**
Given an orchestrator runs `reserve-spec-id.sh --id 0211 --issue 1174` while
kicking off a sibling session, and given that sibling session later runs
`reserve-spec-id.sh --issue 1174` with no `--id`, when the second invocation
runs, then it returns `0211` — the same id the orchestrator already secured —
makes no additional push, and the sibling session is never handed a different
id than the one already written into its kickoff brief and derived branch name.

**Scenario — unsecured claim is never trusted, the true next free id is computed instead.**
Given a kickoff brief merely states that an id is "reserved" for a sibling
ticket without any invocation of the tool ever having secured it, when that
sibling's session runs `reserve-spec-id.sh --issue <N>` with no `--id`, then the
invocation finds no existing reservation for that issue, computes and secures
the true next free id from the real allocated set, and the session is never
silently handed the stale or fictional id the brief asserted.

**Scenario — idempotent retry.**
Given an issue already secured an id through one `--issue`-only invocation, when
a later `--issue`-only invocation for the same issue runs — for example after
the first invocation's caller crashed before recording the result — then the
later invocation returns the same id and secures no second, orphaned
reservation for that issue.

## Out of scope

- Deriving the spec id from the issue number. Rejected: the forge already
  allocates unique integers atomically, but adopting them breaks the compact,
  contiguous, four-digit sequence that `0001`–`0111` establishes and that
  branch names, filenames, and cross-references depend on.
- A reservation registry tracked in the repository, such as a `specs/RESERVED.md`
  file. Rejected: two pull requests each adding their own line both merge, which
  reproduces exactly the race this spec exists to remove.
- Replacing the numeric primary key with the slug so that nothing needs
  allocating at all. Rejected: it dissolves the problem but requires migrating
  111 specs, their branch names, and every cross-reference.
- The concrete carrier of a reservation, its naming, and its visibility in the
  forge interface. That is a PLAN-stage decision, bounded by requirements 1
  through 5.
- Retroactively securing ids `0001` through `0111`. Requirement 3 makes the
  merged corpus authoritative on its own, so no back-fill is needed.
- Securing delta-spec sequence numbers, issue numbers, or pull-request numbers.
- Enabling the forge's "require branches to be up to date before merging"
  setting. It is a detection aid, not an allocation mechanism, and it is
  neither required nor precluded by this spec.
- Computing an org identifier. Offering an organization the next free
  identifier for its own corpus, in any form, including a configurable
  numbering pattern supplied by the adopter. Rejected because it would oblige
  upstream to know a convention spec 0071 deliberately excluded it from
  knowing, and would add an adopter-supplied pattern as a new failure surface.
- Parsing kickoff-brief prose. Detecting, validating, or mechanically
  verifying a free-text "reserved" claim inside a kickoff brief or any other
  prose artifact. Rejected: that stays the process obligation stated in
  requirement 19, not something continuous integration or the reservation tool
  can verify — the tool can only ever attest to what it has itself secured,
  never to what a brief asserts in prose.

## Open questions

- [GROUNDING:] No spec on the reference branch carries any frontmatter field
  denoting an unsecured id, and `docs/spec-format.md` → *Frontmatter schema*
  defines no such field while stating that unknown fields SHOULD NOT be
  introduced without amending that document first. Requirement 9 mandates the
  mark. Responsibility: the implementation pull request for this spec SHALL
  amend `docs/spec-format.md` to define the field as optional, and SHALL NOT
  back-fill it into existing specs — the field is absent by default and carries
  meaning only in the fallback case of requirement 9.
