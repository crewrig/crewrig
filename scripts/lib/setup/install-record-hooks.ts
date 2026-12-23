// install-record-hooks.ts — the wiring entries of the organization hooks as placements of the install record (spec 0324
// R17, spec 0315 R25): finding a recorded entry in the CLI's hook file, taking its digest, removing it, and naming the
// entries that run the runner and that no placement covers. An entry is removed only when it is on the recorded event,
// belongs to the recorded hook and still has the recorded digest; any other is left. The entries of a run go in one
// write, after one backup, and the file is written only when an entry goes. A file that is or lies under a link, or
// that a rewrite would change (a duplicate key, a number JavaScript respells), is left as it is. An entry that is left
// still runs, so each line that names one says so; a file that cannot be checked is named too.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import { organizationKey } from "../org-hooks/key.ts";
import { NAMED_HOOK_PREFIX, RUNNER_FILE } from "../org-hooks/wiring.ts";
import type { Cli } from "./context.ts";
import { placementKey } from "./install-record.ts";
import type { NotedHook, Placement } from "./install-record.ts";
import type { Digest, Removal } from "./install-record-remove.ts";
import { ORGANIZATION_TIERS } from "./org-roots.ts";
import { HOOK_TARGETS, runnerEntries, withoutEntries } from "./org-hook-entries.ts";
import type { RunnerEntry } from "./org-hook-entries.ts";
import { mayHoldEntry, messageOf, readHookFile, writeHookFile } from "./org-hook-file.ts";
import type { HookFileCtx } from "./org-hook-file.ts";
import { restoredOrder } from "./org-hook-merge.ts";
import { isCapture, isGuard, isTranscript } from "./session-recording-merge.ts";

/** Whether session recording takes `handler` out and appends it again when it rewrites a hook file. */
const isFramework = (handler: unknown): boolean =>
  isGuard(handler) || isTranscript(handler) || isCapture(handler);

/** A recorded wiring entry. */
export type HookPlacement = Extract<Placement, { kind: "hook" }>;

/**
 * What became of a recorded entry. `unattributed`: nothing on its event is known to be it, but an entry there runs the
 * runner and names no hook, so it may be it, edited by hand. That entry stays, and `uncoveredEntryLines` names it.
 */
export type HookRemoval = Removal | "unattributed";

const digestOf = (entry: RunnerEntry): Digest => ({
  type: "entry",
  sha256: createHash("sha256").update(JSON.stringify(entry.value)).digest("hex"),
});

/**
 * Whether `entry` is the one `p` names: the same event, and the hook `p` names. On Antigravity CLI the reserved name says
 * which hook an entry belongs to even when its command cannot be read, and then no key is compared.
 */
function belongs(entry: RunnerEntry, p: NotedHook): boolean {
  return entry.event === p.event && entry.name === p.name && (entry.key ?? p.key) === p.key;
}

/**
 * Whether `entry` is still what the record says was written for `p`. An entry whose command setup would not write today (a
 * pair that became a gap after it was wired) names no hook: the recorded digest alone identifies it.
 */
function intact(entry: RunnerEntry, p: HookPlacement): boolean {
  if (!entry.ours || entry.event !== p.event || digestOf(entry).sha256 !== p.sha256) return false;
  return entry.name === undefined || belongs(entry, p);
}

/** The digest of the entry the run wrote for `noted`; `undefined` when the hook file holds none. */
export function currentHookDigest(home: string, cli: Cli, noted: NotedHook): Digest | undefined {
  const target = HOOK_TARGETS[cli];
  const reading = readHookFile(home, target);
  if (reading.kind !== "read") return undefined;
  const entry = runnerEntries(target, reading.doc).findLast((held) => belongs(held, noted));
  return entry === undefined ? undefined : digestOf(entry);
}

/**
 * Remove the recorded entries `due` from the hook file of the CLI, in one write, and say what became of each, by
 * `placementKey`. An entry that differs from its record is `changed` and stays, one that is not there is `gone` or, in
 * doubt, `unattributed`, and a file that cannot be read or written without loss leaves every entry it holds (`failed`).
 * In a file that is not parsed, an entry is `gone` only when the text names no organization hook at all: the operator
 * deleted it by hand.
 */
