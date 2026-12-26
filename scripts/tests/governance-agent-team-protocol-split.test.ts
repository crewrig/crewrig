// governance-agent-team-protocol-split.test.ts — guards for the split of
// docs/agent-team-protocol.md into an index plus role files (spec 0274 R3, R4, R6, R11).
//
// Five guards, each a function over a repository root so the mutation tests run the same
// code on a mutated copy under a mkdtemp directory:
//   - no-content-lost: every paragraph of the frozen baseline survives in the index plus the
//     role files (multiset, link targets resolved to repo-root paths), and every baseline
//     sentence carrying MUST / SHALL survives or is named in an exception table;
//   - size budget: index and role files stay under their caps;
//   - anchor resolution: every link fragment, named `*Section → Subsection*` form and index
//     stub reaches a heading, an explicit anchor, a rule entry or a bold lead-in;
//   - staffing rule: each key sentence of the `## Staffing rule` section of orchestrator.md
//     occurs inside that section, whatever the line wrapping (#2559);
//   - subagent brief: the five fields and the three key sentences of the `## Subagent brief`
//     section occur inside that section (spec 0274 R17, #2372).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";

import { REPO } from "./lib/build-fixture-tree.ts";
import { effectivePaths } from "./lib/ci-task-commands.ts";
import { yamlLib } from "./lib/yaml-lib.ts";
import { readReferenceText } from "./lib/ci-reference-fixtures.ts";

const INDEX = "docs/agent-team-protocol.md";
const ROLE_DIR = "docs/agent-team-protocol";
const ROLE_FILES = [
  "orchestrator",
  "worktree-isolation",
  "built-components",
  "templates",
  "team-communication",
].map((n) => `${ROLE_DIR}/${n}.md`);
const BASELINE = "scripts/tests/fixtures/agent-team-protocol/original.md.txt";
const BASELINE_BYTES = 56003;
const INDEX_CAP = 6144;
const ROLE_CAP = 20480;

// Paragraphs (first 60 characters) intentionally removed or replaced by a later commit, with the
// number of copies that must remain and the requirement that accounts for it.
interface ParagraphException {
  readonly prefix: string;
  readonly remaining: number;
  readonly requirement: string;
}
const EXCEPTIONS: readonly ParagraphException[] = [
  // R7: the REVIEW-loop sentence repeated in Templates 1, 2 and 3 now lives once in
  // "Shared rules for Templates 1 to 3" (templates.md#shared-template-rules).
  {
    prefix: "**REVIEW is a looping stage**, not terminal — the orchestrat",
    remaining: 1,
    requirement: "R7",
  },
  // R7: the Ordering constraint paragraph repeated in Templates 1, 2 and 3 now lives once there too.
  {
    prefix: "**Ordering constraint:** `pr-logbook` MUST open the PR (or h",
    remaining: 1,
    requirement: "R7",
  },
  // R8: the references-only brief definition in "Seated review passes" is cut to a pointer;
  // docs/reviewer-seat.md stays canonical.
  {
    prefix: "Every review pass a template spawns — on the `specs`, `plan`",
    remaining: 0,
    requirement: "R8",
  },
  // #2559 (0025 R1, R2, R6): the solo-work prohibition is replaced by the Staffing rule.
  {
    prefix: "**Never** treat a multi-step ticket with inline solo work when",
    remaining: 0,
    requirement: "0025 R1, R2, R6 (#2559)",
  },
  // #2559 (0025 R1, R2, R6): the issue-anchored paragraph is removed; its MUST sentence is in OBLIGATION_EXCEPTIONS.
  {
    prefix: "**Issue-anchored work forces a team.** When the unit of work references a",
    remaining: 0,
    requirement: "0025 R1, R2, R6 (#2559)",
  },
];

