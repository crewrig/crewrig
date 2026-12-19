// inventory.ts — capability -> job of the committed workflows, pull-request trigger and paths, p50 of the job
// (appendix A2). Imported by safety.ts; run directly it prints the inventory as JSON.
// Usage (repository root): node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON docs/test-selection/2466-plan/replay/inventory.ts
import fs from "node:fs";
import {
  readCapabilities,
  readReference,
} from "../../../../scripts/lib/ci-parity/reference-read.ts";
import { parseWorkflow } from "../../../../scripts/lib/ci-budget/graph.ts";
import { durations, R } from "./lib.ts";

export interface InvRow {
  id: string;
  group: string;
  file: string | undefined;
  job: string;
  p50: number | null;
  prTrigger: boolean;
  prPaths: string[];
  pushTrigger: boolean;
}
interface WfStep {
  uses?: string;
  with?: { mode?: string; id?: string };
}
interface WfJob {
  uses?: string;
  name?: string;
  steps?: WfStep[];
}
const jobsOf = (rel: string): Record<string, WfJob> =>
  parseWorkflow(fs.readFileSync(R(rel), "utf8"), rel).jobs as Record<string, WfJob>;
const runIds = (j: WfJob): string[] =>
  (j.steps ?? [])
    .filter((s) => (s.uses ?? "").includes("ci-job") && s.with?.mode !== "setup")
    .map((s) => s.with?.id ?? "");

export function buildInventory(): InvRow[] {
  const capJob: Record<string, string> = {};
  for (const [k, j] of Object.entries(jobsOf(".github/workflows/build.yml"))) {
    if (j.uses !== undefined) {
      for (const [ck, cj] of Object.entries(jobsOf(j.uses.slice(2)))) {
        const ids = runIds(cj);
        for (const id of ids.length > 0 ? ids : [ck]) capJob[id] ??= `${k} / ${cj.name ?? ck}`;
      }
    } else {
      const ids = runIds(j);
      for (const id of ids.length > 0 ? ids : [k]) capJob[id] ??= k;
    }
  }
  const ref = readReference(process.cwd());
  const dur = durations();
  return readCapabilities(ref.doc).map((c) => {
    const pr = c.triggers.find((t) => t.kind === "pull-request");
    const job = capJob[c.id] ?? "";
    return {
      id: c.id,
      group: c.group,
      file: ref.fileOf.get(c.id),
      job,
      p50: dur[job]?.p50_s ?? null,
      prTrigger: pr !== undefined,
      prPaths: pr?.paths ?? [],
      pushTrigger: c.triggers.some((t) => t.kind === "push"),
    };
  });
}

if (process.argv[1] === import.meta.filename)
  process.stdout.write(JSON.stringify(buildInventory(), null, 1) + "\n");
