// traceability.ts — concern 2 (R7 per-job attribution on both engines) and Arm 3 (R6).
// A job is traceable iff its key is a capability id or its `# ci-capability:` key-comment
// names one. Key comments come from the line scanner (yq-accessors/comments.ts).

import fs from "node:fs";
import path from "node:path";

import { isYqFalsy, parse, tag, YqMap, YqSeq, type YqNode } from "../yq-accessors/index.ts";
import { fail } from "./findings.ts";
import { CI_JOB } from "./gha-arm.ts";
import { groupOf, validateGroup, type Group } from "./grouped.ts";
import { jobNode, readJob, type JobRecord } from "./job-records.ts";
import { CommentScanGap, keyComments } from "../yq-accessors/comments.ts";
import { YqParseError } from "../yq-accessors/index.ts";
import { inputGap, type ParityState } from "./state.ts";

const RESERVED =
  "stages workflow default include variables image before_script after_script cache services pages".split(
    " ",
  );
const PREFIX = "ci-capability: ";

/** The workflow files in the shell's glob order: every `*.yml`, then every `*.yaml`. */
export function workflowFiles(dir: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const byBytes = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
  const pick = (ext: string): string[] =>
    names
      .filter((n) => n.endsWith(ext) && fs.statSync(path.join(dir, n)).isFile())
      .sort(byBytes)
      .map((n) => path.join(dir, n));
  return [...pick(".yml"), ...pick(".yaml")];
}

function attribute(state: ParityState, key: string, comment: string): string {
  if (state.allIds.includes(key)) return key;
  if (comment.startsWith(PREFIX)) {
    const cand = comment.slice(PREFIX.length);
    if (state.allIds.includes(cand)) return cand;
  }
  return "";
}

/** `[key, key-comment]` pairs of a mapping node (sequence jobs read as indices, no comment). */
function pairs(
  node: YqNode,
  text: string,
  parent: string | null,
  file: string,
): [string, string][] {
  if (node instanceof YqSeq) return node.items.map((_, i) => [String(i), ""]);
  if (!(node instanceof YqMap)) return [];
  let found: ReturnType<typeof keyComments>;
  try {
    found = keyComments(text, parent);
  } catch (e) {
    if (e instanceof CommentScanGap)
      inputGap(file, `${e.message} is not supported by the key-comment scanner`);
    throw e;
  }
  if (found.length !== node.entries.length)
    inputGap(file, "the key-comment scan does not align with the loaded mapping");
  return node.entries.map(([k], i) => [k, found[i]?.comment ?? ""]);
}

/** Keys of the jobs that have a `uses:` key and no `steps:` key (spec 0287 R8). */
function callerJobs(jobs: YqNode): Set<string> {
  const out = new Set<string>();
  if (!(jobs instanceof YqMap)) return out;
  for (const [k, v] of jobs.entries) {
    if (!(v instanceof YqMap)) continue;
    const ks = v.entries.map(([key]) => key);
    if (ks.includes("uses") && !ks.includes("steps")) out.add(k);
  }
  return out;
}

/**
 * Spec 0287 R21, R22, R32 and R34: the two required contexts, `pr-scope` and the aggregate `ci-result`, and
 * the dedupe job `push-dedupe`, are hosted by build.yml, not by a callee.
 */
export const TOP_LEVEL_JOBS = [
  "pr-scope",
  "push-dedupe",
  "ratchet",
  "lint-typescript",
  "ci-result",
];

export const GROUPS = ["gate", "modules", "governance", "extensions", "integration", "windows"];

/** Spec 0287 R11: every GitHub-engine capability has a valid `group`; callee file matches it. */
export function groupChecks(state: ParityState): void {
  const layered = workflowFiles(state.workflowsDir).some((f) =>
    path.basename(f).startsWith("_ci-"),
  );
  for (const j of state.ghaJobs) {
    const base = path.basename(j.workflow);
    if (base !== "build.yml" && !base.startsWith("_ci-")) continue; // other workflows are not staged
    const cap = state.caps.find((c) => c.id === j.id);
    if (cap === undefined) continue;
    if (cap.group === "") {
      fail(state, `capability '${j.id}' runs on the GitHub engine but has no 'group' (R11)`);
    } else if (!GROUPS.includes(cap.group)) {
      fail(
        state,
        `capability '${j.id}' has group '${cap.group}', not one of ${GROUPS.join(", ")} (R11)`,
      );
    } else if (layered && TOP_LEVEL_JOBS.includes(j.jobKey)) {
      if (base !== "build.yml") {
        fail(
          state,
          `job '${j.jobKey}' is in ${base} but the required context belongs in build.yml (R21, R22)`,
        );
      }
    } else if (layered && base !== `_ci-${cap.group}.yml`) {
      fail(
        state,
        `job '${j.jobKey}' is in ${base} but its group '${cap.group}' belongs in _ci-${cap.group}.yml (R11)`,
      );
    }
  }
}

