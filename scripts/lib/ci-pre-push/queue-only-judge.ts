// queue-only-judge.ts — the skip reasons of `ci:queue-only` (spec 0279 R24d, R24i2) and the probes they read.
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only.ts (never run directly).
// Exit: none. judge returns a Skip or null; hostProbes throws QueueOnlyError (R13b) when `task` is not runnable;
//   classifyOutput reads one finished capability's output (R24d7, R24i2).
// Finding format: a Skip is { reason, detail }; the caller prints `ci-queue-only: skipped <id> <reason>: <detail>`.
//
// Host mode judges against the host (hostProbes). Container mode judges against the image toolset (containerProbes),
// with the network reason off, since the install happens in a disposable container. The reasons are applied in the
// closed order of R24(d): the first that matches wins.

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_YQ_VERSION } from "../build-ci/tools.ts";
import type { CapRecord } from "../ci-parity/state.ts";
import { taskEnv } from "./run.ts";
import { QueueOnlyError, type SkipReason } from "./queue-only-types.ts";

/** Host: this checkout runs on the host. Container: the capability runs in the `--linux` image. */
export type Mode = "host" | "linux";

export interface Skip {
  reason: SkipReason;
  detail: string;
}

/** What the judge reads. Host probes fill it from the host; container mode replaces the machine-dependent part. */
export interface Probes {
  /** Capability ids that have a `ci:<id>` task (the `ci:` prefix removed). */
  tasks: ReadonlySet<string>;
  /** Whether a `requires.tools` entry is available: on the PATH the task sees, or in the image toolset. */
  hasTool(name: string): boolean;
  /** Whether the `yq` of the PATH is mikefarah's (container mode: always true, the image carries it). */
  mikefarahYq: boolean;
  /** The mikefarah `yq` version on the host PATH, without the `v`; "" when none (container mode: ""). */
  hostYqVersion: string;
  /** The mikefarah `yq` versions the image carries (ci/yq-pin.json); [] on the host. */
  yqVersions: readonly string[];
  /** The Node major of the runtime: this process on the host, the image Node in container mode. */
  nodeMajor: number;
  /** The "X.Y" of python3; "" when python3 is absent. */
  pythonVersion: string;
  /** True when the checkout is shallow (host-independent, so read on the host in both modes). */
  shallow: boolean;
}

/** The image toolset of queue-only-image.ts, as far as the judge needs it. */
export interface Toolset {
  hasTool(name: string): boolean;
  nodeMajor: number;
  pythonVersion: string;
  yqVersions: string[];
}

/** The Node major of the R13c floor: a runtime below it must be reproduced at exactly its own major. */
export const NODE_FLOOR_MAJOR = 24;

/** Capabilities that need the network or change the developer's own environment (R24d5), each with its reason. */
export const NETWORK_SKIPS: Readonly<Record<string, string>> = {
  mempalace:
    "its task runs `python3 -m pip install`, which changes the developer's own Python environment",
};

/**
 * Queue members that have no `ci:<id>` task by decision (R24d2), each with its reason: the job reads GitHub Actions
 * context (the run, its `needs`, the event, the forge API) that a checkout does not have, so a local task would run
 * nothing of what the job checks (the same fact is the `exception.evidence` of the capability), or a task would widen
 * the member's `paths:` through the spec 0325 proof and breach a budget class (#2506). Every other queue member has a
 * task (a test pins that closure).
 */
export const NO_TASK_REASONS: Readonly<Record<string, string>> = {
  "pr-scope":
    "it classifies the pull request from the GitHub event and looks up a draft run through the forge API, and feeds the `if:` of the build.yml callers: a checkout has none of that context",
  "ci-result":
    "it aggregates the `needs` context of the build.yml run, which only a GitHub Actions run has",
  "push-dedupe":
    "it looks for a green merge_group run of the pushed tree through the forge API and feeds the `if:` of the build.yml callers: a checkout has none of that context",
  // A task would put the member into the spec 0325 closure proof, widen its `paths:` and breach per_class_jobs (#2506).
  "check-feedback-routing":
    "a task would widen its paths: by 1 (package-lock.json) and breach the lockfile budget class, tracked in #2506",
  "test-harness-curate":
    "a task would widen its paths: by 33 script paths and breach the script-entry budget class, tracked in #2506",
  "runtime-foundations":
    "a task would widen its paths: by 19 script paths and breach the script-entry budget class, tracked in #2506",
};

