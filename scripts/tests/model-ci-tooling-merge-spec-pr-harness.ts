// model-ci-tooling-merge-spec-pr-harness.ts — shared scratch repo, stub `gh` and entry runner of the Linux
// merge-spec-pr tests (spec 0262 R14, R22; issue #2462). The stub is a POSIX sh script, the only `gh`
// on the child PATH; git and node are symlinked from the parent PATH into a separate directory.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const entry = path.join(repoRoot, "scripts", "merge-spec-pr.ts");

export const SKIP = process.platform === "win32";
export const VIEW_FIELDS = "id,number,isDraft,baseRefName,headRefOid";
export const MUTATION =
  "mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}){mergeQueueEntry{position state}}}";

export interface Box {
  work: string;
  bin: string;
  log: string;
  head: string;
}

export interface Result {
  status: number | null;
  out: string;
  err: string;
}

/** Per-case answers of the stub, passed through the environment. */
export interface Answers {
  viewOut?: string;
  viewStatus?: number;
  gqlOut?: string;
  gqlErr?: string;
  gqlStatus?: number;
}

const STUB = `#!/bin/sh
{ printf '%s\\n' '--CALL--'; for a in "$@"; do printf '%s\\n' "$a"; done; } >> "$STUB_LOG"
case "$1 $2" in
  "pr view") printf '%s' "$STUB_VIEW_OUT"; exit "\${STUB_VIEW_STATUS:-0}" ;;
  "api graphql") printf '%s' "$STUB_GQL_OUT"; printf '%s' "$STUB_GQL_ERR" >&2; exit "\${STUB_GQL_STATUS:-0}" ;;
  "pr merge") exit 7 ;;
esac
exit 99
`;

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
  });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

function which(tool: string): string {
  const r = spawnSync("which", [tool], { encoding: "utf8" });
  assert.equal(r.status, 0, `${tool} not found on the parent PATH`);
  return r.stdout.split("\n")[0] as string;
}

/** A scratch repo on `branch` holding specs/0999-x.md, plus the stub `gh` (or none) and the tools dir. */
export function withBox<T>(
  opts: { branch?: string; status?: string; stub?: boolean },
  body: (box: Box) => T,
): T {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "merge-spec-pr-")));
  try {
    const work = path.join(root, "work");
    const bin = path.join(root, "bin");
    const tools = path.join(root, "tools");
    for (const d of [path.join(work, "specs"), bin, tools]) fs.mkdirSync(d, { recursive: true });
    fs.symlinkSync(which("git"), path.join(tools, "git"));
    fs.symlinkSync(process.execPath, path.join(tools, "node"));
    if (opts.stub !== false) {
      fs.writeFileSync(path.join(bin, "gh"), STUB);
      fs.chmodSync(path.join(bin, "gh"), 0o755);
    }
    git(work, "init", "-q", "-b", opts.branch ?? "spec/0999-x");
    git(work, "config", "user.email", "t@example.com");
    git(work, "config", "user.name", "t");
    fs.writeFileSync(
      path.join(work, "specs", "0999-x.md"),
      `---\nid: "0999"\nslug: x\nstatus: ${opts.status ?? "approved"}\n---\n\nbody\n`,
    );
    git(work, "add", ".");
    git(work, "commit", "-q", "-m", "spec");
    const head = git(work, "rev-parse", "HEAD");
    return body({ work, bin, log: path.join(root, "gh-argv.log"), head });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export function writeQueueList(box: Box, text: string): void {
  fs.mkdirSync(path.join(box.work, "ci"), { recursive: true });
  fs.writeFileSync(path.join(box.work, "ci", "queue-protected-bases.txt"), text);
}

/** The `gh pr view` JSON of a pull request on `base`; overrides replace single fields. */
export function viewJson(box: Box, over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: "PR_node42",
    number: 42,
    isDraft: false,
    baseRefName: "main",
    headRefOid: box.head,
    ...over,
  });
}

/** Run the real entry with the stub as the only gh. */
export function runEntry(box: Box, args: string[], answers: Answers = {}): Result {
  const r = spawnSync(
    process.execPath,
    ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", entry, ...args],
    {
      cwd: box.work,
      encoding: "utf8",
      env: {
        PATH: `${box.bin}${path.delimiter}${path.join(path.dirname(box.bin), "tools")}`,
        HOME: path.dirname(box.work),
        GIT_CONFIG_NOSYSTEM: "1",
        STUB_LOG: box.log,
        STUB_VIEW_OUT: answers.viewOut ?? "",
        STUB_VIEW_STATUS: String(answers.viewStatus ?? 0),
        STUB_GQL_OUT: answers.gqlOut ?? "",
        STUB_GQL_ERR: answers.gqlErr ?? "",
        STUB_GQL_STATUS: String(answers.gqlStatus ?? 0),
      },
    },
  );
  return { status: r.status, out: r.stdout, err: r.stderr };
}

/** Every gh call, one argv array per call. Asserts the stub ran (the log exists) unless `none`. */
export function calls(box: Box, none = false): string[][] {
  if (none) {
    assert.equal(fs.existsSync(box.log), false, "gh was never called");
    return [];
  }
  assert.equal(fs.existsSync(box.log), true, "the stub gh ran");
  return fs
    .readFileSync(box.log, "utf8")
    .split("--CALL--\n")
    .slice(1)
    .map((c) => c.split("\n").slice(0, -1));
}

export const viewArgv = (...pr: string[]): string[] => ["pr", "view", ...pr, "--json", VIEW_FIELDS];
