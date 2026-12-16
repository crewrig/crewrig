// ci-windows-task-residue.ts — the Task Scheduler residue check of a Windows CI group (spec 0264, issue #2321).
//
// Lists the tasks under \CrewRig\, deletes each leftover throwaway task (a leaf that starts with
// `mempalace-test-` or `crewrig-test-`), lists the folder again and fails when a task still remains there.
// A folder with no tasks, or no folder at all, is not a failure. A production-named task left by a suite is
// never deleted: it remains and fails the job.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-windows-task-residue.ts
// Exit: 0 no task remains under \CrewRig\; 1 a task remains after the deletions; 2 the listing cannot be read.

import { pathToFileURL } from "node:url";
import fs from "node:fs";
import { runManager, type ExecResult } from "./lib/service/exec.ts";

export const FOLDER = "\\CrewRig\\";
export const THROWAWAY_PREFIXES: readonly string[] = ["mempalace-test-", "crewrig-test-"];

export interface ResidueDecision {
  /** Every task whose path begins with the folder, in listing order. */
  readonly folderTasks: readonly string[];
  /** The leftovers this check deletes: a throwaway leaf directly under the folder. */
  readonly delete: readonly string[];
  /** The tasks under the folder that are not throwaway: they are not deleted and remain. */
  readonly keep: readonly string[];
}

/**
 * Parses the output of `schtasks /Query /FO CSV /NH` (the first quoted field of each line is the task path)
 * and decides which tasks under \CrewRig\ are throwaway leftovers. Pure: no process is started.
 */
export function decideResidue(listing: string): ResidueDecision {
  const folder = FOLDER.toLowerCase();
  const folderTasks: string[] = [];
  for (const line of listing.split(/\r?\n/)) {
    const match = /^"([^"]*)"/.exec(line.trim());
    const name = match?.[1] ?? "";
    if (name.toLowerCase().startsWith(folder)) folderTasks.push(name);
  }
  const isThrowaway = (name: string): boolean => {
    const leaf = name.slice(FOLDER.length).toLowerCase();
    return THROWAWAY_PREFIXES.some((prefix) => leaf.startsWith(prefix));
  };
  return {
    folderTasks,
    delete: folderTasks.filter(isThrowaway),
    keep: folderTasks.filter((name) => !isThrowaway(name)),
  };
}

export type ScheduleRunner = (args: readonly string[]) => ExecResult;

type Listing =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string };

// Task Scheduler reports an empty task list with exit 1 and this sentence, which is not a failure here.
const NO_TASKS = /no scheduled tasks/i;

function listFolder(run: ScheduleRunner): Listing {
  const r = run(["/Query", "/FO", "CSV", "/NH"]);
  if (r.kind === "ok") return { ok: true, text: r.stdout };
  if (NO_TASKS.test(`${r.stdout}\n${r.stderr}`)) return { ok: true, text: "" };
  return {
    ok: false,
    message: `schtasks /Query failed (${r.kind}, status ${r.status ?? "none"}): ${r.stderr.trim()}`,
  };
}

/**
 * The residue step: delete the throwaway leftovers, list again, fail on any task that remains. `run` executes
 * `schtasks` with the given arguments and `log` receives GitHub annotation lines. Returns the exit status.
 */
export function runResidue(run: ScheduleRunner, log: (line: string) => void): number {
  const first = listFolder(run);
  if (!first.ok) {
    log(`::error title=task-residue::${first.message}`);
    return 2;
  }
  const decision = decideResidue(first.text);
  if (decision.delete.length === 0) return reportRemaining(decision.folderTasks, log);
  for (const task of decision.delete) {
    const r = run(["/Delete", "/TN", task, "/F"]);
    if (r.kind === "ok")
      log(`::warning title=task-residue::deleted the leftover ${task} of an earlier step`);
  }
  const second = listFolder(run);
  if (!second.ok) {
    log(`::error title=task-residue::${second.message}`);
    return 2;
  }
  return reportRemaining(decideResidue(second.text).folderTasks, log);
}

function reportRemaining(remaining: readonly string[], log: (line: string) => void): number {
  if (remaining.length === 0) {
    log(`task-residue: no task remains under ${FOLDER}`);
    return 0;
  }
  for (const task of remaining) {
    log(
      `::error title=task-residue::${task} remains under ${FOLDER} after the group; the test that created it must remove it`,
    );
  }
  return 1;
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  process.exitCode = runResidue(
    (args) => runManager("schtasks", args),
    (line) => process.stdout.write(`${line}\n`),
  );
}
