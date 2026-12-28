// ci-result.ts: the aggregate required check `ci-result` of .github/workflows/build.yml (spec 0287
// R32, issue #2420; the push dedupe of R34, issue #2424; the draft skip of `windows` under R35, issue #2423;
// the reuse of a green draft result by a ready run, 0329 R39, issue #2492; the skip of `windows` at tier `ready` when the
// path selection picks no ready-set Windows job, R32 and R36 as of 4.10.0, issue #2522; the delta of a reused ready run
// and the closed rule of the `reuse` output, spec 0329 R39, issue #2639).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-result.ts
// Reads NEEDS_JSON (`toJSON(needs)` of the job), GITHUB_EVENT_NAME and SELECTED (the `selected` output of
// the gate stage). The `selected`, `tier`, `reuse` and `reuse-run-id` outputs of pr-scope come from NEEDS_JSON, for the
// skips of ratchet, lint-typescript and the four Linux callers. A needed job passes when it succeeded, or when it was
// skipped and SKIP_RULES permits that skip: GitHub counts a skipped required check as passing, so only the skips named
// there are allowed. A reused ready run (0329 R39) permits the skip of ratchet, lint-typescript, modules and extensions, and a
// Linux caller also needs gate to succeed. On that run, governance and integration must succeed, each with the result of
// its delta jobs (REUSE_DELTA) `success`, whatever a skip rule permits. On a passing deduplicated push, or a passing
// reused ready run, it cites the run id on its standard output
// and in GITHUB_STEP_SUMMARY (the summary is skipped when unset).
// verdict() is pure. The capability reference is read lazily, and only when a Linux caller is skipped on a
// pull request, or `windows` is skipped at tier `ready`, so every other verdict runs without parsing YAML.
// Exit: 0 pass; 1 at least one offender (listed on stderr); 2 bad input or an unreadable reference.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export interface NeedResult {
  result: string;
  outputs?: Record<string, string>;
}

export interface VerdictInput {
  event: string;
  needs: Record<string, NeedResult>;
  selected: string;
  /** Linux caller job id to the capability ids of its group (spec 0287 R11). */
  groupIds: Record<string, string[]>;
}

export interface Offender {
  job: string;
  result: string;
  reason: string;
}

/** The ten jobs of build.yml that ci-result needs (spec 0287 R32, R34). */
export const REQUIRED_JOBS = [
  "gate",
  "ratchet",
  "lint-typescript",
  "pr-scope",
  "push-dedupe",
  "modules",
  "governance",
  "extensions",
  "integration",
  "windows",
];

/**
 * The four Linux callers. Each carries the explicit condition of spec 0287 R34, which skips it when gate, ratchet or
 * lint-typescript did not succeed. A skip is permitted below only on a deduplicated push, on a pull request where R28
 * selects none of the caller's members, or on a reused ready run for `modules` and `extensions`.
 */
const LINUX_CALLERS = ["modules", "governance", "extensions", "integration"];

/**
 * The delta of a reused ready run (spec 0329 R39, issue #2639). Keys are the caller jobs of build.yml; each value lists
 * the callee jobs, which are also the names of the callee outputs holding their `jobs.<id>.result` (`checks` holds
 * lint-specs). The list is constant on purpose: build.yml passes the matching selection to both callers on a reused
 * ready run, and no input of this script sets it.
 */
export const REUSE_DELTA: Record<string, readonly string[]> = {
  governance: ["checks", "check-spec-id-reserved"],
  integration: ["skill-evals-attestation"],
};

/** A selection list of the R28 grammar: one leading and one trailing comma, ids of `[a-z0-9-]+` between. */
const SELECTED_LIST = /^,([a-z0-9-]+,)*$/;

function own<T>(rec: Record<string, T>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
}

/** The value of the gate `selected` output: `all`, `empty` (no value), `malformed`, or the ids it lists. */
export function parseSelected(s: string): "all" | "empty" | "malformed" | Set<string> {
  if (s === "all") return "all";
  if (s === "") return "empty";
  if (!SELECTED_LIST.test(s)) return "malformed";
  return new Set(s.split(",").filter((p) => p !== ""));
}

