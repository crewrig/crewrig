// queue-only-fake-docker.ts — a fake `docker` executable and a small fixture repository for the container mode of
// `ci:queue-only` (spec 0279 R24(i)): no real Docker, no network. The fake logs one JSON line per call (argv, the
// DOCKER_DEFAULT_PLATFORM, GIT_* and CREWRIG_* variables of its environment, the time, the stdin of `build`) and
// answers from a scenario file. A fake `task` on the same PATH records any host capability process.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { queueOnlyMain } from "../../lib/ci-pre-push/queue-only.ts";
import type { Probes } from "../../lib/ci-pre-push/queue-only-judge.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..", "..");

/** What the fake answers; every field is optional and defaults to success. */
export interface Scenario {
  imagePresent?: boolean;
  infoExit?: number;
  buildExit?: number;
  runExit?: number;
  /** Per capability id: the exit code, the output, and `hang` (block until a `rm` call is logged). */
  exec?: Record<string, { code?: number; out?: string; hang?: boolean }>;
  /** Per git subcommand run in the container (clone, checkout, merge): exit code and output. */
  git?: Record<string, { code?: number; out?: string }>;
  /** The output of `git diff --name-only --diff-filter=U`. */
  conflictFiles?: string[];
  npmExit?: number;
}

export interface Call {
  argv: string[];
  env: Record<string, string>;
  time: number;
  stdin?: string;
}

const FAKE = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const sc = JSON.parse(fs.readFileSync(path.join(root, "scenario.json"), "utf8"));
const log = path.join(root, "calls.jsonl");
const a = process.argv.slice(2);
const env = {};
for (const k of Object.keys(process.env))
  if (k === "DOCKER_DEFAULT_PLATFORM" || k.startsWith("GIT_") || k.startsWith("CREWRIG_")) env[k] = process.env[k];
const rec = { argv: a, env, time: Date.now() };
if (a[0] === "build") rec.stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(log, JSON.stringify(rec) + "\n");
const reply = (code, out) => { if (out) process.stdout.write(out); process.exit(code); };
const sub = a[0] === "image" ? "image" : a[0];
if (sub === "info") reply(sc.infoExit ?? 0, sc.infoExit ? "Cannot connect to the Docker daemon\n" : "");
if (sub === "image") reply(sc.imagePresent ? 0 : 1, "");
if (sub === "build") reply(sc.buildExit ?? 0, sc.buildExit ? "ERROR: failed to solve\n" : "");
if (sub === "run") reply(sc.runExit ?? 0, sc.runExit ? "docker: image cannot start\n" : "");
if (sub !== "exec") reply(0, "");
let i = 1;
while (a[i].startsWith("-")) i += 2;
const cmd = a.slice(i + 1);
if (cmd[0] === "git") {
  let j = 1;
  while (cmd[j] === "-c") j += 2;
  const g = (sc.git ?? {})[cmd[j]] ?? {};
  if (cmd[j] === "diff") reply(0, (sc.conflictFiles ?? []).join("\n") + "\n");
  reply(g.code ?? 0, g.out ?? "");
}
if (cmd.includes("npm")) reply(sc.npmExit ?? 0, "");
const id = cmd[cmd.length - 1].replace(/^ci:/, "");
const r = (sc.exec ?? {})[id] ?? {};
if (r.hang) {
  fs.writeFileSync(path.join(root, "hang-started"), id);
  const end = Date.now() + 15000;
  const timer = setInterval(() => {
    const seen = fs.readFileSync(log, "utf8").split("\n").some((l) => l.includes('"argv":["rm"'));
    if (seen || Date.now() > end) { clearInterval(timer); process.exit(137); }
  }, 30);
} else reply(r.code ?? 0, r.out ?? "");
`;

export interface FakeDocker {
  /** The directory to put alone on PATH: the fake `docker` (unless withDocker is false), `task` and `node`. */
  bin: string;
  root: string;
  /** An environment whose PATH is the fake bin only, plus `extra`. */
  env(extra?: NodeJS.ProcessEnv): NodeJS.ProcessEnv;
  calls(): Call[];
  /** One entry per `task` process the host started. */
  hostTasks(): string[];
  hangStarted(): boolean;
}

/** Creates the fake under `root` (a mkdtemp directory of the caller, who removes it). */
export function fakeDocker(
  root: string,
  scenario: Scenario = {},
  opts: { withDocker?: boolean } = {},
): FakeDocker {
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(root, "scenario.json"), JSON.stringify(scenario));
  if (opts.withDocker !== false) {
    fs.writeFileSync(path.join(bin, "docker"), FAKE, { mode: 0o755 });
  }
  const tasks = path.join(root, "host-tasks.log");
  fs.writeFileSync(path.join(bin, "task"), `#!/bin/sh\necho "$*" >> '${tasks}'\nexit 0\n`, {
    mode: 0o755,
  });
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  const lines = (file: string): string[] =>
    fs.existsSync(file)
      ? fs
          .readFileSync(file, "utf8")
          .split("\n")
          .filter((l) => l !== "")
      : [];
  return {
    bin,
    root,
    env: (extra = {}) => ({ PATH: bin, HOME: root, ...extra }),
    calls: () => lines(path.join(root, "calls.jsonl")).map((l) => JSON.parse(l) as Call),
    hostTasks: () => lines(tasks),
    hangStarted: () => fs.existsSync(path.join(root, "hang-started")),
  };
}

