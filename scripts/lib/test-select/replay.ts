// replay.ts — the R11(b) replay of spec 0325: every failing heavy step of the sample is one row, and each ends in one of
// four outcomes. Pure: the rows and a port of the git reads go in; the bases and the verdicts come out. The git reads are
// in replay-git.ts, the tree decisions in replay-decide.ts, the table in replay-table.ts.
//
// The base (v3-F1, generalised to the PR's base branch): a pull_request row tests merge(head, base branch) at its
// creation time, so its base is the merge base of the head with the first-parent tip of the PR's own base branch at that
// time, never the squash commit's parent. For a PR into main that branch is main; a PR stacked on a release branch is
// diffed against that branch (main would give a diff of about 570 files, not the PR's ~90). The main tip is recorded for
// every PR row. A push row's base is the first parent of its head.
//
// The outcome: the first that holds, in this order, is the row's outcome: selected, fixed by declaration, not
// attributable, not reproducible. A committed manual outcome is evidence for a row the shadow does not select; on a row
// the shadow selects it is a note in the evidence, never a contradiction.

export const OUTCOMES = [
  "selected",
  "fixed by declaration",
  "not attributable",
  "not reproducible",
] as const;
export type Outcome = (typeof OUTCOMES)[number];
/** A row's classification; `unclassified` is the one the replay refuses (R11(b)). */
export type Verdict = { outcome: Outcome | "unclassified"; evidence: string };
/** The strict diagnostic: the shadow without the literal edges of a wildcard; `miss` when no stage selects. */
export interface StrictVerdict {
  outcome: Outcome | "miss";
  evidence: string;
}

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
  /** The committed manual outcome: `not-attributable`, `not-reproducible` or empty. */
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

/** The git reads the base needs, as a port so that a fixture can move a branch. */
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

/** The base of a row (v3-F1, see the header). Pure given the port. */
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

/** The verdict of a strict family: selected when any capability is, else fixed when any is, else a miss. */
export function familyStrict(
  caps: readonly { id: string; verdict: StrictVerdict }[],
): StrictVerdict {
  const named = (list: readonly { id: string; verdict: StrictVerdict }[]): string =>
    list.map((c) => `${c.id}: ${c.verdict.evidence}`).join("; ");
  for (const o of ["selected", "fixed by declaration"] as const) {
    const hit = caps.filter((c) => c.verdict.outcome === o);
    if (hit.length > 0) return { outcome: o, evidence: named(hit) };
  }
  return { outcome: "miss", evidence: "" };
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

/** The outcome a committed manual outcome names, or unclassified when the runs it names do not hold it. */
export function manualOutcome(row: ReplayRow, byRun: ReadonlyMap<string, ReplayRow>): Verdict {
  if (row.manual === "") return { outcome: "unclassified", evidence: "no manual outcome" };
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

/**
 * The verdict of a row after its committed manual outcome (R11(b)). The computed outcome holds first: a manual outcome
 * on a row the shadow decides is a note in its evidence. A row the shadow does not decide takes its manual outcome, and
 * a row with neither is unclassified.
 */
export function resolveManual(
  computed: Verdict,
  row: ReplayRow,
  byRun: ReadonlyMap<string, ReplayRow>,
): Verdict {
  if (computed.outcome !== "unclassified") {
    if (row.manual === "") return computed;
    const m = manualOutcome(row, byRun);
    const note =
      m.outcome === "unclassified"
        ? `a manual outcome (${row.manual}) that does not hold: ${m.evidence}`
        : `manual evidence, ${m.outcome}: ${m.evidence}`;
    return { outcome: computed.outcome, evidence: `${computed.evidence}; note: ${note}` };
  }
  if (row.manual === "")
    return { outcome: "unclassified", evidence: `no outcome: ${computed.evidence}` };
  return manualOutcome(row, byRun);
}

/** The strict verdict of one capability: an unclassified capability is a miss, with no evidence. */
export function strictOf(v: Verdict): StrictVerdict {
  return v.outcome === "unclassified"
    ? { outcome: "miss", evidence: "" }
    : { outcome: v.outcome, evidence: v.evidence };
}

/** The strict verdict of a row: a miss names its manual evidence when there is one. */
export function strictResolved(
  strict: StrictVerdict,
  row: ReplayRow,
  byRun: ReadonlyMap<string, ReplayRow>,
): StrictVerdict {
  if (strict.outcome !== "miss" || row.manual === "") return strict;
  const m = manualOutcome(row, byRun);
  return {
    outcome: "miss",
    evidence:
      m.outcome === "unclassified"
        ? `manual evidence does not hold: ${m.evidence}`
        : `manual evidence, ${m.outcome}: ${m.evidence}`,
  };
}

export const short = (sha: string): string => sha.slice(0, 9);
