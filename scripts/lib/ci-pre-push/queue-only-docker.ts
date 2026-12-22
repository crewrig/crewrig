// queue-only-docker.ts — the Docker side of `ci:queue-only --linux` (spec 0279 R24(i)1, R24(i)3 to R24(i)5).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only*.ts (never run directly). Every function takes the
//   Docker function `d` as a parameter, so a test drives it with a fake `docker` executable on PATH. No
//   function runs at import time, and no function falls back to the host.
// Exit: none; the functions throw QueueOnlyError naming the cause and the fix. removeContainer never throws.
// Finding format: the Runner appends the output of each exec to its log file; nothing is printed here.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { scrubGitEnv } from "../git-env.ts";
import {
  CI_HOME,
  IMAGE_PATH,
  dockerfileText,
  imageTag,
  nativePlatform,
  type Platform,
  type QueueOnlyPins,
} from "./queue-only-image.ts";
import { QueueOnlyError, type Runner } from "./queue-only-types.ts";

/** The platform of the image and the container: the engine's native one (#2502), computed once per process. */
export const PLATFORM: Platform = nativePlatform();
/** The clone the container works in (R24(i)4); the user of the image is `ci`, whose home holds it. */
export const WORK_DIR = `${CI_HOME}/w`;
/**
 * The Python user base of every exec (R24(i)5, #2531). `pip install packaging` runs as `ci` and lands in the user site
 * of that user base; the mempalace tests launch Python under a scratch `HOME`, which would move the default
 * (`~/.local`) away from it, so the base is fixed here and no longer follows `HOME`.
 */
export const PYTHON_USER_BASE = `${CI_HOME}/.local`;
/** The read-only mount of the host git common directory (R24(i)4). */
export const SOURCE_DIR = "/src.git";

/** One `docker` call: its argument list, optional stdin and environment; `code` is 127 when docker is not on PATH. */
export type Docker = (
  args: string[],
  opts?: { input?: string; env?: NodeJS.ProcessEnv },
) => Promise<{ code: number; out: string }>;

/** The image of a run: its tag, whether this run built it, and the build seconds (0 when the tag was present). */
export interface EnsuredImage {
  tag: string;
  built: boolean;
  seconds: number;
}

/** The tree of a run (R24(i)4): the target and HEAD commits, and whether the target is already an ancestor of HEAD. */
export interface TreeSpec {
  targetSha: string;
  headSha: string;
  ancestor: boolean;
}

export interface RunnerOptions {
  /** The merge-base SHA computed on the host, exported as BASE_REF (R24(e)). */
  baseRef: string;
  /** The bound of one capability, in seconds, passed to `timeout` inside the container. */
  timeoutS: number;
  /** The yq version a capability declares (`requires.yq`), else the default pin. */
  yqVersionOf: (id: string) => string;
}

/** The last `n` lines of a tool output, for an error message. */
function tail(out: string, n = 5): string {
  const lines = out.split("\n").filter((l) => l.trim() !== "");
  return lines.slice(-n).join(" | ") || "no output";
}

/**
 * The real `docker` CLI: an argument array, never a shell; `GIT_*` removed; DOCKER_DEFAULT_PLATFORM set on
 * every call, so the subcommands with no `--platform` flag (exec, rm, info, image inspect) resolve the same platform.
 */
export function dockerCli(env: NodeJS.ProcessEnv = process.env): Docker {
  return (args, opts) =>
    new Promise((resolve) => {
      const callEnv = scrubGitEnv({ ...env, ...(opts?.env ?? {}) });
      callEnv["DOCKER_DEFAULT_PLATFORM"] = PLATFORM;
      let out = "";
      const child = spawn("docker", args, { env: callEnv, stdio: ["pipe", "pipe", "pipe"] });
      child.stdin.on("error", () => undefined);
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (out += d.toString()));
      child.on("error", (err) => resolve({ code: 127, out: `${out}${err.message}\n` }));
      child.on("close", (code) => resolve({ code: code ?? 1, out }));
      child.stdin.end(opts?.input ?? "");
    });
}

/** `docker info`: a missing binary and an unreachable daemon both fail closed, each with its own fix (R24(i)1). */
export async function preflight(d: Docker): Promise<void> {
  const r = await d(["info"]);
  if (r.code === 0) return;
  if (r.code === 127)
    throw new QueueOnlyError(
      "ci-queue-only: docker is not on PATH; install Docker (Docker Desktop or Docker Engine) and put its docker command on PATH",
    );
  throw new QueueOnlyError(
    `ci-queue-only: the Docker daemon is unreachable (docker info exited ${r.code}: ${tail(r.out, 2)}); start Docker and run again`,
  );
}

/**
 * Builds the image only when `docker image inspect` does not find its tag (R24(i)3). The Dockerfile text is
 * piped on stdin, so no file is written under the repository.
 */
export async function ensureImage(d: Docker, pins: QueueOnlyPins): Promise<EnsuredImage> {
  const text = dockerfileText(pins.task, pins.yq, PLATFORM);
  const tag = imageTag(text);
  if ((await d(["image", "inspect", tag])).code === 0) return { tag, built: false, seconds: 0 };
  const started = Date.now();
  const r = await d(["build", "--platform", PLATFORM, "-t", tag, "-"], { input: text });
  const seconds = (Date.now() - started) / 1000;
  if (r.code !== 0)
    throw new QueueOnlyError(
      `ci-queue-only: the image build failed (docker build exited ${r.code}: ${tail(r.out)}); check the network to ubuntu:24.04, nodejs.org and github.com, then run again`,
    );
  return { tag, built: true, seconds };
}

