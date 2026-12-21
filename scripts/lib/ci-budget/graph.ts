// graph.ts — the committed job graph of build.yml and its reusable workflows, and the critical-path
// projection of spec 0147 R43.
//
// Usage: imported by scripts/ci-budget-check.ts and scripts/lib/ci-budget/refresh.ts (never run directly).
//   loadGraph(read) -> project(graph, ctx, durations) | runningIds(graph, ctx)
// `read(rel)` returns the text of a repository-relative workflow file, or null when it is absent: the
//   working tree, or a merge-base through showAt().
// Ids are the names the jobs API reports: `<caller> / <job>` for a job that a reusable workflow runs, and
//   the job's own name for a job of build.yml (pr-scope, ratchet, lint-typescript, ...).
// Method (R43, the p50 chain plus the root sum of squares of the spreads). A chain carries m, the sum over its
//   jobs of START_OFFSET_S + p50, and v, the sum of the squared spreads (p90 - p50, floored at 0); its figure is
//   m + sqrt(v), in seconds. Per job:
//   start  = the chain of largest figure among the chains that finish the jobs it needs (a called job also needs
//            its caller's needs, in that order; the first of a tie wins; no needs: an empty chain);
//   finish = start extended by the job when it runs, and start when it is skipped (a skipped job passes its
//            start through);
//   a caller runs no job of its own; when it runs it takes the largest figure of its start and of its called jobs.
// The critical path is the ceiling of the largest figure. Runner-minutes are the sum of the p50 of the jobs that
//   run, / 60.
// A job runs when its caller runs and its `if:` holds under the tier context (gha-if.ts, fail closed). A
//   needed job counts as succeeded: the projection does not model a failure.
// Errors: GraphError (exit 2 in the entries), naming the job: a non-local `uses:`, a nested call, a
//   `strategy.matrix`, an `if:` outside the gha-if grammar, an unknown `needs:` target, a missing workflow
//   file, a duplicate id or a cycle.
// Finding format: none; errors are thrown.

import { load } from "js-yaml";
import { evalJobIf, UnsupportedIfError } from "../ci-push/gha-if.ts";
import type { IfContext } from "../ci-push/gha-if.ts";

/** The fixed start offset of every job on the path (spec 0147 R43). */
export const START_OFFSET_S = 19;
export const BUILD_WORKFLOW = ".github/workflows/build.yml";
const CALL_PREFIX = "./.github/workflows/";

export class GraphError extends Error {}

export interface GraphNode {
  /** Unique within the graph: a top-level key of build.yml, or `<caller key>/<job key>` for a called job. */
  readonly key: string;
  /** The jobs API name; empty for a caller, which the API does not list as a job. */
  readonly id: string;
  readonly caller: boolean;
  /** The key of the calling node, for a called job. */
  readonly parent?: string;
  /** Local `needs:` as node keys; a called job's caller needs are added by the projection. */
  readonly needs: readonly string[];
  readonly ifExpr: unknown;
}

export interface Graph {
  readonly nodes: readonly GraphNode[];
  readonly byKey: ReadonlyMap<string, GraphNode>;
  readonly children: ReadonlyMap<string, readonly string[]>;
}

/** The durations the projection reads, by job id; an id with no entry is undefined. */
export type DurationSource = Readonly<
  Record<string, { readonly p50_s: number; readonly p90_s: number } | undefined>
>;

export interface Projection {
  /** The projected critical path, in whole seconds: the ceiling of the largest chain figure (R43). */
  readonly criticalPathS: number;
  /** The sum of the p50 durations of the jobs that run, in minutes. */
  readonly runnerMinutes: number;
  /** The ids of the jobs that run, in graph order. */
  readonly running: readonly string[];
  /** The running ids that have no entry in the durations file (the check fails on them). */
  readonly missing: readonly string[];
}

type Obj = Record<string, unknown>;

function asMap(value: unknown, where: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new GraphError(`${where}: expected a mapping`);
  return value as Obj;
}

/** Parses a workflow file; the text is YAML. */
export function parseWorkflow(text: string, rel: string): Obj {
  let loaded: unknown;
  try {
    loaded = load(text);
  } catch (error) {
    throw new GraphError(`${rel} is not valid YAML: ${(error as Error).message}`);
  }
  return asMap(loaded, rel);
}

