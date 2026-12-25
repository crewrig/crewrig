// test-select-replay.ts — the R11(b) replay of spec 0325 (step 10 of the PLAN of #2415): every failing heavy step of the
// sample, replayed on its head tree, ends in one of four outcomes (selected, fixed by declaration, not attributable, not
// reproducible); a step none of them holds is unclassified. The rows are committed (docs/test-selection/replay-rows.tsv,
// captured once with gh); the rest is git on the local history and the trees of the head commits.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/test-select-replay.ts [--check] [--write] [--gaps]
//   --rows <file>  the input table (default docs/test-selection/replay-rows.tsv)
//   --check        exit 1 when a failing row has no outcome (R11(b))
//   --write        write the table into the R11(b) section of docs/test-selection.md, and the R14 acceptance proof into
//                  docs/test-selection/r14-proof.txt
//   --gaps         print the R14 gap listing of the four capabilities (gaps.ts gapListing, for #2431); not written
//   --gap-globs    the glob gap listing (gap-run.ts, spec 0325 R21): the paths of each capability are checked against what its
//                  closure, reads, scans and checks need; a generated path carries `# gap` in its capability file. --check
//                  exits 1 on uncovered-path, unneeded-path or any other finding; --write edits only the units with a finding
//                  (and the glob gap ledger of docs/test-selection.md); --write --replan [<capability>] makes the generated
//                  paths equal to the full plan; --explain [<capability>] prints the class and provenance of each path. No
//                  git fetch, no replay rows
// REPO_DIR overrides the repository root. Run `git fetch origin` first: the history must hold origin/main at least as
// new as the newest row, and the base branches of the pull_request rows; the base tip of a pull_request row is read from
// its base branch at the run's creation time.

import fs from "node:fs";
import path from "node:path";

import { readCapabilities, readReference } from "./lib/ci-parity/reference-read.ts";
import { readSelectFields } from "./lib/ci-parity/select-field.ts";
import { entriesOf } from "./lib/test-select/entries.ts";
import { gapListing } from "./lib/test-select/gaps.ts";
import { buildGraph, type Graph } from "./lib/test-select/graph.ts";
import {
  archiveTree,
  blobAt,
  changedFiles,
  git,
  gitBasePort,
  isAncestor,
  originMainTime,
  treeFiles,
} from "./lib/test-select/replay-git.ts";
import { familyDecisions } from "./lib/test-select/replay-decide.ts";
import { currentDecls, overlayGraph, type CurrentDecls } from "./lib/test-select/replay-decl.ts";
import { replayGraphs } from "./lib/test-select/replay-graph.ts";
import { R14_CAPS, r14Proof, type CapFacts } from "./lib/test-select/replay-gaps.ts";
import {
  baseOf,
  familyStrict,
  familyVerdict,
  manualRunsOf,
  parseRows,
  resolveManual,
  short,
  strictResolved,
  type Base,
  type ReplayRow,
  type StrictVerdict,
  type Verdict,
} from "./lib/test-select/replay.ts";
import {
  countOutcomes,
  countStrict,
  renderTable,
  tally,
  type RowResult,
} from "./lib/test-select/replay-table.ts";
import { loadTaskfileTree } from "./lib/taskfile-tree.ts";
import { parseGapArgs } from "./lib/test-select/gap-args.ts";
import { runGapGlobs } from "./lib/test-select/gap-run.ts";

const repo = process.env["REPO_DIR"] || path.resolve(import.meta.dirname, "..");
const DOC = "docs/test-selection.md";
const PROOF = "docs/test-selection/r14-proof.txt";
const HEADING = "## R11(b) replay evidence";

const readIn = (dir: string, f: string): string | undefined => {
  try {
    return fs.readFileSync(path.join(dir, f), "utf8");
  } catch {
    return undefined;
  }
};

/** The `pull_request` paths of a capability: those of the last pull-request trigger with paths (worker.ts). */
const prPaths = (c: { triggers: { kind: string; paths: readonly string[] }[] }): string[] => {
  const pr = c.triggers
    .filter((t) => t.paths.length > 0)
    .findLast((t) => t.kind === "pull-request");
  return [...(pr?.paths ?? [])];
};

const BASE_SENTENCE =
  "The base of each pull_request row is the merge base with the tip of the PR's own base branch at run creation (v3-F1, generalised to the PR's base branch); the main tip is kept in its own column.";

