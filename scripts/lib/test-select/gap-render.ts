// gap-render.ts — the text of the glob gap proof and of the glob gap ledger (#2431). Pure: a plan and the overrides
// go in, the text comes out. gap-run.ts writes the text, or compares it with the committed copy for --check. Both texts
// are records: they name the closure, the declarations and the decisions, never a count of tracked files outside the
// paths, so an unrelated tracked file changes neither (gap-record.ts keeps the decisions while their fingerprint holds).
// The proof lists every path the capabilities gain with its class and provenance (class B included), and the dropped
// wildcard values. The ledger section of docs/test-selection.md summarises the same figures for a reader.

import { A_MAX_LINES, B_FRACTION, OVER_DECLARED, type CapPlan, type GapPlan } from "./gap-globs.ts";
import { R17_COMPANIONS, SHARD_GROUPS } from "./gap-units.ts";
import type { Override } from "./gap-classes.ts";
import type { ScanAccount } from "./gap-scans.ts";
import {
  WHOLE_TREE_HEAD,
  WHOLE_TREE_PROSE,
  wholeTreeRows,
  type WholeTreeRead,
} from "./gap-whole.ts";

/** The figures of a plan, as the proof header and the ledger print them. */
export interface Totals {
  gapFiles: number;
  gapCaps: number;
  aCaps: number;
  aLines: number;
  rCaps: number;
  rLines: number;
  wCaps: number;
  wLines: number;
  hCaps: number;
  hLines: number;
  tCaps: number;
  tLines: number;
  sCaps: number;
  sLines: number;
  cCaps: number;
  cLines: number;
  bCaps: number;
  bLines: number;
  dropped: number;
  droppedValues: number;
}

/** The figures of a plan: the paths each class adds, counted per capability (a shard group counts each member). */
export function totalsOf(plan: GapPlan): Totals {
  const caps = plan.caps;
  const added = (
    cls: "A" | "B" | "R" | "W" | "H" | "S" | "T" | "C",
  ): { caps: number; lines: number } => {
    const lines = caps.reduce((s, c) => s + c.added.filter((a) => a.cls === cls).length, 0);
    return { caps: caps.filter((c) => c.added.some((a) => a.cls === cls)).length, lines };
  };
  const a = added("A");
  const r = added("R");
  const w = added("W");
  const h = added("H");
  const t = added("T");
  const s = added("S");
  const comp = added("C");
  const b = added("B");
  return {
    gapFiles: caps.reduce((s, x) => s + x.gaps, 0),
    gapCaps: caps.filter((x) => x.gaps > 0).length,
    aCaps: a.caps,
    aLines: a.lines,
    rCaps: r.caps,
    rLines: r.lines,
    wCaps: w.caps,
    wLines: w.lines,
    hCaps: h.caps,
    hLines: h.lines,
    tCaps: t.caps,
    tLines: t.lines,
    sCaps: s.caps,
    sLines: s.lines,
    cCaps: comp.caps,
    cLines: comp.lines,
    bCaps: caps.filter((x) => x.cls === "B").length,
    bLines: b.lines,
    dropped: plan.dropped.reduce((n, d) => n + d.count, 0),
    droppedValues: new Set(plan.dropped.map((d) => d.value)).size,
  };
}

/**
 * The globs a proof records, by capability: the added lines of each `## <id>` section, up to the dropped wildcard values.
 * The inverse of the added lines renderProof writes.
 */
export function recordedGlobs(proof: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let id: string | undefined;
  for (const line of proof.split("\n")) {
    if (line.startsWith("## Dropped")) break;
    const head = /^## (\S+)$/.exec(line);
    if (head !== null) {
      id = head[1];
      continue;
    }
    const add = /^[ABRWHSTC] (.+?) \| /.exec(line);
    if (add !== null && id !== undefined) out.set(id, [...(out.get(id) ?? []), add[1] as string]);
  }
  return out;
}

