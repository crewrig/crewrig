// judge.ts — the one reading of the organization extensions that `author check`, `pack` and `lock` share (spec 0332 R8, R12): the
// model, the declarations, the lock, and the findings of the selected extensions. Each command takes this result, so that the
// artifacts it writes, the lock it writes and the findings it prints cannot come from different readings.

import fs from "node:fs";
import path from "node:path";

import { readTrees } from "../../extension/trees.ts";
import { lstatIfPresent } from "../../../packaging/tree-walk.ts";
import { linkOn } from "../components.ts";
import type { Finding } from "../output.ts";
import { declarationFindings, type Declarations } from "./declarations.ts";
import { checkExtension, type ExtensionReport } from "./findings.ts";
import {
  DECLARATIONS_FILE,
  listExtensions,
  LOCK_FILE,
  type ExtensionModel,
  type OrgExtension,
} from "./model.ts";
import { readLock, type LockState } from "./lock-file.ts";

export interface Judgement {
  readonly model: ExtensionModel;
  readonly declarations: Declarations;
  readonly lock: LockState;
  /** The reports of the selected extensions, in name order. */
  readonly reports: readonly ExtensionReport[];
  /** Whether the organization has any extension, declarations or lock; when not, the commands report nothing about extensions. */
  readonly present: boolean;
  /** The names of every organization extension, and of every lock entry. */
  readonly names: ReadonlySet<string>;
  /** The names whose findings the command selects; undefined selects every extension. */
  readonly selected: ReadonlySet<string> | undefined;
}

/** Whether something exists at `rel` under the organization directory, a link included. */
function existsAt(orgDir: string, rel: string): boolean {
  return linkOn(orgDir, rel) !== undefined || lstatIfPresent(path.join(orgDir, rel)) !== undefined;
}

/**
 * Judge the organization extensions of `orgDir`. `selected` names the extensions whose findings are wanted (undefined: all); the
 * declarations and the lock are always read. `pack` makes a launched file that is not built an error (spec 0332 R8).
 */
export async function judge(
  orgDir: string,
  versionRoot: string,
  selected: readonly string[] | undefined,
  pack: boolean,
): Promise<Judgement> {
  const model = listExtensions(orgDir);
  const present =
    model.extensions.length > 0 ||
    model.findings.length > 0 ||
    model.linkedEntries.size > 0 ||
    existsAt(orgDir, DECLARATIONS_FILE) ||
    existsAt(orgDir, LOCK_FILE);
  const declared = new Map<string, string | undefined>();
  for (const ext of model.extensions) {
    const version = ext.manifest?.get("version");
    declared.set(ext.name, typeof version === "string" ? version : undefined);
  }
  const names = new Set(model.extensions.map((ext) => ext.name));
  const declarations = declarationFindings(orgDir, names, model.extensions.length > 0);
  const lock = readLock(orgDir, declared);
  for (const name of lock.entries.keys()) names.add(name);

  const chosen: readonly OrgExtension[] = model.extensions.filter(
    (ext) => selected === undefined || selected.includes(ext.name),
  );
  let pinned = new Map<string, string>();
  let pinnedError: string | undefined;
  if (chosen.length > 0) {
    const trees = readTrees(versionRoot);
    if (trees.ok) {
      pinned = new Map(trees.trees.extensions.map((ext) => [ext.name, ext.tier]));
    } else {
      pinnedError = trees.message;
    }
  }
  const reports: ExtensionReport[] = [];
  for (const ext of chosen) {
    reports.push(await checkExtension({ orgDir, versionRoot, pinned, pinnedError, pack }, ext));
  }
  const chosenNames = selected === undefined ? undefined : new Set(selected);
  return { model, declarations, lock, reports, present, names, selected: chosenNames };
}

/** The findings about the organization extensions as a whole: the links, the declarations, the lock file, and each report. */
export function wholeFindings(judgement: Judgement): Finding[] {
  return [
    ...judgement.model.findings,
    ...judgement.model.linkedEntries.values(),
    ...judgement.declarations.findings,
    ...judgement.lock.shape,
    ...[...judgement.lock.entryFindings.values()].flat(),
    ...judgement.reports.flatMap((report) => report.findings),
  ];
}

/**
 * The errors that block `pack` and `lock` (spec 0332 R12): those of the declarations, of the lock's shape, and of the selected
 * extensions. The entries of the lock are not among them: a stale or wrong entry is what `lock` rewrites or removes.
 */
export function blockingFindings(judgement: Judgement): Finding[] {
  const linked = [...judgement.model.linkedEntries]
    .filter(([name]) => judgement.selected === undefined || judgement.selected.has(name))
    .map(([, finding]) => finding);
  return [
    ...judgement.model.findings,
    ...linked,
    ...judgement.declarations.findings,
    ...judgement.lock.shape,
    ...judgement.reports.flatMap((report) => report.findings),
  ].filter((finding) => finding.severity === "error");
}