/**
 * The five queue-only successors of the Windows lanes (spec 0287 R33). At tier `ready` their own condition skips them
 * (R36), and no ready-set predicate reads their capability ids, so a selection that names only them runs no Windows job.
 */
export const QUEUE_ONLY_WINDOWS = [
  "windows-crewrig-launcher",
  "windows-crewrig-launcher-b",
  "windows-crewrig-launcher-c",
  "windows-crewrig-author",
  "windows-crewrig-extension",
];

/**
 * The windows skips of build.yml (R23, R35): on a pull request whose pr-scope succeeded, with spec-only `true` or
 * with tier exactly `draft`. That is the negation of the pull-request operands of the windows condition. The
 * `cancelled()` term is not read here: a cancelled run is refused by the `cancelled` or `skipped` results of the
 * other needed jobs. At `ready` this rule permits nothing; the one skip permitted there is the selection rule below.
 */
function windowsSkipPermitted(input: VerdictInput): boolean {
  const scope = own(input.needs, "pr-scope");
  if (input.event !== "pull_request" || scope?.result !== "success") return false;
  return scope.outputs?.["spec-only"] === "true" || scope.outputs?.["tier"] === "draft";
}

/**
 * The `windows` caller skipped at tier `ready` (spec 0287 R32, R36 as of 4.10.0; issue #2522): on a pull request whose
 * pr-scope succeeded at tier exactly `ready`, when pr-scope's `selected` output is a comma list (neither empty, `all`
 * nor malformed) that names no ready-set capability, that is no capability of group `windows` but the five queue-only
 * successors. The predicate of each ready-set job is then false and the successors skip by R36, so all eleven jobs of
 * `_ci-windows.yml` skip and the caller reports `skipped`. Fail closed: a missing or empty group map refuses the skip,
 * and a ready-set id in the list refuses it too, because a job should have run.
 */
function windowsReadySelectionSkipPermitted(input: VerdictInput): boolean {
  if (input.event !== "pull_request") return false;
  const scope = own(input.needs, "pr-scope");
  if (scope?.result !== "success" || scope.outputs?.["tier"] !== "ready") return false;
  const selected = parseSelected(scope.outputs?.["selected"] ?? "");
  if (!(selected instanceof Set)) return false;
  const members = own(input.groupIds, "windows");
  if (members === undefined || members.length === 0) return false;
  return members.every((id) => !selected.has(id));
}

/**
 * A Linux caller may be skipped on a pull request only when gate succeeded, `selected` is a list
 * (neither empty, `all` nor malformed) and it names no capability of the caller's own group.
 */
function linuxCallerSkipPermitted(job: string): (input: VerdictInput) => boolean {
  return (input) => {
    if (input.event !== "pull_request") return false;
    if (own(input.needs, "gate")?.result !== "success") return false;
    const selected = parseSelected(input.selected);
    if (!(selected instanceof Set)) return false;
    const members = own(input.groupIds, job);
    if (members === undefined) return false;
    return members.every((id) => !selected.has(id));
  };
}

/**
 * A required context of build.yml, `ratchet` or `lint-typescript` (spec 0287 R28, R32; issue #2475): skipped on a
 * pull request whose pr-scope succeeded at tier `draft` or `ready`, when its `selected` output is a list that does not
 * name the job's id. This is the complement of the job's own predicate, so a skip is permitted only where the
 * predicate skipped it. A required skip satisfies the required check, which is why no other skip is allowed.
 */
function requiredSkipPermitted(job: string): (input: VerdictInput) => boolean {
  return (input) => {
    if (input.event !== "pull_request") return false;
    const scope = own(input.needs, "pr-scope");
    if (scope?.result !== "success") return false;
    const tier = scope.outputs?.["tier"];
    if (tier !== "draft" && tier !== "ready") return false;
    const selected = parseSelected(scope.outputs?.["selected"] ?? "");
    return selected instanceof Set && !selected.has(job);
  };
}

/**
 * The run id of a deduplicated push (spec 0287 R34): on a push, `push-dedupe` succeeded with `deduped` `true`
 * and a non-empty `run-id`. Undefined on any other event or state.
 */