/** The executable behind a `requires.tools` name, where the two differ. */
const TOOL_BINARY: Readonly<Record<string, string>> = { "markdownlint-cli": "markdownlint" };

/** The yq version a capability runs with: its `requires.yq`, else the default pin (R24d3a). */
export function declaredYq(cap: { readonly yq: string }): string {
  return cap.yq !== "" ? cap.yq : DEFAULT_YQ_VERSION;
}

const skip = (reason: SkipReason, detail: string): Skip => ({ reason, detail });

/** `a` compared to `b` as dotted numbers: negative, zero or positive. */
function compareVersions(a: string, b: string): number {
  const x = a.split(".").map(Number);
  const y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function missingTool(cap: CapRecord, p: Probes, mode: Mode): string | null {
  for (const tool of cap.tools) {
    if (!p.hasTool(tool))
      return mode === "host"
        ? `requires.tools '${tool}' is not on the PATH the task sees (node_modules/.bin first): install it, or run with --linux`
        : `requires.tools '${tool}' is not in the image toolset`;
    if (tool === "yq" && !p.mikefarahYq)
      return "requires.tools 'yq' is not the mikefarah yq on the PATH: install mikefarah/yq, or run with --linux";
  }
  if (mode === "linux" && !p.yqVersions.includes(declaredYq(cap)))
    return `requires.yq ${declaredYq(cap)} is not a version in ci/yq-pin.json, so the image has no yq of it`;
  return null;
}

function runtimeProblem(runtimes: readonly string[], p: Probes): string | null {
  for (const rt of runtimes) {
    if (rt.startsWith("node@")) {
      const major = Number(rt.slice("node@".length).split(".")[0]);
      if (!Number.isInteger(major)) return `runtime ${rt} has no readable major`;
      const below = major < NODE_FLOOR_MAJOR;
      if (below ? p.nodeMajor !== major : p.nodeMajor < major)
        return `${rt} needs Node ${major}${below ? " exactly (below the R13c floor)" : " or later"}, the Node here is ${p.nodeMajor}`;
    } else if (rt.startsWith("python@")) {
      const want = rt.slice("python@".length);
      if (p.pythonVersion === "") return `${rt} needs python3, and none is on the PATH`;
      if (compareVersions(p.pythonVersion, want) < 0)
        return `${rt} needs python3 ${want} or later, the python3 here is ${p.pythonVersion}`;
    } else {
      return `runtime ${rt} has no local probe`;
    }
  }
  return null;
}

/**
 * The first skip reason of R24(d) that matches `cap`, or null when the capability runs. Order: windows-only,
 * no-task, missing-tool, tool-version (host only), runtime-version, network (host only), shallow-history.
 */
export function judge(cap: CapRecord, p: Probes, mode: Mode): Skip | null {
  if (cap.id.startsWith("windows-"))
    return skip(
      "windows-only",
      "a Windows capability: only the merge queue runs it, from a Windows host",
    );
  if (!p.tasks.has(cap.id))
    return skip(
      "no-task",
      Object.hasOwn(NO_TASK_REASONS, cap.id)
        ? `no task by decision, only the queue run covers it: ${NO_TASK_REASONS[cap.id] ?? ""}`
        : `no task ci:${cap.id} is listed by task --list-all --json: the queue runs it, this checkout cannot`,
    );
  const missing = missingTool(cap, p, mode);
  if (missing !== null) return skip("missing-tool", missing);
  if (
    mode === "host" &&
    cap.yq !== "" &&
    cap.yq !== DEFAULT_YQ_VERSION &&
    p.hostYqVersion !== cap.yq
  )
    return skip(
      "tool-version",
      `requires.yq ${cap.yq}, the host yq is ${p.hostYqVersion || "not found"} (default pin ${DEFAULT_YQ_VERSION}): run with --linux`,
    );
  const runtime = runtimeProblem(cap.runtime, p);
  if (runtime !== null) return skip("runtime-version", runtime);
  if (mode === "host" && Object.hasOwn(NETWORK_SKIPS, cap.id))
    return skip("network", NETWORK_SKIPS[cap.id] ?? "");
  if (cap.historyDepth === "full" && p.shallow)
    return skip(
      "shallow-history",
      "requires.history-depth full, and this checkout is shallow: fetch the full history",
    );
  return null;
}

/** The mikefarah yq version of `text` (`yq --version`), or "" when the text is not mikefarah's. */
function mikefarahVersion(text: string): string {
  if (!text.includes("mikefarah")) return "";
  return /version v?(\d+\.\d+\.\d+)/.exec(text)?.[1] ?? "";
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The first executable named `bin` on the PATH of `env` (PATHEXT on win32), or null. */
export function findOnPath(bin: string, env: NodeJS.ProcessEnv): string | null {
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
  const dirs = (env[pathKey] ?? "").split(path.delimiter).filter((d) => d !== "");
  const exts =
    process.platform === "win32" ? ["", ...(env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";")] : [""];
  for (const dir of dirs)
    for (const ext of exts) {
      const file = path.join(dir, `${bin}${ext}`);
      if (isExecutable(file)) return file;
    }
  return null;
}

function probeOut(
  bin: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): string | null {
  const r = spawnSync(bin, [...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return r.error !== undefined || r.status !== 0 ? null : `${r.stdout}${r.stderr}`;
}

/** The names of a `task --list-all --json` document; anything else yields none. */
function taskNames(doc: unknown): string[] {
  if (typeof doc !== "object" || doc === null || !("tasks" in doc)) return [];
  const list: unknown = doc.tasks;
  if (!Array.isArray(list)) return [];
  return (list as unknown[]).flatMap((t) =>
    typeof t === "object" && t !== null && "name" in t && typeof t.name === "string"
      ? [t.name]
      : [],
  );
}

function listedTasks(top: string, env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const r = spawnSync("task", ["--list-all", "--json"], {
    cwd: top,
    env,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (r.error !== undefined)
    throw new QueueOnlyError(
      "task is not on PATH: install Task (https://taskfile.dev/installation/) at the version of ci/task-pin.json, then rerun",
    );
  if (r.status !== 0)
    throw new QueueOnlyError(
      `task --list-all --json failed (exit ${r.status}): ${r.stderr.split("\n")[0]}; fix the Taskfile it reads`,
    );
  let doc: unknown;
  try {
    doc = JSON.parse(r.stdout);
  } catch {
    throw new QueueOnlyError("task --list-all --json printed no JSON: fix the Taskfile it reads");
  }
  return new Set(
    taskNames(doc)
      .filter((n) => n.startsWith("ci:"))
      .map((n) => n.slice("ci:".length)),
  );
}

/** The host probes of host mode: the task list, the tools on the PATH the task sees, yq, python3 and the history. */
export function hostProbes(top: string, env: NodeJS.ProcessEnv = process.env): Probes {
  const run = taskEnv("", { cwd: top, env, draftRelax: false });
  const yq = probeOut("yq", ["--version"], top, run)?.trim() ?? "";
  const python = probeOut("python3", ["--version"], top, run) ?? "";
  const pyVersion = /Python (\d+\.\d+)/.exec(python)?.[1] ?? "";
  const hostVersion = mikefarahVersion(yq);
  return {
    tasks: listedTasks(top, run),
    hasTool: (name) => findOnPath(TOOL_BINARY[name] ?? name, run) !== null,
    mikefarahYq: yq.includes("mikefarah"),
    hostYqVersion: hostVersion,
    yqVersions: [],
    nodeMajor: Number(process.versions.node.split(".")[0]),
    pythonVersion: pyVersion,
    shallow: probeOut("git", ["rev-parse", "--is-shallow-repository"], top, run)?.trim() === "true",
  };
}

/** The probes of container mode: the host task list and history, the image toolset for everything else. */
export function containerProbes(host: Probes, toolset: Toolset): Probes {
  return {
    tasks: host.tasks,
    hasTool: (name) => toolset.hasTool(name),
    mikefarahYq: true,
    hostYqVersion: "",
    yqVersions: toolset.yqVersions,
    nodeMajor: toolset.nodeMajor,
    pythonVersion: toolset.pythonVersion,
    shallow: host.shallow,
  };
}

/** The NOTICE block of scripts/tests/lib/linux-only-notice.ts, which a golden suite prints where it skips itself. */
const NOTICE = /^NOTICE: task ci:[a-z0-9-]+ checked no golden on /m;

/**
 * Whether a finished capability's output says it checked nothing golden (R24d7, R24i2). Host mode: exit 0 with the
 * NOTICE is `linux-only-suites`. Container mode: the NOTICE means the image is not Linux, `not-linux`, whatever the exit.
 */
export function classifyOutput(
  log: string,
  mode: Mode,
  code: number,
): "linux-only-suites" | "not-linux" | null {
  if (!NOTICE.test(log)) return null;
  if (mode === "linux") return "not-linux";
  return code === 0 ? "linux-only-suites" : null;
}
