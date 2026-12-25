// skill-evals-model-rig.ts — the rig of the model tests (#2614, spec 0290 R31 as amended): one real-mode
// run of the skill `demo` through the stream-json stub `claude` and the real executor, and the readers of
// its output. Shared by skill-evals-model-runs.test.ts and skill-evals-model-judge.test.ts. No model call.

/* oxlint-disable typescript/no-unsafe-assignment, typescript/no-unsafe-member-access, typescript/no-unsafe-call, typescript/no-unsafe-argument, typescript/no-unsafe-return -- the runner output files are read back as untyped JSON */

import fs from "node:fs";
import path from "node:path";

import { ClaudeCodeExecutor } from "../../lib/skill-evals/executor/claude-code.ts";
import type { Executor } from "../../lib/skill-evals/executor/types.ts";
import type { RunReport } from "../../lib/skill-evals/run.ts";
import { writeModelStub } from "./skill-evals-model-stub.ts";
import type { ModelStubOptions } from "./skill-evals-model-stub.ts";
import { skillRel, tmpDir } from "./skill-evals-fixtures.ts";
import { makeRig } from "./skill-evals-run-rig.ts";
import type { Rig, RigOptions } from "./skill-evals-run-rig.ts";

export const TOKEN = "tok-secret-2614-token";
export const KEY = "sk-ant-secret-2614-key";

export type Creds = "token" | "session" | "api-key";

export interface Case {
  readonly stub?: ModelStubOptions;
  readonly creds?: Creds;
  readonly rig?: Partial<RigOptions>;
  /** Extra variables of the runner's environment (no credential variable of its own). */
  readonly env?: Record<string, string>;
  /** Overrides of `runEvals` options, e.g. `judgeConfigFile: ""` (the claude-cli judge with an API key). */
  readonly over?: Partial<Parameters<Rig["run"]>[0]>;
  /** The executor, built from the run's output directory (default: the real executor). */
  readonly executorFor?: (out: string) => Executor;
}

export interface Done {
  readonly rig: Rig;
  readonly bin: string;
  readonly bindir: string;
  readonly r: RunReport;
  cleanup(): void;
}

/** One real-mode run (not mock) of the skill `demo` through the stub `claude` and the real executor. */
export async function runStub(c: Case = {}): Promise<Done> {
  const bindir = tmpDir("skill-evals-model-bin-");
  const bin = writeModelStub(bindir, c.stub ?? {});
  const creds = c.creds ?? "token";
  const credEnv: Record<string, string> =
    creds === "token"
      ? { CLAUDE_CODE_OAUTH_TOKEN: TOKEN }
      : creds === "api-key"
        ? { ANTHROPIC_API_KEY: KEY }
        : {};
  const rig = makeRig({
    mock: false,
    useApiKey: creds === "api-key",
    ...c.rig,
    env: { ...credEnv, ...c.env, SKILL_EVALS_CLAUDE_BIN: bin },
  });
  const r = await rig.run({
    executor: c.executorFor !== undefined ? c.executorFor(rig.out) : new ClaudeCodeExecutor(),
    ...(creds === "api-key" ? { judgeConfigFile: "" } : {}),
    ...c.over,
  });
  return {
    rig,
    bin,
    bindir,
    r,
    cleanup: () => {
      rig.cleanup();
      fs.rmSync(bindir, { recursive: true, force: true });
    },
  };
}

export const resultsFile = (d: Done) =>
  path.join(d.rig.repo.root, skillRel("demo"), "evals", "results.json");
export const outFile = (d: Done, rel: string) => path.join(d.rig.out, rel);
export const readJson = (file: string): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
export const messagesOf = (d: Done) => d.r.results.flatMap((x) => x.messages).join("\n");

/** A base results file of the merge-base, complete enough for `verifyResults`. */
export const baseRecord = (executor: string, judge: string) => ({
  skill_name: "demo",
  content_hash: "0".repeat(64),
  runner_version: "3.0.0",
  executor_model: executor,
  judge_model: judge,
  effort: "medium",
  date: "2026-01-01T00:00:00.000Z",
  status: "pass",
  eval_pass_rate: 1,
  probe_pass_rate: null,
  base_eval_pass_rate: null,
  threshold: 0.8,
  tolerance: 1,
  evals_passed: 1,
  evals_total: 1,
  probes_passed: 0,
  probes_total: 0,
  executor_runs: 1,
  judge_calls: 1,
  cost_usd: 0.1,
});