function needsOf(job: Obj, where: string): string[] {
  const raw: unknown = job.needs;
  if (raw === undefined) return [];
  if (typeof raw === "string") return [raw];
  const names: string[] = [];
  if (Array.isArray(raw)) {
    const list: readonly unknown[] = raw;
    for (const name of list) {
      if (typeof name !== "string") break;
      names.push(name);
    }
    if (names.length === list.length) return names;
  }
  throw new GraphError(`${where}: needs must name jobs by key`);
}

function displayName(job: Obj, key: string): string {
  return typeof job.name === "string" ? job.name : key;
}

function assertPlain(job: Obj, where: string): void {
  if (job.strategy !== undefined && asMap(job.strategy, `${where} strategy`).matrix !== undefined)
    throw new GraphError(`${where}: a strategy.matrix is outside the projection`);
}

function calleePath(uses: string, where: string): string {
  if (!uses.startsWith(CALL_PREFIX) || !uses.endsWith(".yml") || uses.includes(".."))
    throw new GraphError(`${where}: non-local uses '${uses}' is outside the projection`);
  return uses.slice(2);
}

function jobsOf(workflow: Obj, rel: string): Obj {
  return asMap(workflow.jobs, `${rel} jobs`);
}

/** Builds the graph from the committed build.yml and the local reusable workflows it calls. */
export function loadGraph(read: (rel: string) => string | null): Graph {
  const buildText = read(BUILD_WORKFLOW);
  if (buildText === null) throw new GraphError(`${BUILD_WORKFLOW} is absent`);
  const top = jobsOf(parseWorkflow(buildText, BUILD_WORKFLOW), BUILD_WORKFLOW);
  const topKeys = Object.keys(top);
  const nodes: GraphNode[] = [];
  for (const key of topKeys) {
    const job = asMap(top[key], `job '${key}'`);
    assertPlain(job, `job '${key}'`);
    const needs = needsOf(job, `job '${key}'`);
    for (const need of needs)
      if (!topKeys.includes(need)) throw new GraphError(`job '${key}' needs unknown job '${need}'`);
    if (job.uses === undefined) {
      nodes.push({ key, id: displayName(job, key), caller: false, needs, ifExpr: job.if });
      continue;
    }
    if (typeof job.uses !== "string") throw new GraphError(`job '${key}': uses must be a string`);
    const rel = calleePath(job.uses, `job '${key}'`);
    const text = read(rel);
    if (text === null) throw new GraphError(`job '${key}' calls ${rel}, which is absent`);
    const called = jobsOf(parseWorkflow(text, rel), rel);
    nodes.push({ key, id: "", caller: true, needs, ifExpr: job.if });
    for (const ck of Object.keys(called)) {
      const where = `job '${key} / ${ck}'`;
      const cj = asMap(called[ck], where);
      assertPlain(cj, where);
      if (cj.uses !== undefined)
        throw new GraphError(`${where}: a nested call is outside the projection`);
      const local = needsOf(cj, where).map((n) => {
        if (!(n in called)) throw new GraphError(`${where} needs unknown job '${n}'`);
        return `${key}/${n}`;
      });
      const id = `${key} / ${displayName(cj, ck)}`;
      nodes.push({
        key: `${key}/${ck}`,
        id,
        caller: false,
        parent: key,
        needs: local,
        ifExpr: cj.if,
      });
    }
  }
  return indexGraph(nodes);
}

function indexGraph(nodes: GraphNode[]): Graph {
  const byKey = new Map<string, GraphNode>();
  const children = new Map<string, string[]>();
  const ids = new Set<string>();
  for (const node of nodes) {
    byKey.set(node.key, node);
    if (node.id !== "") {
      if (ids.has(node.id)) throw new GraphError(`two jobs share the id '${node.id}'`);
      ids.add(node.id);
    }
    if (node.parent !== undefined)
      children.set(node.parent, [...(children.get(node.parent) ?? []), node.key]);
  }
  return { nodes, byKey, children };
}

function nodeOf(graph: Graph, key: string): GraphNode {
  const node = graph.byKey.get(key);
  if (node === undefined) throw new GraphError(`no job '${key}' in the graph`);
  return node;
}

