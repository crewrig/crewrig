// replay.ts — the R11(b) replay of spec 0325: every failing heavy step of the sample is one row, and each ends in
// one of four outcomes. Pure: the rows, a port of the git reads and the verdicts go in; the base, the combined
// verdicts and the table come out. The git reads are in replay-git.ts, the tree decisions in replay-decide.ts.
//
// The base (v3-F1, extended): a pull_request row tests merge(head, base branch) at its creation time, so its base is
// the merge base of the head with the first-parent tip of the PR's base branch at that time, never the squash
// commit's parent. The base branch is main for most rows; a PR stacked on a release branch (release/1822-distribution)
// is diffed against that branch, so its base is taken there (main would give a diff of ~570 files, not the PR's ~90).
// A push row's base is the first parent of its head.

export const OUTCOMES = [
  "selected",
  "fixed by declaration",
  "not attributable",
  "not reproducible",
] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** A row's classification; `unclassified` is the one the replay refuses (R11(b)). */
export type Verdict = { outcome: Outcome | "unclassified"; evidence: string };

export interface ReplayRow {
  run: string;
  /** `fail`: a failing heavy step of the sample. `pass`: a later run on a tree that holds the diff. `repro`: a run on the base. */
  role: "fail" | "pass" | "repro";
  /** The capability family of the failing step (`golden-regen` is the three golden-regen-* capabilities). */
  family: string;
  event: "push" | "pull_request";
  branch: string;
  head: string;
  /** The run's creation time, ISO 8601 UTC. */
  createdAt: string;
  /** The pull request number; undefined for a push. */
  pr: number | undefined;
  /** The PR's base branch (`main`, `release/1822-distribution`); `-` for a push. */
  baseRef: string;
  failingJobs: string;
  /** The committed manual outcome of a row no decision classifies: `not-attributable`, `not-reproducible` or empty. */
  manual: "" | "not-attributable" | "not-reproducible";
  /** `fail=<run>;pass=<run>` for not-reproducible, `repro=<run>` for not-attributable. */
  manualRuns: string;
  note: string;
}

const COLUMNS = [
  "run",
  "role",
  "family",
  "event",
  "branch",
  "head",
  "created_at",
  "pr",
  "base_ref",
  "failing_jobs",
  "manual",
  "manual_runs",
  "note",
] as const;
const SHA = /^[0-9a-f]{40}$/;

/** The rows of the committed input table (a header line, then one tab-separated row per run). */
export function parseRows(text: string): ReplayRow[] {
  const lines = text.split("\n").filter((l) => l !== "" && !l.startsWith("#"));
  const header = lines[0];
  if (header === undefined || header !== COLUMNS.join("\t")) {
    throw new Error(`replay rows: the header must be ${COLUMNS.join(" ")}`);
  }
  return lines.slice(1).map((line, i) => {
    const where = `replay rows line ${i + 2}`;
    const c = line.split("\t");
    if (c.length !== COLUMNS.length)
      throw new Error(`${where}: ${c.length} columns, expected ${COLUMNS.length}`);
    const [
      run,
      role,
      family,
      event,
      branch,
      head,
      createdAt,
      pr,
      baseRef,
      failingJobs,
      manual,
      manualRuns,
      note,
    ] = c as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (!/^\d+$/.test(run)) throw new Error(`${where}: run id ${run}`);
    if (role !== "fail" && role !== "pass" && role !== "repro")
      throw new Error(`${where}: role ${role}`);
    if (event !== "push" && event !== "pull_request") throw new Error(`${where}: event ${event}`);
    if (!SHA.test(head)) throw new Error(`${where}: head ${head} is not a full sha`);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(createdAt))
      throw new Error(`${where}: created_at ${createdAt}`);
    if (event === "pull_request" && !/^\d+$/.test(pr))
      throw new Error(`${where}: a pull_request row needs its PR number`);
    if (event === "push" && pr !== "-") throw new Error(`${where}: a push row has no PR (use -)`);
    if (event === "pull_request" && baseRef === "-")
      throw new Error(`${where}: a pull_request row needs its base branch`);
    if (event === "push" && baseRef !== "-")
      throw new Error(`${where}: a push row has no base branch (use -)`);
    if (manual !== "" && manual !== "not-attributable" && manual !== "not-reproducible") {
      throw new Error(`${where}: manual ${manual}`);
    }
    return {
      run,
      role,
      family,
      event,
      branch,
      head,
      createdAt,
      pr: event === "pull_request" ? Number(pr) : undefined,
      baseRef,
      failingJobs,
      manual,
      manualRuns,
      note,
    };
  });
}

/** The git reads the base needs, as a port so that a fixture can move main. */
export interface BaseGit {
  /** The first parent of a commit. */
  firstParent(head: string): string;
  /** The first-parent tip of a branch (short name, e.g. `main`) at a time (ISO 8601). */
  tipAt(branch: string, createdAt: string): string;
  /** The merge base of two commits. */
  mergeBase(a: string, b: string): string;
}