// Baseline paragraphs deliberately reworded by a later spec. The frozen baseline is never edited:
// a paragraph whose first 60 characters match `prefix` is accepted when the baseline text is found
// OR when the baseline text with `from` replaced by `to` (link targets in repo-root form) is found
// the same number of times in the index plus role files. `from` must occur once in that paragraph.
interface Amendment {
  readonly prefix: string;
  readonly from: string;
  readonly to: string;
  readonly requirement: string;
}
const AMENDMENTS: readonly Amendment[] = [
  // Spec 0003 R11 (ADR-0029): a spec change is an in-place amendment, not a delta-spec PR.
  {
    prefix: "**Selection rule.** The orchestrator SHALL read the `complexity`",
    from: "requires a delta-spec PR routed through the\nretroactive review loop (`class: spec`).",
    to: "requires an in-place amendment of the spec, routed through the\nretroactive review loop (`class: spec`; `docs/spec-format.md` → *Amending a spec*).",
    requirement: "0003 R11",
  },
  {
    prefix: "**Spec-reviewer obligation.** When a spec-PR is cold-reviewed, the",
    from: "a fresh\ndelta-spec PR is a replaced artifact the seat examines in full while",
    to: "a fresh\nspec PR is a replaced artifact the seat examines in full while",
    requirement: "0003 R11",
  },
  // Spec 0275 R-A1: Rule B is one comment per stage transition, no longer one comment per event.
  {
    prefix: "If the rebase raises conflicts, resolve them, then `git reba",
    from: "Log the conflict on the issue logbook before resuming (Rule B).",
    to: "Record the conflict as a bullet in the next logbook transition comment (Rule B).",
    requirement: "0275 R-A1",
  },
  // Spec 0275 R-A1, R-A2: obstacles are bullets of the next transition comment (or DEV checkpoint).
  {
    prefix: "Any obstacle encountered during the worktree lifecycle — mer",
    from: "must be logged on the issue logbook before resuming work. See **Rule B** in AGENTS.md for the full trigger list.",
    to: "is recorded as a bullet in the next logbook transition comment (a DEV checkpoint comment when a hand-off or repeated CI failure comes first). See **Rule B** in `docs/logbook-issues.md` for the bullet kinds.",
    requirement: "0275 R-A1, R-A2",
  },
  // Spec 0275 R-A1: Rule 6 names the transition-comment logbook practice, not the incremental one.
  {
    prefix: "**Rule 6 — Single writer per forge artifact.** A **forge ar",
    from: "incremental-logbook practice",
    to: "transition-comment logbook practice",
    requirement: "0275 R-A1",
  },
  // Spec 0275 R-B4: shutdown step 4 gains the orchestrator-is-sole-ledger-writer sentence.
  {
    prefix: '1. `SendMessage({to: "<teammate>", message: {type: "shutdown_r',
    from: "(see *Logbook Issues → Rule B* in AGENTS.md).",
    to: "(see *Logbook Issues → Rule B* in AGENTS.md). The orchestrator is the single writer of every seat ledger comment ([`docs/reviewer-seat.md`](docs/reviewer-seat.md) → *Seat ledger*).",
    requirement: "0275 R-B4",
  },
  // Spec 0155 R1, ADR-0030 d.6: the rebase before a push is scoped by base; on a queue-protected
  // base it runs only on a conflict GitHub reports or to fix an ejection.
  {
    prefix: "Before pushing, always rebase the worktree branch against th",
    from: "Before pushing, always rebase the worktree branch against the upstream main to avoid merge conflicts on shared files:",
    to: "Before pushing to a base that is not queue-protected, always rebase the worktree branch onto its own base (`origin/<base>`: the release branch on `release/**`, never `main`) to avoid merge conflicts on shared files; on a queue-protected base (`ci/queue-protected-bases.txt`, today `main`) the precondition is the merge-queue one (the PR is ready, `ci-result` is green on its ready head and it has no merge conflict), so rebase only on a conflict GitHub reports or to fix an ejection, and regenerate generated outputs with their builder, never by hand-merging them (`docs/merge-queue.md`). The rebase command:",
    requirement: "0155 R1, ADR-0030 d.6",
  },
  // #2470: the creation, verification and rebase fences name origin/<base> (spec 0288 R23 bases),
  // and the cwd-anchoring sentence names the Tier 1 ref as origin/<branch>. Each prefix is the
  // first 60 characters of its baseline paragraph.
  {
    prefix: "```sh\ngit worktree add -b <branch-name> .worktrees/<ticket-i",
    from: "git worktree add -b <branch-name> .worktrees/<ticket-id> crewrig/main",
    to: "git fetch origin <base> && git worktree add -b <branch-name> .worktrees/<ticket-id> origin/<base>",
    requirement: "0155 R1, #2470",
  },
  {
    prefix: "**Per-command cwd anchoring.** Every Bash command that opera",
    from: "against `crewrig/<branch>`)",
    to: "against `origin/<branch>`)",
    requirement: "#2470",
  },
  {
    prefix: "```sh\ngit fetch crewrig <branch>\ngit --no-pager log --onelin",
    from: 'git fetch crewrig <branch>\ngit --no-pager log --oneline -5 crewrig/<branch>\ngit --no-pager show "crewrig/<branch>:<path>"\ngit --no-pager diff crewrig/main...crewrig/<branch>',
    to: 'git fetch origin <base> <branch>\ngit --no-pager log --oneline -5 origin/<branch>\ngit --no-pager show "origin/<branch>:<path>"\ngit --no-pager diff origin/<base>...origin/<branch>',
    requirement: "0155 R1, #2470",
  },
  {
    prefix: '```sh\nscratch="$(mktemp -d)"\ngit fetch crewrig <branch>\ngit ',
    from: 'git fetch crewrig <branch>\ngit archive "crewrig/<branch>"',
    to: 'git fetch origin <branch>\ngit archive "origin/<branch>"',
    requirement: "0155 R1, #2470",
  },
  {
    prefix: "```sh\ngit fetch crewrig && git rebase crewrig/main\n```",
    from: "git fetch crewrig && git rebase crewrig/main",
    to: "git fetch origin <base> && git rebase origin/<base>",
    requirement: "0155 R1, #2470",
  },
  // Spec 0155 R1, ADR-0030 d.6: cleanup step 3. The 1-4 list is one paragraph for this guard, so
  // `from` is step 3 alone, which occurs once in it; steps 1, 2 and 4 are unchanged.
  {
    prefix: "1. **Verify the merge landed.** `gh pr view <pr-number> --js",
    from: "3. **Delete the local branch.** `git branch -D <branch-name>` — required because `gh pr merge --delete-branch` only deletes the **remote** branch; the local ref survives.",
    to: "3. **Delete the local branch.** `git branch -D <branch-name>` — required because the merge never deletes the local ref; the remote branch is deleted by the repository's auto-delete of head branches, which the owner enables (`gh pr merge --delete-branch` is rejected on a queue-protected base).",
    requirement: "0155 R1, ADR-0030 d.6",
  },
  // Spec 0155 R1, ADR-0030 d.6: `gh pr merge --delete-branch` is rejected on a queue-protected base,
  // so the "Why this order matters" paragraph drops it.
  {
    prefix: "**Why this order matters.** Git refuses to delete a branch t",
    from: "Running `gh pr merge --delete-branch` (or `git branch -D`) while the worktree still exists fails with `error: cannot delete branch '<name>' checked out at '.worktrees/<ticket-id>'`",
    to: "Running `git branch -D` while the worktree still exists fails with `error: cannot delete branch '<name>' checked out at '<worktree>'`",
    requirement: "0155 R1, ADR-0030 d.6, spec 0040 R2c, #2562",
  },
  // #2559 (0025 R1, R2, R6): the opening paragraph staffs by tier, not by a team of specialists.
  {
    prefix: "Project tickets are multi-step work. They must be treated by",
    from: "They must be treated by a **team of specialist agents**, not by a single agent working solo inline.",
    to: "They are staffed by complexity tier, as the [*Staffing rule*](docs/agent-team-protocol/orchestrator.md#staffing-rule) says.",
    requirement: "0025 R1, R2, R6 (#2559)",
  },
  // #2559 (0025 R1, R2, R6): "When this applies" hands staffing to the Staffing rule.
  {
    prefix: "Any time the agent is asked to treat a project ticket (a GitHub issue, a PR",
    from: "the\n**first action** is to assemble a team of relevant specialist agents sized\nto the ticket's scope. This applies even for tickets that look small at\nfirst glance — the cost of assembling a team is low, the cost of solo\nrework is high.",
    to: "it staffs the\nticket as the [*Staffing rule*](#staffing-rule) below says, before starting the\nwork.",
    requirement: "0025 R1, R2, R6 (#2559)",
  },
  // #2559 (0025 R1, R2, R6): Template 2 gives the documentation row to the orchestrator with the doc-writer skill.
  {
    prefix: "| Order | Role | Responsibility |\n|---|---|---|\n| 1 | `doc-writer`",
    from: "| 1 | `doc-writer` | Write / update the documentation |",
    to: "| 1 | orchestrator, with the `doc-writer` skill | Write / update the documentation |",
    requirement: "0025 R1, R2, R6 (#2559)",
  },
  // #2559 (0006 R4): the trivial and small tier rows follow the Staffing rule.
  {
    prefix: "| Tier | DEV-stage team | Notes |\n|---|---|---|\n| `trivial` | No team",
    from: "No team — orchestrator handles the work inline in a single turn. | Bypasses `spec-author` per *Standard Team Templates → Step 0*, so the orchestrator runs the ticket pickup check (`task -x ticket-pickup -- --issue <N>`, [`docs/ticket-ownership.md`](docs/ticket-ownership.md)) itself before its first authoring action, and stops on any non-zero exit. The artifact-validation gate(s) of the declared interaction mode — realised through the `user-validate` skill — and the distinct merge-authorization gate still apply to inline work. |\n| `small` | `developer` + `pr-logbook` + `pr-reviewer`.",
    to: "The orchestrator may write everything inline, the pull request included. A cold `pr-reviewer` reviews it. | On a tracked issue, the user sets or confirms this tier ([*Staffing rule*](docs/agent-team-protocol/orchestrator.md#staffing-rule)). Bypasses `spec-author` per *Standard Team Templates → Step 0*, so the orchestrator runs the ticket pickup check (`task -x ticket-pickup -- --issue <N>`, [`docs/ticket-ownership.md`](docs/ticket-ownership.md)) itself before its first authoring action, and stops on any non-zero exit. The artifact-validation gate(s) of the declared interaction mode — realised through the `user-validate` skill — and the distinct merge-authorization gate still apply to inline work. |\n| `small` | `developer` (code) + `pr-logbook` + `pr-reviewer`. The orchestrator writes documentation and CI definitions.",
    requirement: "0006 R4 (#2559)",
  },
  // spec 0040 R2c, #2562: the ticket worktree is `<worktree>`, which a tool may have made, so most
  // paragraphs that named `.worktrees/<ticket-id>` are reworded to it. Cleanup step 2 and the
  // canonical sequence keep that path; the sequence adds a comment line for a tool-created one.
  {
    prefix: "Parallel agent teams operating on the same git working direc",
    from: "create a dedicated git worktree **before** issuing the `Agent` spawn for the ticket — and before any `TaskCreate` call too, when the harness exposes it:",
    to: "create a dedicated git worktree, unless a tool already made the ticket's, **before** issuing the `Agent` spawn for the ticket — and before any `TaskCreate` call too, when the harness exposes it:",
    requirement: "spec 0040 R2c, #2562",
  },
  {
    prefix: "All file edits performed by the team — by every specialist, without",
    from: "**MUST** happen inside `.worktrees/<ticket-id>/`.",
    to: "**MUST** happen inside `<worktree>`.",
    requirement: "spec 0040 R2c, #2562",
  },
  // #2569 (spec 0093 R4): doc-writer leaves the role list of this paragraph. The first entry whose
  // prefix matches applies, so this entry is widened to cover the list, not given a second one.
  {
    prefix: "**Cwd verification (every spawned role).** Before issuing its first",
    from: "a worktree path (`.worktrees/<ticket-id>/`) as its working location MUST verify that its own working directory resolves inside that worktree. This obligation attaches to the brief's target, not to the role — it applies identically to `developer`, `tester`, `doc-writer`,",
    to: "a worktree path (`<worktree>`) as its working location MUST verify that its own working directory resolves inside that worktree. This obligation attaches to the brief's target, not to the role — it applies identically to `developer`, `tester`,",
    requirement: "spec 0040 R2c, #2562; spec 0093 R4, #2569",
  },
  {
    prefix: "> Before your first `Write`, `Edit`, or file-mutating `Bash` call, `cd`",
    from: "`cd` into `.worktrees/<ticket-id>/` and confirm",
    to: "`cd` into `<worktree>` and confirm",
    requirement: "spec 0040 R2c, #2562",
  },
  {
    prefix: "**Whole-tree git operations need an exclusive claim over a clean tree.**",
    from: "run inside `.worktrees/<ticket-id>/` unless",
    to: "run inside `<worktree>` unless",
    requirement: "spec 0040 R2c, #2562",
  },
  {
    prefix: "**Taking, inspecting, and releasing the claim.** Prefer `run` — it",
    from: "**Taking, inspecting, and releasing the claim.** Prefer",
    to: "**Taking, inspecting, and releasing the claim.** Claimable: a worktree under `.worktrees/`, or a linked one with `.crewrig/core-paths.txt` (no `--ticket` there). Prefer",
    requirement: "spec 0040 R2c, #2562",
  },
  {
    prefix: "```sh\n# canonical sequence\ngh pr view <pr-number> --json state,mergedAt",
    from: "# canonical sequence\ngh pr view <pr-number> --json state,mergedAt",
    to: "# canonical sequence\ngh pr view <pr-number> --json state,mergedAt\n# skip the next line for a tool-created worktree: its tool removes it, then continue",
    requirement: "spec 0040 R2c, #2562",
  },
  // #2569 (spec 0274): doc-writer leaves the example role list of the spawn primitive.
  {
    prefix: "1. **`Agent`** — delegate work to a specialist by spawning i",
    from: "`security`, `doc-writer`, `pr-reviewer`",
    to: "`security`, `pr-reviewer`",
    requirement: "spec 0274, #2569",
  },
  // #2569 (spec 0274): the rule names documentation edits, the retired agent no longer edits.
  {
    prefix: "This rule applies to every role — doc-writer edits to `SKILL",
    from: "doc-writer edits to `SKILL.md`",
    to: "documentation edits to `SKILL.md`",
    requirement: "spec 0274, #2569",
  },
  // #2569 (spec 0267 R18): doc-writer leaves the list of specialists the clause binds.
  {
    prefix: "**Host-safety (every spawned role and the orchestrating sess",
    from: "`developer`, `tester`, `doc-writer`, `architect`",
    to: "`developer`, `tester`, `architect`",
    requirement: "spec 0267 R18, #2569",
  },
  // #2602 (spec 0005 R10, spec 0026 R3): the FULL and INTERMEDIATE bullets share one paragraph (no
  // blank line between them), so one entry carries both: FULL lets the user pick loop, ledger or
  // dismiss per finding, and INTERMEDIATE / MINIMAL / AUTO dispose each finding by the tests of the section.
  {
    prefix: "- **FULL.** The team-lead MUST present every non-blocking finding to the",
    from: " and route only those the user accepts into the fix cycle; the rest\n  are journalled in the logbook and left unactioned. The user sets the\n  scope, not the reviewer's severity labels. This bounded per-pass triage\n  is the sole REVIEW-loop user gate (see *Interaction modes → User-gate\n  definition* in AGENTS.md and spec 0006 R10).\n- **INTERMEDIATE / MINIMAL / AUTO.** The team-lead MUST route every finding\n  — blocking and non-blocking — into the fix cycle automatically, in the\n  same session, with no user gate other than the merge authorization; in\n  these modes the REVIEW loop fires no triage prompt, so non-blocking\n  findings become blocking by default.",
    to: ", who chooses per finding: **loop** (into the fix cycle), **ledger**,\n  or **dismiss** (journalled in the logbook and left unactioned). The user\n  sets the scope, not the reviewer's severity labels. This bounded per-pass\n  triage is the sole REVIEW-loop user gate (see *Interaction modes → User-gate\n  definition* in AGENTS.md and spec 0006 R10).\n- **INTERMEDIATE / MINIMAL / AUTO.** The team-lead MUST send blocking findings\n  to the fix cycle and dispose each non-blocking one by the tests of\n  *Non-blocking conditional routing*, a fix in the same pull request by\n  default. No user gate beyond the merge authorization; non-blocking\n  findings open no review pass on their own.",
    requirement: "0005 R10, 0026 R3",
  },
  // #2602 (spec 0005 R10, spec 0026 R3): in the other modes a ledger route records its reason.
  {
    prefix: "In no mode may a finding be deferred to a follow-up ticket without",
    from: "FULL, never silently in INTERMEDIATE / MINIMAL / AUTO.",
    to: "FULL, never silently in INTERMEDIATE / MINIMAL / AUTO; a ledger route there records its reason.",
    requirement: "0005 R10, 0026 R3",
  },
  // Spec 0271 R5, #2372: the handoff drawer id is given only when the task needs the stored context,
  // and the rest of the paragraph is re-wrapped around that change.
  {
    prefix: "**Handoff reference rule**: Every non-seat `Agent` spawn bri",
    from: "Every non-seat `Agent` spawn brief carries the\n`handoff_key` (bare decimal ticket number) and the handoff drawer id (the\n`drawer_id` of the `[TASK:ongoing]` drawer found by sweep step 2; omit when\nnone exists). The subagent never runs the sweep, MAY make one\n`mempalace_get_drawer` call when its task needs it, and reports its outcome in\nits final report; the orchestrator writes the handoff drawer and the diary\nentry once.",
    to: "A non-seat `Agent` spawn brief carries the\n`handoff_key` (bare decimal ticket number) and the handoff drawer id (the\n`drawer_id` of the `[TASK:ongoing]` drawer found by sweep step 2) only when\nthe task needs the stored context. The subagent never runs the sweep, MAY make\none `mempalace_get_drawer` call when its task needs it, and reports its outcome\nin its final report; the orchestrator writes the handoff drawer and the diary\nentry once.",
    requirement: "0271 R5, #2372",
  },
];

