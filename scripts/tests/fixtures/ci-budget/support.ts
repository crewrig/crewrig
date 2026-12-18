// support.ts — shared helpers of the ci-budget tests (spec 0147 R39 to R46): throwaway git repositories that hold the
// fixture tree, a CLI runner, and an in-memory GitHub API that also answers over a loopback HTTP port.
// Not a test: imported by scripts/tests/ci-budget-check.test.ts and scripts/tests/ci-durations-refresh.test.ts.

import { execFile, execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Api, ApiResponse } from "../../../lib/release-pr.ts";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, "../../../..");
export const CHECK = path.join(repo, "scripts/ci-budget-check.ts");
export const REFRESH = path.join(repo, "scripts/ci-durations-refresh.ts");
const NODE = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];

export const fixture = (rel: string): string => fs.readFileSync(path.join(here, rel), "utf8");

/** The fixture tree as repository-relative files. */
export function treeFiles(): Record<string, string> {
  return {
    ".github/workflows/build.yml": fixture("workflows/build.yml"),
    ".github/workflows/_ci-lane.yml": fixture("workflows/_ci-lane.yml"),
    "ci/ci-budget.yml": fixture("ci-budget.yml"),
    "ci/ci-durations.json": fixture("ci-durations.json"),
  };
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      // A runner has no identity: every git call of these tests, `commit-tree` included, needs one.
      GIT_AUTHOR_NAME: "ci-budget-test",
      GIT_AUTHOR_EMAIL: "ci-budget-test@example.invalid",
      GIT_COMMITTER_NAME: "ci-budget-test",
      GIT_COMMITTER_EMAIL: "ci-budget-test@example.invalid",
    },
  }).trim();
}

export function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
}

export function commit(root: string, message: string): string {
  git(root, "add", "-A");
  git(
    root,
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.invalid",
    "commit",
    "-q",
    "-m",
    message,
  );
  return git(root, "rev-parse", "HEAD");
}

/** A git work tree with the fixture tree (plus `over`) committed on main; no remote. */
export function makeRepo(over: Record<string, string> = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ci-budget-"));
  git(root, "init", "-q", "-b", "main");
  write(root, { ...treeFiles(), ...over });
  commit(root, "base");
  return root;
}

/** Gives the repo an origin/main at HEAD, then a feature commit with `over`; returns the base commit. */
export function branchOff(root: string, over: Record<string, string>): string {
  const base = git(root, "rev-parse", "HEAD");
  git(root, "remote", "add", "origin", "https://example.invalid/o/r.git");
  git(root, "update-ref", "refs/remotes/origin/main", base);
  git(root, "checkout", "-q", "-b", "feature");
  write(root, over);
  commit(root, "feature");
  return base;
}

export interface Cli {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const key of [
    "BASE_REF",
    "CREWRIG_REPO_DIR",
    "GITHUB_STEP_SUMMARY",
    "GH_TOKEN",
    "GITHUB_TOKEN",
  ])
    if (!(key in extra)) delete env[key];
  return env;
}

export function runCheck(cwd: string, args: string[] = [], env: Record<string, string> = {}): Cli {
  const res = spawnSync(process.execPath, [...NODE, CHECK, ...args], {
    cwd,
    encoding: "utf8",
    env: cleanEnv(env),
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

/** Runs ci-durations-refresh.ts asynchronously, so that a loopback server in this process can answer. */
export function runRefresh(cwd: string, args: string[], env: Record<string, string>): Promise<Cli> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [...NODE, REFRESH, ...args],
      { cwd, encoding: "utf8", env: cleanEnv(env) },
      (error, stdout, stderr) => {
        const code =
          error === null ? 0 : (error as NodeJS.ErrnoException & { code?: unknown }).code;
        resolve({ status: typeof code === "number" ? code : 1, stdout, stderr });
      },
    );
  });
}

// ------------------------------------------------------------------------------------------ fake GitHub API

export interface RunRow {
  readonly id: number;
  readonly event: string;
  readonly head_branch: string;
  readonly created_at: string;
}
type JobRow = readonly [name: string, conclusion: string, seconds: number];

export interface Payload {
  readonly runs: readonly RunRow[];
  readonly jobs: Readonly<Record<string, readonly JobRow[]>>;
  readonly bad_gateway: readonly number[];
}

export const payload = (): Payload => JSON.parse(fixture("api-window.json")) as Payload;

