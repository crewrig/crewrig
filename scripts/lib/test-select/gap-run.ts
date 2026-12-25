// gap-run.ts — the I/O of the glob gap listing (#2431, spec 0325 R21): `scripts/test-select-replay.ts --gap-globs`. It reads
// the tracked files, the capability reference, the Taskfile tree and the declarations of the repository, plans the gaps
// (gap-globs.ts) and then prints the summary, checks the generated paths (gap-check.ts), writes or replans them, or
// explains them (gap-explain.ts). A generated path is the item of a capability file with the `# gap` mark (gap-paths.ts);
// no other file records one. `--write` edits only the units with a finding, and reads the edit back: the units it edited
// must hold no finding, or nothing is written. Exit: 0 current, 1 a finding, 2 an unreadable input, an edit that does not
// read back, or a usage error.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { readCapabilities, readReference } from "../ci-parity/reference-read.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { parse } from "../yq-accessors/index.ts";
import { entriesOf } from "./entries.ts";
import { closureOfEntries, createEdgeContext, parseOverrides } from "./gap-classes.ts";
import {
  type Analysis,
  type Base,
  DECLARATIONS_FILE,
  OVERRIDE_FILE,
  analyse,
  bodyOf,
  checkNamed,
  editedTexts,
} from "./gap-analysis.ts";
import type { GapRequest } from "./gap-args.ts";
import { findingLines } from "./gap-check.ts";
import { explainText } from "./gap-explain.ts";
import { summaryOf } from "./gap-render.ts";
import { NO_FACTS, formatFinding, type ScanFacts, scanFacts } from "./gap-scans.ts";
import { parseScanTables } from "./gap-tables.ts";
import { checkWholeTreeReads, parseWholeTreeReads, pendingPairsOf } from "./gap-whole.ts";

export const DOC_FILE = "docs/test-selection.md";
const LEDGER_HEADING = "## Glob gap ledger";
const NEXT_HEADING = "## R11(b) replay evidence";
const PREFIX = "test-select-replay --gap-globs";

const readOr = (repo: string, file: string): string | undefined => {
  try {
    return fs.readFileSync(path.join(repo, file), "utf8");
  } catch {
    return undefined;
  }
};

/** The index of the line that starts with `heading` (the file's first line or after a newline), or -1. */
function lineOf(doc: string, heading: string): number {
  if (doc.startsWith(`${heading}\n`)) return 0;
  const at = doc.indexOf(`\n${heading}\n`);
  return at < 0 ? -1 : at + 1;
}

/**
 * The page with its ledger section replaced by `section`, or with the section inserted before the R11(b) heading when it
 * has none. The section ends with a blank line, so the heading after it is set off (MD058, MD022). The R11(b) writer owns
 * everything from its heading to the end of the page, so the ledger sits before it.
 */
export function spliceLedger(doc: string, section: string): string {
  const block = section.endsWith("\n\n") ? section : `${section}\n`;
  const next = lineOf(doc, NEXT_HEADING);
  if (next < 0)
    throw new Error(`${DOC_FILE}: no "${NEXT_HEADING}" heading to place the ledger before`);
  const start = lineOf(doc, LEDGER_HEADING);
  if (start < 0) return doc.slice(0, next) + block + doc.slice(next);
  if (start > next) throw new Error(`${DOC_FILE}: the ledger heading follows the R11(b) heading`);
  return doc.slice(0, start) + block + doc.slice(next);
}