export function dedupeRunId(input: VerdictInput): string | undefined {
  if (input.event !== "push") return undefined;
  const dedupe = own(input.needs, "push-dedupe");
  if (dedupe?.result !== "success" || dedupe.outputs?.["deduped"] !== "true") return undefined;
  const runId = dedupe.outputs?.["run-id"] ?? "";
  return runId === "" ? undefined : runId;
}

/** The dedupe skip of gate, windows and the four Linux callers (spec 0287 R34). */
function dedupeSkipPermitted(input: VerdictInput): boolean {
  return dedupeRunId(input) !== undefined;
}

/**
 * The run id of a reused ready run (spec 0329 R39, issue #2492): on a pull request whose pr-scope succeeded at tier
 * `ready` with `reuse` `true` and a `reuse-run-id` of the digits grammar. Undefined on any other state.
 */
export function reuseRunId(input: VerdictInput): string | undefined {
  if (input.event !== "pull_request") return undefined;
  const scope = own(input.needs, "pr-scope");
  if (scope?.result !== "success" || scope.outputs?.["tier"] !== "ready") return undefined;
  if (scope.outputs?.["reuse"] !== "true") return undefined;
  const runId = scope.outputs?.["reuse-run-id"] ?? "";
  return /^[1-9][0-9]*$/.test(runId) ? runId : undefined;
}

/**
 * The reuse skip of ratchet, lint-typescript, modules and extensions (spec 0329 R39): a reused ready run. A Linux
 * caller also needs gate to have succeeded, because its reuse operand is ANDed to the gate condition. governance and
 * integration have no reuse skip: REUSE_DELTA judges them.
 */
function reuseSkipPermitted(job: string): (input: VerdictInput) => boolean {
  return (input) => {
    if (reuseRunId(input) === undefined) return false;
    if (!LINUX_CALLERS.includes(job)) return true;
    return own(input.needs, "gate")?.result === "success";
  };
}

/** Permits a skip when either rule does. */
function either(
  ...rules: Array<(input: VerdictInput) => boolean>
): (input: VerdictInput) => boolean {
  return (input) => rules.some((rule) => rule(input));
}

/**
 * The permitted skips, by job. `windows` carries the spec-only and draft rows (R23, R35), the ready selection row
 * (R32, R36) and the dedupe rule of R34.
 * `ratchet` and `lint-typescript` carry the selection row of R32 (issue #2475) and the reuse rule of 0329 R39 (issue
 * #2492). The four Linux callers carry the selection row and the dedupe rule; `modules` and `extensions` carry the reuse
 * rule too. `governance` and `integration` carry no reuse rule (spec 0329 R39): REUSE_DELTA judges them. A job without
 * a row never skips green. `push-dedupe` is skipped on every event but a push; the callers of R34 are skipped on a push
 * only through the dedupe rule. `pr-scope` never skips (no row).
 */
export const SKIP_RULES: Record<string, (input: VerdictInput) => boolean> = {
  "push-dedupe": (input) => input.event !== "push",
  gate: dedupeSkipPermitted,
  ratchet: either(requiredSkipPermitted("ratchet"), reuseSkipPermitted("ratchet")),
  "lint-typescript": either(
    requiredSkipPermitted("lint-typescript"),
    reuseSkipPermitted("lint-typescript"),
  ),
  windows: either(windowsSkipPermitted, windowsReadySelectionSkipPermitted, dedupeSkipPermitted),
  modules: either(
    linuxCallerSkipPermitted("modules"),
    dedupeSkipPermitted,
    reuseSkipPermitted("modules"),
  ),
  governance: either(linuxCallerSkipPermitted("governance"), dedupeSkipPermitted),
  extensions: either(
    linuxCallerSkipPermitted("extensions"),
    dedupeSkipPermitted,
    reuseSkipPermitted("extensions"),
  ),
  integration: either(linuxCallerSkipPermitted("integration"), dedupeSkipPermitted),
};

/**
 * The delta of one caller of a reused ready run (spec 0329 R39): the caller must be `success`, whatever a skip rule
 * permits, and each of its delta jobs must export the result `success`. A caller that is not `success` is one offender,
 * named by the caller, and comes first. Each delta job that is not `success` is then one offender, named
 * `<caller> / <callee job>`, whatever the caller's result. An absent or empty value is reported as `missing`.
 */
