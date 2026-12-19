// safety.ts — issue #2466 safety argument (appendix A5): every failed step of a pull_request run since 2026-11-13
// (data/failure-rows.json, rebuilt by `fetch.ts failures`), mapped to its capability and to the final diff of its merged
// pull request (its squash commit on origin/main, else the pull-request files cached by `fetch.ts failures`): would the proposal (stage PROPOSAL_STAGE) and the hand-set target
// still run it at pull-request time?
// Usage (repository root): PROPOSAL_STAGE=3 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//   docs/test-selection/2466-plan/replay/safety.ts [--json out.json]
import fs from "node:fs";
import path from "node:path";
import { planAll } from "../../../../scripts/lib/ci-paths-gate/plan.ts";
import {
  readCapabilities,
  readReference,
} from "../../../../scripts/lib/ci-parity/reference-read.ts";
import { classOf } from "./classes.ts";
import { buildInventory } from "./inventory.ts";
import { CACHE, DATA, filesOf, merges, opt } from "./lib.ts";
import { MOVE_TO_CHECKS, transformReference } from "./proposal.ts";
import * as t from "./target.ts";

interface FailRow {
  run: number;
  event: string;
  branch: string;
  job: string;
  steps: string[];
  at: string;
}
interface Outcome extends FailRow {
  pr?: string;
  cap: string;
  classes?: string[];
  outcome: string;
}

const jobOfCap = new Map(buildInventory().map((c) => [c.id, c.job]));
const s3Job = (cap: string): string =>
  cap === "ci-budget" && !MOVE_TO_CHECKS.has(cap)
    ? "gate / ci-budget"
    : MOVE_TO_CHECKS.has(cap)
      ? "governance / checks"
      : (jobOfCap.get(cap) ?? "").replace(/^gate \/ (?!paths-plan)/, "governance / ");
const refBefore = readReference(process.cwd());
const refAfter = transformReference(refBefore.text);
const ids = new Set(readCapabilities(refBefore.doc).map((c) => c.id));
const rows = JSON.parse(fs.readFileSync(path.join(DATA, "failure-rows.json"), "utf8")) as FailRow[];
const shaOf = new Map<string, string>();
for (const [sha, s] of merges(400)) {
  const m = /\(#(\d+)\)$/.exec(s);
  if (m?.[1] !== undefined) shaOf.set(m[1], sha);
}
const runPr = new Map(
  fs
    .readFileSync(path.join(DATA, "run-pr-all.txt"), "utf8")
    .trim()
    .split("\n")
    .map((l) => l.split(" ") as [string, string]),
);
const capOf = (job: string, steps: string[]): string[] => {
  const tail = job.split(" / ").pop() ?? job;
  const fromSteps = steps.filter((s) => ids.has(s));
  if (fromSteps.length > 0) return fromSteps;
  if (ids.has(tail)) return [tail];
  if (tail === "golden-regen") return ["golden-regen-setup"];
  return [`?${tail}`];
};
const decide = async (ref: string, files: string[], cap: string): Promise<boolean> =>
  (await planAll(ref, "pull_request", "", () => Promise.resolve(files.join("\n")))).decisions[
    cap
  ] ?? false;

const out: Outcome[] = [];
for (const r of rows.filter((x) => x.event === "pull_request")) {
  const pr = runPr.get(String(r.run));
  const sha = pr === undefined ? undefined : shaOf.get(pr);
  const cached = pr === undefined ? "" : path.join(CACHE, "prfiles", `${pr}.txt`);
  const prFiles =
    sha !== undefined
      ? filesOf(sha)
      : cached !== "" && fs.existsSync(cached)
        ? fs.readFileSync(cached, "utf8").trim().split("\n").filter(Boolean)
        : [];
  for (const cap of capOf(r.job, r.steps)) {
    if (prFiles.length === 0) {
      out.push({ ...r, pr, cap, outcome: "PR files unavailable" });
      continue;
    }
    const files = prFiles;
    const classes = [...new Set(files.map(classOf))].sort();
    if (cap.startsWith("?")) {
      out.push({ ...r, pr, cap, classes, outcome: "unknown capability" });
      continue;
    }
    const after = await decide(refAfter, files, cap);
    const fixedFiles = files.filter(
      (f) => t.FIXED[classOf(f)] !== undefined && !t.CLOSURE_OVERRIDE.test(f),
    );
    const closure = files.filter((f) => !fixedFiles.includes(f));
    const fixedJobs = new Set([...t.BASE, ...fixedFiles.flatMap((f) => t.FIXED[classOf(f)] ?? [])]);
    const tgt =
      fixedJobs.has(s3Job(cap)) || (closure.length > 0 && (await decide(refAfter, closure, cap)));
    out.push({
      ...r,
      pr,
      cap,
      classes,
      outcome: after ? (tgt ? "kept" : "kept at S3, dropped by target") : "moved to queue",
    });
  }
}
const j = opt("--json", "");
if (j !== "") fs.writeFileSync(j, JSON.stringify(out, null, 1));
const count: Record<string, number> = {};
for (const o of out) count[o.outcome] = (count[o.outcome] ?? 0) + 1;
console.log(JSON.stringify(count));
for (const o of out.filter((x) => x.outcome !== "kept"))
  console.log(
    [o.outcome, o.run, "PR#" + (o.pr ?? "?"), o.job, o.cap, (o.classes ?? []).join(",")].join("\t"),
  );
const byCap: Record<string, number> = {};
for (const o of out.filter((x) => x.outcome === "kept")) byCap[o.cap] = (byCap[o.cap] ?? 0) + 1;
console.log("kept by capability:", JSON.stringify(byCap));