/** The proof file: a section per capability with `paths:`, its class B globs included, and the dropped wildcard values. */
export function renderProof(plan: GapPlan): string {
  const t = totalsOf(plan);
  const out: string[] = [
    "# Glob gap proof (#2431), written by scripts/test-select-replay.ts --gap-globs --write; --check fails when it is stale.",
    "# One section per capability with `paths:`. `closure` is the fingerprint of its gap inputs (its closure, its declared reads,",
    "# its wildcard literals, its entries and its paths without the recorded globs; gap-digest.ts). While it holds, the lines",
    "# below stand, so a tracked file that the closure does not reach changes nothing here. A line is `class glob | provenance`:",
    "# A code edge (the entry and the shortest import chain to a gap file of the glob); R declared read (the audit row of the",
    "# capability in docs/test-selection.md); W pattern read (the source file and the number of literals); H an input the check",
    "# reads (its own paths); S a pattern scan (a scans directive of a closure file, or a hand patternScans entry of gap-declarations.json, R15); T an own test of the gap listing,",
    "# wired by the PR (gap-decls.ts OWN_TEST_WIRING); C R17 companion",
    `# of the root Taskfile. Class B (a unit above ${A_MAX_LINES} lossless lines): a directory cover of its gap files at ${B_FRACTION * 100}%, added like the others. A shard group takes`,
    "# the union of its members' paths, each member carrying the same lines. The record holds no line number and no count of tracked files.",
    `# Added: A ${t.aLines} lines over ${t.aCaps} capabilities; B ${t.bLines} lines over ${t.bCaps} capabilities; R ${t.rLines} lines over ${t.rCaps} capabilities; W ${t.wLines} lines over ${t.wCaps} capabilities; H ${t.hLines} lines over ${t.hCaps} capabilities; S ${t.sLines} lines over ${t.sCaps} capabilities; T ${t.tLines} lines over ${t.tCaps} capabilities; C ${t.cLines} lines over ${t.cCaps} capabilities.`,
    "",
  ];
  for (const c of plan.caps) {
    out.push(
      `## ${c.id}`,
      `closure ${c.digest}; paths ${c.paths} -> ${c.paths + c.added.length}; class ${c.cls}`,
    );
    for (const a of c.added) out.push(`${a.cls} ${a.glob} | ${a.provenance}`);
    out.push("");
  }
  out.push("## Dropped wildcard values (no edge, no glob)", "");
  for (const d of plan.dropped)
    out.push(`${d.source} | ${d.value} | ${d.reason} | sites ${d.count}`);
  out.push("");
  return out.join("\n");
}

/** Reason to (sites, distinct values), for the ledger's table of dropped values. */
function droppedByReason(plan: GapPlan): [string, number, number][] {
  const m = new Map<string, { sites: number; values: Set<string> }>();
  for (const d of plan.dropped) {
    const e = m.get(d.reason) ?? { sites: 0, values: new Set<string>() };
    e.sites += d.count;
    e.values.add(d.value);
    m.set(d.reason, e);
  }
  return [...m.entries()]
    .sort((a, b) => b[1].sites - a[1].sites || (a[0] < b[0] ? -1 : 1))
    .map(([reason, e]) => [reason, e.sites, e.values.size]);
}

/** A markdown table of `head` and `rows`; an empty `rows` is the word None. */
function mdTable(head: readonly string[], rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return "None.";
  const line = (cells: readonly string[]): string => `| ${cells.join(" | ")} |`;
  return [line(head), line(head.map(() => "---")), ...rows.map(line)].join("\n");
}