/** Whether each node runs under `ctx`, memoised; a caller's `if:` decides its called jobs too. */
function ranOf(graph: Graph, ctx: IfContext): (key: string) => boolean {
  const memo = new Map<string, boolean>();
  const open = new Set<string>();
  const ran = (key: string): boolean => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    const node = nodeOf(graph, key);
    if (open.has(key)) throw new GraphError(`a cycle of needs runs through '${node.id || key}'`);
    open.add(key);
    const parentRan = node.parent === undefined ? true : ran(node.parent);
    const success = node.needs.every((n) => ran(n));
    const value = parentRan && decide(node, ctx, success);
    open.delete(key);
    memo.set(key, value);
    return value;
  };
  return ran;
}

function decide(node: GraphNode, ctx: IfContext, success: boolean): boolean {
  // Without an `if:`, GitHub implies success(): the job runs when every job it needs ran.
  if (node.ifExpr === undefined) return success;
  try {
    return evalJobIf(node.ifExpr, { ...ctx, success });
  } catch (error) {
    if (error instanceof UnsupportedIfError)
      throw new GraphError(`job '${node.id || node.key}': ${error.message}`);
    throw error;
  }
}

/** The jobs API ids of the jobs that run under `ctx`, in graph order (no durations needed). */
export function runningIds(graph: Graph, ctx: IfContext): string[] {
  const ran = ranOf(graph, ctx);
  return graph.nodes.filter((n) => !n.caller && ran(n.key)).map((n) => n.id);
}

/** A chain of the R43 model: `m` sums START_OFFSET_S + p50 over its jobs, `v` the squared spreads. */
interface Chain {
  readonly m: number;
  readonly v: number;
}

const EMPTY_CHAIN: Chain = { m: 0, v: 0 };

const figureOf = (chain: Chain): number => chain.m + Math.sqrt(chain.v);

/** The chain of larger figure; on a tie `kept` stays, so the first of two equal chains wins (strict `>`). */
const longer = (kept: Chain, challenger: Chain): Chain =>
  figureOf(challenger) > figureOf(kept) ? challenger : kept;

/** Projects the critical path and runner-minutes of the jobs that run under `ctx` (spec 0147 R43). */
export function project(graph: Graph, ctx: IfContext, durations: DurationSource): Projection {
  const ran = ranOf(graph, ctx);
  const memo = new Map<string, Chain>();
  const open = new Set<string>();
  const startOf = (node: GraphNode): Chain => {
    const deps =
      node.parent === undefined ? node.needs : [...node.needs, ...nodeOf(graph, node.parent).needs];
    return deps.reduce((kept, dep) => longer(kept, finish(dep)), EMPTY_CHAIN);
  };
  const finish = (key: string): Chain => {
    const known = memo.get(key);
    if (known !== undefined) return known;
    const node = nodeOf(graph, key);
    if (open.has(key)) throw new GraphError(`a cycle of needs runs through '${node.id || key}'`);
    open.add(key);
    const start = startOf(node);
    let value = start;
    if (node.caller) {
      const kids = graph.children.get(key) ?? [];
      if (ran(key)) value = kids.reduce((kept, kid) => longer(kept, finish(kid)), start);
    } else if (ran(key)) {
      // A missing entry contributes 0 s, as it always has; the job is still listed as missing.
      const entry = durations[node.id];
      const p50 = entry?.p50_s ?? 0;
      const spread = Math.max((entry?.p90_s ?? 0) - p50, 0);
      value = { m: start.m + START_OFFSET_S + p50, v: start.v + spread * spread };
    }
    open.delete(key);
    memo.set(key, value);
    return value;
  };
  let peak = 0;
  let p50Sum = 0;
  const running: string[] = [];
  const missing: string[] = [];
  for (const node of graph.nodes) {
    peak = Math.max(peak, figureOf(finish(node.key)));
    if (node.caller || !ran(node.key)) continue;
    running.push(node.id);
    const entry = durations[node.id];
    if (entry === undefined) missing.push(node.id);
    else p50Sum += entry.p50_s;
  }
  return { criticalPathS: Math.ceil(peak), runnerMinutes: p50Sum / 60, running, missing };
}
