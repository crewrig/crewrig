// replay.ts — issue #2466: replays today's job selection (before), the proposal (after, stage PROPOSAL_STAGE) and the
// hand-set target over the first-parent squash merges of origin/main, per tier (draft, ready), with the p50
// runner-minutes of ci/ci-durations.json.
// Reuses: scripts/lib/ci-paths-gate/plan.ts planAll (the paths-plan decision, glob engine included, the diff injected),
//         scripts/lib/ci-budget/graph.ts loadGraph/project (the committed needs graph and the gha-if.ts evaluator),
//         scripts/ci-pr-scope.ts classify (spec-only).
// Usage (repository root, origin/main fetched):
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/test-selection/2466-plan/replay/replay.ts
//        [--variant before|after|target] [--n 200] [--files a,b,c] [--json out.json]
import fs from "node:fs";
import { planAll, type Plan } from "../../../../scripts/lib/ci-paths-gate/plan.ts";
import { readReference } from "../../../../scripts/lib/ci-parity/reference-read.ts";
import { loadGraph, project } from "../../../../scripts/lib/ci-budget/graph.ts";
import { DRAFT_CONTEXT, READY_CONTEXT } from "../../../../scripts/lib/ci-budget/tiers.ts";
import { classify } from "../../../../scripts/ci-pr-scope.ts";
import { classOf } from "./classes.ts";
import { durations, filesOf, merges, opt, R, readText, type Duration } from "./lib.ts";
import * as proposal from "./proposal.ts";
import * as target from "./target.ts";

export interface TierResult {
  jobs: number;
  min: number;
  running: string[];
  missing: string[];
}
export interface Row {
  pr: string;
  subject: string;
  files: number;
  classes: string[];
  tier: string;
  jobs: number;
  min: number;
  running: string[];
}
const TIERS = ["draft", "ready"] as const;

export function makeEvaluator(variant: string) {
  let refText = readReference(process.cwd()).text;
  let readWf = (rel: string): string | null => readText(R(rel));
  let extra: Record<string, Duration> = {};
  let folded: string[] = [];
  if (variant === "after" || variant === "target") {
    refText = proposal.transformReference(refText);
    const base = readWf;
    readWf = (rel) => {
      const t = base(rel);
      return t === null ? null : proposal.transformWorkflow(rel, t);
    };
    extra = proposal.extraDurations;
    folded = proposal.foldedJobs;
  }
  const dur: Record<string, Duration> = { ...durations(), ...extra };
  const graph = loadGraph(readWf);
  const p50min = (j: string): number => (dur[j]?.p50_s ?? 0) / 60;

  async function evalRaw(
    files: string[],
  ): Promise<{ plan: Plan; out: Record<string, TierResult> }> {
    const plan = await planAll(refText, "pull_request", "", () =>
      Promise.resolve(files.join("\n") + "\n"),
    );
    const specOnly = classify("pull_request", files);
    const out: Record<string, TierResult> = {};
    for (const [tier, base] of [
      ["draft", DRAFT_CONTEXT],
      ["ready", READY_CONTEXT],
    ] as const) {
      const ctx = structuredClone(base);
      const needs = (ctx.needs ??= {});
      needs["pr-scope"] = {
        ...needs["pr-scope"],
        outputs: { ...needs["pr-scope"]?.outputs, "spec-only": specOnly },
      };
      ctx.inputs = { ...ctx.inputs, selected: plan.selected };
      const pj = project(graph, ctx, dur);
      const running = pj.running.filter((r) => !folded.includes(r));
      const min =
        pj.runnerMinutes -
        folded.filter((f) => pj.running.includes(f)).reduce((a, f) => a + p50min(f), 0);
      out[tier] = { jobs: running.length, min, running, missing: [...pj.missing] };
    }
    return { plan, out };
  }

  return async function evalFiles(
    all: string[],
  ): Promise<{ selected: string; out: Record<string, TierResult> }> {
    if (variant !== "target") {
      const r = await evalRaw(all);
      return { selected: r.plan.selected, out: r.out };
    }
    const fixed = new Set<string>(target.BASE);
    const closure: string[] = [];
    for (const f of all) {
      const k = classOf(f);
      const set = target.FIXED[k];
      if (set !== undefined && !target.CLOSURE_OVERRIDE.test(f)) set.forEach((j) => fixed.add(j));
      else closure.push(f);
    }
    const r = closure.length > 0 ? await evalRaw(closure) : null;
    const out: Record<string, TierResult> = {};
    for (const t of TIERS) {
      const running = [...new Set([...(r?.out[t]?.running ?? []), ...fixed])];
      out[t] = {
        jobs: running.length,
        min: running.reduce((a, j) => a + p50min(j), 0),
        running,
        missing: [],
      };
    }
    return { selected: r?.plan.selected ?? "", out };
  };
}