export function removeHookEntries(
  ctx: HookFileCtx,
  due: readonly HookPlacement[],
): ReadonlyMap<string, HookRemoval> {
  const all = (outcome: Removal): Map<string, Removal> =>
    new Map(due.map((p) => [placementKey(p), outcome]));
  if (due.length === 0) return new Map();
  const target = HOOK_TARGETS[ctx.cli];
  try {
    const reading = readHookFile(ctx.home, target);
    if (reading.kind === "absent") return all("gone");
    if (reading.kind !== "read" && !mayHoldEntry(ctx.home, target)) return all("gone");
    if (reading.kind === "unsafe") return all("unsafe");
    if (reading.kind === "unreadable") {
      ctx.io.err(`  ERROR: ${reading.reason}`);
      return all("failed");
    }
    const entries = runnerEntries(target, reading.doc);
    const unread = entries.filter(
      (entry) => entry.name === undefined && !due.some((p) => intact(entry, p)),
    );
    const outcomes = new Map<string, HookRemoval>();
    const removable: string[] = [];
    for (const p of due) {
      const held = entries.filter((entry) => belongs(entry, p) || intact(entry, p));
      const exact = held.filter((entry) => intact(entry, p));
      if (exact.length > 0) removable.push(placementKey(p));
      const absent = unread.some((entry) => entry.event === p.event) ? "unattributed" : "gone";
      const outcome =
        held.length === 0 ? absent : exact.length < held.length ? "changed" : "removed";
      outcomes.set(placementKey(p), outcome);
    }
    if (removable.length === 0) return outcomes;
    const cleared = withoutEntries(target, reading.doc, (entry) =>
      due.some((p) => intact(entry, p)),
    );
    const next = restoredOrder(target, cleared, isFramework);
    if (reading.refusal !== undefined) ctx.io.err(`  ERROR: ${escapeControl(reading.refusal)}`);
    if (reading.refusal !== undefined || !writeHookFile(ctx, target, next, "read"))
      for (const key of removable) outcomes.set(key, "failed");
    return outcomes;
  } catch (error) {
    ctx.io.err(`  ERROR: ${messageOf(error)}`);
    return all("failed");
  }
}

/** What an entry on `event` that setup leaves does, whether its copy is still there or not (R12). */
export function activeNote(cli: Cli, event: string): string {
  const refuses =
    event === HOOK_TARGETS[cli].events[0]
      ? ", and with `on-error: deny` it refuses tool calls"
      : "";
  return `it is still active${refuses}`;
}

/** Whether a hook named `name` is still in the organization directory, in either tier. */
function organizationHolds(orgDir: string, name: string): boolean {
  return ORGANIZATION_TIERS.some((tier) =>
    fs.existsSync(path.join(orgDir, "artifacts", tier, "hooks", name)),
  );
}

/**
 * One line for each entry that runs the runner, or that has the reserved name, and that none of `placements` covers. Such
 * an entry is never removed (R17). The line says how to clear it: by hand, or with `yes` then `no` for a hook that the
 * organization still has, since `yes` takes it in again. No command text is printed. When the file cannot be checked, one
 * line says so on every run, whatever the record holds: a lost record is an empty one from the next run on. A file whose
 * text names no organization hook gives no line, so an organization without a hook sees nothing new (R1).
 */
export function uncoveredEntryLines(
  home: string,
  cli: Cli,
  orgDir: string,
  placements: Iterable<Placement>,
): string[] {
  const target = HOOK_TARGETS[cli];
  const reading = readHookFile(home, target);
  if (reading.kind === "absent") return [];
  if (reading.kind !== "read") {
    if (!mayHoldEntry(home, target)) return [];
    const why =
      reading.kind === "unsafe"
        ? "it is a symbolic link, lies under one, or is not a regular file"
        : "it cannot be read as plain JSON";
    const named = target.shape === "named" ? ` or is named ${NAMED_HOOK_PREFIX}<name>` : "";
    return [
      `Not checked: ~/${target.file} — ${why}, so an organization hook in it may still run; to clear it, delete by hand each entry that runs ${RUNNER_FILE}${named}`,
    ];
  }
  const recorded = [...placements].filter((p): p is HookPlacement => p.kind === "hook");
  const lines: string[] = [];
  for (const entry of runnerEntries(target, reading.doc)) {
    if (recorded.some((p) => belongs(entry, p) || intact(entry, p))) continue;
    const { event, name, key } = entry;
    const what =
      name === undefined
        ? `a ${event} entry that runs ${RUNNER_FILE}`
        : `the ${event} entry of the organization hook ${name}`;
    const known = name !== undefined && organizationHolds(orgDir, name);
    const again =
      known && (key === undefined || key === organizationKey(orgDir))
        ? ", or run setup with overlay.hooks=yes and then with overlay.hooks=no"
        : "";
    lines.push(
      `Left in place: ${escapeControl(`~/${target.file}, ${what}`)} — the install record does not list it, so setup does not remove it; ${activeNote(cli, event)}; to clear it, delete it by hand${again}`,
    );
  }
  return lines;
}
