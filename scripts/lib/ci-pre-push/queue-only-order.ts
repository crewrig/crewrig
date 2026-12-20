// queue-only-order.ts — the longest-first order of `ci:queue-only` (spec 0279 R24e).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly); loads js-yaml through
//   ci-budget/graph.ts and data.ts, so it is imported only after the node_modules check.
// Exit: none. hostJobNames returns notices for an unreadable workflow graph; readDurations throws QueueOnlyError
//   (fail closed, R24g) when ci/ci-durations.json is absent or malformed.
// Finding format: notices are one-line strings, prefixed by the caller.
//
// The durations file is keyed by job name. A capability has no job of its own: it is hosted by the job whose key
// is its id or whose ci-job step has `with.id` equal to it, and that job's name is the loadGraph name
// (`<caller> / <name>` for a called job), so `governance / taskfile-tree` resolves to its p90.

import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { BUILD_WORKFLOW, loadGraph, parseWorkflow, type Graph } from "../ci-budget/graph.ts";
import { parseDurations, type DurationsFile } from "../ci-budget/data.ts";
import { QueueOnlyError } from "./queue-only-types.ts";

export const DURATIONS_FILE = "ci/ci-durations.json";
const CI_JOB_ACTION = "./.github/actions/ci-job";

type Json = Record<string, unknown>;

const asRecord = (v: unknown): Json =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Json) : {};

const jobsOf = (workflow: Json): Json => asRecord(workflow["jobs"]);

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The ids of the ci-job steps of one job (`with.id`), in step order. */
function ciJobIds(job: Json): string[] {
  const steps: unknown = job["steps"];
  if (!Array.isArray(steps)) return [];
  return (steps as unknown[]).flatMap((s) => {
    const step = asRecord(s);
    if (step["uses"] !== CI_JOB_ACTION) return [];
    const id = asRecord(step["with"])["id"];
    return typeof id === "string" ? [id] : [];
  });
}

/**
 * The job name hosting each capability of `ids` (first host in graph order wins), and notices. An unreadable
 * workflow graph yields an empty map and a notice: the capabilities then run in id order, never dropped.
 */
export function hostJobNames(
  read: (rel: string) => string | null,
  ids: readonly string[],
): { jobOf: Map<string, string>; notices: string[] } {
  const jobOf = new Map<string, string>();
  let graph: Graph;
  try {
    graph = loadGraph(read);
  } catch (err) {
    return {
      jobOf,
      notices: [
        `ordering: the job graph is unreadable (${message(err)}): the capabilities run in id order, not longest first`,
      ],
    };
  }
  const wanted = new Set(ids);
  const host = (job: Json, nodeKey: string, rawKey: string): void => {
    const name = graph.byKey.get(nodeKey)?.id;
    if (name === undefined) return;
    for (const id of [rawKey, ...ciJobIds(job)])
      if (wanted.has(id) && !jobOf.has(id)) jobOf.set(id, name);
  };
  const top = jobsOf(parseWorkflow(read(BUILD_WORKFLOW) ?? "", BUILD_WORKFLOW));
  for (const key of Object.keys(top)) {
    const job = asRecord(top[key]);
    const uses = job["uses"];
    if (typeof uses !== "string") {
      host(job, key, key);
      continue;
    }
    const rel = uses.replace(/^\.\//, "");
    const text = read(rel);
    if (text === null) continue;
    const called = jobsOf(parseWorkflow(text, rel));
    for (const ck of Object.keys(called)) host(asRecord(called[ck]), `${key}/${ck}`, ck);
  }
  return { jobOf, notices: [] };
}

/**
 * The ids ordered by the p90 of their hosting job, longest first (R24e). A capability whose job has no recorded
 * p90 comes last, in id order; ties are broken by id, so the order is deterministic.
 */
export function orderLongestFirst(
  ids: readonly string[],
  jobOf: ReadonlyMap<string, string>,
  jobs: DurationsFile["jobs"],
): string[] {
  const p90 = (id: string): number | undefined => {
    const job = jobOf.get(id);
    return job === undefined || !Object.hasOwn(jobs, job) ? undefined : jobs[job]?.p90_s;
  };
  const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  return [...ids].sort((a, b) => {
    const pa = p90(a);
    const pb = p90(b);
    if (pa !== undefined && pb !== undefined) return pb - pa || byId(a, b);
    if (pa !== undefined) return -1;
    if (pb !== undefined) return 1;
    return byId(a, b);
  });
}

/** A reader of repository files by repo-relative path: null when the file is absent. */
export function readRepoFile(top: string): (rel: string) => string | null {
  return (rel) => {
    const file = path.join(top, rel);
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
}

/** The durations file of the checkout, validated. Fails closed (R24g) when unreadable or malformed. */
export function readDurations(top: string): DurationsFile {
  const file = path.join(top, DURATIONS_FILE);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    throw new QueueOnlyError(
      `cannot read ${file}: ${message(err)}; fix: restore it from the repository (git checkout -- ${DURATIONS_FILE})`,
    );
  }
  try {
    return parseDurations(text);
  } catch (err) {
    throw new QueueOnlyError(
      `${file} is malformed: ${message(err)}; fix: restore it from the repository (git checkout -- ${DURATIONS_FILE})`,
    );
  }
}