/** The paragraph as amended, or undefined when the baseline paragraph carries no amendment. */
export function amended(p: string): string | undefined {
  const a = AMENDMENTS.find((x) => p.startsWith(x.prefix));
  if (!a) return undefined;
  const parts = p.split(a.from);
  assert.equal(
    parts.length,
    2,
    `amendment (${a.requirement}) 'from' must occur once in its paragraph`,
  );
  return parts.join(a.to);
}

// Baseline sentences carrying MUST / SHALL that a later commit may move; each names the
// canonical location that keeps the obligation.
interface ObligationException {
  readonly prefix: string;
  readonly location: string;
}
const OBLIGATION_EXCEPTIONS: readonly ObligationException[] = [
  // #2559 (0025 R1, R2, R6): the issue-anchored MUST sentence is no longer carried verbatim.
  {
    prefix:
      "**Issue-anchored work forces a team.** When the unit of work references a tracked GitHub issue number,",
    location: "docs/agent-team-protocol/orchestrator.md#staffing-rule",
  },
  // spec 0040 R2c, #2562: the opening obligation, the edit location, the cwd verification and the
  // whole-tree operations now name `<worktree>`, a tool-made worktree allowed too.
  {
    prefix: "To prevent this, the orchestrating agent **MUST** create a dedicated git worktree",
    location: "docs/agent-team-protocol/worktree-isolation.md",
  },
  {
    prefix: "All file edits performed by the team",
    location: "docs/agent-team-protocol/worktree-isolation.md",
  },
  {
    prefix: "**Cwd verification (every spawned role).**",
    location: "docs/agent-team-protocol/worktree-isolation.md",
  },
  {
    prefix: "**Whole-tree git operations need an exclusive claim over a clean tree.**",
    location: "docs/agent-team-protocol/worktree-isolation.md",
  },
  // #2602 (spec 0005 R10, spec 0026 R3): the Rule 4 bullets now dispose each non-blocking finding
  // under the tests of docs/retroactive-loop.md, so their MUST sentences are reworded.
  {
    prefix:
      "- **FULL.** The team-lead MUST present every non-blocking finding to the user and route only those",
    location: "docs/retroactive-loop.md#non-blocking-conditional-routing",
  },
  {
    prefix: "- **INTERMEDIATE / MINIMAL / AUTO.** The team-lead MUST route every finding",
    location: "docs/retroactive-loop.md#non-blocking-conditional-routing",
  },
];