const METHOD = `For each failing row the head tree is read with the current library, and the diff base..head is decided for the failing capability in three stages, with opaque sites ignored (the delivered tree declares them all, R3). Stage 1 has no declaration: a selection by a fail-safe, definition, closure, unresolvable import or no-entry glob is selected. Stage 2 adds the reads and select declarations of this branch, stage 3 its loads edges: a selection that needs one of them is fixed by declaration. A row that no stage selects takes its committed manual outcome, not attributable (a reproduction on the base) or not reproducible (a failing and a passing run on a tree that still holds the diff), or it fails --check; a manual outcome on a row the shadow selects is a note. The strict column reruns the three stages without the subst literal edges (a template substitution under the 50-file limit, its basename fallback included): miss when no stage selects. In both columns a plain or inner literal holding a typed \`*\` adds no edge (glob text), and a wide template (50 files or more, R3) adds none: its \`loads\` line of this branch is added at stage 3, not in the historical tree. A golden-regen row is the historical golden-regen capability, or the three golden-regen-* capabilities of the head tree where those exist; its job ran them as one.`;

function section(results: readonly RowResult[], passes: readonly string[]): string {
  return [
    HEADING,
    "",
    `Generated by \`scripts/test-select-replay.ts --write\` from \`docs/test-selection/replay-rows.tsv\`; rerun it after a change to the rows or to a declaration. ${METHOD}`,
    "",
    `Outcomes of the ${results.length} failing steps, spec outcome (first column): ${tally(countOutcomes(results))}. Strict, wildcard literal edges excluded (diagnostic, #2432): ${tally(countStrict(results))}.`,
    "",
    BASE_SENTENCE,
    "",
    renderTable(results),
    "",
    "### Manual evidence: the failing and passing runs",
    "",
    ...passes,
    "",
    `The R14 acceptance proof is committed in \`${PROOF}\` (\`--write\`).`,
    "",
  ].join("\n");
}

function unclassified(id: string): Verdict {
  return { outcome: "unclassified", evidence: `${id} has no verdict` };
}

/** One line per row with a committed manual outcome: the failing and the passing run, their heads, bases and main tips. */
function passLine(
  row: ReplayRow,
  byRun: ReadonlyMap<string, ReplayRow>,
  bases: ReadonlyMap<string, Base>,
): string {
  const pass = manualRunsOf(row.manualRuns).get("pass") ?? "";
  const p = byRun.get(pass);
  const pb = bases.get(pass);
  const fb = bases.get(row.run);
  if (p === undefined || pb === undefined || fb === undefined)
    return `- ${row.run}: the passing run ${pass} is not in the table`;
  const changed = changedFiles(repo, fb.base, row.head);
  const same = changed.filter((f) => blobAt(repo, row.head, f) === blobAt(repo, p.head, f));
  const differ = changed.filter((f) => !same.includes(f));
  const anc = isAncestor(repo, row.head, p.head);
  const pm = pb.mainTip === undefined ? "-" : short(pb.mainTip);
  const fm = fb.mainTip === undefined ? "-" : short(fb.mainTip);
  return `- Failing ${row.run} (head ${short(row.head)}, base ${short(fb.base)}, main tip ${fm}) and passing ${pass} (${p.event}, head ${short(p.head)}, base ${short(pb.base)}, main tip ${pm}): the failing head is an ancestor of the passing head: ${anc ? "yes" : "no"}; failing diff files ${changed.length}, identical in the passing tree ${same.length}${differ.length > 0 ? `, differing ${differ.join(", ")}` : ""}. ${row.note}`;
}

/** The R14 acceptance proof of the four repaired capabilities, on the current tree with its loads declarations. */
type CapDoc = ReturnType<typeof readReference>["doc"];

function r14Text(
  decl: CurrentDecls,
  curFiles: readonly string[],
  curDir: string,
  curDoc: CapDoc,
): string {
  const graphs = replayGraphs(curFiles, (f) => readIn(curDir, f));
  const withLoads = (g: Graph): Graph =>
    overlayGraph(g, decl, { withReads: false, withLoads: true });
  const tree = loadTaskfileTree(curDir);
  const former = archiveTree(repo, "origin/main");
  try {
    const formerCaps = new Map(
      readCapabilities(readReference(former.dir).doc).map((c) => [c.id, prPaths(c)]),
    );
    const caps: CapFacts[] = readCapabilities(curDoc)
      .filter((c) => R14_CAPS.includes(c.id))
      .map((c) => ({
        id: c.id,
        entries: entriesOf(tree, c.id, curFiles),
        paths: prPaths(c),
        former: formerCaps.get(c.id) ?? [],
      }));
    return r14Proof({ strict: withLoads(graphs.strict), all: withLoads(graphs.all) }, caps);
  } finally {
    former.cleanup();
  }
}

