// test-select-fixtures.ts — mkdtemp git repositories for the spec 0325 shadow-decision suites. A fixture
// repository holds a Taskfile tree (Linux tasks and `windows-*` tasks), a reference with one capability
// per task and the scripts those tasks run, committed as the base; `commitChange` adds the head commit, so
// the base of a pull request is HEAD^1 as the gate reads it. Nothing is removed but the directories made here.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after } from "node:test";

const roots: string[] = [];
after(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

/** The environment of a git child: no GIT_* variable (a hook exports GIT_DIR). */
export const plainEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("GIT_")) delete env[k];
  return env;
};
// The worker and base readers spawn git from this process: keep them off a hook's repository too.
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];

export function git(dir: string, args: string[]): void {
  const r = spawnSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: dir, encoding: "utf8", env: plainEnv() },
  );
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

/** Writes `files` under `dir`; a null value deletes the file. */
export function writeFiles(dir: string, files: Record<string, string | null>): void {
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    if (text === null) {
      fs.rmSync(abs, { force: true });
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
}

/** A fresh repository holding `files`, committed as `base`. */
export function makeRepo(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "test-select-"));
  roots.push(dir);
  git(dir, ["init", "-q", "-b", "main"]);
  writeFiles(dir, files);
  git(dir, ["add", "--", ...Object.keys(files)]);
  git(dir, ["commit", "-q", "-m", "base"]);
  return dir;
}

/** The head commit: applies `files` (null deletes) on top of HEAD, so HEAD^1 is the base. */
export function commitChange(dir: string, files: Record<string, string | null>): void {
  writeFiles(dir, files);
  git(dir, ["add", "-A", "--", ...Object.keys(files)]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", "change"]);
}

/** One capability entry of ci/capabilities/standalone.yml; `select` is a YAML fragment or "". */
export function capEntry(id: string, paths: string[], select = ""): string {
  const list = paths.map((p) => `      - "${p}"\n`).join("");
  return (
    `  - id: ${id}\n    name: "${id}"\n    trigger:\n      - on: pull-request\n        branches: [main]\n` +
    `    portability: portable\n${paths.length > 0 ? `    paths:\n${list}` : ""}` +
    `${select === "" ? "" : `    select: ${select}\n`}    command:\n      - task ci:${id}\n`
  );
}

export const reference = (...entries: string[]): string => `capabilities:\n${entries.join("")}`;

/** A task running node tests. */
const task = (name: string, ...cmds: string[]): string =>
  `  ${name}:\n    cmds:\n${cmds.map((c) => `      - ${c}\n`).join("")}`;

/**
 * The base files of a fixture: capabilities `lin-a` and `lin-b` (Linux), `lin-c` (no `select`),
 * `win-a` (a `windows-*`-style task from taskfiles/ci/windows.yml, id `windows-a`) and `bare` (no
 * script entry). `lin-a` reaches scripts/lib/a.ts, `lin-b` scripts/lib/b.ts, both reach scripts/lib/shared.ts.
 */
export function baseFiles(): Record<string, string> {
  const sel = "{mode: shadow, reads: []}";
  return {
    "Taskfile.yml": "version: '3'\nincludes:\n  ci: ./taskfiles/ci.yml\n",
    "taskfiles/ci.yml":
      "version: '3'\nincludes:\n  gate: { taskfile: ./ci/gate.yml, flatten: true }\n" +
      "  windows: { taskfile: ./ci/windows.yml, flatten: true }\n",
    "taskfiles/ci/gate.yml": `version: '3'\ntasks:\n${task("lin-a", "node scripts/tests/a.test.ts")}${task("lin-b", "node scripts/tests/b.test.ts")}${task("lin-c", "node scripts/tests/c.test.ts")}${task("bare", "echo hi")}`,
    "taskfiles/ci/windows.yml": `version: '3'\ntasks:\n${task("windows-a", "node scripts/tests/w.test.ts")}`,
    "ci/capabilities/standalone.yml": reference(
      capEntry("lin-a", ["scripts/tests/a.test.ts"], sel),
      capEntry("lin-b", ["scripts/tests/b.test.ts"], sel),
      capEntry("lin-c", ["scripts/tests/c.test.ts"]),
      capEntry("windows-a", ["scripts/tests/w.test.ts"], sel),
      capEntry("bare", ["docs/**"], sel),
    ),
    "scripts/tests/a.test.ts": 'import "../lib/a.ts";\n',
    "scripts/tests/b.test.ts": 'import "../lib/b.ts";\n',
    "scripts/tests/c.test.ts": 'import "../lib/c.ts";\n',
    "scripts/tests/w.test.ts": 'import "../lib/w.ts";\n',
    "scripts/lib/a.ts": 'import "./shared.ts";\nexport const a = 1;\n',
    "scripts/lib/b.ts": 'import "./shared.ts";\nexport const b = 1;\n',
    "scripts/lib/c.ts": "export const c = 1;\n",
    "scripts/lib/w.ts": 'import "./shared.ts";\nexport const w = 1;\n',
    "scripts/lib/shared.ts": "export const shared = 1;\n",
    "scripts/lib/unrelated.ts": "export const u = 1;\n",
    "docs/readme.md": "docs\n",
    "package.json": '{"name":"fx"}\n',
  };
}

/**
 * `text` with `from` replaced by `to` once, inside the block of capability `id` (from its `  - id:` line to the next
 * capability). Two capabilities of one file can hold the same line, so an edit names its capability.
 */
export function inBlock(text: string, id: string, from: string, to: string): string {
  const at = text.indexOf(`  - id: ${id}\n`);
  if (at < 0) throw new Error(`no capability ${id}`);
  const next = text.indexOf("\n  - id: ", at + 1);
  const end = next < 0 ? text.length : next + 1;
  const block = text.slice(at, end);
  if (block.split(from).length !== 2) throw new Error(`one ${JSON.stringify(from)} in ${id}`);
  return text.slice(0, at) + block.replace(from, to) + text.slice(end);
}
