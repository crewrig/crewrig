// plan.ts — the path decision of every capability at once, and the job-run predicate it feeds (spec
// 0287 R28).
//
// planAll(refText, event, before) reads the reference once, takes the changed files of the event once
// (gate.ts changedFiles) and decides each capability by the rule of decide(): no effective glob of the
// event's kind runs, a matching changed file runs, otherwise the capability does not run. Any throw
// propagates; the caller (ci-paths-gate.ts --all) turns it into `all`.
//
// The `selected` contract: `all` when every capability runs, else a comma-delimited list framed by one leading
// and one trailing comma, `,<id>,<id>,`. Commas, not spaces: a whitespace-framed value would lose its outer
// spaces at any hop that trims, and the job whose id is first or last would then stop running. Capability ids
// match [a-z0-9-]+ (checkId), so `contains(inputs.selected, ',<id>,')` matches a whole id only.
// selectionPredicate(members) is the job-run predicate S of spec 0287 R28 for the member capabilities of
// one job, the text the callee workflows carry in their `if:` lines.

import { parse } from "../yq-accessors/index.ts";
import { readCapabilities } from "../ci-parity/reference-read.ts";
import { globToRegExp } from "../glob-engine.ts";
import { changedFiles } from "./gate.ts";

export const SELECTED_ALL = "all";

/** A capability id as it may appear in `selected`: lowercase letters, digits and hyphens only. */
export const CAPABILITY_ID = /^[a-z0-9-]+$/;

/** The id, unchanged, when it can be framed between commas; throws for anything else (fail open upstream). */
export function checkId(id: string): string {
  if (!CAPABILITY_ID.test(id))
    throw new Error(`capability id '${id}' is not [a-z0-9-]+ and cannot be framed in selected`);
  return id;
}

export interface Plan {
  /** `all`, or `,<id>,<id>,` (a leading and a trailing comma). */
  selected: string;
  event: string;
  /** Why every capability was selected without a diff; absent when the decision was computed. */
  failOpen?: string;
  /** Per capability id, in reader order: whether it runs. */
  decisions: Record<string, boolean>;
}

/**
 * The `selected` value of a decision map over `ids`: `all` when every id runs, else `,(<id>,)*`, so an empty
 * selection is a lone comma (no id matches it). Every id is checked before anything is framed.
 */
export function selectedValue(ids: readonly string[], decisions: Record<string, boolean>): string {
  ids.forEach(checkId);
  if (ids.every((id) => decisions[id] === true)) return SELECTED_ALL;
  return (
    "," +
    ids
      .filter((id) => decisions[id] === true)
      .map((id) => `${id},`)
      .join("")
  );
}

/**
 * The job-run predicate S of spec 0287 R28 for a job whose members are `members`: a pull request runs
 * the job when `selected` is empty (fail open), `all`, or lists one member as `,<member>,`. On a push the
 * first operand is true, so every job runs as before.
 */
export function selectionPredicate(members: readonly string[]): string {
  return [
    "github.event_name != 'pull_request'",
    "inputs.selected == ''",
    "inputs.selected == 'all'",
    ...members.map((m) => `contains(inputs.selected, ',${checkId(m)},')`),
  ].join(" || ");
}

/**
 * The condition of a lane successor (spec 0287 R28, R29): the status function removes the implicit
 * success(), so a skipped or failed predecessor does not hide the successor.
 */
export function laneCondition(members: readonly string[]): string {
  return `!cancelled() && (${selectionPredicate(members)})`;
}

/** The path decision of every capability of `refText` for `event`, the changed files read once. */
export async function planAll(
  refText: string,
  event: string,
  before: string,
  gitFn?: (a: string[]) => Promise<string>,
): Promise<Plan> {
  const caps = readCapabilities(parse(refText));
  const ids = caps.map((c) => c.id);
  const kind = event === "pull_request" ? "pull-request" : event === "push" ? "push" : "";
  const decisions: Record<string, boolean> = {};
  const everything = (failOpen?: string): Plan => {
    for (const id of ids) decisions[id] = true;
    return failOpen === undefined
      ? { selected: SELECTED_ALL, event, decisions }
      : { selected: SELECTED_ALL, event, failOpen, decisions };
  };
  if (kind === "") return everything();
  const got = await changedFiles(event, before, gitFn);
  if ("reason" in got) return everything(got.reason);
  for (const c of caps) {
    const globsByKind: Record<string, string[]> = {};
    for (const t of c.triggers) if (t.paths.length > 0) globsByKind[t.kind] = t.paths;
    const globs = globsByKind[kind] ?? [];
    if (globs.length === 0) {
      decisions[c.id] = true;
      continue;
    }
    const res = globs.map((g) => globToRegExp(g));
    decisions[c.id] = got.files.some((f) => res.some((r) => r.test(f)));
  }
  return { selected: selectedValue(ids, decisions), event, decisions };
}
