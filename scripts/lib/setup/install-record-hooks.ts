// install-record-hooks.ts — the wiring entries of the organization hooks as placements of the install record (spec 0324
// R17, spec 0315 R25): finding a recorded entry in the CLI's hook file, taking its digest, removing it, and naming the
// entries that run the runner and that no placement covers. An entry is removed only when it is on the recorded event,
// belongs to the recorded hook and still has the recorded digest; any other is left. The entries of a run go in one
// write, after one backup, and the file is written only when an entry goes. A file that is or lies under a link, or
// that a rewrite would change (a duplicate key, a number JavaScript respells), is left as it is.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import {
  backupFile,
  LossyJsonError,
  readJsonConfig,
  writeJsonConfig,
  type JsonObject,
} from "../hook-config.ts";
import { organizationKey } from "../org-hooks/key.ts";
import { RUNNER_FILE } from "../org-hooks/wiring.ts";
import type { Cli, Io } from "./context.ts";
import { placementKey } from "./install-record.ts";
import type { NotedHook, Placement } from "./install-record.ts";
import { guardedPath } from "./install-record-remove.ts";
import type { Digest, Removal } from "./install-record-remove.ts";
import { ORGANIZATION_TIERS } from "./org-roots.ts";
import { HOOK_TARGETS, runnerEntries, withoutEntries } from "./org-hook-entries.ts";
import type { HookTarget, RunnerEntry } from "./org-hook-entries.ts";

/** A recorded wiring entry. */
export type HookPlacement = Extract<Placement, { kind: "hook" }>;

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

/**
 * A parsed hook file. `refusal` is set when a rewrite would change something in it: such a document is good for a digest,
 * never for a write.
 */
interface Parsed {
  readonly doc: JsonObject;
  readonly refusal?: string;
}

/** What can be read of a hook file: its document, or why there is none. */
type Reading =
  | ({ readonly kind: "read"; readonly file: string } & Parsed)
  | { readonly kind: "absent" }
  | { readonly kind: "unsafe" }
  | { readonly kind: "unreadable"; readonly reason: string };

function parse(file: string): Parsed | null {
  try {
    return readJsonConfig(file, { lossless: true });
  } catch (error) {
    if (!(error instanceof LossyJsonError)) throw error;
    const plain = readJsonConfig(file);
    return plain === null ? null : { doc: plain.doc, refusal: error.message };
  }
}

const messageOf = (error: unknown): string =>
  escapeControl(error instanceof Error ? error.message : String(error));

/** Read the hook file of `target` under `home`, never through a link. */
function readTarget(home: string, target: HookTarget): Reading {
  const file = guardedPath(home, target.file);
  const parent = path.join(home, ...target.file.split("/").slice(0, -1));
  if (file === undefined) return { kind: fs.existsSync(parent) ? "unsafe" : "absent" };
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (stat === undefined) return { kind: "absent" };
    if (!stat.isFile()) return { kind: "unsafe" };
    const parsed = parse(file);
    return parsed === null ? { kind: "absent" } : { kind: "read", file, ...parsed };
  } catch (error) {
    return { kind: "unreadable", reason: messageOf(error) };
  }
}

/** The digest of the entry the run wrote for `noted`; `undefined` when the hook file holds none. */
export function currentHookDigest(home: string, cli: Cli, noted: NotedHook): Digest | undefined {
  const target = HOOK_TARGETS[cli];
  const reading = readTarget(home, target);
  if (reading.kind !== "read") return undefined;
  const entry = runnerEntries(target, reading.doc).findLast((held) => belongs(held, noted));
  return entry === undefined ? undefined : digestOf(entry);
}

export interface HookRecordCtx {
  readonly home: string;
  readonly cli: Cli;
  readonly io: Pick<Io, "out" | "err">;
}

/** Whether nothing is left of the Copilot CLI file, which is setup's own (`version` and an empty `hooks`). */
function isBare(target: HookTarget, doc: JsonObject): boolean {
  if (target.shape !== "flat") return false;
  const hooks = doc["hooks"];
  const empty = typeof hooks === "object" && hooks !== null && Object.keys(hooks).length === 0;
  return empty && Object.keys(doc).every((key) => key === "version" || key === "hooks");
}

/** Back `file` up, then write `doc` over it, or remove it when only setup's own skeleton is left. */
function rewrite(ctx: HookRecordCtx, target: HookTarget, file: string, doc: JsonObject): boolean {
  const backup = backupFile(file, { warn: ctx.io.err });
  if (backup.status !== "made") {
    ctx.io.err(`  ERROR: could not back up ${escapeControl(file)}; leaving it untouched.`);
    return false;
  }
  ctx.io.out(`  Backed up: ${path.basename(file)} -> ${path.basename(backup.path)}`);
  if (isBare(target, doc)) fs.rmSync(file);
  else writeJsonConfig(file, doc);
  return true;
}

/**
 * Remove the recorded entries `due` from the hook file of the CLI, in one write, and say what became of each, by
 * `placementKey`. An entry that differs from its record is `changed` and stays, one that is not there is `gone`, and a
 * file that cannot be read or written without loss leaves every entry it holds (`failed`).
 */
export function removeHookEntries(
  ctx: HookRecordCtx,
  due: readonly HookPlacement[],
): ReadonlyMap<string, Removal> {
  const all = (outcome: Removal): Map<string, Removal> =>
    new Map(due.map((p) => [placementKey(p), outcome]));
  if (due.length === 0) return new Map();
  const target = HOOK_TARGETS[ctx.cli];
  try {
    const reading = readTarget(ctx.home, target);
    if (reading.kind === "unsafe") return all("unsafe");
    if (reading.kind === "absent") return all("gone");
    if (reading.kind === "unreadable") {
      ctx.io.err(`  ERROR: ${reading.reason}`);
      return all("failed");
    }
    const entries = runnerEntries(target, reading.doc);
    const outcomes = new Map<string, Removal>();
    const removable: string[] = [];
    for (const p of due) {
      const held = entries.filter((entry) => belongs(entry, p) || intact(entry, p));
      const exact = held.filter((entry) => intact(entry, p));
      if (exact.length > 0) removable.push(placementKey(p));
      const outcome =
        held.length === 0 ? "gone" : exact.length < held.length ? "changed" : "removed";
      outcomes.set(placementKey(p), outcome);
    }
    if (removable.length === 0) return outcomes;
    const next = withoutEntries(target, reading.doc, (entry) => due.some((p) => intact(entry, p)));
    if (reading.refusal !== undefined) ctx.io.err(`  ERROR: ${escapeControl(reading.refusal)}`);
    if (reading.refusal !== undefined || !rewrite(ctx, target, reading.file, next))
      for (const key of removable) outcomes.set(key, "failed");
    return outcomes;
  } catch (error) {
    ctx.io.err(`  ERROR: ${messageOf(error)}`);
    return all("failed");
  }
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
 * organization still has, since `yes` takes it in again. No command text is printed.
 */
export function uncoveredEntryLines(
  home: string,
  cli: Cli,
  orgDir: string,
  placements: Iterable<Placement>,
): string[] {
  const target = HOOK_TARGETS[cli];
  const reading = readTarget(home, target);
  if (reading.kind !== "read") return [];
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
      `Left in place: ${escapeControl(`~/${target.file}, ${what}`)} — the install record does not list it, so setup does not remove it; to clear it, delete it by hand${again}`,
    );
  }
  return lines;
}