// Files whose protocol references the anchor guard resolves.
const REFERENCING_FILES = [
  "AGENTS.md",
  "docs/reviewer-seat.md",
  "docs/ticket-ownership.md",
  "docs/host-safety-check.md",
  "docs/adr/0018-forge-assignment-ownership.md",
  "docs/cli-matrix.md",
  "docs/retroactive-loop.md",
  "artifacts/core/skills/pr-logbook/SKILL.md",
  "artifacts/core/skills/pr-reviewer/references/assert-fresh-observation.md",
  ...[".claude", ".gemini", ".github", ".agents"].flatMap((d) => [
    `${d}/skills/pr-logbook/SKILL.md`,
    `${d}/skills/pr-reviewer/references/assert-fresh-observation.md`,
  ]),
  "scripts/lib/worktree-claim/gate.ts",
  "scripts/tests/fixtures/worktree-claim/golden/matrix.json",
];

function read(root: string, rel: string): string {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function maybeRead(root: string, rel: string): string | undefined {
  const p = path.join(root, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : undefined;
}

const HEADING = /^#{1,6}\s+\S/;
const ANCHOR_LINE = /^<a id="[^"]+"><\/a>$/;

/** Rewrite every relative link target to a repo-root path so moved text compares equal. */
function normalizeLinks(text: string, fileRel: string): string {
  const dir = path.posix.dirname(fileRel);
  return text.replace(/\]\(([^)\s]+)\)/g, (whole, target: string) => {
    if (/^(https?:|mailto:|#)/.test(target)) return whole;
    return `](${path.posix.normalize(path.posix.join(dir, target))})`;
  });
}

/** Blank-line paragraphs outside code fences; a fence is one paragraph; headings and anchor lines are dropped. */
export function paragraphs(text: string, fileRel: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let fence = false;
  const flush = (): void => {
    if (cur.length > 0) out.push(normalizeLinks(cur.join("\n"), fileRel));
    cur = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      cur.push(line);
      continue;
    }
    if (fence) {
      cur.push(line);
      continue;
    }
    if (line.trim() === "" || HEADING.test(line) || ANCHOR_LINE.test(line)) {
      flush();
      continue;
    }
    cur.push(line);
  }
  flush();
  return out;
}

