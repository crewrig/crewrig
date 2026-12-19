// critpath.ts — the critical path (p90 model of spec 0147 R43) and the runner-minutes of a run with every Linux group
// selected, today and at stage PROPOSAL_STAGE, per tier. The queue tier of the proposal is outside the evaluator: its
// stage predicates AND an inputs.* value that is unknown on merge_group (stated in the plan).
// Usage (repository root): PROPOSAL_STAGE=3 [CHECKS_P90=84] node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//   docs/test-selection/2466-plan/replay/critpath.ts
import { loadGraph, project } from "../../../../scripts/lib/ci-budget/graph.ts";
import {
  DRAFT_CONTEXT,
  QUEUE_CONTEXT,
  READY_CONTEXT,
} from "../../../../scripts/lib/ci-budget/tiers.ts";
import { durations, R, readText } from "./lib.ts";
import { extraDurations, transformWorkflow } from "./proposal.ts";

const before = (rel: string): string | null => readText(R(rel));
const after = (rel: string): string | null => {
  const t = before(rel);
  return t === null ? null : transformWorkflow(rel, t);
};
const variants = [
  ["before", before, durations()],
  ["after", after, { ...durations(), ...extraDurations }],
] as const;
for (const [name, read, dur] of variants) {
  const g = loadGraph(read);
  for (const [tier, ctx] of [
    ["draft", DRAFT_CONTEXT],
    ["ready", READY_CONTEXT],
    ["queue", QUEUE_CONTEXT],
  ] as const) {
    try {
      const pj = project(g, ctx, dur);
      console.log(
        `${name}\t${tier}\tjobs=${pj.running.length}\tcritical_path_s=${pj.criticalPathS}\trunner_min=${pj.runnerMinutes.toFixed(1)}`,
      );
    } catch (e) {
      console.log(`${name}\t${tier}\tnot evaluable: ${(e as Error).message}`);
    }
  }
}
