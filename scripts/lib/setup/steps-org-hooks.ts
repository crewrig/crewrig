// steps-org-hooks.ts — the `org-hooks` step of a two-root run (spec 0324 R9, R10, R14 to R17): it asks `overlay.hooks` for
// the hooks of the selected tiers, copies them under the user's home and writes one entry of the runner for each into the
// hook file of the CLI. It runs after every framework hook step, so its entries come last, and right before
// `install-record`, which removes what this step withdraws or replaces: this step removes nothing itself.
//
// Nothing is written before the answer, nor before the checks: Node.js at the floor, a hook file that can be rewritten
// without loss and does not lie under a link, a key for the organization, a command line for the hook. A check that fails
// says so, and the hooks it concerns are neither copied, wired nor settled, so what an earlier run installed stays. Only
// a missing key ends the run (R14).

import path from "node:path";

import { CONFIG_FILE } from "../crewrig-cli/org-dir.ts";
import type { JsonObject } from "../hook-config.ts";
import { hookCopyPath, organizationKey } from "../org-hooks/key.ts";
import { inspectHooks, type Hook } from "../org-hooks/manifest.ts";
import { VERDICTS } from "../org-hooks/verdict.ts";
import { factsOf, INSTALL_DIR, runnerOf, wiringOf, type Wiring } from "../org-hooks/wiring.ts";
import type { OrgRoots, SetupCtx, Spawner } from "./context.ts";
import type { StepFn, StepRegistry } from "./descriptor.ts";
import { SetupExit } from "./exit.ts";
import { skipLinkedConfig, skipLinkedDir } from "./home-link-guard.ts";
import { requireNodeFloor } from "./hooks-rewrite.ts";
import { noteHook, notePath } from "./install-record.ts";
import type { Placement, PlacementLog } from "./install-record.ts";
import { readRecord } from "./install-record-file.ts";
import { isAsidePath, isHookCopy } from "./install-record-shapes.ts";
import { hooksHeader, type ShownHook } from "./org-hook-consent.ts";
import { installHookCopy } from "./org-hook-copy.ts";
import { HOOK_TARGETS } from "./org-hook-entries.ts";
import { messageOf, readHookFile, writeHookFile, type Reading } from "./org-hook-file.ts";
import { shapeProblem, withEntries, type WiredHook } from "./org-hook-merge.ts";
import { failClosed } from "./steps.ts";
import { pathDigest } from "./tree-digest.ts";

/** A valid hook of a selected tier. */
interface Candidate {
  readonly hook: Hook;
  /** The digest of its files, taken once; `installHookCopy` refuses a copy that is not this content and `hook.text`. */
  readonly digest: string;
  /** The native event of the CLI, or `undefined` for a gap (R10). */
  readonly event: string | undefined;
}

/** What the step works on, in a two-root run. */
interface HooksRun {
  readonly ctx: SetupCtx;
  readonly org: OrgRoots;
  readonly log: PlacementLog;
  readonly spawn: Spawner;
}

const COPIED: Readonly<Record<ReturnType<typeof installHookCopy>, string>> = {
  installed: "Installed",
  updated: "Updated",
  unchanged: "Unchanged",
};

/** The placements of organization hooks in the record of the CLI. `install-record` reports a damaged record, once. */
function recordedHooks({ home, cli }: SetupCtx): Placement[] {
  return readRecord(home, cli, { err: () => undefined }).filter(
    (p) => p.kind === "hook" || (p.kind === "path" && isHookCopy(cli, p.path, p.source)),
  );
}

/** The valid hooks of the tiers answered `yes`, in tier order and then by name. The preflight refused any defect. */
function selectedHooks({ ctx, org, log }: HooksRun): Candidate[] {
  return inspectHooks(org.dir)
    .hooks.filter((hook) => log.tierAnswers.get(hook.tier) === true)
    .map((hook) => {
      const digest = pathDigest(hook.dir)?.sha256;
      if (digest === undefined) throw new Error(`${hook.rel} is not a directory`);
      return { hook, digest, event: VERDICTS[ctx.cli].events[hook.manifest.event] };
    });
}