function tally(items: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const i of items) m.set(i, (m.get(i) ?? 0) + 1);
  return m;
}

function outputFiles(root: string): { rel: string; text: string }[] {
  return [INDEX, ...ROLE_FILES].map((rel) => ({ rel, text: read(root, rel) }));
}

export function checkContent(root: string): string[] {
  const failures: string[] = [];
  const baseText = read(root, BASELINE);
  const base = paragraphs(baseText, INDEX);
  const files = outputFiles(root);
  const out = tally(files.flatMap((f) => paragraphs(f.text, f.rel)));
  for (const [p, count] of tally(base)) {
    const exc = EXCEPTIONS.find((e) => p.startsWith(e.prefix) || p.slice(0, 60) === e.prefix);
    const want = exc ? exc.remaining : count;
    const alt = amended(p);
    const have = (out.get(p) ?? 0) + (alt === undefined ? 0 : (out.get(alt) ?? 0));
    if (have !== want) {
      failures.push(`paragraph x${have} (want x${want}): ${JSON.stringify(p.slice(0, 80))}`);
    }
  }
  // Obligation sentences: MUST / SHALL (covers MUST NOT, SHALL NOT).
  const outBlob = files
    .map((f) => normalizeLinks(f.text, f.rel))
    .join("\n")
    .replace(/\s+/g, " ");
  for (const p of base) {
    for (const raw of p.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/)) {
      if (!/\b(MUST|SHALL)\b/.test(raw)) continue;
      const s = raw.trim();
      if (outBlob.includes(s)) continue;
      if (OBLIGATION_EXCEPTIONS.some((e) => s.startsWith(e.prefix))) continue;
      failures.push(`obligation sentence lost: ${JSON.stringify(s.slice(0, 80))}`);
    }
  }
  return failures;
}

export function checkSizes(root: string): string[] {
  const failures: string[] = [];
  const size = (rel: string): number => Buffer.byteLength(read(root, rel));
  if (size(INDEX) > INDEX_CAP) failures.push(`index is ${size(INDEX)} bytes (cap ${INDEX_CAP})`);
  for (const rel of ROLE_FILES) {
    if (size(rel) >= ROLE_CAP) failures.push(`${rel} is ${size(rel)} bytes (cap < ${ROLE_CAP})`);
  }
  return failures;
}