function deltaOffenders(
  input: VerdictInput,
  caller: string,
  callees: readonly string[],
): Offender[] {
  const need = own(input.needs, caller);
  const callerResult = need?.result || "missing";
  const offenders: Offender[] = [];
  if (callerResult !== "success")
    offenders.push({
      job: caller,
      result: callerResult,
      reason: "a reused ready run needs this caller to succeed (spec 0329 R39)",
    });
  const outputs: Record<string, string> = need?.outputs ?? {};
  for (const callee of callees) {
    const value = own(outputs, callee) || "missing";
    if (value !== "success")
      offenders.push({
        job: `${caller} / ${callee}`,
        result: value,
        reason: "a delta job of a reused ready run must export success (spec 0329 R39)",
      });
  }
  return offenders;
}

/**
 * The closed rule of the `reuse` output (spec 0329 R39, issue #2639): on a pull request whose pr-scope succeeded, `reuse`
 * is absent, empty, `false`, or exactly `true` on a reused ready run. GitHub compares strings without case, so `TRUE`,
 * `true` at another tier and `true` without a valid run id are refused, whatever the other results.
 */
function reuseOutputOffender(input: VerdictInput): Offender | undefined {
  if (input.event !== "pull_request") return undefined;
  const scope = own(input.needs, "pr-scope");
  if (scope?.result !== "success") return undefined;
  const reuse = scope.outputs?.["reuse"];
  if (reuse === undefined || reuse === "" || reuse === "false") return undefined;
  if (reuse === "true" && reuseRunId(input) !== undefined) return undefined;
  return {
    job: "pr-scope",
    result: "success",
    reason: `the reuse output is '${reuse}', outside its closed set (absent, empty, false, or true on a reused ready run, spec 0329 R39)`,
  };
}

/**
 * One offender per needed job that is neither `success` nor a permitted `skipped`, plus the delta of a reused ready run
 * and the closed rule of the `reuse` output (spec 0329 R39). Empty means pass. Pure.
 */
export function verdict(input: VerdictInput): Offender[] {
  const reused = reuseRunId(input) !== undefined;
  const jobs = [...new Set([...REQUIRED_JOBS, ...Object.keys(input.needs)])];
  const offenders: Offender[] = [];
  for (const job of jobs) {
    const delta = reused ? own(REUSE_DELTA, job) : undefined;
    if (delta !== undefined) {
      offenders.push(...deltaOffenders(input, job, delta));
      continue;
    }
    const need = own(input.needs, job);
    if (need === undefined) {
      offenders.push({ job, result: "missing", reason: "the job is needed and has no result" });
    } else if (need.result === "skipped") {
      const permit = own(SKIP_RULES, job);
      if (permit === undefined)
        offenders.push({
          job,
          result: "skipped",
          reason: "skipped, and no skip rule covers this job",
        });
      else if (!permit(input))
        offenders.push({
          job,
          result: "skipped",
          reason: "skipped, and the skip rule does not permit it",
        });
    } else if (need.result !== "success") {
      offenders.push({ job, result: need.result, reason: "neither success nor a permitted skip" });
    }
  }
  const closed = reuseOutputOffender(input);
  if (closed !== undefined) offenders.push(closed);
  return offenders;
}

class InputError extends Error {}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Parses `toJSON(needs)`. Any shape other than a job map of results is bad input (exit 2). */
function parseNeeds(raw: string | undefined): Record<string, NeedResult> {
  if (raw === undefined || raw.trim() === "") throw new InputError("NEEDS_JSON is not set");
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    throw new InputError("NEEDS_JSON is not valid JSON");
  }
  if (!isRecord(doc)) throw new InputError("NEEDS_JSON is not an object");
  const needs: Record<string, NeedResult> = {};
  for (const [job, entry] of Object.entries(doc)) {
    const result = isRecord(entry) ? entry["result"] : undefined;
    if (typeof result !== "string")
      throw new InputError(`NEEDS_JSON has no string result for ${job}`);
    const outputs = isRecord(entry) ? entry["outputs"] : undefined;
    if (outputs === undefined) {
      needs[job] = { result };
      continue;
    }
    if (!isRecord(outputs) || !Object.values(outputs).every((v) => typeof v === "string"))
      throw new InputError(`NEEDS_JSON has malformed outputs for ${job}`);
    needs[job] = { result, outputs: outputs as Record<string, string> };
  }
  return needs;
}

