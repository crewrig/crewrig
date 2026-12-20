// queue-only.ts — the `ci:queue-only` orchestrator (spec 0279 R24, PLAN step 9): the options, the plan block, then the run.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-pre-push.ts queue-only [--list] [--linux]
//          [--jobs N] [--timeout S]        (task ci:queue-only -- <options>; never run directly)
// Exit: 0 no capability failed (skips and an empty plan never fail); 1 a capability failed, or a fail-closed case:
//   an unresolved base, an unreadable reference or durations file, a missing node_modules, task not on PATH, a bad
//   option, a log directory that cannot be created, a Docker failure with --linux, an interruption, an internal error.
// Finding format: every line starts with `ci-queue-only: `.
//
// Static imports are node: modules, the leaf modules of this package and type-only imports. Everything that reaches
// js-yaml (the reference reader, the job graph) loads by dynamic import() after the node_modules check, so a fresh
// worktree gets the fix-naming message, never ERR_MODULE_NOT_FOUND. The container modules load only for --linux.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_YQ_VERSION } from "../build-ci/tools.ts";
import type { CapRecord } from "../ci-parity/state.ts";
import { dirtyNotice } from "./hooks.ts";
import { NODE_PIN } from "./queue-only-image.ts";
import type { Base } from "./queue-only-plan.ts";
import type { HostRunnerOptions } from "./queue-only-pool.ts";
import {
  containerProbes,
  findOnPath,
  hostProbes,
  judge,
  type Mode,
  type Probes,
} from "./queue-only-judge.ts";
import { executeRun, type ContainerApi } from "./queue-only-run.ts";
import {
  hintLine,
  imageNodeLine,
  imageYqLine,
  line,
  linuxDirtyLine,
  planBlock,
  PREFIX,
  treeLine,
  yqLines,
  type PlanFacts,
  type SkipLine,
} from "./queue-only-report.ts";
import { QueueOnlyError, type Runner } from "./queue-only-types.ts";

/** Every dependency the orchestrator takes from outside; a test passes fakes, the entry passes none. */
export interface QueueOnlyDeps {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  out?: (line: string) => void;
  err?: (line: string) => void;
  probes?: (top: string, env: NodeJS.ProcessEnv) => Probes;
  hostRunner?: (o: HostRunnerOptions) => Runner;
  container?: () => Promise<ContainerApi>;
  hasDocker?: (env: NodeJS.ProcessEnv) => boolean;
  logDir?: () => string;
}

export interface Options {
  list: boolean;
  linux: boolean;
  jobs: number;
  timeoutS: number;
}

export const DEFAULT_TIMEOUT_S = 900;
const POSITIVE = /^[1-9]\d*$/;

/** The options of the subcommand (R24e, R24g). A leading `--` is ignored; an unknown or malformed option throws. */
export function parseOptions(
  argv: readonly string[],
  parallel = os.availableParallelism(),
): Options {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const opt: Options = {
    list: false,
    linux: false,
    jobs: Math.min(4, parallel),
    timeoutS: DEFAULT_TIMEOUT_S,
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--list") opt.list = true;
    else if (arg === "--linux") opt.linux = true;
    else if (arg === "--jobs" || arg === "--timeout") {
      const value = args[i + 1];
      if (value === undefined || !POSITIVE.test(value))
        throw new QueueOnlyError(
          `${arg} needs a positive integer${value === undefined ? "" : `, not '${value}'`}: fix: pass ${arg} ${arg === "--jobs" ? "2" : "900"}`,
        );
      i++;
      if (arg === "--jobs") opt.jobs = Number(value);
      else opt.timeoutS = Number(value);
    } else
      throw new QueueOnlyError(
        `unknown option '${arg}': fix: use --list, --linux, --jobs <N> or --timeout <seconds>`,
      );
  }
  return opt;
}

const msg = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A message with the prefix once: the container modules already prefix their own errors. */
const prefixed = (text: string): string => (text.startsWith(PREFIX) ? text : line(text));

function repoTop(cwd: string): string {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    throw new QueueOnlyError("not inside a git repository: run the task from a CrewRig checkout");
  }
}

async function loadContainer(): Promise<ContainerApi> {
  const [docker, image] = await Promise.all([
    import("./queue-only-docker.ts"),
    import("./queue-only-image.ts"),
  ]);
  return { ...docker, ...image };
}

/** The entry: `queueOnlyMain(argv)` returns the exit code and prints every line itself (R24f, R24g). */
export async function queueOnlyMain(
  argv: readonly string[],
  deps: QueueOnlyDeps = {},
): Promise<number> {
  const out = deps.out ?? ((l: string): void => void process.stdout.write(`${l}\n`));
  const err = deps.err ?? ((l: string): void => void process.stderr.write(`${l}\n`));
  try {
    return await run(argv, {
      ...deps,
      out,
      err,
      env: deps.env ?? process.env,
      cwd: deps.cwd ?? process.cwd(),
    });
  } catch (e) {
    err(prefixed(e instanceof QueueOnlyError ? e.message : `internal error: ${msg(e)}`));
    return 1;
  }
}