function slug(heading: string): string {
  return heading
    .replace(/`/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function normName(s: string): string {
  return s
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.:]+$/, "")
    .trim()
    .toLowerCase();
}

interface Anchors {
  readonly ids: Set<string>;
  readonly headings: Set<string>;
  readonly names: Set<string>;
}

function collectAnchors(text: string): Anchors {
  const ids = new Set<string>();
  const headings = new Set<string>();
  const names = new Set<string>();
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const a = /^<a id="([^"]+)"><\/a>$/.exec(line);
    if (a) ids.add(a[1]!);
    const h = /^#{1,6}\s+(.+)$/.exec(line);
    if (h) {
      ids.add(slug(h[1]!));
      headings.add(normName(h[1]!));
      names.add(normName(h[1]!));
    }
    for (const b of line.matchAll(/\*\*([^*]+?)\*\*/g)) {
      const full = normName(b[1]!);
      names.add(full);
      names.add(full.split(" — ")[0]!);
    }
    const li = /^- \[([^\]]+)\]\(/.exec(line);
    if (li) {
      names.add(normName(li[1]!));
      names.add(normName(li[1]!.split(" — ")[0]!));
    }
  }
  return { ids, headings, names };
}

export function checkAnchors(root: string): string[] {
  const failures: string[] = [];
  const anchors = new Map<string, Anchors>();
  for (const rel of [INDEX, ...ROLE_FILES]) anchors.set(rel, collectAnchors(read(root, rel)));
  const indexAnchors = anchors.get(INDEX)!;
  const allNames = new Set<string>();
  for (const a of anchors.values()) for (const n of a.names) allNames.add(n);

  // (c) every index stub and rule entry reaches its target file and anchor.
  for (const m of read(root, INDEX).matchAll(/\]\((agent-team-protocol\/[^)#]+)#([^)]+)\)/g)) {
    const rel = path.posix.join("docs", m[1]!);
    const a = anchors.get(rel);
    if (!a) failures.push(`stub target missing: ${rel}`);
    else if (!a.ids.has(m[2]!)) failures.push(`stub anchor missing: ${rel}#${m[2]}`);
  }

  // (a) fragment links into the protocol, plus same-file fragments in the index and role files.
  const linkRe = /agent-team-protocol(?:\/([a-z-]+))?\.md#([A-Za-z0-9_-]+)/g;
  for (const rel of REFERENCING_FILES) {
    const text = maybeRead(root, rel);
    if (text === undefined) continue;
    for (const m of text.matchAll(linkRe)) {
      const target = m[1] ? `${ROLE_DIR}/${m[1]}.md` : INDEX;
      const a = anchors.get(target);
      if (!a) failures.push(`${rel}: link target missing: ${target}`);
      else if (!a.ids.has(m[2]!)) failures.push(`${rel}: anchor #${m[2]} missing in ${target}`);
    }
  }
  for (const [rel, a] of anchors) {
    for (const m of read(root, rel).matchAll(/\]\(#([^)\s]+)\)/g)) {
      if (!a.ids.has(m[1]!)) failures.push(`${rel}: same-file anchor #${m[1]} missing`);
    }
  }

  // (b) named forms: `agent-team-protocol.md` → *Section → Subsection*.
  const named = /agent-team-protocol(?:\.md)?`?(?:\]\([^)]*\))?\)?\s*→\s*\*([^*]+)\*/g;
  for (const rel of REFERENCING_FILES) {
    const text = maybeRead(root, rel)?.replace(/\s+/g, " ");
    if (text === undefined) continue;
    for (const m of text.matchAll(named)) {
      const segs = m[1]!.split(" → ").map(normName);
      segs.forEach((seg, i) => {
        const ok = i === 0 && segs.length > 1 ? indexAnchors.headings.has(seg) : allNames.has(seg);
        if (!ok) failures.push(`${rel}: named form segment not found: ${JSON.stringify(seg)}`);
      });
    }
  }
  return failures;
}

// Sections of orchestrator.md whose body must hold fixed items (#2559, spec 0274 R17). Each item
// must occur inside its own section, not merely somewhere in the file. A sentence may be wrapped
// over any whitespace; a field must start a line of its section.
interface SectionSpec {
  readonly file: string;
  readonly heading: string;
  readonly sentences: readonly string[];
  readonly fields: readonly string[];
}

const ORCHESTRATOR_FILE = `${ROLE_DIR}/orchestrator.md`;
const STAFFING_KEY_SENTENCES: readonly string[] = [
  "On a tracked issue, the `trivial` tier is set or confirmed by the user, and a logbook comment quotes that confirmation.",
  "A `complexity: trivial` line alone is not a confirmation; without one, staff the ticket as `small`.",
  "Every pull request gets a cold `pr-reviewer`, whatever its tier.",
];
const STAFFING_SPEC: SectionSpec = {
  file: ORCHESTRATOR_FILE,
  heading: "## Staffing rule",
  sentences: STAFFING_KEY_SENTENCES,
  fields: [],
};

// Spec 0274 R17 (#2372): the brief names five fields and says that Goal, Done when and Report always
// stay. The two bullets after that sentence are guarded word for word: the brief leaves out what the
// subagent already has, and it embeds the worktree instructions (#2626).
const SUBAGENT_BRIEF_SPEC: SectionSpec = {
  file: ORCHESTRATOR_FILE,
  heading: "## Subagent brief",
  sentences: [
    "`Goal`, `Done when` and `Report` SHALL always be present.",
    "Leave out the agent's role, the method of its skill and the conventions block that every compiled agent carries: the subagent already has them.",
    "A brief that targets a worktree, or whose task runs, writes or changes test or harness code, SHALL also embed the verbatim instructions that [*Worktree Isolation*](worktree-isolation.md#worktree-isolation) prescribes for it: cwd verification, per-command cwd anchoring, host safety.",
  ],
  fields: ["Goal:", "Context:", "Scope:", "Done when:", "Report:"],
};

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A sentence as a pattern that also matches it when its words are wrapped over any whitespace. */
function wrappedPattern(sentence: string): RegExp {
  return new RegExp(sentence.split(" ").map(escapeRegExp).join("\\s+"));
}

/** A field as a pattern: a line that starts with its label, matched with the line and its newline. */
function fieldPattern(label: string): RegExp {
  return new RegExp(`^${escapeRegExp(label)}.*\\n?`, "m");
}

/** A required item of a section: a key sentence, or a field label that starts one of its lines. */
interface Requirement {
  readonly kind: "key sentence" | "field";
  readonly text: string;
  readonly pattern: RegExp;
}

function requirements(spec: SectionSpec): Requirement[] {
  const sentences = spec.sentences.map((text): Requirement => ({
    kind: "key sentence",
    text,
    pattern: wrappedPattern(text),
  }));
  const fields = spec.fields.map((text): Requirement => ({
    kind: "field",
    text,
    pattern: fieldPattern(text),
  }));
  return [...sentences, ...fields];
}

/** Line bounds of a section body: the lines after its heading, up to the next level-2 heading. */
function sectionBody(
  lines: readonly string[],
  heading: string,
): { start: number; end: number } | undefined {
  const start = lines.indexOf(heading);
  if (start === -1) return undefined;
  const next = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return { start: start + 1, end: next === -1 ? lines.length : next };
}

function sectionFailure(spec: SectionSpec, kind: Requirement["kind"], text: string): string {
  return `${spec.file}: ${kind} missing from "${spec.heading}": ${JSON.stringify(text)}`;
}

function staffingFailure(sentence: string): string {
  return sectionFailure(STAFFING_SPEC, "key sentence", sentence);
}

function checkSection(root: string, spec: SectionSpec): string[] {
  const lines = read(root, spec.file).split("\n");
  const body = sectionBody(lines, spec.heading);
  if (body === undefined) return [`${spec.file}: "${spec.heading}" heading missing`];
  const section = lines.slice(body.start, body.end).join("\n");
  return requirements(spec)
    .filter((r) => !r.pattern.test(section))
    .map((r) => sectionFailure(spec, r.kind, r.text));
}

export function checkStaffingRule(root: string): string[] {
  return checkSection(root, STAFFING_SPEC);
}

function checkAll(root: string): string[] {
  return [
    ...checkContent(root),
    ...checkSizes(root),
    ...checkAnchors(root),
    ...checkStaffingRule(root),
    ...checkSection(root, SUBAGENT_BRIEF_SPEC),
  ];
}

function copyTree(): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atp-split-"));
  for (const rel of [BASELINE, INDEX, ...ROLE_FILES, ...REFERENCING_FILES]) {
    const src = path.join(REPO, rel);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(tmp, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }
  return tmp;
}

function withMutation(mutate: (root: string) => void): string[] {
  const tmp = copyTree();
  try {
    mutate(tmp);
    return checkAll(tmp);
  } finally {
    // Delete only the directory this test created.
    assert.ok(path.basename(tmp).startsWith("atp-split-"));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

describe("agent-team-protocol split guards (spec 0274)", () => {
  test("the frozen baseline is the 56,003-byte original", () => {
    assert.equal(fs.statSync(path.join(REPO, BASELINE)).size, BASELINE_BYTES);
  });

  test("no baseline paragraph or MUST/SHALL sentence is lost", () => {
    assert.deepEqual(checkContent(REPO), []);
  });

  test("index and role files stay within their size caps", () => {
    assert.deepEqual(checkSizes(REPO), []);
  });

  test("every protocol anchor, named form and index stub resolves", () => {
    assert.deepEqual(checkAnchors(REPO), []);
  });

  test("mutation: a broken anchor is caught", () => {
    const failures = withMutation((root) => {
      const f = path.join(root, `${ROLE_DIR}/team-communication.md`);
      fs.writeFileSync(
        f,
        fs.readFileSync(f, "utf8").replace('<a id="rule-3"></a>', '<a id="rule-three"></a>'),
      );
    });
    assert.ok(
      failures.some((x) => x.includes("rule-3")),
      failures.join("\n"),
    );
  });

  test("mutation: a dropped paragraph is caught", () => {
    const failures = withMutation((root) => {
      const f = path.join(root, `${ROLE_DIR}/built-components.md`);
      const parts = fs.readFileSync(f, "utf8").split("\n\n");
      parts.splice(parts.length - 1, 1);
      fs.writeFileSync(f, parts.join("\n\n") + "\n");
    });
    assert.ok(
      failures.some((x) => x.startsWith("paragraph x0")),
      failures.join("\n"),
    );
  });

  test("amendments apply to exactly one baseline paragraph each", () => {
    const base = paragraphs(read(REPO, BASELINE), INDEX);
    for (const a of AMENDMENTS) {
      assert.equal(base.filter((p) => p.startsWith(a.prefix)).length, 1, a.prefix);
      assert.notEqual(amended(base.find((p) => p.startsWith(a.prefix)) as string), undefined);
    }
  });

  test("mutation: an amended paragraph reverted to neither form is caught", () => {
    for (const a of AMENDMENTS) {
      const failures = withMutation((root) => {
        for (const rel of [INDEX, ...ROLE_FILES]) {
          const f = path.join(root, rel);
          const t = fs.readFileSync(f, "utf8");
          const tail = a.to.slice(-20); // link targets differ between files, so mutate the tail (the index too, #2559)
          if (t.includes(tail)) fs.writeFileSync(f, t.replace(tail, "REWORDED WITHOUT AMENDMENT"));
        }
      });
      assert.ok(
        failures.some((x) => x.startsWith("paragraph x0")),
        `${a.requirement}: ${failures.join("\n")}`,
      );
    }
  });

  test("mutation: a trimmed MUST sentence is caught", () => {
    const failures = withMutation((root) => {
      const f = path.join(root, `${ROLE_DIR}/orchestrator.md`);
      const text = fs.readFileSync(f, "utf8");
      assert.ok(text.includes(" SHALL "));
      fs.writeFileSync(f, text.replace(/ SHALL /g, " should "));
    });
    assert.ok(
      failures.some((x) => x.startsWith("obligation sentence lost")),
      failures.join("\n"),
    );
  });

  test("mutation: an inflated role file is caught", () => {
    const failures = withMutation((root) => {
      fs.appendFileSync(path.join(root, `${ROLE_DIR}/built-components.md`), "x".repeat(ROLE_CAP));
    });
    assert.ok(
      failures.some((x) => x.includes("built-components.md is")),
      failures.join("\n"),
    );
  });

  test("CI wiring: governance-checks-ts runs on the docs it reads and on AGENTS.md edits", () => {
    const text = readReferenceText(REPO);
    const caps = (
      yamlLib.load(text) as {
        capabilities?: { id: string; paths?: string[]; trigger: { paths?: string[] }[] }[];
      }
    ).capabilities;
    const cap = caps?.find((c) => c.id === "governance-checks-ts");
    assert.ok(cap, "capability governance-checks-ts exists");
    assert.ok(cap.trigger.length >= 2);
    // The docs the governance suites read, named one by one (#2473): the job no longer runs on every docs edit.
    const docs = [
      "docs/adoption-guide.md",
      "docs/spec-format.md",
      "docs/plan-format.md",
      "docs/agent-team-protocol.md",
      "docs/agent-team-protocol/**",
      "docs/logbook-issues.md",
      "docs/reviewer-seat.md",
      "docs/ticket-ownership.md",
      "docs/host-safety-check.md",
      "docs/adr/0018-forge-assignment-ownership.md",
      "docs/cli-matrix.md",
      "docs/retroactive-loop.md",
      "docs/authoring.md",
      "docs/extension-hook-events.md",
    ];
    for (const t of cap.trigger) {
      for (const p of [...docs, "AGENTS.md", "scripts/tests/fixtures/agent-team-protocol/**"]) {
        assert.ok(effectivePaths(cap, t).includes(p), `trigger path ${p}`);
      }
    }
  });
});

describe("worktree remote naming (#2470)", () => {
  test("AGENTS.md and worktree-isolation.md name origin, never a crewrig remote", () => {
    const stale = ["git fetch crewrig", "crewrig/main", "crewrig/<"];
    const found = ["AGENTS.md", `${ROLE_DIR}/worktree-isolation.md`].flatMap((rel) =>
      stale.filter((s) => read(REPO, rel).includes(s)).map((s) => `${rel}: ${s}`),
    );
    assert.deepEqual(found, []);
  });
});

/** Removes one required item from a section body; the caller fails if it is not there. */
function dropItem(body: string, pattern: RegExp, text: string): string {
  assert.match(body, pattern, `item not in the section: ${text}`);
  return body.replace(pattern, "");
}

/** Removes one key sentence from a section body; the caller fails if it is not there. */
function dropSentence(body: string, sentence: string): string {
  return dropItem(body, wrappedPattern(sentence), sentence);
}

/** Rewrites only the section body of the copy's file; the heading stays. */
function editSectionBody(root: string, spec: SectionSpec, edit: (body: string) => string): void {
  const f = path.join(root, spec.file);
  const lines = fs.readFileSync(f, "utf8").split("\n");
  const body = sectionBody(lines, spec.heading);
  assert.ok(body, `the copy holds the ${spec.heading} heading`);
  const edited = edit(lines.slice(body.start, body.end).join("\n")).split("\n");
  fs.writeFileSync(
    f,
    [...lines.slice(0, body.start), ...edited, ...lines.slice(body.end)].join("\n"),
  );
}

function editStaffingBody(root: string, edit: (body: string) => string): void {
  editSectionBody(root, STAFFING_SPEC, edit);
}

describe("Staffing rule key sentences (#2559)", () => {
  test("the section holds every key sentence", () => {
    assert.deepEqual(checkStaffingRule(REPO), []);
  });

  test("mutation: an emptied section is caught, and only its key sentences are reported", () => {
    // The anchor line stays: docs/agent-team-protocol.md links to orchestrator.md#team-shutdown.
    const failures = withMutation((root) =>
      editStaffingBody(root, (body) =>
        body
          .split("\n")
          .filter((l) => ANCHOR_LINE.test(l))
          .join("\n"),
      ),
    );
    assert.deepEqual(failures, STAFFING_KEY_SENTENCES.map(staffingFailure));
  });

  for (const sentence of STAFFING_KEY_SENTENCES) {
    test(`mutation: dropping "${sentence.slice(0, 40)}..." alone is caught`, () => {
      const failures = withMutation((root) =>
        editStaffingBody(root, (body) => dropSentence(body, sentence)),
      );
      assert.deepEqual(failures, [staffingFailure(sentence)]);
    });
  }

  test("mutation: a key sentence moved out of the section is caught", () => {
    // The sentence survives in the file, after the section, so only a section-scoped match fails.
    const sentence = STAFFING_KEY_SENTENCES[2]!;
    const failures = withMutation((root) => {
      editStaffingBody(root, (body) => dropSentence(body, sentence));
      fs.appendFileSync(path.join(root, ORCHESTRATOR_FILE), `\n${sentence}\n`);
    });
    assert.deepEqual(failures, [staffingFailure(sentence)]);
  });
});

describe("Subagent brief fields and sentences (spec 0274 R17, #2372)", () => {
  const brief = requirements(SUBAGENT_BRIEF_SPEC);
  const briefFailure = (r: Requirement): string =>
    sectionFailure(SUBAGENT_BRIEF_SPEC, r.kind, r.text);
  const editBrief = (root: string, edit: (body: string) => string): void =>
    editSectionBody(root, SUBAGENT_BRIEF_SPEC, edit);
  // A long sentence is named by its first characters, so the test list stays readable.
  const shown = (text: string): string => (text.length > 60 ? `${text.slice(0, 57)}...` : text);

  test("the section holds every field and every key sentence", () => {
    assert.deepEqual(checkSection(REPO, SUBAGENT_BRIEF_SPEC), []);
  });

  test("mutation: an emptied section is caught, and only its items are reported", () => {
    // The anchor lines stay: the index links to orchestrator.md#subagent-brief, and the staffing
    // anchors sit inside this section's body.
    const failures = withMutation((root) =>
      editBrief(root, (body) =>
        body
          .split("\n")
          .filter((l) => ANCHOR_LINE.test(l))
          .join("\n"),
      ),
    );
    assert.deepEqual(failures, brief.map(briefFailure));
  });

  for (const r of brief) {
    test(`mutation: dropping "${shown(r.text)}" alone is caught`, () => {
      const failures = withMutation((root) =>
        editBrief(root, (body) => dropItem(body, r.pattern, r.text)),
      );
      assert.deepEqual(failures, [briefFailure(r)]);
    });
  }

  test("mutation: a field moved out of the section is caught", () => {
    // The line survives in the file, after the section, so only a section-scoped match fails.
    const label = "Goal:";
    const failures = withMutation((root) => {
      editBrief(root, (body) => dropItem(body, fieldPattern(label), label));
      fs.appendFileSync(
        path.join(root, ORCHESTRATOR_FILE),
        `\n${label} moved out of the section\n`,
      );
    });
    assert.deepEqual(failures, [sectionFailure(SUBAGENT_BRIEF_SPEC, "field", label)]);
  });
});
