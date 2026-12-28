// ci-launcher-shards.test.ts — the launcher suites run in shards (ticket #2156): two Linux tasks (`crewrig-launcher-ts` and
// `crewrig-launcher-ts-b`, taskfiles/ci/modules.yml; `release-framework-modules-ts` runs their hook runner and install record
// suites, to balance the lanes, issue #2641; `crewrig-extension-ts` runs two more, issue #2641 step 7) and three Windows tasks
// (`windows-crewrig-launcher`, `-b` and `-c`, taskfiles/ci/windows.yml). `windows-crewrig-author` holds the author suites and some launcher suites, which it took to
// balance the four tasks (issue #2641). Asserted here: each task runs one test command with no flag, so a shard keeps the
// flags of the single task it came from; no file is named twice, and no file is in two tasks of a platform; the four Windows
// tasks hold the Linux files but the floor case, the authoring skill suite and the POSIX-only suite; the capabilities of the
// shards of a platform share their `paths:` and `requires`, so a change that starts one starts all. Read-only: the Taskfiles and the
// reference.
// The "at most one Linux capability runs a test file" rule is ci-linux-test-single-run.test.ts; "every test file is wired"
// is the test-wiring check; this file adds the Windows side and the shape of the shards.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import { docOf, readCapabilities, readReference } from "../lib/ci-parity/reference-read.ts";
import { yamlLib as yaml } from "./lib/yaml-lib.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const TESTS = path.join(REPO, "scripts", "tests");
const TEST_COMMAND = "node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test ";
const FILE_ARG = /^(?:\{\{\.REPO_DIR\}\}\/)?scripts\/tests\/(\S+\.ts)$/;

const LINUX = {
  taskfile: "taskfiles/ci/modules.yml",
  ids: ["crewrig-launcher-ts", "crewrig-launcher-ts-b"],
};
/** The Linux launcher suites that `release-framework-modules-ts` runs next to its own, by the start of their name. */
const MOVED = /^crewrig-(?:org-hook-runner|install-record)-/;
const FRAMEWORK = "release-framework-modules-ts";
/** The Linux task that runs two launcher suites next to its own (issue #2641, step 7); they still run on Windows in the launcher shards. */
const EXTENSION = "crewrig-extension-ts";
/** Those two suites, matched by name pattern and not listed by name: a listed name would make this file depend on them (test-select). */
const MOVED_TO_EXTENSION = /^crewrig-(?:manifest-closure|setup-install-record)\.test\.ts$/;
const WINDOWS = {
  taskfile: "taskfiles/ci/windows.yml",
  ids: ["windows-crewrig-launcher", "windows-crewrig-launcher-b", "windows-crewrig-launcher-c"],
};
/** The Windows tasks that hold the launcher and author suites: the three shards, and the author task with its own `paths:`. */
const WINDOWS_HOLDERS = { ...WINDOWS, ids: [...WINDOWS.ids, "windows-crewrig-author"] };
/**
 * The Linux files that none of these Windows tasks runs: the floor case (simulated versions below Node.js 24), the
 * organization authoring skill suite (windows-crewrig-extension, spec 0320 R5 to R21), and the POSIX-only suite of the
 * feedback route (a `python3` shim on a sh PATH, spec 0323 R5).
 */
const LINUX_ONLY = [
  "crewrig-launcher-floor.test.ts",
  "crewrig-author-skill.test.ts",
  "crewrig-feedback-routing.test.ts",
];

/** The files, relative to scripts/tests, that the one test command of a task names. */
function shardFiles(taskfile: string, id: string): string[] {
  const doc = yaml.load(fs.readFileSync(path.join(REPO, taskfile), "utf8")) as {
    tasks?: Record<string, { cmds?: unknown[] }>;
  } | null;
  const commands = (doc?.tasks?.[id]?.cmds ?? []).filter(
    (cmd): cmd is string => typeof cmd === "string" && cmd.includes("--test"),
  );
  assert.equal(commands.length, 1, `${id}: one test command`);
  const command = commands[0] as string;
  assert.ok(
    command.startsWith(TEST_COMMAND),
    `${id}: the command is \`${TEST_COMMAND.trim()}\`, no flag`,
  );
  return command
    .slice(TEST_COMMAND.length)
    .split(" ")
    .map((arg) => {
      const match = FILE_ARG.exec(arg);
      assert.ok(match !== null, `${id}: '${arg}' is not a file of scripts/tests`);
      return match[1] as string;
    });
}

