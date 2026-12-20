// gap-run.ts — the I/O of the glob gap listing (#2431): `scripts/test-select-replay.ts --gap-globs [--write|--check]`.
// It reads the tracked files, the capability reference, the Taskfile tree and the override list of the repository, plans
// the gaps (gap-globs.ts) and renders the proof and the ledger (gap-render.ts). `--write` also edits the pull-request
// `paths:` of the capability files (gap-paths.ts) so that they hold exactly the planned globs; it checks the edited
// reference reads back as planned before it writes anything. `--check` compares the proof and the ledger with the committed
// copies, and fails when a recorded glob is not in its capability's paths. A wildcard select.reads glob that is not class S
// is a finding in every mode (#2473, #2477), so `--write` refuses to write it. Every mode accounts the pattern scans (spec
// 0325 R15, gap-scans.ts): an undeclared enumerator, a stale exemption or waiver; check mode adds an uncovered scan, a
// pending wildcard pair and a stale whole-tree read (R16 (c), gap-whole.ts). Exit: 0 current, 1 stale or a finding, 2 an
// unreadable input or an edit that does not read back.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { readCapabilities, readReference, type Reference } from "../ci-parity/reference-read.ts";
import { readSelectFields } from "../ci-parity/select-field.ts";
import { parse } from "../yq-accessors/index.ts";
import { loadTaskfileTree } from "../taskfile-tree.ts";
import { entriesOf } from "./entries.ts";
import {
  closureOfEntries,
  createEdgeContext,
  parseOverrides,
  type Override,
} from "./gap-classes.ts";
import { OWN_TEST_WIRING, planGapGlobs, type CapInput, type GapPlan } from "./gap-globs.ts";
import { freezeDecisions, parseProof } from "./gap-record.ts";
import { editPaths, type PathEdit } from "./gap-paths.ts";
import { recordedGlobs, renderLedger, renderProof, totalsOf } from "./gap-render.ts";
import { accountScans, formatFinding, NO_FACTS, scanFacts, type ScanFacts } from "./gap-scans.ts";
import { parseScanTables } from "./gap-tables.ts";
import { checkWholeTreeReads, parseWholeTreeReads, pendingPairsOf } from "./gap-whole.ts";

export const PROOF_FILE = "docs/test-selection/glob-gap-proof.txt";
export const OVERRIDE_FILE = "docs/test-selection/edge-overrides.txt";
export const DECLARATIONS_FILE = "docs/test-selection/gap-declarations.json";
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

/** The `paths:` of a capability: those of its last pull-request trigger that has paths (worker.ts). */
function pullRequestPaths(c: { triggers: { kind: string; paths: readonly string[] }[] }): string[] {
  const pr = c.triggers
    .filter((t) => t.paths.length > 0)
    .findLast((t) => t.kind === "pull-request");
  return [...(pr?.paths ?? [])];
}