export interface Call {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export interface FakeOptions {
  /** Pretend the refresh branch exists already. */
  readonly branchExists?: boolean;
  /** The number of an open refresh PR, if any. */
  readonly openPr?: number;
  /** HTTP status of the POST that opens the PR. */
  readonly createStatus?: number;
  /** HTTP status of the PATCH that updates the open refresh PR. */
  readonly updateStatus?: number;
  /** Jobs the listing claims in total_count, per run (to simulate a listing that is cut short). */
  readonly totalCount?: Readonly<Record<string, number>>;
  /** HTTP statuses that the first N calls to a path prefix answer before succeeding. */
  readonly flaky?: { readonly prefix: string; readonly statuses: readonly number[] };
}

const START = Date.parse("2026-12-10T00:00:00Z");

/** An in-memory GitHub API: the runs and jobs listings of a payload and the calls of the refresh PR. */
export class FakeGithub {
  readonly calls: Call[] = [];
  private readonly flakyLeft: number[];
  private readonly data: Payload;
  private readonly opts: FakeOptions;
  constructor(data: Payload, opts: FakeOptions = {}) {
    this.data = data;
    this.opts = opts;
    this.flakyLeft = [...(opts.flaky?.statuses ?? [])];
  }

  readonly api: Api = (method, path, body) => Promise.resolve(this.handle(method, path, body));

  handle(method: string, path: string, body?: unknown): ApiResponse {
    this.calls.push({ method, path, body });
    const flaky = this.opts.flaky;
    if (flaky !== undefined && path.includes(flaky.prefix) && this.flakyLeft.length > 0)
      return { status: this.flakyLeft.shift() ?? 500, body: { message: "flaky" } };
    const url = new URL(path, "https://api.invalid");
    const p = url.pathname.replace(/^\/repos\/[^/]+\/[^/]+/, "");
    const q = url.searchParams;
    if (method === "GET" && p === "/actions/workflows/build.yml/runs") return this.runs(q);
    const jobs = /^\/actions\/runs\/(\d+)\/jobs$/.exec(p);
    if (method === "GET" && jobs !== null) return this.jobs(jobs[1] ?? "", q);
    return this.pullFlow(method, p, url.search);
  }

  private runs(q: URLSearchParams): ApiResponse {
    const event = q.get("event");
    const page = Number(q.get("page") ?? "1");
    const per = Number(q.get("per_page") ?? "30");
    const all = this.data.runs
      .filter((r) => r.event === event)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return {
      status: 200,
      body: { total_count: all.length, workflow_runs: all.slice((page - 1) * per, page * per) },
    };
  }

  private jobs(runId: string, q: URLSearchParams): ApiResponse {
    if (this.data.bad_gateway.includes(Number(runId)))
      return { status: 502, body: { message: "Bad Gateway" } };
    const page = Number(q.get("page") ?? "1");
    const per = Number(q.get("per_page") ?? "30");
    const rows = this.data.jobs[runId] ?? [];
    const slice = rows
      .slice((page - 1) * per, page * per)
      .map(([name, conclusion, seconds], i) => ({
        name,
        conclusion,
        started_at: new Date(START + i * 1000).toISOString(),
        completed_at: new Date(START + i * 1000 + seconds * 1000).toISOString(),
      }));
    return {
      status: 200,
      body: { total_count: this.opts.totalCount?.[runId] ?? rows.length, jobs: slice },
    };
  }

  private pullFlow(method: string, p: string, search: string): ApiResponse {
    const key = `${method} ${p}`;
    if (key === "GET /git/ref/heads/main")
      return { status: 200, body: { object: { sha: "mainsha" } } };
    if (key === "GET /git/ref/heads/ci/durations-refresh")
      return this.opts.branchExists === true
        ? { status: 200, body: { object: { sha: "old" } } }
        : { status: 404, body: {} };
    if (key === "PATCH /git/refs/heads/ci/durations-refresh") return { status: 200, body: {} };
    if (key === "POST /git/refs") return { status: 201, body: {} };
    if (key === "GET /contents/ci/ci-durations.json")
      return { status: 200, body: { sha: "filesha" } };
    if (key === "PUT /contents/ci/ci-durations.json") return { status: 200, body: {} };
    if (key === "GET /pulls")
      return {
        status: 200,
        body: this.opts.openPr === undefined ? [] : [{ number: this.opts.openPr }],
      };
    if (key === `PATCH /pulls/${this.opts.openPr}`) {
      const status = this.opts.updateStatus ?? 200;
      return {
        status,
        body: status === 200 ? { html_url: "https://x/pr" } : { message: "denied" },
      };
    }
    if (key === "POST /pulls") {
      const status = this.opts.createStatus ?? 201;
      return {
        status,
        body: status === 201 ? { html_url: "https://x/new" } : { message: "denied" },
      };
    }
    if (key === "POST /actions/workflows/build.yml/dispatches") return { status: 204, body: null };
    return { status: 404, body: { message: `unexpected ${key}${search}` } };
  }

  count(method: string, prefix: string): number {
    return this.calls.filter((c) => c.method === method && c.path.includes(prefix)).length;
  }
}

/** Serves a FakeGithub on a loopback port; returns its base URL and a closer. */
export async function serve(
  fake: FakeGithub,
): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const answer = fake.handle(
        req.method ?? "GET",
        req.url ?? "/",
        text === "" ? undefined : (JSON.parse(text) as unknown),
      );
      res.writeHead(answer.status, { "content-type": "application/json" });
      res.end(answer.status === 204 ? "" : JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