const duplicates = (files: string[]): string[] =>
  files.filter((file, at) => files.indexOf(file) !== at);

function checkShards(platform: { taskfile: string; ids: string[] }): Map<string, string[]> {
  const shards = new Map(platform.ids.map((id) => [id, shardFiles(platform.taskfile, id)]));
  for (const [id, files] of shards) {
    it(`${id} names at least one file, none twice, and every file exists`, () => {
      assert.ok(files.length > 0);
      assert.deepEqual(duplicates(files), []);
      assert.deepEqual(
        files.filter((file) => !fs.existsSync(path.join(TESTS, file))),
        [],
      );
    });
  }
  it(`no file is in two of the ${platform.ids.length} shards`, () => {
    assert.deepEqual(duplicates([...shards.values()].flat()), []);
  });
  return shards;
}

describe("the Linux launcher shards", () => {
  const linux = checkShards({ ...LINUX, ids: [...LINUX.ids, FRAMEWORK, EXTENSION] });

  it(`the hook runner and install record suites run in ${FRAMEWORK} only`, () => {
    const named = fs.readdirSync(TESTS).filter((file) => MOVED.test(file));
    assert.ok(named.length > 0);
    assert.deepEqual(
      linux
        .get(FRAMEWORK)
        ?.filter((file) => MOVED.test(file))
        .sort(),
      named.sort(),
    );
  });

  it(`the two suites moved to ${EXTENSION} run there and in no other Linux task`, () => {
    const moved = (linux.get(EXTENSION) ?? []).filter((file) => MOVED_TO_EXTENSION.test(file));
    assert.equal(moved.length, 2, `${EXTENSION} names ${moved.length} of the two moved suites`);
    for (const file of moved) {
      const holders = [...linux].filter(([, files]) => files.includes(file)).map(([id]) => id);
      assert.deepEqual(holders, [EXTENSION], file);
    }
  });

  it("each launcher suite runs in exactly one Linux task", () => {
    // The Windows launcher and author tasks hold every suite of the shards but the LINUX_ONLY ones: together they name each launcher suite.
    const launcher = [
      ...WINDOWS_HOLDERS.ids.flatMap((id) => shardFiles(WINDOWS_HOLDERS.taskfile, id)),
      ...LINUX_ONLY,
    ];
    for (const file of new Set(launcher)) {
      const holders = [...linux].filter(([, files]) => files.includes(file)).map(([id]) => id);
      assert.equal(holders.length, 1, `${file} runs in ${holders.join(", ") || "no Linux task"}`);
    }
  });
});

describe("the Windows launcher and author tasks", () => {
  const windows = checkShards(WINDOWS_HOLDERS);

  it("hold the files of the Linux shards, but the floor case, the authoring skill suite and the POSIX-only suite", () => {
    const linux = [
      ...LINUX.ids.flatMap((id) => shardFiles(LINUX.taskfile, id)),
      ...shardFiles(LINUX.taskfile, FRAMEWORK).filter((file) => MOVED.test(file)),
      ...shardFiles(LINUX.taskfile, EXTENSION).filter((file) => MOVED_TO_EXTENSION.test(file)),
    ];
    assert.deepEqual(
      LINUX_ONLY.filter((file) => !linux.includes(file)),
      [],
      "the Linux shards run the floor case, the authoring skill suite and the POSIX-only suite",
    );
    assert.deepEqual(
      [...windows.values()].flat().sort(),
      linux.filter((file) => !LINUX_ONLY.includes(file)).sort(),
    );
  });
});

describe("the capabilities of the shards", () => {
  const capabilities = readCapabilities(docOf(readReference(REPO)));
  const shape = (id: string): string => {
    const cap = capabilities.find((candidate) => candidate.id === id);
    assert.ok(cap !== undefined, `${id} is a capability of the reference`);
    return JSON.stringify([
      cap.group,
      cap.port,
      cap.engine,
      cap.triggers,
      cap.capPaths,
      cap.runtime,
      cap.tools,
      cap.install,
    ]);
  };
  for (const platform of [LINUX, WINDOWS])
    it(`${platform.ids.join(", ")} share their triggers, paths and requires`, () => {
      const [first, ...others] = platform.ids as [string, ...string[]];
      for (const id of others) assert.equal(shape(id), shape(first), `${id} differs from ${first}`);
    });
});