/** What changed for a hook since the install record (R16). */
function markOf({ hook, digest, event }: Candidate, recorded: readonly Placement[]) {
  if (event === undefined) return "not wired on this CLI";
  const copies = recorded.filter(
    (p) => p.kind === "path" && p.source === hook.rel && !isAsidePath(p.path),
  );
  if (copies.length === 0) return "new";
  return copies.some((p) => p.sha256 === digest) ? "unchanged" : "changed";
}

function wiringFor({ ctx }: HooksRun, { hook, digest }: Candidate, installDir: string): Wiring {
  const runner = runnerOf(ctx.repoDir);
  return wiringOf(factsOf(hook, digest), ctx.cli, runner, ctx.platform, installDir, "setup");
}

/** Why the hook file cannot take the entries, as one sentence; `undefined` when it can. */
function fileProblem(run: HooksRun, reading: Reading): string | undefined {
  const target = HOOK_TARGETS[run.ctx.cli];
  if (reading.kind === "absent") return undefined;
  if (reading.kind === "unreadable") return reading.reason;
  if (reading.kind === "unsafe")
    return `~/${target.file} is a symbolic link, is not a regular file, or lies in something that is no directory.`;
  if (reading.refusal !== undefined) return messageOf(reading.refusal);
  const problem = shapeProblem(target, reading.doc);
  return problem === undefined ? undefined : `in ~/${target.file}, ${problem}.`;
}

/** The checks that concern every hook, before any write; each one says what is wrong. */
function canInstall(run: HooksRun): boolean {
  const { ctx, spawn } = run;
  const target = HOOK_TARGETS[ctx.cli];
  if (!requireNodeFloor(ctx, spawn)) {
    ctx.io.err("  Install a Node.js at or above that version, then run setup again.");
    return false;
  }
  if (skipLinkedConfig(ctx, path.join(ctx.home, ...target.file.split("/")))) return false;
  const problem = fileProblem(run, readHookFile(ctx.home, target));
  if (problem !== undefined) ctx.io.err(`  ERROR: ${problem}`);
  return problem === undefined;
}

/** Copy each hook that passes its own checks, and return what to wire for it. */
function copyHooks(run: HooksRun, key: string, hooks: readonly Candidate[]) {
  const { ctx } = run;
  return hooks.flatMap((candidate): (Candidate & WiredHook)[] => {
    const { hook, digest } = candidate;
    const rel = hookCopyPath({ key, cli: ctx.cli, name: hook.name });
    const dest = path.join(ctx.home, ...rel.split("/"));
    const wiring = wiringFor(run, candidate, dest);
    if (wiring.kind !== "entry") {
      ctx.io.err(wiring.line);
      return [];
    }
    if (skipLinkedDir(ctx, dest)) {
      ctx.io.err(`  ERROR: the organization hook ${hook.name} is not installed.`);
      return [];
    }
    try {
      ctx.io.out(
        `  ${COPIED[installHookCopy(hook.dir, dest, { digest, text: hook.text })]}: ~/${rel}`,
      );
    } catch (error) {
      ctx.io.err(
        `  ERROR: the organization hook ${hook.name} is not installed: ${messageOf(error)}`,
      );
      return [];
    }
    // Recorded even when the wiring fails below, so that a later run can remove it.
    notePath(ctx, dest, hook.rel);
    return [{ ...candidate, name: hook.name, key, entry: wiring.entry }];
  });
}

/** Write one entry for each hook of `wired` into the hook file, which is read again: the document, or `undefined`. */
function wireHooks(run: HooksRun, wired: readonly WiredHook[]): JsonObject | undefined {
  const { ctx } = run;
  const target = HOOK_TARGETS[ctx.cli];
  try {
    const reading = readHookFile(ctx.home, target);
    const problem = fileProblem(run, reading);
    if (problem !== undefined) throw new Error(problem);
    const found = reading.kind === "read" ? reading.doc : undefined;
    const next = withEntries(
      target,
      found ?? (target.shape === "flat" ? { version: 1 } : {}),
      wired,
    );
    if (found !== undefined && JSON.stringify(found) === JSON.stringify(next)) return next;
    const was = found === undefined ? "absent" : "read";
    return writeHookFile(ctx, target, next, was) ? next : undefined;
  } catch (error) {
    ctx.io.err(`  ERROR: ${messageOf(error)}`);
    return undefined;
  }
}

