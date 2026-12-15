---
id: "0103"
slug: mempalace-write-lock-fallback
status: implemented
complexity: small
interaction-mode: INTERMEDIATE
related-issue: 637
version: 2.0.0
---

# MemPalace write-path fallback for friction tagging

## Intent

When an agent tags a friction and the memory-backed tagging path cannot
record it — because a peer writer holds the write lock, or the memory
service is unreachable — the friction-reporting protocol tells the agent
exactly what to do so the signal is never silently lost. A future reader
of the protocol finds its "fire-and-forget, costs nothing" promise
qualified with the failure mode it can actually hit, and a concrete
fallback that lands the friction in the same triage lane it would have
reached through the normal path.

## Requirements

1. The friction-reporting protocol SHALL document an explicit fallback
   for the case where a friction tag cannot be recorded because the
   MemPalace write path is unavailable, covering both triggers: (a) a
   peer-writer-lock hard error — MCP error `-32001`, "Peer MCP writer
   active; this server is read-only for mutating tools" — returned by a
   mutating tool, and (b) the MemPalace MCP server being unreachable or
   disconnected entirely, in which case every MemPalace tool (not only
   the mutating ones) is unavailable.
2. The documented fallback SHALL be to file the friction directly as an
   issue on the offender's canonical repository, using the
   forge-appropriate command-line tool — `gh` for a GitHub-hosted
   repository, `glab` for a GitLab-hosted repository, `tea` for a
   Gitea-hosted repository — selected from the host of the canonical
   repository URL rather than assuming GitHub unconditionally,
   consistent with `AGENTS.md` → *Forge Access*. The manual workaround
   used for issues #636 and #637 (filed on the framework's own
   GitHub-hosted canonical repository) remains one valid instance of
   this rule, not the only target.
3. The directly-filed friction issue SHALL carry the `harness-feedback`
   label, so the direct-filing path lands in the same triage lane as a
   friction that reaches the forge through the normal MemPalace-mediated
   curator path. `harness-feedback` is a single, forge-independent
   wire-protocol label name — the curator applies the identical label
   name on every target repository (see
   `artifacts/library/skills/harness-curator/scripts/setup-labels.sh`
   and `curate.py`) — so this spec introduces **no** per-forge
   label-name mapping; the label name SHALL NOT vary by forge. The
   only forge-conditional precondition is that the `harness-feedback`
   label already exist on the target repository, provisioned by that
   instance's own label setup.
4. The operational fallback procedure SHALL live in
   `artifacts/library/skills/harness-report/SKILL.md`, and
   `artifacts/core/rules/60-tools.md` → *Friction Reporting* SHALL at
   minimum acknowledge that the fire-and-forget tag has a documented
   failure mode and point to that procedure — consistent with the
   existing single-sourcing convention where `60-tools.md` states the
   contract and `harness-report/SKILL.md` carries the procedure.
5. The "fire-and-forget … costs nothing" framing of the tagging protocol
   SHALL be qualified to name this failure mode explicitly, so a future
   agent is not surprised when the "free" tag call fails.
6. For trigger (a) — the transient peer-writer-lock error — the guidance
   SHALL permit at most one immediate retry of the tag call before
   directing the agent to the direct-filing fallback.
7. The guidance SHALL NOT prescribe a retry-with-backoff loop against
   MemPalace for either trigger; for trigger (b) — a disconnected server
   — it SHALL direct the agent straight to the direct-filing fallback
   with no retry.
8. The directly-filed issue SHALL preserve the friction payload's
   substance — at minimum the one-line title, the offender reference
   (the `canonical` repository) when known, and the `evidence:` entries
   — so it carries the same signal the MemPalace drawer would have
   carried.
