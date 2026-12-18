// gap-run.ts — the I/O of the glob gap listing (#2431, PR 1): `scripts/test-select-replay.ts --gap-globs [--write|--check]`.
// It reads the tracked files, the capability reference, the Taskfile tree and the override list of the repository, plans
// the gaps (gap-globs.ts) and renders the proof and the ledger (gap-render.ts). `--write` writes both; `--check` compares
// them with the committed copies. Exit: 0 current, 1 stale or an override that no window meets, 2 an unreadable input.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { readCapabilities, readReference } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { entriesOf } from "./entries.ts";
import { createEdgeContext, parseOverrides, type Override } from "./gap-classes.ts";
import { planGapGlobs, type CapInput } from "./gap-globs.ts";
import { recordedGlobs, renderLedger, renderProof, totalsOf } from "./gap-render.ts";

export const PROOF_FILE = "docs/test-selection/glob-gap-proof.txt";
export const OVERRIDE_FILE = "docs/test-selection/edge-overrides.txt";
export const DOC_FILE = "docs/test-selection.md";
const LEDGER_HEADING = "## Glob gap ledger";
const NEXT_HEADING = "## R11(b) replay evidence";

export type GapMode = "print" | "write" | "check";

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
 * has none. The R11(b) writer owns everything from its heading to the end of the page, so the ledger sits before it.
 */
export function spliceLedger(doc: string, section: string): string {
  const next = lineOf(doc, NEXT_HEADING);
  if (next < 0)
    throw new Error(`${DOC_FILE}: no "${NEXT_HEADING}" heading to place the ledger before`);
  const start = lineOf(doc, LEDGER_HEADING);
  if (start < 0) return doc.slice(0, next) + section + doc.slice(next);
  if (start > next) throw new Error(`${DOC_FILE}: the ledger heading follows the R11(b) heading`);
  return doc.slice(0, start) + section + doc.slice(next);
}

/** The `paths:` of a capability: those of its last pull-request trigger that has paths (worker.ts). */
function pullRequestPaths(c: { triggers: { kind: string; paths: readonly string[] }[] }): string[] {
  const pr = c.triggers
    .filter((t) => t.paths.length > 0)
    .findLast((t) => t.kind === "pull-request");
  return [...(pr?.paths ?? [])];
}

/** The gap listing of the repository at `repo`: prints the summary, or writes or checks the proof and the ledger. */
export function runGapGlobs(repo: string, mode: GapMode): number {
  try {
    const files = execFileSync("git", ["ls-files"], {
      cwd: repo,
      encoding: "utf8",
      maxBuffer: 1 << 28,
    })
      .split("\n")
      .filter((f) => f !== "");
    const overrideText = readOr(repo, OVERRIDE_FILE);
    if (overrideText === undefined) throw new Error(`${OVERRIDE_FILE}: cannot be read`);
    const overrides: Override[] = parseOverrides(overrideText);
    const findings: string[] = [];
    // The proof records the globs this change added: the baseline paths are the current ones without them.
    const recorded = recordedGlobs(readOr(repo, PROOF_FILE) ?? "");
    const ref = readReference(repo);
    const selects = readSelectFields(ref.doc);
    const tree = loadTaskfileTree(repo);
    const missing: string[] = [];
    const caps: CapInput[] = readCapabilities(ref.doc).map((c) => {
      const own = pullRequestPaths(c);
      const rec = recorded.get(c.id) ?? [];
      missing.push(...rec.filter((g) => !own.includes(g)).map((g) => `${c.id} ${g}`));
      return {
        id: c.id,
        paths: own.filter((g) => !rec.includes(g)),
        reads: [...(selects.get(c.id)?.reads ?? [])],
        entries: entriesOf(tree, c.id, files),
      };
    });
    const ctx = createEdgeContext(files, (f) => readOr(repo, f), overrides);
    const plan = planGapGlobs({ files, ctx, caps });
    const used = new Set(ctx.overridesUsed());
    findings.push(
      ...overrides
        .filter((o) => !used.has(`${o.source} -> ${o.target}`))
        .map(
          (o) =>
            `${OVERRIDE_FILE}:${o.line}: ${o.source} -> ${o.target} meets no call window of the edge rule (a stale override)`,
        ),
    );
    const proof = renderProof(plan);
    const ledger = renderLedger(plan, overrides, used);
    const t = totalsOf(plan);
    process.stdout.write(
      `test-select-replay --gap-globs: gap files ${t.gapFiles} over ${t.gapCaps} capabilities; A ${t.aCaps} capabilities ${t.aLines} lines; R ${t.rLines} lines over ${t.rCaps}; W ${t.wLines} lines over ${t.wCaps}; H ${t.hLines} lines over ${t.hCaps}; B pending ${t.bCaps}; dropped ${t.dropped} sites; overrides ${used.size} of ${overrides.length} used\n`,
    );
    if (mode === "write") {
      if (findings.length === 0) {
        const doc = readOr(repo, DOC_FILE);
        if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
        fs.writeFileSync(path.join(repo, PROOF_FILE), proof);
        fs.writeFileSync(path.join(repo, DOC_FILE), spliceLedger(doc, ledger));
      }
    } else if (mode === "check") {
      const doc = readOr(repo, DOC_FILE);
      if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
      if (missing.length > 0)
        findings.push(
          `${PROOF_FILE}: ${missing.length} recorded path(s) are not in the pull-request paths of their capability, e.g. ${missing[0]}`,
        );
      if (readOr(repo, PROOF_FILE) !== proof)
        findings.push(
          `${PROOF_FILE} is stale: run scripts/test-select-replay.ts --gap-globs --write`,
        );
      if (spliceLedger(doc, ledger) !== doc)
        findings.push(
          `${DOC_FILE}: the glob gap ledger is stale: run scripts/test-select-replay.ts --gap-globs --write`,
        );
    }
    for (const f of findings) process.stderr.write(`test-select-replay: ${f}\n`);
    return findings.length > 0 ? 1 : 0;
  } catch (e) {
    process.stderr.write(`test-select-replay: ${(e as Error).message.split("\n")[0]}\n`);
    return 2;
  }
}
