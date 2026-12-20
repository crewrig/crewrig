// queue-only-fixture.ts — mkdtemp repositories and a fake `task` for the ci:queue-only tests (spec 0279 R24, PLAN step 10).
//
// API:
//   makeRepo(opts)            a git repository on `main` with a self `origin`, a minimal ci/capabilities/ reference,
//                             ci/ci-durations.json, optional workflows, a `feature` branch carrying `branchFiles`
//                             (HEAD is that branch, or, with `merge`, a merge commit on `main` whose first parent is
//                             origin/main); a fake node_modules/js-yaml marker (ignored) satisfies the entry check
//   sharedRepo(opts)          makeRepo memoised per distinct options, for tests that leave the repository as they found it
//   cap(spec)                 the YAML text of one capability; groupFiles(specs) splits them into reference files
//   fakeTask, readCalls, capCalls, hermeticPath  re-exported from queue-only-fake-task.ts
//   runQ(top, argv, opts)     queueOnlyMain in-process with injected probes and an injected host runner
// Nothing here removes a path it did not create: every directory comes from makeSandbox (removed at file end).

import fs from "node:fs";
import path from "node:path";
import { queueOnlyMain, type QueueOnlyDeps } from "../../lib/ci-pre-push/queue-only.ts";
import type { Probes } from "../../lib/ci-pre-push/queue-only-judge.ts";
import type { RunOutcome } from "../../lib/ci-pre-push/queue-only-types.ts";
import { addSelfRemote, commitAll, git, initRepo, writeRel } from "./governance-git-fixture.ts";
import { makeSandbox } from "./governance-sandbox.ts";

export * from "./queue-only-fake-task.ts";

export interface CapSpec {
  id: string;
  /** Empty or absent: a standalone capability (never a queue member). */
  group?: string;
  /** Capability-level `paths`; default `never/**`, so the pull request run skips it (it is queue-only). */
  paths?: string[];
  /** Triggers: both by default. */
  push?: boolean;
  pr?: boolean;
  tools?: string[];
  runtime?: string[];
  yq?: string;
  historyFull?: boolean;
}

/** The YAML entry of one capability, in the shape of ci/capabilities/*.yml. */
export function cap(s: CapSpec): string {
  const triggers = [
    ...(s.pr === false ? [] : ["      - on: pull-request\n        branches: [main]\n"]),
    ...(s.push === false ? [] : ["      - on: push\n        branches: [main]\n"]),
  ].join("");
  const paths = `    paths:\n${(s.paths ?? ["never/**"]).map((p) => `      - "${p}"\n`).join("")}`;
  const req: string[] = [];
  if (s.runtime !== undefined) req.push(`      runtime: [${s.runtime.join(", ")}]\n`);
  if (s.tools !== undefined) req.push(`      tools: [${s.tools.join(", ")}]\n`);
  if (s.historyFull === true) req.push("      history-depth: full\n");
  if (s.yq !== undefined) req.push(`      yq: "${s.yq}"\n`);
  return (
    `  - id: ${s.id}\n${s.group ? `    group: ${s.group}\n` : ""}    name: "${s.id}"\n` +
    `    trigger:\n${triggers}${paths}    portability: portable\n` +
    `${req.length > 0 ? `    requires:\n${req.join("")}` : ""}    command:\n      - task ci:${s.id}\n`
  );
}

/** The reference files of `specs`: one `<group>.yml` per group, `standalone.yml` for the rest. */
export function groupFiles(specs: readonly CapSpec[]): Record<string, string> {
  const by = new Map<string, string[]>();
  for (const s of specs) {
    const name = s.group ? `${s.group}.yml` : "standalone.yml";
    by.set(name, [...(by.get(name) ?? []), cap(s)]);
  }
  return Object.fromEntries(
    [...by].map(([name, caps]) => [`ci/capabilities/${name}`, `capabilities:\n${caps.join("\n")}`]),
  );
}

export interface RepoOpts {
  caps: readonly CapSpec[];
  /** Job name -> p90 seconds, written to ci/ci-durations.json (default: no job). */
  durations?: Record<string, number>;
  /** Extra committed files of the base commit (workflows, ...), by repo-relative path. */
  baseFiles?: Record<string, string>;
  /** Files committed on `feature`, the branch changes. */
  branchFiles?: Record<string, string>;
  /** HEAD is a merge commit of `feature` on `main`, whose first parent is origin/main. */
  merge?: boolean;
  /** Skip the `origin` remote: the default target does not resolve. */
  noOrigin?: boolean;
}

export interface Repo {
  top: string;
  sha(rev: string): string;
}

export const durationsText = (jobs: Record<string, number>): string =>
  JSON.stringify({
    method: "fixture",
    jobs: Object.fromEntries(
      Object.entries(jobs).map(([k, p90]) => [
        k,
        { p50_s: 1, p90_s: p90, provisional: true, reason: "fixture" },
      ]),
    ),
  });