export interface Base {
  base: string;
  /** For a pull_request row: the PR's base branch and its tip at the run's creation time. */
  baseRef?: string;
  baseTip?: string;
  /** For a pull_request row: the main tip at the run's creation time (recorded for every PR row). */
  mainTip?: string;
}

/** The base of a row (v3-F1, see the header). Pure given the port: a fixture moves a branch between two runs. */
export function baseOf(
  row: Pick<ReplayRow, "event" | "head" | "createdAt" | "baseRef">,
  git: BaseGit,
): Base {
  if (row.event === "push") return { base: git.firstParent(row.head) };
  const baseTip = git.tipAt(row.baseRef, row.createdAt);
  const mainTip = git.tipAt("main", row.createdAt);
  return { base: git.mergeBase(row.head, baseTip), baseRef: row.baseRef, baseTip, mainTip };
}

/** The verdict of a capability family: selected when any capability is, else fixed when any is, else unclassified. */
export function familyVerdict(caps: readonly { id: string; verdict: Verdict }[]): Verdict {
  const named = (list: readonly { id: string; verdict: Verdict }[]): string =>
    list.map((c) => `${c.id}: ${c.verdict.evidence}`).join("; ");
  const selected = caps.filter((c) => c.verdict.outcome === "selected");
  if (selected.length > 0) return { outcome: "selected", evidence: named(selected) };
  const fixed = caps.filter((c) => c.verdict.outcome === "fixed by declaration");
  if (fixed.length > 0) return { outcome: "fixed by declaration", evidence: named(fixed) };
  return { outcome: "unclassified", evidence: named(caps) };
}

/** The runs a manual row names: `fail=<run>;pass=<run>` or `repro=<run>`. */
export function manualRunsOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of text.split(";")) {
    const [k, v] = part.split("=");
    if (k !== undefined && v !== undefined && v !== "") out.set(k.trim(), v.trim());
  }
  return out;
}

/**
 * The verdict of a row after its committed manual outcome (R11(b)). A computed outcome stands alone: a manual outcome
 * on a row the decision classifies contradicts it. A row with neither is unclassified.
 */
export function resolveManual(
  computed: Verdict,
  row: ReplayRow,
  byRun: ReadonlyMap<string, ReplayRow>,
): Verdict {
  if (computed.outcome !== "unclassified") {
    if (row.manual !== "") {
      return {
        outcome: "unclassified",
        evidence: `a manual outcome (${row.manual}) contradicts the computed one (${computed.outcome}: ${computed.evidence}); remove the manual outcome or the computed one is wrong`,
      };
    }
    return computed;
  }
  if (row.manual === "")
    return { outcome: "unclassified", evidence: `no outcome: ${computed.evidence}` };
  const runs = manualRunsOf(row.manualRuns);
  if (row.manual === "not-attributable") {
    const repro = runs.get("repro");
    if (repro === undefined || byRun.get(repro)?.role !== "repro") {
      return {
        outcome: "unclassified",
        evidence: "not attributable names no reproduction run on the base",
      };
    }
    return {
      outcome: "not attributable",
      evidence: `fails on the base without the diff, reproduced by run ${repro}; ${row.note}`,
    };
  }
  const pass = runs.get("pass");
  if (runs.get("fail") !== row.run || pass === undefined || byRun.get(pass)?.role !== "pass") {
    return {
      outcome: "unclassified",
      evidence: "not reproducible names no failing and passing run pair",
    };
  }
  const passRow = byRun.get(pass) as ReplayRow;
  return {
    outcome: "not reproducible",
    evidence: `failed ${row.run}, passed ${pass} on ${short(passRow.head)} (${passRow.event}); ${row.note}`,
  };
}

export const short = (sha: string): string => sha.slice(0, 9);

/** One failing row of the table, after its base and its verdict. */
export interface RowResult {
  row: ReplayRow;
  base: Base;
  capability: string;
  verdict: Verdict;
}

const cell = (s: string): string => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();

/** The Markdown table of the failing rows (run, event, head, base, main tip, capability, outcome, evidence). */
export function renderTable(results: readonly RowResult[]): string {
  const head =
    "| Run | Event | Head | Base | Main tip | Capability | Outcome | Reason and evidence |";
  const rule = "| --- | --- | --- | --- | --- | --- | --- | --- |";
  const body = results.map((r) => {
    const event =
      r.row.pr === undefined ? "push" : `pull_request #${r.row.pr} into ${r.row.baseRef}`;
    const main = r.base.mainTip === undefined ? "-" : short(r.base.mainTip);
    return `| ${r.row.run} | ${event} | ${short(r.row.head)} | ${short(r.base.base)} | ${main} | ${cell(r.capability)} | ${r.verdict.outcome} | ${cell(r.verdict.evidence)} |`;
  });
  return [head, rule, ...body].join("\n");
}

/** The count of each outcome, the unclassified rows last. */
export function countOutcomes(results: readonly RowResult[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of [...OUTCOMES, "unclassified"]) out.set(o, 0);
  for (const r of results) out.set(r.verdict.outcome, (out.get(r.verdict.outcome) ?? 0) + 1);
  return out;
}