function installHooks(run: HooksRun, hooks: readonly Candidate[]): void {
  const { ctx, org, log } = run;
  const target = HOOK_TARGETS[ctx.cli];
  if (!canInstall(run)) {
    ctx.io.err(
      "  No organization hook was copied or wired; what an earlier run installed is left as it is.",
    );
    return;
  }
  const key = organizationKey(org.dir);
  if (key === undefined) {
    ctx.io.err(
      `Error: feedback_repo in ${CONFIG_FILE} is missing or names no repository, and organization hooks need it: their copies are kept under its name. No hook was copied, wired or removed: a hook installed by an earlier run, in a deselected tier too, is still active until a run succeeds.`,
    );
    throw new SetupExit(1);
  }
  const wired = copyHooks(run, key, hooks);
  if (wired.length === 0) return;
  const doc = wireHooks(run, wired);
  if (doc === undefined) {
    ctx.io.err("  ERROR: the organization hooks above are copied but not wired; run setup again.");
    return;
  }
  for (const { hook, event = "" } of wired) {
    const source = hook.rel;
    const file = path.join(ctx.home, ...target.file.split("/"));
    noteHook(ctx, file, { event, key, name: hook.name, source });
    log.settled.set(source, "this run installed the hook in its place");
    ctx.io.out(
      `  Wired: the ${event} entry of the organization hook ${hook.name}, in ~/${target.file}`,
    );
  }
  if (target.shape === "flat" && doc["disableAllHooks"] === true) {
    ctx.io.err(
      `  WARNING: ~/${target.file} keeps "disableAllHooks": true — no hook in that file fires,`,
    );
    ctx.io.err("           the organization hooks included, until you set it to false.");
  }
}

const orgHooks: StepFn = async ({ ctx, session, spawn }) => {
  const { org, placements: log } = ctx;
  if (org === undefined || log === undefined) return;
  const run: HooksRun = { ctx, org, log, spawn };
  const recorded = recordedHooks(ctx);
  // A deselected tier withdraws its hooks whatever the answer below, and even when nothing is left to ask about (R17).
  const withdraw = (reasonFor: (tier: string) => string | undefined): void => {
    for (const { source } of recorded) {
      const reason = reasonFor(source.split("/")[1] ?? "");
      if (reason !== undefined && !log.withdrawn.has(source)) log.withdrawn.set(source, reason);
    }
  };
  withdraw((tier) =>
    log.tierAnswers.get(tier) === false ? `overlay.${tier} was answered no` : undefined,
  );
  const hooks = failClosed(ctx.io, "cannot read the organization hooks", () => selectedHooks(run));
  if (hooks.length === 0) return;
  ctx.io.out("");
  const gaps = hooks.filter((candidate) => candidate.event === undefined);
  for (const gap of gaps) {
    const wiring = wiringFor(run, gap, INSTALL_DIR);
    if (wiring.kind === "gap") ctx.io.out(wiring.line);
  }
  const shown = hooks.map((candidate): ShownHook => ({
    name: candidate.hook.name,
    tier: candidate.hook.tier,
    event: candidate.hook.manifest.event,
    description: candidate.hook.manifest.description,
    digest: candidate.digest,
    mark: markOf(candidate, recorded),
  }));
  const answer = await session.choose({
    id: "overlay.hooks",
    header: hooksHeader(shown),
    options: ["no", "yes"],
    cancel: "abort",
    shownWhenAnswered: true,
  });
  if (answer !== "yes") {
    withdraw(() => "overlay.hooks was answered no");
    ctx.io.out("  This run installs no organization hook.");
    return;
  }
  // Nothing is noted for a gap: a placement recorded before the pair became one is then removed.
  for (const { hook } of gaps) log.settled.set(hook.rel, "this CLI has no event for the hook");
  const installable = hooks.filter((candidate) => candidate.event !== undefined);
  if (installable.length > 0) installHooks(run, installable);
};

export const orgHooksSteps: StepRegistry = {
  "org-hooks": orgHooks,
};