/** build.yml calling one `_ci-<group>.yml` per group, each hosting its capabilities as jobs keyed by id. */
export function workflowFiles(specs: readonly CapSpec[]): Record<string, string> {
  const groups = [...new Set(specs.flatMap((s) => (s.group ? [s.group] : [])))];
  const files: Record<string, string> = {
    ".github/workflows/build.yml": `name: build\non: push\njobs:\n${groups
      .map((g) => `  ${g}:\n    uses: ./.github/workflows/_ci-${g}.yml\n`)
      .join("")}`,
  };
  for (const g of groups)
    files[`.github/workflows/_ci-${g}.yml`] = `name: ${g}\non: workflow_call\njobs:\n${specs
      .filter((s) => s.group === g)
      .map(
        (s) => `  ${s.id}:\n    runs-on: ubuntu-latest\n    steps:\n      - run: task ci:${s.id}\n`,
      )
      .join("")}`;
  return files;
}

export function makeRepo(o: RepoOpts): Repo {
  const top = makeSandbox("queue-only-repo-");
  initRepo(top);
  const files: Record<string, string> = {
    ".gitignore": "node_modules/\n",
    "README.md": "base\n",
    ...groupFiles(o.caps),
    ...workflowFiles(o.caps),
    "ci/ci-durations.json": durationsText(o.durations ?? {}),
    ...o.baseFiles,
  };
  for (const [rel, text] of Object.entries(files)) writeRel(top, rel, text);
  writeRel(top, "node_modules/js-yaml/package.json", "{}\n");
  commitAll(top, "base");
  if (o.noOrigin !== true) addSelfRemote(top, "origin");
  git(top, ["checkout", "-q", "-b", "feature"]);
  for (const [rel, text] of Object.entries(o.branchFiles ?? { "README.md": "branch\n" }))
    writeRel(top, rel, text);
  commitAll(top, "branch work");
  if (o.merge === true) {
    git(top, ["checkout", "-q", "main"]);
    git(top, ["merge", "-q", "--no-ff", "-m", "merge feature", "feature"]);
  }
  return { top, sha: (rev) => git(top, ["rev-parse", rev]) };
}

const memo = new Map<string, Repo>();

/** makeRepo once per distinct options in this process: for tests that never change the repository. */
export function sharedRepo(o: RepoOpts): Repo {
  const key = JSON.stringify(o);
  const hit = memo.get(key) ?? makeRepo(o);
  memo.set(key, hit);
  return hit;
}

/** A task listing that has every task: the default of runQ. */
const ALL_TASKS = { has: () => true } as unknown as ReadonlySet<string>;

/** Probes of a machine that has everything (Node 26, python3 3.12, no shallow clone); `over` replaces fields. */
export const fullProbes = (over: Partial<Probes> = {}): Probes => ({
  tasks: ALL_TASKS,
  hasTool: () => true,
  mikefarahYq: true,
  hostYqVersion: "4.54.1",
  yqVersions: [],
  nodeMajor: 26,
  pythonVersion: "3.12",
  shallow: false,
  ...over,
});

export interface FakeRun {
  exit?: number;
  out?: string;
  sleepMs?: number;
  timedOut?: boolean;
}

export interface QRun {
  code: number;
  out: string[];
  err: string[];
  /** Capability ids in the order the injected runner started them. */
  ran: string[];
  maxActive: number;
  probesCalled: boolean;
  /** The options the host runner was built with. */
  runnerOpts: { baseRef: string; timeoutS: number; cwd: string }[];
}

/** queueOnlyMain on `top` with fakes: `runs` says how each capability ends (default: exit 0, no output). */
export async function runQ(
  top: string,
  argv: readonly string[],
  o: {
    env?: NodeJS.ProcessEnv;
    probes?: Probes;
    runs?: Record<string, FakeRun>;
    deps?: QueueOnlyDeps;
  } = {},
): Promise<QRun> {
  const r: QRun = {
    code: -1,
    out: [],
    err: [],
    ran: [],
    maxActive: 0,
    probesCalled: false,
    runnerOpts: [],
  };
  let active = 0;
  r.code = await queueOnlyMain(argv, {
    cwd: top,
    env: o.env ?? {},
    out: (l) => r.out.push(l),
    err: (l) => r.err.push(l),
    logDir: () => makeSandbox("queue-only-logs-"),
    hasDocker: () => false,
    probes: () => {
      r.probesCalled = true;
      return o.probes ?? fullProbes();
    },
    hostRunner: (opts) => {
      r.runnerOpts.push({ baseRef: opts.baseRef, timeoutS: opts.timeoutS, cwd: opts.cwd });
      return async (id, logPath): Promise<RunOutcome> => {
        const run = o.runs?.[id] ?? {};
        r.ran.push(id);
        r.maxActive = Math.max(r.maxActive, ++active);
        fs.writeFileSync(logPath, run.out ?? "");
        await new Promise((res) => setTimeout(res, run.sleepMs ?? 0));
        active--;
        return { code: run.exit ?? 0, timedOut: run.timedOut ?? false };
      };
    },
    ...o.deps,
  });
  return r;
}
