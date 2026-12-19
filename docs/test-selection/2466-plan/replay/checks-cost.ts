// checks-cost.ts — the cost model of `governance / checks` (proposal.ts extraDurations): the median and the maximum of
// each member's step over the green merge_group runs fetched by `fetch.ts steps`, summed.
// Usage (repository root): node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/test-selection/2466-plan/replay/checks-cost.ts
import fs from "node:fs";
import path from "node:path";
import { CACHE } from "./lib.ts";

interface StepT {
  name: string;
  started_at: string | null;
  completed_at: string | null;
}
interface JobT {
  name: string;
  steps: StepT[];
}
// [job, step]: the setup of the full-history group, then each member; a classic job's single ci-job step stands for
// its member, setup included (an upper bound).
const PARTS: [string, string][] = [
  ["gate / repo-and-specs", "Set up job"],
  ["gate / repo-and-specs", "Run actions/checkout@v4"],
  ["gate / repo-and-specs", "Run ./.github/actions/ci-job"],
  ["gate / repo-and-specs", "repository-scan"],
  ["gate / repo-and-specs", "ci-budget"],
  ["gate / repo-and-specs", "lint-specs"],
  ["governance / governance-installs", "path-ownership"],
  ["gate / lint-markdown", "Run ./.github/actions/ci-job"],
  ["extensions / docs-index", "Run ./.github/actions/ci-job"],
  ["gate / taskfile-tree", "check-agents-size"],
  ["gate / taskfile-commands", "check-rules-size"],
  ["gate / docs-and-provisioning", "check-comment-size"],
];
const dir = path.join(CACHE, "steps");
const secs = new Map<string, number[]>();
for (const f of fs.readdirSync(dir)) {
  const jobs = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as unknown;
  if (!Array.isArray(jobs)) continue;
  for (const j of jobs as JobT[])
    for (const s of j.steps) {
      if (s.started_at === null || s.completed_at === null) continue;
      const k = `${j.name} :: ${s.name}`;
      const v = (Date.parse(s.completed_at) - Date.parse(s.started_at)) / 1000;
      secs.set(k, [...(secs.get(k) ?? []), v]);
    }
}
let p50 = 0;
let max = 0;
for (const [job, step] of PARTS) {
  const a = [...(secs.get(`${job} :: ${step}`) ?? [])].sort((x, y) => x - y);
  const m = a[Math.floor(a.length / 2)] ?? 0;
  const top = a.at(-1) ?? 0;
  p50 += m;
  max += top;
  console.log(`${job} :: ${step}\tn=${a.length}\tp50=${m}\tmax=${top}`);
}
const budget = (secs.get("gate / repo-and-specs :: ci-budget") ?? []).sort((x, y) => x - y);
const b50 = budget[Math.floor(budget.length / 2)] ?? 0;
const bMax = budget.at(-1) ?? 0;
console.log(`governance / checks with ci-budget (O8)\tp50_s=${p50}\tp90_s(sum of maxima)=${max}`);
console.log(
  `governance / checks without ci-budget (baseline)\tp50_s=${p50 - b50}\tp90_s=${max - bMax}`,
);
// gate / ci-budget as its own gate job: setup job, full checkout, ci-job setup and the ci-budget step of repo-and-specs.
const own = [
  "Set up job",
  "Run actions/checkout@v4",
  "Run ./.github/actions/ci-job",
  "ci-budget",
].map((st) => (secs.get(`gate / repo-and-specs :: ${st}`) ?? []).sort((x, y) => x - y));
const o50 = own.reduce((a, xs) => a + (xs[Math.floor(xs.length / 2)] ?? 0), 0);
const oMax = own.reduce((a, xs) => a + (xs.at(-1) ?? 0), 0);
console.log(`gate / ci-budget (baseline)\tp50_s=${o50}\tp90_s(sum of maxima)=${oMax}`);
