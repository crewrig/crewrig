// regen-taskfile-tree.ts — regenerates the taskfile-tree baseline fixtures from the task binary
// (issue #2139, PR 1). The fixtures record what `task` itself reports, so they are an oracle that
// does not depend on scripts/lib/taskfile-tree.ts.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/regen-taskfile-tree.ts [output-dir]
//   output-dir  where the fixtures are written (default: scripts/tests/fixtures/taskfile-tree). The
//               unit test passes a temporary directory, so it never touches the committed fixtures.
// CREWRIG_REPO_DIR overrides the root that task reads (default: the parent of scripts/), as
// check-taskfile-tree.ts does; the unit test points it at a small Taskfile fixture.
//
// Writes baseline-list-all.json ([{name, desc}]) and mapping.json ({name: defining Taskfile, relative
// to the root}), both sorted by name, and ci-list-all.baseline.txt verbatim from
// `task --color=false --list-all`. A file is written only when its bytes differ, and each written
// file is printed; a clean tree prints "nothing changed". Exit: 0 done, 1 task failed or printed
// something unexpected, 2 task is absent (or a usage error).

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isRecord, toPosix } from "./lib/taskfile-tree-parse.ts";
import { plainTaskEnv } from "./lib/taskfile-tree.ts";

const DEFAULT_OUT = path.join(import.meta.dirname, "tests", "fixtures", "taskfile-tree");
const envDir = process.env["CREWRIG_REPO_DIR"];
const repoDir = path.resolve(
  envDir !== undefined && envDir !== "" ? envDir : path.join(import.meta.dirname, ".."),
);

interface ListedTask {
  name: string;
  desc: string;
  file: string;
}

function runTask(args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync("task", ["--color=false", ...args], {
    cwd: repoDir,
    encoding: "utf8",
    env: plainTaskEnv(repoDir),
  });
}

function say(message: string): void {
  process.stdout.write(`regen-taskfile-tree: ${message}\n`);
}

function complain(message: string): void {
  process.stderr.write(`regen-taskfile-tree: ${message}\n`);
}

/** The tasks of `task --list-all --json`, sorted by name; undefined when the shape is unexpected. */
function parseListed(stdout: string): ListedTask[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed["tasks"])) {
    return undefined;
  }
  const tasks: ListedTask[] = [];
  for (const item of parsed["tasks"]) {
    if (!isRecord(item) || typeof item["name"] !== "string") {
      return undefined;
    }
    const location = item["location"];
    const taskfile = isRecord(location) ? location["taskfile"] : undefined;
    if (typeof taskfile !== "string") {
      return undefined;
    }
    const desc = typeof item["desc"] === "string" ? item["desc"] : "";
    tasks.push({
      name: item["name"],
      desc,
      file: toPosix(path.relative(repoDir, taskfile)),
    });
  }
  return tasks.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function main(argv: readonly string[]): number {
  if (argv.length > 1) {
    complain("usage: regen-taskfile-tree.ts [output-dir]");
    return 2;
  }
  const outDir = path.resolve(argv[0] ?? DEFAULT_OUT);

  const listed = runTask(["--list-all", "--json"]);
  if (listed.error !== undefined) {
    const code = (listed.error as NodeJS.ErrnoException).code;
    complain(
      code === "ENOENT"
        ? "task is not on PATH, so the fixtures cannot be regenerated"
        : `cannot run task: ${listed.error.message}`,
    );
    return code === "ENOENT" ? 2 : 1;
  }
  if (listed.status !== 0) {
    complain(`task --list-all --json exited ${String(listed.status)}: ${listed.stderr.trim()}`);
    return 1;
  }
  const tasks = parseListed(listed.stdout);
  if (tasks === undefined) {
    complain("task --list-all --json printed an unexpected shape");
    return 1;
  }

  const text = runTask(["--list-all"]);
  if (text.error !== undefined) {
    complain(`cannot run task: ${text.error.message}`);
    return 1;
  }
  if (text.status !== 0) {
    complain(`task --list-all exited ${String(text.status)}: ${text.stderr.trim()}`);
    return 1;
  }

  const outputs: [string, string][] = [
    ["baseline-list-all.json", jsonText(tasks.map((t) => ({ name: t.name, desc: t.desc })))],
    ["mapping.json", jsonText(Object.fromEntries(tasks.map((t) => [t.name, t.file])))],
    ["ci-list-all.baseline.txt", text.stdout],
  ];

  const written: string[] = [];
  for (const [file, content] of outputs) {
    const target = path.join(outDir, file);
    const bytes = Buffer.from(content, "utf8");
    if (existsSync(target) && readFileSync(target).equals(bytes)) {
      continue;
    }
    mkdirSync(outDir, { recursive: true });
    writeFileSync(target, bytes);
    written.push(target);
  }
  if (written.length === 0) {
    say(`nothing changed in ${outDir}`);
  }
  for (const target of written) {
    say(`wrote ${target}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
