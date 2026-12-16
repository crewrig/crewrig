// grouped.ts — spec 0049 R33: a GitHub job that holds several capabilities as named steps (spec 0047
// R1, spec 0283 R5). groupOf reads the shape, validateGroup checks the job-wide rules once per job,
// and checkGroupedMember runs the per-capability checks of one member step (R3, R4, R33 a, R27 in
// path-filters.ts). A job without a `mode: setup` step is not a group and never reaches this file.

import { fail } from "./findings.ts";
import { checkEnvKeys, checkGhaCache, checkRuntimes, CI_JOB, sortedUnique } from "./gha-arm.ts";
import type { JobRecord, StepRecord } from "./job-records.ts";
import type { CapRecord, ParityState } from "./state.ts";
import { aptPackagesForTools, DEFAULT_YQ_VERSION } from "../build-ci/tools.ts";
import { normalizeCmd } from "./probe-tokens.ts";

const CANCEL = "./.github/actions/cancel-on-failure";
/** Spec 0049 R33 (d): the install levels of the members, which must ascend along the steps. */
const LEVEL: Readonly<Record<string, number>> = { none: 0, "omit-dev": 1, ci: 2 };

export interface Group {
  checkout: StepRecord;
  setup: StepRecord;
  members: StepRecord[];
  cancel: StepRecord;
}

/**
 * The grouped shape of a job (R33): a Group, the cause when the job has a `mode: setup` step but is
 * not the required form, or null when it has none (an ordinary job).
 */
export function groupOf(rec: JobRecord): Group | string | null {
  const setups = rec.steps.filter((s) => s.uses === CI_JOB && s.withMode === "setup");
  if (setups.length === 0) return null;
  if (setups.length > 1) return "holds more than one mode: setup step";
  const [checkout, setup, ...rest] = rec.steps;
  if (checkout === undefined || !checkout.uses.includes("/checkout@"))
    return "does not start with actions/checkout";
  if (setup !== setups[0])
    return "has its mode: setup step somewhere other than after the checkout";
  const cancel = rest.pop();
  if (cancel === undefined || cancel.uses !== CANCEL) return "does not end with cancel-on-failure";
  if (rest.length === 0) return "holds no mode: run step";
  const bad = rest.findIndex((s) => s.uses !== CI_JOB || s.withMode !== "run" || s.name === "");
  if (bad >= 0) return `has step ${bad + 3} that is not a named mode: run step`;
  // A member that fails must not hide its siblings: each member carries `if: ${{ !cancelled() }}` (spec 0283 R5).
  const unguarded = rest.find((s) => s.ifExpr.replace(/\$\{\{|\}\}|\s/g, "") !== "!cancelled()");
  if (unguarded !== undefined)
    return `has member step '${unguarded.name}' without if: \${{ !cancelled() }}`;
  return { checkout, setup: setup as StepRecord, members: rest, cancel };
}

/** Spec 0049 R33 (b, c, d) and the step-scoped environment: rules of the whole job, checked once. */
export function validateGroup(
  state: ParityState,
  file: string,
  jobKey: string,
  rec: JobRecord,
  g: Group,
): void {
  const declaring = g.members.filter(
    (m) => (state.caps.find((c) => c.id === m.name)?.cacheLen ?? 0) !== 0,
  );
  if (declaring.length > 1)
    fail(
      state,
      `job '${jobKey}' in ${file} (github-actions) is a grouped job whose ${declaring.length} members declare a cache; at most one may (R33 b)`,
    );
  const outside: [string, string[]][] = [
    ["the job", rec.env],
    ["step 'setup'", g.setup.envKeys],
    ["step 'checkout'", g.checkout.envKeys],
    ["step 'cancel-on-failure'", g.cancel.envKeys],
  ];
  for (const [where, keys] of outside)
    if (keys.length > 0)
      fail(
        state,
        `job '${jobKey}' in ${file} (github-actions) is a grouped job but ${where} sets env; env is step-scoped to the member that needs it (R33 c)`,
      );
  let last = -1;
  for (const m of g.members) {
    const install = m.withInstall === "" ? "omit-dev" : m.withInstall;
    const level = LEVEL[install];
    if (level === undefined) {
      fail(
        state,
        `job '${jobKey}' in ${file} (github-actions) is a grouped job whose member step '${m.name}' passes install '${install}', not one of none, omit-dev, ci (R33 d)`,
      );
    } else if (level < last) {
      fail(
        state,
        `job '${jobKey}' in ${file} (github-actions) is a grouped job whose member step '${m.name}' passes install '${install}' after a higher level, so the installs do not ascend none, omit-dev, ci (R33 d)`,
      );
    } else last = level;
  }
}