/** A container name unique per process and per run (R24(i)5). The caller registers it for removal before the start. */
export function containerName(): string {
  return `crewrig-queue-only-${process.pid}-${randomBytes(4).toString("hex")}`;
}

/**
 * Starts the container of one run under `name` (from containerName), with the host git common directory mounted
 * read-only (R24(i)5). `sleep infinity` keeps it alive for the exec calls. A failed run may still have created the
 * container, so the caller removes `name` on every path.
 */
export async function startContainer(
  d: Docker,
  opts: { tag: string; gitCommonDir: string; name: string },
): Promise<void> {
  const r = await d([
    "run",
    "-d",
    "--init",
    "--platform",
    PLATFORM,
    "--name",
    opts.name,
    "-v",
    `${opts.gitCommonDir}:${SOURCE_DIR}:ro`,
    opts.tag,
    "sleep",
    "infinity",
  ]);
  if (r.code !== 0)
    throw new QueueOnlyError(
      `ci-queue-only: the container did not start (docker run exited ${r.code}: ${tail(r.out)}); check the image with docker image inspect ${opts.tag}, then run again`,
    );
}

/**
 * Makes the tree the merge queue runs (R24(i)4): a plain clone of the mounted repository (one copy, never
 * shared), the target checked out detached, then HEAD merged into it. An ancestor target means the tree
 * is HEAD. A conflict names the files and fails closed; no fallback to HEAD alone. `npm ci` runs last,
 * under a bound, so a stalled registry is a named failure and not a hang.
 */
export async function prepareTree(d: Docker, name: string, t: TreeSpec): Promise<void> {
  const exec = (cwd: string, argv: string[]): Promise<{ code: number; out: string }> =>
    d(["exec", "-e", `PWD=${cwd}`, "-w", cwd, name, ...argv]);
  let r = await exec(CI_HOME, ["git", "clone", "--no-checkout", SOURCE_DIR, WORK_DIR]);
  if (r.code !== 0)
    throw new QueueOnlyError(
      `ci-queue-only: the clone of the repository into the container failed (exit ${r.code}: ${tail(r.out)}); check the repository and run again`,
    );
  const checkout = t.ancestor ? t.headSha : t.targetSha;
  r = await exec(WORK_DIR, ["git", "checkout", "--detach", checkout]);
  if (r.code !== 0)
    throw new QueueOnlyError(
      `ci-queue-only: commit ${checkout.slice(0, 12)} is not in the repository (checkout exited ${r.code}); fetch the base (git fetch origin) and run again`,
    );
  if (!t.ancestor) {
    const identity = ["-c", "user.name=queue-only", "-c", "user.email=queue-only@localhost"];
    r = await exec(WORK_DIR, ["git", ...identity, "merge", "--no-edit", t.headSha]);
    if (r.code !== 0) {
      const unmerged = await exec(WORK_DIR, ["git", "diff", "--name-only", "--diff-filter=U"]);
      const files = unmerged.out.split("\n").filter((f) => f !== "");
      const list = files.length > 0 ? files.join(", ") : "an unknown set of files";
      throw new QueueOnlyError(
        `ci-queue-only: merging HEAD into the target conflicts in ${list}; rebase the branch onto the base, or merge the base into it, resolve the conflicts, commit, and run again`,
      );
    }
  }
  r = await exec(WORK_DIR, ["timeout", "--kill-after=10", "600", "npm", "ci"]);
  if (r.code !== 0)
    throw new QueueOnlyError(
      `ci-queue-only: npm ci in the container failed or stalled (exit ${r.code}, bound 600 s: ${tail(r.out)}); check the network to the npm registry and run again`,
    );
}

/**
 * The Runner of the pool (R24(i)5): one `docker exec` per capability, `task ci:<id>` under `timeout` inside
 * the container, with the environment of R24(i)5 and no CREWRIG_PR_DRAFT or GIT_* variable. Exit 124 is a
 * timeout; 137 is a timeout only when the elapsed time reached the bound, else a kill (out of memory).
 */
export function containerRunner(d: Docker, name: string, o: RunnerOptions): Runner {
  return async (id, logPath) => {
    const started = Date.now();
    const r = await d([
      "exec",
      "-e",
      `PWD=${WORK_DIR}`,
      "-e",
      `BASE_REF=${o.baseRef}`,
      "-e",
      "PIP_BREAK_SYSTEM_PACKAGES=1",
      "-e",
      `PYTHONUSERBASE=${PYTHON_USER_BASE}`,
      "-e",
      `PATH=/opt/yq/${o.yqVersionOf(id)}:${IMAGE_PATH}`,
      "-w",
      WORK_DIR,
      name,
      "timeout",
      "--kill-after=10",
      String(o.timeoutS),
      "task",
      `ci:${id}`,
    ]);
    await appendFile(logPath, r.out);
    const elapsed = (Date.now() - started) / 1000;
    const timedOut = r.code === 124 || (r.code === 137 && elapsed >= o.timeoutS);
    return { code: r.code, timedOut };
  };
}

/** `docker rm -f` of the run's container; best effort, never throws (R24(i)5). */
export async function removeContainer(d: Docker, name: string): Promise<void> {
  try {
    await d(["rm", "-f", name]);
  } catch {
    // the container is gone or was never created: nothing else to clean up
  }
}