9. The direct-filing fallback SHALL select the forge command-line tool
   from the host of the offender's `canonical` repository URL — a
   `github.com` host selects `gh`; a `gitlab.com` host, a host whose
   name begins with `gitlab.`, or a host the environment is already
   configured to treat as a self-hosted GitLab instance selects `glab`;
   any other self-hosted host is assumed to be a Gitea instance and
   selects `tea` — consistent with `AGENTS.md` → *Forge Access*. This is
   written guidance for an agent to apply by reading the URL, not a
   pattern to codify in a regular expression; when a host is genuinely
   ambiguous the agent SHALL prefer the tool whose authenticated login is
   already established for that host. When the offender cannot be
   identified and `canonical` is empty (per R8 and the payload
   convention), the fallback SHALL default to the framework's own
   canonical repository and the forge that hosts it, mirroring the manual
   filing of issues #636 and #637.

## Scenarios

**Scenario:** MemPalace available — nominal fire-and-forget tag

Given the MemPalace MCP server is reachable and no peer writer holds the
      write lock
When  an agent tags a friction per the protocol
Then  the single `mempalace_add_drawer` call succeeds and no fallback is
      invoked

**Scenario:** Peer-writer lock — one retry, then direct forge filing

Given a peer MCP writer holds the write lock and `mempalace_add_drawer`
      returns MCP error `-32001`
And   the offender's canonical repository is hosted on GitHub
When  the agent applies the documented fallback
Then  it retries the tag at most once and, the lock still holding, files
      the friction as a `harness-feedback`-labeled issue on the canonical
      repository using the forge tool selected for its host (here `gh`)

**Scenario:** MemPalace disconnected — direct forge filing, no retry

Given the MemPalace MCP server is unreachable and all its tools are
      unavailable
And   the offender's canonical repository is hosted on GitHub
When  the agent applies the documented fallback
Then  it files the friction as a `harness-feedback`-labeled issue on the
      canonical repository using the forge tool selected for its host
      (here `gh`) without attempting any retry against MemPalace

**Scenario:** GitLab-hosted canonical — fallback files via glab

Given the MemPalace write path is unavailable (a peer lock persists
      after one retry, or the server is disconnected)
And   the offender's canonical repository URL host identifies a GitLab
      instance (gitlab.com or a self-hosted `gitlab.<org>` host)
When  the agent applies the direct-filing fallback
Then  it files the friction as a `harness-feedback`-labeled issue on that
      repository using `glab`, not `gh`

**Scenario:** Gitea-hosted canonical — fallback files via tea

Given the MemPalace write path is unavailable
And   the offender's canonical repository URL host is neither
      github.com nor a recognized GitLab host (a self-hosted Gitea
      instance)
When  the agent applies the direct-filing fallback
Then  it files the friction as a `harness-feedback`-labeled issue on that
      repository using `tea`, not `gh`

**Scenario:** Unknown offender — fallback defaults to the framework forge

Given the MemPalace write path is unavailable
And   the offender cannot be identified, so `canonical` is empty
When  the agent applies the direct-filing fallback
Then  it files the friction on the framework's own canonical repository
      using the forge tool that hosts it, and the friction signal is
      still recorded rather than lost

## Out of scope

- The MemPalace server's own write-serialization or write-queuing
  behavior (Option 1 in the GitHub issue #637). MemPalace is an external
  MCP server dependency this repository integrates with, not a component
  whose source lives here; this repository cannot fix it.
- Any change to the MemPalace MCP protocol itself — for example altering
  the `-32001` semantics or adding a server-side blocking-wait mode.
- New tooling or automation to proactively detect a MemPalace lock or
  disconnection (a health-check or probe mechanism). This spec qualifies
  written guidance for agents, not a runtime detection mechanism.
- Changes to the `harness-curator` clustering or issue-creation behavior.
  The direct-filing fallback reuses the existing `harness-feedback` label
  and the canonical-repository target; it does not alter the curator.
- This spec amends only the manual write-lock-fallback procedure it
  introduced in `harness-report/SKILL.md`. It does not touch the
  `harness-curator`'s automated apply path
  (`artifacts/library/skills/harness-curator/scripts/apply.py`), which
  itself hardcodes GitHub (`target.replace("https://github.com/", "")`
  and `gh issue create`). That GitHub-only assumption in the normal
  curator-mediated path is a **separate, pre-existing** gap — not
  introduced by this spec or its implementation — and is out of scope
  here; it is worth an independent future friction or ticket.

## Open questions