/** The decoded `docker exec` of a call: its `-e` variables, the working directory, the container and the command. */
export function execOf(c: Call): {
  env: Record<string, string>;
  cwd: string;
  name: string;
  cmd: string[];
} | null {
  if (c.argv[0] !== "exec") return null;
  const env: Record<string, string> = {};
  let cwd = "";
  let i = 1;
  while (c.argv[i]?.startsWith("-")) {
    const v = c.argv[i + 1] ?? "";
    if (c.argv[i] === "-e") env[v.slice(0, v.indexOf("="))] = v.slice(v.indexOf("=") + 1);
    if (c.argv[i] === "-w") cwd = v;
    i += 2;
  }
  return { env, cwd, name: c.argv[i] ?? "", cmd: c.argv.slice(i + 1) };
}

/** The capability id of a `task ci:<id>` exec, else null. */
export function capOf(c: Call): string | null {
  const e = execOf(c);
  const last = e?.cmd[e.cmd.length - 1] ?? "";
  return e !== null && e.cmd.includes("task") && last.startsWith("ci:") ? last.slice(3) : null;
}

export const CAP_IDS = [
  "cap-plain",
  "cap-yq443",
  "cap-yq-absent",
  "cap-ocr",
  "cap-fail",
  "cap-notice",
];

function capYaml(id: string, requires: string): string {
  return [
    `  - id: ${id}`,
    "    group: governance",
    `    name: "${id}"`,
    "    trigger:",
    "      - on: pull-request",
    "        branches: [main]",
    "      - on: push",
    "        branches: [main]",
    "    paths:",
    '      - "only-here/**"',
    "    portability: portable",
    `    requires:\n${requires}`,
    "    command:",
    `      - task ci:${id}`,
    "",
  ].join("\n");
}

const NODE = "      runtime: node@24\n";
const REFERENCE = `capabilities:\n${[
  capYaml("cap-plain", NODE),
  capYaml("cap-yq443", `${NODE}      tools: [yq]\n      yq: "4.44.3"\n`),
  capYaml("cap-yq-absent", `${NODE}      tools: [yq]\n      yq: "4.99.0"\n`),
  capYaml("cap-ocr", `${NODE}      tools: [tesseract]\n`),
  capYaml("cap-fail", NODE),
  capYaml("cap-notice", NODE),
].join("")}`;

export interface QueueRepo {
  dir: string;
  /** The HEAD of the branch (one commit past `base`, touching docs/x.md). */
  headSha: string;
  /** `main`: one commit past `base` as well, so it is not an ancestor of HEAD. */
  targetSha: string;
  /** The commit both were cut from: a ref named `base`, an ancestor of HEAD. */
  mergeBase: string;
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: cwd,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    },
  }).trim();

/** A mkdtemp-style fixture repository `dir` (created by the caller): the reference, the pins, node_modules. */
export function makeQueueRepo(
  dir: string,
  opts: { yqPin?: Record<string, string> } = {},
): QueueRepo {
  const put = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "user.email", "t@localhost");
  put("ci/capabilities/governance.yml", REFERENCE);
  put("ci/ci-durations.json", '{"method":"fixture","jobs":{}}\n');
  for (const f of ["task-pin.json", "yq-pin.json"])
    put(`ci/${f}`, fs.readFileSync(path.join(REPO, "ci", f), "utf8"));
  if (opts.yqPin !== undefined) put("ci/yq-pin.json", JSON.stringify(opts.yqPin));
  put(".gitignore", "node_modules\n");
  put("README.md", "base\n");
  fs.symlinkSync(path.join(REPO, "node_modules"), path.join(dir, "node_modules"));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "base");
  git(dir, "branch", "base");
  git(dir, "checkout", "-q", "-b", "feature");
  put("docs/x.md", "feature\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "feature");
  git(dir, "checkout", "-q", "main");
  put("main-only.md", "main\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "main moves on");
  git(dir, "checkout", "-q", "feature");
  return {
    dir,
    headSha: git(dir, "rev-parse", "HEAD"),
    targetSha: git(dir, "rev-parse", "main"),
    mergeBase: git(dir, "rev-parse", "base"),
  };
}

/** Host probes that never start a process: every capability has a task, the host has no tool at all. */
export function queueProbes(): () => Probes {
  return () => ({
    tasks: new Set(CAP_IDS),
    hasTool: () => false,
    mikefarahYq: false,
    hostYqVersion: "",
    yqVersions: [],
    nodeMajor: 26,
    pythonVersion: "",
    shallow: false,
  });
}

export interface LinuxRun {
  code: number;
  out: string[];
  err: string[];
  hostRuns: string[];
}

/** `queueOnlyMain(--linux ...)` in this process over the fixture, with the fake docker alone on PATH. */
export async function runLinux(
  repo: QueueRepo,
  fd: FakeDocker,
  args: string[],
  env: NodeJS.ProcessEnv = {},
): Promise<LinuxRun> {
  const out: string[] = [];
  const err: string[] = [];
  const hostRuns: string[] = [];
  const logDir = fs.mkdtempSync(path.join(fd.root, "logs-"));
  const code = await queueOnlyMain(["--linux", "--jobs", "3", ...args], {
    cwd: repo.dir,
    env: fd.env({ CREWRIG_PRE_PUSH_BASE: "main", ...env }),
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    probes: queueProbes(),
    hostRunner: () => (id) => {
      hostRuns.push(id);
      return Promise.resolve({ code: 0, timedOut: false });
    },
    logDir: () => logDir,
  });
  return { code, out, err, hostRuns };
}