/** Arm 1 for the member step `name` of the grouped job `rec`; a job that is not a valid group is reported by traceability. */
export function checkGroupedMember(
  state: ParityState,
  c: CapRecord,
  rec: JobRecord,
  jobKey: string,
  name: string,
): void {
  const g = groupOf(rec);
  if (g === null || typeof g === "string") return;
  const member = g.members.find((m) => m.name === name);
  if (member !== undefined) checkMember(state, c, g, jobKey, member);
}

/** The per-capability checks of one member step: R3 (its business step), the setup equality (R33 a), R4, install, gate, env and cache. */
function checkMember(
  state: ParityState,
  c: CapRecord,
  g: Group,
  jobKey: string,
  member: StepRecord,
): void {
  const id = c.id;
  const where = `job '${jobKey}' step '${member.name}'`;
  if (
    c.ncmd !== 1 ||
    normalizeCmd(c.cmds[0] ?? "") !== `task ci:${id}` ||
    member.withTask === "false"
  )
    fail(
      state,
      `capability '${id}' (github-actions): ${where} does not run 'task ci:${id}' as its one business step (R3)`,
    );
  const nodeRuntime = c.runtime.find((r) => r.startsWith("node@"));
  const wantNode = nodeRuntime === undefined ? "24" : nodeRuntime.slice(5);
  const gotNode = g.setup.withNode === "" ? "24" : g.setup.withNode;
  const pairs: [string, string, string][] = [
    ["node", gotNode.split(".")[0] ?? "", wantNode.split(".")[0] ?? ""],
    ["yq", g.setup.withYq, c.tools.includes("yq") ? c.yq || DEFAULT_YQ_VERSION : ""],
    ["python", g.setup.withPython, c.runtime.find((r) => r.startsWith("python@"))?.slice(7) ?? ""],
    [
      "apt",
      sortedUnique(g.setup.withApt.split(" ")).join(" "),
      aptPackagesForTools(c.tools).join(" "),
    ],
  ];
  for (const [what, got, want] of pairs)
    if (got !== want)
      fail(
        state,
        `capability '${id}' (github-actions): job '${jobKey}' setup step passes ${what} '${got}' but member step '${member.name}' requires '${want}' (R33 a)`,
      );
  const prov = {
    node: gotNode,
    python: g.setup.withPython,
    fetch: g.checkout.fetchDepth,
    tools: [] as string[],
  };
  if (g.setup.withTask !== "false") prov.tools.push("task");
  if (g.setup.withYq !== "") prov.tools.push("yq");
  prov.tools.push(
    ...sortedUnique(g.setup.withApt.split(" ")).map((p) =>
      p === "tesseract-ocr" ? "tesseract" : p,
    ),
  );
  checkRuntimes(state, c, prov);
  const wantInstall = c.install === "" ? "none" : c.install;
  const gotInstall = member.withInstall === "" ? "omit-dev" : member.withInstall;
  if (wantInstall !== gotInstall)
    fail(
      state,
      `capability '${id}' (github-actions): ${where} passes ci-job install '${gotInstall}' but the reference requires.install is '${wantInstall}' (spec 0283 R1)`,
    );
  const hasPaths = c.capPaths.length > 0 || c.triggers.some((t) => t.paths.length > 0);
  if (member.withGate === "false" && hasPaths)
    fail(
      state,
      `capability '${id}' (github-actions): ${where} passes ci-job gate 'false' but the reference declares paths: (the path gate must stay on)`,
    );
  checkEnvKeys(state, c, sortedUnique(member.envKeys));
  if (c.cacheLen !== 0)
    checkGhaCache(state, c, { nsteps: 1, steps: [member], env: [], stepEnv: [] });
}
