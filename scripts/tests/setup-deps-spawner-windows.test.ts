// setup-deps-spawner-windows.test.ts — createSpawner on win32 with a .cmd shim (spec 0315 delta-09 R43): a header value
// with a space and a path with spaces are quoted and spawned, a cmd.exe operator is still refused. Split from
// setup-deps.test.ts to keep both files under the size limit. A fake runner records the spawn: nothing runs.

import assert from "node:assert/strict";
import type { SpawnSyncOptions } from "node:child_process";
import { describe, test } from "node:test";

import { createSpawner } from "../lib/setup/spawner.ts";

describe("createSpawner on win32 with a .cmd shim", () => {
  type Run = NonNullable<Parameters<typeof createSpawner>[1]>["run"];
  interface Seen {
    file: string;
    args: readonly string[];
    options: SpawnSyncOptions;
  }
  const recorder =
    (seen: Seen[]): NonNullable<Run> =>
    (file, args, options) => {
      seen.push({ file, args, options });
      return { status: 0, signal: null, output: [], pid: 1, stdout: "o", stderr: "e" };
    };

  test("win32: a header value with a space and a path with spaces, given to a .cmd, are quoted and spawned (spec 0315 delta-09 R43)", () => {
    const seen: Seen[] = [];
    const env = {
      PATH: "C:\\tools",
      PATHEXT: ".EXE;.CMD",
      ComSpec: "C:\\Windows\\System32\\cmd.exe",
    };
    const isFile = (candidate: string): boolean => candidate === "C:\\tools\\claude.CMD";
    const spawn = createSpawner(
      { env, platform: "win32", repoDir: "C:\\repo" },
      { run: recorder(seen), isFile },
    );

    const res = spawn(
      [
        "claude",
        "mcp",
        "add",
        "--header",
        "Authorization: Bearer x",
        "C:\\Program Files\\x y\\srv",
      ],
      { cwd: "C:\\repo" },
    );

    assert.equal(res.status, 0, res.stderr);
    assert.equal(seen.length, 1, "the .cmd is spawned, not refused");
    assert.equal(seen[0]?.file, "C:\\Windows\\System32\\cmd.exe");
    assert.deepEqual(seen[0]?.args, [
      "/d",
      "/s",
      "/c",
      '""C:\\tools\\claude.CMD" mcp add --header "Authorization: Bearer x" "C:\\Program Files\\x y\\srv""',
    ]);
    assert.equal(seen[0]?.options.windowsVerbatimArguments, true);
  });

  test("win32: a cmd.exe operator in an argument is still refused by createSpawner", () => {
    const seen: Seen[] = [];
    const spawn = createSpawner(
      { env: { PATH: "C:\\tools" }, platform: "win32", repoDir: "C:\\repo" },
      { run: recorder(seen), isFile: (c) => c === "C:\\tools\\claude.CMD" },
    );
    const res = spawn(["claude", "--header", "A b & calc"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /^Error: cannot run 'claude' on Windows/);
    assert.equal(seen.length, 0);
  });
});