interface Resolved extends QueueOnlyDeps {
  env: NodeJS.ProcessEnv;
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

/** The plan of PLAN step 9: the base, the reference, the probes, the judge, the order, the plan block, then the run. */
async function run(argv: readonly string[], d: Resolved): Promise<number> {
  const opt = parseOptions(argv);
  const top = repoTop(d.cwd);
  if (!existsSync(path.join(top, "node_modules", "js-yaml", "package.json")))
    throw new QueueOnlyError(`node_modules is missing in ${top}: run task lint-bootstrap`);
  const plan = await import("./queue-only-plan.ts");
  const order = await import("./queue-only-order.ts");
  const mode: Mode = opt.linux ? "linux" : "host";

  const base: Base = plan.resolveBase(top, d.env);
  const dirty = dirtyNotice(top);
  if (dirty !== null) d.out(opt.linux ? linuxDirtyLine() : line(dirty));
  const ref = plan.loadReference(top);
  const durations = order.readDurations(top);
  const host = (d.probes ?? hostProbes)(top, d.env);

  // Container mode: the pins, the image tag, and the toolset the capabilities are judged against (R24i2, i3).
  const container = opt.linux ? await (d.container ?? loadContainer)() : undefined;
  const pins = container?.readPins(top);
  let probes = host;
  let tag = "";
  let yq = yqLines(host.hostYqVersion, DEFAULT_YQ_VERSION);
  if (container !== undefined && pins !== undefined) {
    const toolset = container.imageToolset();
    probes = containerProbes(host, toolset);
    tag = container.imageTag(container.dockerfileText(pins.task, pins.yq, container.PLATFORM));
    yq = [
      imageYqLine(toolset.yqVersions, DEFAULT_YQ_VERSION),
      imageNodeLine(container.PLATFORM, NODE_PIN.version),
    ];
  }

  const qp = await plan.planQueueOnly(ref.text, base.files);
  const caps = new Map<string, CapRecord>(ref.caps.map((c) => [c.id, c]));
  const skipped: SkipLine[] = [];
  const toRun: string[] = [];
  for (const id of qp.queueOnly) {
    const cap = caps.get(id);
    if (cap === undefined)
      throw new QueueOnlyError(`internal: capability '${id}' is not in the reference`);
    const s = judge(cap, probes, mode);
    if (s === null) toRun.push(id);
    else skipped.push({ id, reason: s.reason, detail: s.detail });
  }
  const names = order.hostJobNames(order.readRepoFile(top), toRun);
  for (const n of names.notices) d.out(line(`notice: ${n}`));
  const ordered = order.orderLongestFirst(toRun, names.jobOf, durations.jobs);
  const hasDocker =
    d.hasDocker ?? ((env: NodeJS.ProcessEnv): boolean => findOnPath("docker", env) !== null);
  const hint =
    !opt.linux && process.platform !== "linux" && hasDocker(d.env)
      ? hintLine(ordered.length)
      : null;

  const facts: PlanFacts = {
    mergeBase12: base.mergeBase.slice(0, 12),
    target: base.target,
    mode: container === undefined ? "host" : `linux-container ${tag}`,
    tree: treeLine(mode, base.headSha.slice(0, 12), base.targetSha.slice(0, 12), base.ancestor),
    yq,
    counts: {
      members: qp.members.length,
      selected: qp.prSelected.length,
      queueOnly: qp.queueOnly.length,
      toRun: ordered.length,
      skipped: skipped.length,
    },
    pool: opt.jobs,
    timeoutS: opt.timeoutS,
    skipped,
    hint,
  };
  const dk = container !== undefined && !opt.list ? container.dockerCli(d.env) : undefined;
  if (container !== undefined && dk !== undefined) await container.preflight(dk);
  for (const l of planBlock(facts)) d.out(l);
  if (opt.list) return 0;
  if (ordered.length === 0) {
    d.out(
      line(
        "nothing to run: every queue-only capability is skipped, or the queue-only set is empty",
      ),
    );
    return 0;
  }
  return executeRun({
    d,
    env: d.env,
    top,
    base,
    mode,
    ordered,
    jobs: opt.jobs,
    timeoutS: opt.timeoutS,
    judgeSkips: skipped.length,
    container,
    pins,
    dk,
    gitCommon: container === undefined ? "" : plan.gitCommonDir(top),
    caps,
  });
}
