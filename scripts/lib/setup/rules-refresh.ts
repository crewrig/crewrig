// rules-refresh.ts — the `refresh` answer of the rules-existing step (spec 0256 R22, R46 a to g, deviation 44(u)). A refresh
// deletes only the rule files CrewRig installed: the names the descriptor places (its shared rules, its selections and its
// profile), the organization policies the install record lists in the rules directory (spec 0315 R25) and the names the
// digest record holds there. Each one whose text CrewRig did not write is backed up first, all in one backup directory, and
// only then is anything deleted. A personal file (`config/SOUL.md`, `config/PROFILE.md`) is unchanged only when its bytes
// equal the present source, whatever its digest. A policy with no digest entry is unchanged when what stands there still has
// the digest the install record holds. In a two-root run an organization policy is left to the install record, which removes
// it, and is not named. Every other file or link that matches the pattern stays and is named. A directory at an installed
// name is not touched. The install record is only read. Layer 1: node built-ins and repository modules only.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { StepEnv } from "./descriptor.ts";
import type { SetupCtx } from "./context.ts";
import { readRecord, recordFile } from "./install-record-file.ts";
import { foldKey } from "./install-record.ts";
import type { Placement } from "./install-record.ts";
import { currentDigest, parentDir, same } from "./install-record-remove.ts";
import { backUpFiles } from "./home-backup.ts";
import { forget, isUnchanged, recordedEntry, recordedNames } from "./rule-digests.ts";
import { globRegExp, listExisting } from "./rule-names.ts";
import { isPersonalFile, overlayPath } from "./org-roots.ts";
import { failClosed } from "./steps.ts";

/** A recorded placement of a file: the install record's entry for it, with the digest it was written with. */
type RecordedFile = Extract<Placement, { kind: "path" }>;

/** A name the refresh may remove: the file's base name, its descriptor source when it has one, its record entry when a policy. */
interface Owned {
  readonly name: string;
  readonly src?: string;
  readonly placed?: RecordedFile;
}

/** `artifacts/<tier>/policies/<name>`: the organization source of a policy (spec 0315 R19). */
const POLICY_SOURCE = /^artifacts\/[^/]+\/policies\/[^/]+$/;

/** The names the descriptor places, in its order: the shared rules (not the store), the selections, then the profile. */
function descriptorNames(env: StepEnv): Owned[] {
  const { rules } = env.descriptor;
  const placed = [
    ...rules.shared.filter((rule) => rule.src !== rules.store.src),
    ...Object.values(rules.selections),
    rules.profile.file,
  ];
  return placed.map((rule) => ({ name: rule.dest, src: rule.src }));
}

/**
 * The organization policies the install record lists as direct children of the rules directory and that match the pattern.
 * Only a policy source counts; any other placement is left alone. A damaged record is empty here, and this refresh says so
 * with its own line in place of the one readRecord would print.
 */
function recordedPolicies(env: StepEnv): Owned[] {
  const { ctx, descriptor } = env;
  const pattern = globRegExp(descriptor.rules.existingGlob);
  // readRecord's own line says that nothing is removed, which is untrue of a checkout refresh: that run names what it keeps
  // instead. A two-root run prints readRecord's line once, in the install-record step, so this refresh keeps quiet there.
  const reports: string[] = [];
  const records = readRecord(ctx.home, ctx.cli, {
    err: (line) => {
      reports.push(line);
    },
  });
  if (reports.length > 0 && ctx.org === undefined) {
    ctx.io.err(
      `  WARNING: the install record ${escapeControl(recordFile(ctx.home, ctx.cli))} is unreadable or not of the expected shape; organization policies only this record names stay in place.`,
    );
  }
  const out: Owned[] = [];
  for (const placed of records) {
    if (placed.kind !== "path" || placed.type !== "file" || !POLICY_SOURCE.test(placed.source))
      continue;
    if (parentDir(placed.path) !== descriptor.homes.rulesDir) continue;
    const name = path.posix.basename(placed.path);
    if (pattern.test(name)) out.push({ name, placed });
  }
  return out;
}

/** The owned names, descriptor first, each name once (a case variant of one name on a case-insensitive volume is one name). */
function ownedNames(env: StepEnv, dir: string): Owned[] {
  const seen = new Set<string>();
  const out: Owned[] = [];
  const add = (owned: Owned): void => {
    const key = foldKey(owned.name);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(owned);
  };
  descriptorNames(env).forEach(add);
  recordedPolicies(env).forEach(add);
  for (const name of recordedNames(env.ctx, dir, env.descriptor.rules.existingGlob)) {
    add({ name });
  }
  return out;
}

const statOrUndefined = (file: string): fs.Stats | undefined => {
  try {
    return fs.lstatSync(file);
  } catch {
    return undefined;
  }
};

/** Whether the regular file `file` holds the bytes of the present source `src`; a refused, absent or unreadable source is not. */
function matchesSource(ctx: SetupCtx, file: string, src: string): boolean {
  try {
    return fs.readFileSync(file).equals(fs.readFileSync(overlayPath(ctx, src)));
  } catch {
    return false;
  }
}

/**
 * Whether the file at `file` is one CrewRig did not write, so it is backed up before it goes. Without a digest entry, a
 * recorded placement still proves it: the file holds the digest the install record gives it (the comparison of a removal).
 */
function isForeign(env: StepEnv, owned: Owned, file: string, stat: fs.Stats): boolean {
  if (owned.src !== undefined && isPersonalFile(owned.src) && stat.isFile()) {
    return !matchesSource(env.ctx, file, owned.src);
  }
  if (isUnchanged(env.ctx, file)) return false;
  const placed = owned.placed;
  return placed === undefined || !same(currentDigest(env.ctx.home, placed), placed);
}

/**
 * The `refresh` of the rules directory: back up the installed files CrewRig did not write, delete the installed ones, drop
 * the digests of what is gone, and name the files that stay. Any backup failure exits 1 before a deletion.
 */
export function refreshRules(env: StepEnv): void {
  const { ctx, descriptor, deps } = env;
  const dir = path.join(ctx.home, descriptor.homes.rulesDir);
  const twoRoot = ctx.org !== undefined;
  const removals: Array<{ readonly file: string; readonly foreign: boolean }> = [];
  // Organization policies of a two-root run: removed by the install record, so neither removed here nor named.
  const quiet = new Set<string>();
  for (const owned of ownedNames(env, dir)) {
    const file = path.join(dir, owned.name);
    const stat = statOrUndefined(file);
    if (stat === undefined) {
      forget(ctx, file);
      continue;
    }
    // A directory standing at an installed name is neither a file to copy nor one to delete: it stays as it is.
    if (!stat.isFile() && !stat.isSymbolicLink()) continue;
    if (twoRoot && (owned.placed !== undefined || recordedEntry(ctx, file)?.policy === true)) {
      quiet.add(owned.name);
      continue;
    }
    removals.push({ file, foreign: isForeign(env, owned, file, stat) });
  }
  const foreign = removals.filter((r) => r.foreign).map((r) => r.file);
  if (foreign.length > 0) backUpFiles(ctx, foreign, deps.now);
  for (const { file } of removals) {
    failClosed(ctx.io, `cannot remove ${escapeControl(file)}`, () =>
      fs.rmSync(file, { force: true }),
    );
    forget(ctx, file);
  }
  const left = listExisting(dir, descriptor.rules.existingGlob).filter((n) => !quiet.has(n));
  if (left.length > 0) {
    ctx.io.out(
      `  Left in place (not installed by this step): ${left.map((n) => escapeControl(n)).join(", ")}`,
    );
  }
}