/** Spec 0049 R33 and R7: each member step of a grouped job is attributed by its `name`; the job-wide rules run once. */
function harvestGroup(
  state: ParityState,
  wf: string,
  jk: string,
  rec: JobRecord,
  group: Group | string,
): void {
  const base = path.basename(wf);
  if (typeof group === "string") {
    fail(state, `job '${jk}' in ${base} (github-actions) is a grouped job but ${group} (R33)`);
    return;
  }
  validateGroup(state, base, jk, rec, group);
  for (const m of group.members) {
    if (!state.allIds.includes(m.name)) {
      fail(
        state,
        `untraceable step '${m.name}' of job '${jk}' in ${base} (github-actions) — not a capability id (R7)`,
      );
      continue;
    }
    state.ghaJobs.push({ id: m.name, workflow: wf, jobKey: jk, step: m.name });
    state.ghaExhibited.push(m.name);
  }
}

function harvestGha(state: ParityState): void {
  for (const wf of workflowFiles(state.workflowsDir)) {
    let text: string;
    let jobs: YqNode;
    try {
      text = fs.readFileSync(wf, "utf8");
      const doc = parse(text);
      jobs =
        doc instanceof YqMap ? (doc.entries.findLast(([k]) => k === "jobs")?.[1] ?? null) : null;
    } catch (e) {
      if (e instanceof YqParseError && e.kind === "multi-document")
        inputGap(wf, "more than one YAML document is not supported");
      // spec 0262 item (j): the shell skips an unparseable workflow silently; the twin stops.
      return inputGap(wf, "not valid YAML");
    }
    if (isYqFalsy(jobs)) continue;
    if (tag(jobs) !== "!!map" && tag(jobs) !== "!!seq")
      inputGap(wf, "`jobs` is a scalar, not a mapping");
    const callers = callerJobs(jobs);
    for (const [jk, lc] of pairs(jobs, text, "jobs", wf)) {
      if (jk === "") continue;
      if (callers.has(jk)) continue; // a caller job (`uses:`, no `steps:`) is not a capability (spec 0287 R8)
      const node = jobs instanceof YqMap ? jobNode(jobs, jk) : null;
      if (node instanceof YqMap) {
        const rec = readJob(node);
        const group = groupOf(rec);
        if (group !== null) {
          harvestGroup(state, wf, jk, rec, group);
          continue;
        }
        const stray = rec.steps.find(
          (s) => s.uses === CI_JOB && (s.withMode === "run" || s.withMode === "setup"),
        );
        if (stray !== undefined)
          fail(
            state,
            `job '${jk}' in ${path.basename(wf)} (github-actions) runs ci-job mode '${stray.withMode}' outside a grouped job (R33)`,
          );
      }
      const id = attribute(state, jk, lc);
      if (id === "") {
        fail(
          state,
          `untraceable job '${jk}' in ${path.basename(wf)} (github-actions) — not a capability id and no valid '# ci-capability:' annotation (R7)`,
        );
      } else {
        state.ghaJobs.push({ id, workflow: wf, jobKey: jk });
        state.ghaExhibited.push(id);
      }
    }
  }
}

function noteGitlab(state: ParityState, jk: string, lc: string): void {
  if (jk.startsWith(".")) return; // a hidden job is a template, never run (GitLab semantics)
  if (RESERVED.includes(jk)) {
    if (!lc.startsWith(PREFIX)) return;
    const cand = lc.slice(PREFIX.length);
    if (state.allIds.includes(cand)) state.gitlabExhibited.push(cand);
    else
      fail(
        state,
        `untraceable job '${jk}' in .gitlab-ci.yml (gitlab) — annotation '${cand}' is not a capability id (R7)`,
      );
    return;
  }
  const id = attribute(state, jk, lc);
  if (id === "") {
    fail(
      state,
      `untraceable job '${jk}' in .gitlab-ci.yml (gitlab) — not a capability id and no valid '# ci-capability:' annotation (R7)`,
    );
  } else state.gitlabExhibited.push(id);
}

function harvestGitlab(state: ParityState): void {
  let text: string;
  let doc: YqNode;
  try {
    text = fs.readFileSync(state.gitlabCi, "utf8");
    doc = parse(text);
  } catch (e) {
    const multi = e instanceof YqParseError && e.kind === "multi-document";
    return inputGap(
      state.gitlabCi,
      multi ? "more than one YAML document is not supported" : "not valid YAML",
    );
  }
  if (tag(doc) !== "!!map" && tag(doc) !== "!!seq" && !isYqFalsy(doc))
    inputGap(state.gitlabCi, "the top level is a scalar, not a mapping");
  for (const [jk, lc] of pairs(doc, text, null, state.gitlabCi)) {
    if (jk !== "") noteGitlab(state, jk, lc);
  }
}

/** Engine presence (R11) and the harvest of both engines. */
export function traceability(state: ParityState): void {
  state.ghaPresent = workflowFiles(state.workflowsDir).length > 0;
  state.gitlabPresent = fs.existsSync(state.gitlabCi) && fs.statSync(state.gitlabCi).isFile();
  if (state.ghaPresent) harvestGha(state);
  if (state.gitlabPresent) harvestGitlab(state);
  groupChecks(state);
}

/** Arm 3 (R6): both engines' exhibited portable sets must cover the reference's. */
export function arm3(state: ParityState): void {
  const compare = (platform: string, exhibited: string[]): void => {
    for (const pid of state.portableIds) {
      if (pid !== "" && !exhibited.includes(pid))
        fail(
          state,
          `capability '${pid}' is in the reference portable set but absent from ${platform} (R6)`,
        );
    }
  };
  if (state.ghaPresent) compare("github-actions", state.ghaExhibited);
  if (state.gitlabPresent) compare("gitlab", state.gitlabExhibited);
}