/** The base of the listing of `repo`: the repository's inputs that the capability files do not change. */
export function baseOf(repo: string): Base {
  const files = execFileSync("git", ["ls-files"], {
    cwd: repo,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
    .split("\n")
    .filter((f) => f !== "");
  const overrideText = readOr(repo, OVERRIDE_FILE);
  if (overrideText === undefined) throw new Error(`${OVERRIDE_FILE}: cannot be read`);
  const overrides = parseOverrides(overrideText);
  const ref = readReference(repo);
  const texts = new Map<string, string>();
  for (const rel of ref.files) {
    const text = readOr(repo, rel);
    if (text === undefined) throw new Error(`${rel}: cannot be read`);
    texts.set(rel, text);
  }
  const declared = JSON.parse(readOr(repo, DECLARATIONS_FILE) ?? "{}") as unknown;
  // The top-level directories of the tracked tree: a bare one given as a pathspec is a hint of an enumerator (gap-enum.ts).
  const topDirs = new Set(
    files.filter((f) => f.includes("/")).map((f) => f.slice(0, f.indexOf("/"))),
  );
  const factsOf = new Map<string, ScanFacts>();
  const facts = (f: string): ScanFacts => {
    let hit = factsOf.get(f);
    if (hit === undefined) {
      const text = readOr(repo, f);
      hit = text === undefined ? NO_FACTS : scanFacts(f, text, topDirs);
      factsOf.set(f, hit);
    }
    return hit;
  };
  return {
    repo,
    ref,
    texts,
    files,
    overrides,
    ctx: createEdgeContext(files, (f) => readOr(repo, f), overrides),
    tree: loadTaskfileTree(repo),
    declared,
    tables: parseScanTables(declared),
    whole: parseWholeTreeReads(declared),
    facts,
  };
}

/** The closure files of every capability of the repository at `repo`, by capability id (the planner's closures, read as it reads them). */
export function closuresOf(repo: string): Map<string, string[]> {
  const base = baseOf(repo);
  const doc = parse(
    `capabilities:\n${base.ref.files.map((rel) => bodyOf(base.texts.get(rel) ?? "")).join("")}`,
  );
  return new Map(
    readCapabilities(doc).map((c) => [
      c.id,
      [...closureOfEntries(base.ctx, entriesOf(base.tree, c.id, base.files)).files],
    ]),
  );
}

/** The summary line of an analysis: its plan, and the uncovered and unneeded paths its units hold (the counts of the check). */
function summaryLine(a: Analysis): string {
  const members = a.units.flatMap((u) => u.check.members);
  const uncovered = members.reduce((n, m) => n + m.missing, 0);
  const unneeded = members.reduce((n, m) => n + m.unneeded, 0);
  return summaryOf(a.plan, uncovered, unneeded);
}

/** The gap listing of the repository at `repo`: prints the summary, and checks, writes, replans or explains the paths. */
export function runGapGlobs(repo: string, req: GapRequest): number {
  try {
    const base = baseOf(repo);
    const a = analyse(base, base.texts);
    const capability = "capability" in req ? req.capability : undefined;
    checkNamed(a, capability);
    if (req.mode === "explain") {
      process.stdout.write(explainText(a.plan, a.lists, capability));
      for (const f of a.findings) process.stderr.write(`test-select-replay: ${f}\n`);
      return a.findings.length > 0 ? 1 : 0;
    }
    if (req.mode === "write") {
      if (a.findings.length > 0) {
        for (const f of a.findings) process.stderr.write(`test-select-replay: ${f}\n`);
        return 1;
      }
      const { texts: next, picked } = editedTexts(base, a, req);
      const b = analyse(base, next);
      // Only the units the edit changed must read back clean: another unit's finding is not this edit's to fix.
      const edited = new Set(picked.map((p) => p.label));
      const touched = b.units.filter((u) => edited.has(u.label));
      const left = touched.flatMap((u) => findingLines(u.check));
      const stillDiffer = req.replan && touched.some((u) => u.check.differs);
      if (left.length > 0 || stillDiffer)
        throw new Error(
          `the edited paths do not read back clean: ${left[0] ?? "a replanned unit still differs from the full plan"}`,
        );
      for (const [rel, text] of next)
        if (text !== base.texts.get(rel)) fs.writeFileSync(path.join(repo, rel), text);
      const doc = readOr(repo, DOC_FILE);
      if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
      fs.writeFileSync(path.join(repo, DOC_FILE), spliceLedger(doc, b.ledger));
      process.stdout.write(`${PREFIX}: ${summaryLine(b)}\n`);
      return 0;
    }
    const findings: string[] = [...a.findings];
    const pathFindings = a.units.flatMap((u) => findingLines(u.check));
    process.stdout.write(`${PREFIX}: ${summaryLine(a)}\n`);
    if (req.mode === "print") {
      for (const f of findings) process.stderr.write(`test-select-replay: ${f}\n`);
      return findings.length > 0 ? 1 : 0;
    }
    const doc = readOr(repo, DOC_FILE);
    if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
    const current = new Map(a.caps.map((c) => [c.id, [...c.paths, ...c.marked]]));
    const whole = checkWholeTreeReads({
      reads: base.whole,
      pending: pendingPairsOf(base.declared),
      paths: current,
      files: base.files,
    });
    findings.push(...whole.map(formatFinding));
    findings.push(...a.scans.uncovered.map(formatFinding));
    findings.push(...pathFindings);
    if (spliceLedger(doc, a.ledger) !== doc)
      findings.push(
        `${DOC_FILE}: the glob gap ledger is stale: run scripts/test-select-replay.ts --gap-globs --write`,
      );
    for (const f of findings) process.stderr.write(`test-select-replay: ${f}\n`);
    const differs = a.units.filter((u) => u.check.differs).map((u) => u.label);
    if (differs.length > 0)
      process.stdout.write(
        `${PREFIX}: notice: ${differs.length} unit(s) have generated paths that differ from the full plan (${differs.join("; ")}); --write --replan makes them equal\n`,
      );
    return findings.length > 0 ? 1 : 0;
  } catch (e) {
    process.stderr.write(`test-select-replay: ${(e as Error).message.split("\n")[0]}\n`);
    return 2;
  }
}