/** The R14 gap listing of the four capabilities against the closure of the delivered graph (for #2431). */
function gapText(curFiles: readonly string[], curDir: string, curDoc: CapDoc): string {
  const graph = buildGraph(curFiles, (f) => readIn(curDir, f));
  const tree = loadTaskfileTree(curDir);
  const caps = readCapabilities(curDoc)
    .filter((c) => R14_CAPS.includes(c.id))
    .map((c) => ({ id: c.id, entries: entriesOf(tree, c.id, curFiles), paths: prPaths(c) }));
  return Object.entries(gapListing(graph, caps))
    .map(([id, files]) =>
      [`## ${id}: ${files.length} remaining gaps`, ...files.map((f) => `  ${f}`), ""].join("\n"),
    )
    .join("\n");
}

/** Replaces the R11(b) section of the page (its heading to the end) with the generated text. */
function writeSection(md: string): void {
  const file = path.join(repo, DOC);
  const text = fs.readFileSync(file, "utf8");
  const at = text.indexOf(`\n${HEADING}`);
  if (at < 0) throw new Error(`${DOC}: no "${HEADING}" section`);
  fs.writeFileSync(file, `${text.slice(0, at + 1)}${md}`);
}

function main(): number {
  const args = process.argv.slice(2);
  if (args.includes("--gap-globs")) {
    const req = parseGapArgs(args);
    if ("error" in req) {
      process.stderr.write(`test-select-replay --gap-globs: ${req.error}\n`);
      return 2;
    }
    return runGapGlobs(repo, req);
  }
  const check = args.includes("--check");
  const write = args.includes("--write");
  const gaps = args.includes("--gaps");
  const rowsArg = args.indexOf("--rows");
  const rowsPath =
    rowsArg >= 0
      ? (args[rowsArg + 1] ?? "")
      : path.join(repo, "docs/test-selection/replay-rows.tsv");
  const rows = parseRows(fs.readFileSync(rowsPath, "utf8"));
  const byRun = new Map(rows.map((r) => [r.run, r]));
  const newest = Math.max(...rows.map((r) => Date.parse(r.createdAt) / 1000));
  if (originMainTime(repo) < newest) {
    process.stderr.write(
      "test-select-replay: origin/main is older than the newest row; run git fetch origin first\n",
    );
    return 2;
  }
  const port = gitBasePort(repo);
  const cur = archiveTree(repo, "HEAD");
  try {
    const curFiles = treeFiles(repo, "HEAD");
    const curRef = readReference(cur.dir);
    const decl = currentDecls(curFiles, (f) => readIn(cur.dir, f), readSelectFields(curRef.doc));
    const results: RowResult[] = [];
    const bases = new Map<string, Base>();
    for (const row of rows) {
      const b = baseOf(row, port);
      bases.set(row.run, b);
      if (row.role !== "fail") continue;
      const changed = changedFiles(repo, b.base, row.head);
      const head = archiveTree(repo, row.head);
      try {
        const { ids, verdicts, strict } = familyDecisions({
          repo,
          base: b.base,
          changed,
          headDir: head.dir,
          headFiles: treeFiles(repo, row.head),
          family: row.family,
          decl,
        });
        const fam = familyVerdict(
          ids.map((id) => ({ id, verdict: verdicts.get(id) ?? unclassified(id) })),
        );
        const famStrict = familyStrict(
          ids.map((id): { id: string; verdict: StrictVerdict } => ({
            id,
            verdict: strict.get(id) ?? { outcome: "miss", evidence: "" },
          })),
        );
        const verdict = resolveManual(fam, row, byRun);
        results.push({
          row,
          base: b,
          capability: ids.join(", "),
          verdict,
          strict: strictResolved(famStrict, row, byRun),
        });
        process.stderr.write(`test-select-replay: ${row.run} ${verdict.outcome}\n`);
      } finally {
        head.cleanup();
      }
    }

    const passLines = rows
      .filter((r) => r.manual === "not-reproducible")
      .map((r) => passLine(r, byRun, bases));
    const md = section(results, passLines);
    process.stdout.write(`${md}\n`);
    if (write) {
      fs.writeFileSync(path.join(repo, PROOF), r14Text(decl, curFiles, cur.dir, curRef.doc));
      writeSection(md);
    }
    if (gaps) process.stdout.write(`\n${gapText(curFiles, cur.dir, curRef.doc)}`);

    const bad = results.filter((r) => r.verdict.outcome === "unclassified");
    for (const r of bad)
      process.stderr.write(
        `test-select-replay: unclassified ${r.row.run}: ${r.verdict.evidence}\n`,
      );
    process.stderr.write(
      `test-select-replay: rows=${rows.length} failing=${results.length} unclassified=${bad.length}\n`,
    );
    return check && bad.length > 0 ? 1 : 0;
  } finally {
    cur.cleanup();
  }
}

process.exitCode = main();