/** The Pattern scans section of the ledger: the declared scans, the exemptions and the waivers (spec 0325 R15). */
function renderPatternScans(scans: ScanAccount): string {
  const code = (s: string): string => `\`${s}\``;
  const declared = mdTable(
    ["Declaring file", "Globs", "Capabilities whose closure holds it"],
    scans.declared.map((d) => [
      code(d.file),
      d.globs.map(code).join(", "),
      d.capabilities.map(code).join(", "),
    ]),
  );
  const exempt = mdTable(
    ["Key (file or glob)", "Kind", "Reason", "Capabilities"],
    scans.exemptions.map((e) => [
      code(e.key),
      e.kind,
      e.reason,
      e.capabilities.map(code).join(", "),
    ]),
  );
  const waived = mdTable(
    ["Capability", "Glob", "Budget class", "Reason"],
    scans.waivers.map((w) => [code(w.capability), code(w.glob), code(w.class), w.reason]),
  );
  return [
    "### Pattern scans",
    "",
    "A suite that builds its own file list (`git ls-files`, `git ls-tree`) is skipped at pull-request time when the paths of its capability miss the files it scans (spec 0325 R15, #2453). A file a capability runs itself (a suite or a script entry point) declares what it scans with `// test-select: scans <glob>`: each glob becomes a class S path of every capability whose closure holds the file, by file coverage. A shared library that scans a tree is a hand `patternScans` entry of gap-declarations.json instead, for the capabilities whose suites call the scan, with the suite and the source line. A file that no glob expresses is an exemption, with its kind and its reason. A glob whose cover would push a budget class over its maximum is a waiver, an owner decision; it stays an open gap until the class has headroom, and `task ci:ci-budget` then reports it stale.",
    "",
    "A `whole-tree-assert` suite is decided by the merge queue only: `merge_group` selects everything (ADR-0030), so a pull request that breaks its assertion is not seen before the queue.",
    "",
    "Declared scans:",
    "",
    declared,
    "",
    "Exemptions (`patternScanExemptions`):",
    "",
    exempt,
    "",
    "Open gaps, waived covers (`scanCoverWaivers`):",
    "",
    waived,
    "",
  ].join("\n");
}

/**
 * The ledger section of docs/test-selection.md, from its heading to the line before the next `## ` section. `used` holds
 * the `source -> target` keys the rule downgraded; `scans` is the pattern-scan account of the closures.
 */