/**
 * The capability ids of each Linux caller's group, read from the reference (spec 0287 R11), and under `windows` the
 * ready-set capabilities: group `windows` without the five queue-only successors (R33, R36).
 */
async function groupIdsOf(repo: string): Promise<Record<string, string[]>> {
  const { readCapabilities, readReference } = await import("./lib/ci-parity/reference-read.ts");
  const groups: Record<string, string[]> = { windows: [] };
  for (const caller of LINUX_CALLERS) groups[caller] = [];
  for (const cap of readCapabilities(readReference(repo).doc)) {
    if (LINUX_CALLERS.includes(cap.group)) groups[cap.group]?.push(cap.id);
    else if (cap.group === "windows" && !QUEUE_ONLY_WINDOWS.includes(cap.id))
      groups["windows"]?.push(cap.id);
  }
  return groups;
}

/** The run a passing run cites: the merge_group run of a deduplicated push (R34), or the draft run a reused ready run took (0329 R39). */
function citationOf(input: VerdictInput): string | undefined {
  const deduped = dedupeRunId(input);
  if (deduped !== undefined)
    return `this push was deduplicated: its tree passed merge_group run ${deduped} (spec 0287 R34)`;
  const reused = reuseRunId(input);
  if (reused !== undefined)
    return `this ready run reused draft run ${reused}: its base commit, tree and selection are those of that run (spec 0329 R38), and the delta of spec 0329 R39 (lint-specs, check-spec-id-reserved, skill-evals-attestation) ran in this run`;
  return undefined;
}

async function main(env: NodeJS.ProcessEnv): Promise<number> {
  let needs: Record<string, NeedResult>;
  try {
    needs = parseNeeds(env["NEEDS_JSON"]);
  } catch (e) {
    process.stderr.write(`ci-result: ${(e as Error).message}\n`);
    return 2;
  }
  const event = env["GITHUB_EVENT_NAME"] ?? "";
  const selected = env["SELECTED"] ?? "";
  for (const [job, need] of Object.entries(needs)) process.stdout.write(`${job} ${need.result}\n`);

  let groupIds: Record<string, string[]> = {};
  let loaded = false;
  const linuxSkipped = LINUX_CALLERS.some((j) => own(needs, j)?.result === "skipped");
  const windowsReadySkipped =
    own(needs, "windows")?.result === "skipped" &&
    own(needs, "pr-scope")?.result === "success" &&
    own(needs, "pr-scope")?.outputs?.["tier"] === "ready";
  if (event === "pull_request" && (linuxSkipped || windowsReadySkipped)) {
    try {
      groupIds = await groupIdsOf(env["REPO_DIR"] || path.resolve(import.meta.dirname, ".."));
      loaded = true;
    } catch (e) {
      process.stderr.write(`ci-result: reference unreadable: ${(e as Error).message}\n`);
      return 2;
    }
  }
  process.stdout.write(`reader: ${loaded ? "loaded" : "not loaded"}\n`);
  process.stdout.write(`selected: ${selected}\n`);

  const offenders = verdict({ event, needs, selected, groupIds });
  for (const o of offenders) process.stderr.write(`ci-result: ${o.job} ${o.result}: ${o.reason}\n`);
  if (offenders.length > 0) return 1;
  process.stdout.write("ci-result: pass\n");
  const cite = citationOf({ event, needs, selected, groupIds });
  if (cite !== undefined) {
    process.stdout.write(`ci-result: ${cite}\n`);
    const summary = env["GITHUB_STEP_SUMMARY"];
    if (summary !== undefined && summary !== "") {
      try {
        fs.appendFileSync(summary, `### ci-result\n\n${cite}.\n`);
      } catch (e) {
        process.stderr.write(
          `ci-result: the job summary is not written: ${(e as Error).message}\n`,
        );
      }
    }
  }
  return 0;
}

const invokedPath = process.argv[1];
if (
  invokedPath !== undefined &&
  import.meta.url === pathToFileURL(fs.realpathSync(invokedPath)).href
) {
  main(process.env).then((code) => {
    process.exitCode = code;
  });
}