/** A capability file's text after its `capabilities:` line, as readReference joins them. */
function bodyOf(text: string): string {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^capabilities:[ \t]*(#.*)?$/.test(l));
  const body = lines.slice(at + 1).join("\n");
  return body.endsWith("\n") ? body : `${body}\n`;
}

/**
 * The edits that make each capability's `paths:` the baseline (its paths without the recorded globs) followed by the planned
 * globs in plan order. Every recorded glob the YAML holds is removed and the planned list re-added, so the recorded lines
 * always sit in the same place after the baseline; shard members, which share a baseline, then share their lists too.
 * `current` is each capability's pull-request paths now, recorded globs included.
 */
export function pathEdits(
  current: ReadonlyMap<string, readonly string[]>,
  plan: GapPlan,
  recorded: ReadonlyMap<string, readonly string[]>,
): Map<string, PathEdit> {
  const want = new Map(plan.caps.map((c) => [c.id, c.added.map((a) => a.glob)]));
  const out = new Map<string, PathEdit>();
  for (const [id, own] of current) {
    const rec = recorded.get(id) ?? [];
    const base = own.filter((g) => !rec.includes(g));
    const add = (want.get(id) ?? []).filter((g) => !base.includes(g));
    const remove = rec.filter((g) => own.includes(g));
    if (add.length > 0 || remove.length > 0) out.set(id, { add, remove });
  }
  return out;
}

/**
 * The capability files with `edits` applied (file path to new text), checked by reading the whole reference back: every
 * edited capability must read the paths its edit makes. Throws when an edit does not apply or does not read back.
 */
function applyEdits(
  repo: string,
  ref: Reference,
  current: ReadonlyMap<string, readonly string[]>,
  edits: ReadonlyMap<string, PathEdit>,
): Map<string, string> {
  const texts = new Map<string, string>();
  const textOf = (rel: string): string => texts.get(rel) ?? readOr(repo, rel) ?? "";
  for (const [id, edit] of edits) {
    const rel = ref.fileOf.get(id);
    if (rel === undefined) throw new Error(`${id}: no capability file holds it`);
    const next = editPaths(textOf(rel), id, edit);
    if (next === undefined) throw new Error(`${id}: not in ${rel}`);
    texts.set(rel, next);
  }
  const doc = parse(`capabilities:\n${ref.files.map((rel) => bodyOf(textOf(rel))).join("")}`);
  const now = new Map(readCapabilities(doc).map((c) => [c.id, pullRequestPaths(c)]));
  for (const [id, edit] of edits) {
    const want = [...(current.get(id) ?? []).filter((g) => !edit.remove.includes(g)), ...edit.add];
    const got = now.get(id) ?? [];
    const at = want.findIndex((g, i) => got[i] !== g);
    if (got.length !== want.length || at >= 0)
      throw new Error(
        `${id}: the edited paths read back differently (entry ${at < 0 ? want.length : at}: ${got[at < 0 ? want.length : at]} for ${want[at < 0 ? want.length : at]})`,
      );
  }
  return texts;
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
    // The proof records the globs this change added, and the own tests (OWN_TEST_WIRING) are owned too: the baseline paths
    // are the current ones without the owned globs. The record of each capability stands while its fingerprint holds.
    const committed = readOr(repo, PROOF_FILE) ?? "";
    // A proof that does not parse (an older format) records nothing: --write replaces it, --check reports it.
    let record: ReturnType<typeof parseProof> = new Map();
    let recordError: string | undefined;
    try {
      record = parseProof(committed);
    } catch (e) {
      recordError = (e as Error).message;
    }
    const recorded = recordedGlobs(committed);
    const owned = new Map<string, string[]>();
    const ref = readReference(repo);
    const selects = readSelectFields(ref.doc);
    const tree = loadTaskfileTree(repo);
    const missing: string[] = [];
    const current = new Map<string, string[]>();
    const caps: CapInput[] = readCapabilities(ref.doc).map((c) => {
      const own = pullRequestPaths(c);
      current.set(c.id, own);
      const mine = [...new Set([...(recorded.get(c.id) ?? []), ...(OWN_TEST_WIRING[c.id] ?? [])])];
      owned.set(c.id, mine);
      missing.push(...mine.filter((g) => !own.includes(g)).map((g) => `${c.id} ${g}`));
      return {
        id: c.id,
        paths: own.filter((g) => !mine.includes(g)),
        reads: [...(selects.get(c.id)?.reads ?? [])],
        entries: entriesOf(tree, c.id, files),
      };
    });
    const ctx = createEdgeContext(files, (f) => readOr(repo, f), overrides);
    // The tables of the repository's own declarations file (spec 0325 R15); a repository without one has none.
    const declared = JSON.parse(readOr(repo, DECLARATIONS_FILE) ?? "{}") as unknown;
    const tables = parseScanTables(declared);
    // The whole-tree reads of spec 0325 R16 (b)(iii), and the retired pending list of R16 (c).
    const whole = parseWholeTreeReads(declared);
    const factsOf = new Map<string, ScanFacts>();
    // The top-level directories of the tracked tree: a bare one given as a pathspec is a hint of an enumerator (gap-enum.ts).
    const topDirs = new Set(
      files.filter((f) => f.includes("/")).map((f) => f.slice(0, f.indexOf("/"))),
    );
    const facts = (f: string): ScanFacts => {
      let hit = factsOf.get(f);
      if (hit === undefined) {
        const text = readOr(repo, f);
        hit = text === undefined ? NO_FACTS : scanFacts(f, text, topDirs);
        factsOf.set(f, hit);
      }
      return hit;
    };
    const account = accountScans({
      files,
      caps: caps.map((c) => ({
        id: c.id,
        paths: current.get(c.id) ?? [],
        closure: closureOfEntries(ctx, c.entries).files,
      })),
      facts,
      tables,
    });
    const plan = freezeDecisions(planGapGlobs({ files, ctx, caps, scans: account }), record);
    const used = new Set(ctx.overridesUsed());
    findings.push(...account.findings.map(formatFinding));
    findings.push(
      ...overrides
        .filter((o) => !used.has(`${o.source} -> ${o.target}`))
        .map(
          (o) =>
            `${OVERRIDE_FILE}:${o.line}: ${o.source} -> ${o.target} meets no call window of the edge rule (a stale override)`,
        ),
    );
    // A wildcard read is never widened into the paths: its capability lists the files it reads, or a closure file declares it.
    findings.push(
      ...plan.wildcardReads.map(
        (w) =>
          `${w.id}: select.reads ${w.glob} is a wildcard: list the files read, or declare a class S scan (a // test-select: scans directive in a closure file, or a patternScans entry in ${DECLARATIONS_FILE})`,
      ),
    );
    const proof = renderProof(plan);
    const ledger = renderLedger(plan, overrides, used, account, whole);
    const t = totalsOf(plan);
    process.stdout.write(
      `test-select-replay --gap-globs: gap files ${t.gapFiles} over ${t.gapCaps} capabilities; A ${t.aCaps} capabilities ${t.aLines} lines; R ${t.rLines} lines over ${t.rCaps}; W ${t.wLines} lines over ${t.wCaps}; H ${t.hLines} lines over ${t.hCaps}; S ${t.sLines} lines over ${t.sCaps}; T ${t.tLines} lines over ${t.tCaps}; C ${t.cLines} lines over ${t.cCaps}; B ${t.bLines} lines over ${t.bCaps}; dropped ${t.dropped} sites; overrides ${used.size} of ${overrides.length} used\n`,
    );
    const undeclared = account.findings.filter((f) => f.kind === "undeclared-scan").length;
    process.stdout.write(
      `test-select-replay --gap-globs: pattern scans ${account.declared.length} files declare scans; ${undeclared} undeclared enumerator(s); ${account.exemptions.length} exemption(s); ${account.waivers.length} waiver(s)\n`,
    );
    if (mode === "write") {
      if (findings.length === 0) {
        const doc = readOr(repo, DOC_FILE);
        if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
        const yaml = applyEdits(repo, ref, current, pathEdits(current, plan, owned));
        for (const [rel, text] of yaml) fs.writeFileSync(path.join(repo, rel), text);
        fs.writeFileSync(path.join(repo, PROOF_FILE), proof);
        fs.writeFileSync(path.join(repo, DOC_FILE), spliceLedger(doc, ledger));
      }
    } else if (mode === "check") {
      const doc = readOr(repo, DOC_FILE);
      if (doc === undefined) throw new Error(`${DOC_FILE}: cannot be read`);
      if (recordError !== undefined) findings.push(`${PROOF_FILE}: not a record (${recordError})`);
      // A pending wildcard pair, or a stale whole-tree read (spec 0325 R16 (c)).
      const wholeFindings = checkWholeTreeReads({
        reads: whole,
        pending: pendingPairsOf(declared),
        paths: current,
        files,
      });
      findings.push(...wholeFindings.map(formatFinding));
      // A derived scan that the current paths do not match, and no waiver excludes (spec 0325 R15 (b)).
      findings.push(...account.uncovered.map(formatFinding));
      if (missing.length > 0)
        findings.push(
          `${PROOF_FILE}: ${missing.length} recorded path(s) are not in the pull-request paths of their capability, e.g. ${missing[0]}`,
        );
      // The record says how many paths each capability has once its records are in: a path added outside them differs.
      for (const [id, r] of record) {
        const now = current.get(id)?.length;
        if (now !== undefined && now !== r.total)
          findings.push(
            `${PROOF_FILE}: ${id} has ${now} pull-request paths, the record says ${r.total}: a path was added or removed outside the record (run --write)`,
          );
      }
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