export function renderLedger(
  plan: GapPlan,
  overrides: readonly Override[],
  used: ReadonlySet<string>,
  scans: ScanAccount,
  whole: readonly WholeTreeRead[] = [],
): string {
  const classB = plan.caps.filter((c) => c.cls === "B");
  const reasons = droppedByReason(plan)
    .map(([reason]) => `- ${reason}`)
    .join("\n");
  const pairs = overrides
    .map(
      (o) =>
        `| \`${o.source}\` | \`${o.target}\` | ${used.has(`${o.source} -> ${o.target}`) ? "yes" : "no"} |`,
    )
    .join("\n");
  const over = Object.entries(OVER_DECLARED)
    .map(([id, globs]) => `- \`${id}\`: ${globs.map((g) => `\`${g}\``).join(", ")}`)
    .join("\n");
  const code = (s: string): string => `\`${s}\``;
  const shards = SHARD_GROUPS.map((g) => g.map(code).join(", ")).join("; ");
  const companions = R17_COMPANIONS.map(code).join(", ");
  return (
    [
      "## Glob gap ledger",
      "",
      "Generated by `scripts/test-select-replay.ts --gap-globs --write` (#2431) from the closures of the capabilities, the edge rule of [`scripts/lib/test-select/gap-classes.ts`](../scripts/lib/test-select/gap-classes.ts), the override list [`docs/test-selection/edge-overrides.txt`](test-selection/edge-overrides.txt) and `ci/capabilities/`. Each added path with its class and provenance is in [`docs/test-selection/glob-gap-proof.txt`](test-selection/glob-gap-proof.txt). `--check` fails when this section or the proof is stale.",
      "",
      "The proof is a record: each capability section holds the fingerprint of its gap inputs. `--check` recomputes the fingerprints, and while one holds its recorded paths stand, so a tracked file that no closure reaches changes neither file. A closure, declaration or path change re-plans that capability only.",
      "",
      `The edge rule: a static, dynamic or \`require\` import, a \`test-select: loads\` declaration and a shell or Python path token expand. A string literal that names a source file expands only when its target is a runnable entry and a call (\`spawn\`, \`exec\`, \`fork\`, \`process.execPath\`, \`runNode…\`, \`nodeRun…\`) sits in the window from 4 lines before to 3 lines after the literal; any other literal names its target, which is in the closure without its own edges followed. A literal whose value holds \`*\` is no edge. A pair of the override list is named even inside the window.`,
      "",
      "### Classes of added paths",
      "",
      "| Class | Provenance |",
      "| --- | --- |",
      `| A, code edge, lossless (a capability with at most ${A_MAX_LINES} lines) | entry and shortest import chain to a gap file |`,
      `| B, directory cover of the gap files (a unit above ${A_MAX_LINES} lines, at ${B_FRACTION * 100}%) | the code edge of the glob's gap file, and the cover |`,
      "| R, declared read (`select.reads`, file coverage) | audit row of the capability in [docs/test-selection.md](#per-capability-audit) |",
      "| W, pattern read (rooted wildcard literal of a closure file) | source file and the number of its literals (no line number) |",
      "| H, input of a check (its own `paths:`) | the check reads it (the provenance names the check) |",
      "| S, pattern scan (a `scans` directive of a closure file, or a hand `patternScans` entry) | the suite scans tracked files by pattern; the provenance names the suite or the declaring file (spec 0325 R15) |",
      "| T, own test of the gap listing (`OWN_TEST_WIRING`) | the PR wires the test into the job |",
      "| C, R17 companion of the root Taskfile | R17 (spec 0278): a capability that lists the root Taskfile lists its companions |",
      "",
      `Shard groups are one unit, as \`scripts/tests/ci-launcher-shards.test.ts\` requires: ${shards}. Each member gets the union of the members' paths, so the members keep the same triggers, paths and requires. The class of a group is B when one member is, or when the union is above ${A_MAX_LINES} lines.`,
      "",
      `R17 companions: a capability whose \`paths:\` list the root Taskfile also lists ${companions} (class C, spec 0278 R17).`,
      "",
      `### Class B, directory cover`,
      "",
      `A unit whose lossless collapse has more than ${A_MAX_LINES} lines takes a directory cover of its gap files instead: a directory glob where at least ${B_FRACTION * 100}% of its tracked files are covered, the gap files themselves elsewhere. The proof lists each glob with its class B provenance. A shard group is one unit, so its members share the same globs.`,
      "",
      `The class B capabilities: ${classB.length === 0 ? "none" : classB.map((c) => code(c.id)).join(", ")}. Their paths before and after are in the \`## <id>\` sections of the proof.`,
      "",
      "### Wildcard values dropped",
      "",
      "In the closures of the capabilities with `paths:`, a value rooted at a repository directory is a pattern read (class W); the others are dropped, each with its source file, its reason and its sites in the proof. The reasons:",
      "",
      reasons,
      "",
      "### Over-declared reads left out",
      "",
      "Class R leaves out these reads, which the audit marks over-declared (see [Over-declared reads](#over-declared-reads)):",
      "",
      over,
      "",
      renderPatternScans(scans),
      "### Whole-tree reads",
      "",
      WHOLE_TREE_PROSE,
      "",
      mdTable(WHOLE_TREE_HEAD, wholeTreeRows(whole)),
      "",
      "### Override list",
      "",
      `The pairs in [docs/test-selection/edge-overrides.txt](test-selection/edge-overrides.txt), each with its reason in that file. A pair that no window meets is an error of \`--gap-globs\`.`,
      "",
      "| Source | Target | Met by a window |",
      "| --- | --- | --- |",
      pairs,
    ].join("\n") + "\n\n"
  );
}
