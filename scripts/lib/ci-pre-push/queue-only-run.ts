// queue-only-run.ts — the run of `ci:queue-only`: the bounded pool on the host or in the container, the outcomes, the
//   failure blocks, the skip lines, the summary and the tree notice (spec 0279 R24e, R24f, R24g, R24i).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly).
// Exit: executeRun resolves 0 when no capability failed, 1 when one failed or an interruption stopped the run;
//   a fail-closed container error (R24i) propagates as the QueueOnlyError of the module that raised it.
// Finding format: every line starts with `ci-queue-only: `.

import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_YQ_VERSION } from "../build-ci/tools.ts";
import type { CapRecord } from "../ci-parity/state.ts";
import type * as DockerMod from "./queue-only-docker.ts";
import type * as ImageMod from "./queue-only-image.ts";
import type { Base } from "./queue-only-plan.ts";
import { declaredYq, type Mode } from "./queue-only-judge.ts";
import {
  hostRunner,
  installSignalHandlers,
  isStopping,
  runPool,
  settle,
  type HostRunnerOptions,
  type Outcome,
  type PoolResult,
} from "./queue-only-pool.ts";
import {
  failureBlock,
  line,
  progressLine,
  skipLine,
  ignoredNotice,
  removeNewIgnored,
  snapshotIgnored,
  snapshotTree,
  summaryLine,
  treeChanges,
  treeNotice,
} from "./queue-only-report.ts";
import { QueueOnlyError, type Runner } from "./queue-only-types.ts";

/** The lines of a failing capability's log that the console shows (R24f(iii)). */
export const TAIL_LINES = 40;

/** The container functions of queue-only-docker.ts and queue-only-image.ts that the run calls (R24i). */
export type ContainerApi = Pick<
  typeof DockerMod,
  | "dockerCli"
  | "preflight"
  | "ensureImage"
  | "PLATFORM"
  | "containerName"
  | "startContainer"
  | "prepareTree"
  | "containerRunner"
  | "removeContainer"
> &
  Pick<typeof ImageMod, "readPins" | "dockerfileText" | "imageTag" | "imageToolset" | "NODE_PIN">;

export interface RunDeps {
  out: (line: string) => void;
  logDir?: () => string;
  hostRunner?: (o: HostRunnerOptions) => Runner;
}

export interface RunArgs {
  d: RunDeps;
  env: NodeJS.ProcessEnv;
  top: string;
  base: Base;
  mode: Mode;
  /** The capabilities to run, longest first (R24e). */
  ordered: string[];
  jobs: number;
  timeoutS: number;
  /** The capabilities the judge skipped before the run (their skip lines were printed with the plan block). */
  judgeSkips: number;
  /** Container mode only: the API, the pins, the Docker function and the git common directory (R24i4). */
  container: ContainerApi | undefined;
  pins: ImageMod.QueueOnlyPins | undefined;
  dk: DockerMod.Docker | undefined;
  gitCommon: string;
  caps: ReadonlyMap<string, CapRecord>;
}

const readLog = (file: string): string => (existsSync(file) ? readFileSync(file, "utf8") : "");

function newLogDir(): string {
  try {
    return mkdtempSync(path.join(os.tmpdir(), "ci-queue-only-"));
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    throw new QueueOnlyError(
      `cannot create the log directory under ${os.tmpdir()}: ${why}; fix: free disk space or set TMPDIR`,
    );
  }
}

/** Runs the capabilities (host or container), then prints the failure blocks, the skips, the summary and the notice. */
export async function executeRun(x: RunArgs): Promise<number> {
  const { d, top, base, mode, ordered, container, dk, pins } = x;
  const logDir = (d.logDir ?? newLogDir)();
  const before = mode === "host" ? snapshotTree(top) : undefined;
  const ignoredBefore = mode === "host" ? snapshotIgnored(top) : undefined;
  let finished = 0;
  const onDone = (r: PoolResult): void => {
    finished += 1;
    d.out(progressLine(finished, ordered.length, r.id, r.code === 0 && !r.timedOut, r.seconds));
  };
  // The name is set before `docker run` starts, so a failed or interrupted start is removed too (R24i5).
  let name: string | undefined;
  let starting: Promise<void> = Promise.resolve();
  const cleanup = async (): Promise<void> => {
    if (container === undefined || dk === undefined || name === undefined) return;
    // a `docker run` in flight settles first, so the removal never races the create
    await starting.catch(() => undefined);
    await container.removeContainer(dk, name);
  };
  const started = Date.now();
  const uninstall = installSignalHandlers(cleanup, d.out);
  let results: PoolResult[];
  try {
    let runner: Runner;
    if (container !== undefined && dk !== undefined && pins !== undefined) {
      const built = await container.ensureImage(dk, pins);
      const how = built.built ? `built in ${built.seconds.toFixed(0)}s` : "present, reused";
      d.out(line(`image: ${built.tag} ${how}`));
      name = container.containerName();
      starting = container.startContainer(dk, { tag: built.tag, gitCommonDir: x.gitCommon, name });
      await starting;
      if (isStopping()) return 1;
      await container.prepareTree(dk, name, {
        targetSha: base.targetSha,
        headSha: base.headSha,
        ancestor: base.ancestor,
      });
      const yqVersionOf = (id: string): string => {
        const cap = x.caps.get(id);
        return cap === undefined ? DEFAULT_YQ_VERSION : declaredYq(cap);
      };
      runner = container.containerRunner(dk, name, {
        baseRef: base.mergeBase,
        timeoutS: x.timeoutS,
        yqVersionOf,
      });
    } else {
      const make = d.hostRunner ?? hostRunner;
      runner = make({ cwd: top, baseRef: base.mergeBase, timeoutS: x.timeoutS, env: x.env });
    }
    results = await runPool(ordered, x.jobs, runner, onDone, logDir);
  } finally {
    // the handlers stay installed until the removal ends: a signal during it still removes and exits 1
    await cleanup();
    uninstall();
  }
  if (isStopping()) return 1;
  const wallS = (Date.now() - started) / 1000;
  const outcomes: Outcome[] = results.map((r) => settle(r, readLog(r.logPath), mode));
  const failed = outcomes.filter((o) => o.status === "failed");
  for (const o of failed)
    for (const l of failureBlock(o.id, o.reason, o.logPath, readLog(o.logPath), TAIL_LINES))
      d.out(l);
  const reclassified = outcomes.filter((o) => o.status === "skipped");
  for (const o of reclassified) d.out(skipLine(o.id, o.reason, o.detail));
  d.out(
    summaryLine({
      passed: outcomes.filter((o) => o.status === "passed").length,
      failed: failed.length,
      skipped: x.judgeSkips + reclassified.length,
      wallS,
      sumS: outcomes.reduce((a, o) => a + o.seconds, 0),
    }),
  );
  if (failed.length > 0) d.out(line(`failed: ${failed.map((o) => o.id).join(", ")}`));
  if (before !== undefined)
    for (const l of treeNotice(treeChanges(before, snapshotTree(top)))) d.out(l);
  if (ignoredBefore !== undefined)
    for (const l of ignoredNotice(removeNewIgnored(top, ignoredBefore, snapshotIgnored(top))))
      d.out(l);
  return failed.length > 0 ? 1 : 0;
}