async function main(): Promise<void> {
  const variant = opt("--variant", "before");
  const evalFiles = makeEvaluator(variant);
  const filesArg = opt("--files", "");
  if (filesArg !== "") {
    const { selected, out } = await evalFiles(filesArg.split(","));
    for (const t of TIERS) {
      const o = out[t];
      console.log(
        `${t}: ${o.jobs} jobs, ${o.min.toFixed(1)} runner-min${o.missing.length ? " missing:" + o.missing.join(",") : ""}`,
      );
      console.log("  " + o.running.join("\n  "));
    }
    console.log("selected:", selected);
    return;
  }
  const rows: Row[] = [];
  for (const [sha, subject] of merges(Number(opt("--n", "200")))) {
    const files = filesOf(sha);
    if (files.length === 0) continue;
    const classes = [...new Set(files.map(classOf))].sort();
    const pr = /\(#(\d+)\)$/.exec(subject)?.[1] ?? sha.slice(0, 9);
    const { out } = await evalFiles(files);
    for (const tier of TIERS)
      rows.push({ pr, subject, files: files.length, classes, tier, ...out[tier] });
  }
  const jsonOut = opt("--json", "");
  if (jsonOut !== "") fs.writeFileSync(jsonOut, JSON.stringify(rows));
  summarise(variant, rows);
}

const PREC = [
  "lockfile",
  "workflow-ci",
  "ci-capabilities",
  "script",
  "test",
  "extension",
  "taskfile",
  "config",
  "template",
  "skill-agent",
  "built-output",
  "rules",
  "docs-data",
  "adr",
  "docs-prose",
  "spec",
  "other",
];
const DOCS_LIKE = new Set(["docs-prose", "adr", "spec", "docs-data"]);

function summarise(variant: string, rows: Row[]): void {
  const groupOf = (r: Row): string => PREC.find((c) => r.classes.includes(c)) ?? "other";
  const extraGroups = (r: Row): string[] =>
    [
      r.classes.every((c) => DOCS_LIKE.has(c)) ? "DOCS-ONLY (prose/adr/spec/docs-data)" : "",
      r.classes.length === 1 ? "pure:" + r.classes[0] : "",
    ].filter(Boolean);
  type Agg = { n: number; jobs: number; min: number; max: number };
  const agg: Record<string, Record<string, Agg>> = {};
  for (const r of rows)
    for (const g of [groupOf(r), "ALL", ...extraGroups(r)]) {
      const a = ((agg[g] ??= {})[r.tier] ??= { n: 0, jobs: 0, min: 0, max: 0 });
      a.n++;
      a.jobs += r.jobs;
      a.min += r.min;
      a.max = Math.max(a.max, r.jobs);
    }
  console.log(`variant=${variant} prs=${rows.length / 2}`);
  console.log(
    "group (dominant class)\tn\tdraft jobs mean\tdraft max\tdraft min mean\tready jobs mean\tready max\tready min mean\tdraft min total\tready min total",
  );
  for (const [g, t] of Object.entries(agg).sort(
    (a, b) => (b[1].draft?.n ?? 0) - (a[1].draft?.n ?? 0),
  )) {
    const d = t.draft;
    const r = t.ready;
    if (d === undefined || r === undefined) continue;
    console.log(
      [
        g,
        d.n,
        (d.jobs / d.n).toFixed(1),
        d.max,
        (d.min / d.n).toFixed(1),
        (r.jobs / r.n).toFixed(1),
        r.max,
        (r.min / r.n).toFixed(1),
        d.min.toFixed(0),
        r.min.toFixed(0),
      ].join("\t"),
    );
  }
}

if (process.argv[1] === import.meta.filename) await main();
