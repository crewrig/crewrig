// service-program-lookup.test.ts — the programs that the service code starts by name resolve to ABSOLUTE paths only
// (spec 0319 R3): a relative PATH entry, the current directory among them, is never searched, and a program that is not
// found runs nothing. Each case plants its executables in a temporary directory; a planted program only writes a marker
// file, and no real program is started.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { defaultClaudeRemover } from "../lib/service/assistant-config.ts";
import { resolveInterpreter } from "../lib/service/chroma-launch.ts";
import { runProbe } from "../lib/service/doctor-pin.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "service-lookup-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/**
 * An executable `name` in `where`: when it runs it creates `marker` and prints `printed`. It uses only shell
 * builtins (`:` and `printf`), because a run under a stubbed PATH finds no other program.
 */
function plant(where: string, name: string, marker: string, printed = ""): void {
  fs.mkdirSync(where, { recursive: true });
  fs.writeFileSync(
    path.join(where, name),
    `#!/bin/sh\n: > '${marker}'\nprintf '%s' '${printed}'\n`,
    { mode: 0o755 },
  );
}

/** Run `body` with the current directory at `cwd`, and restore it. */
function inDir<T>(cwd: string, body: () => T): T {
  const was = process.cwd();
  process.chdir(cwd);
  try {
    return body();
  } finally {
    process.chdir(was);
  }
}

/** Run `body` with PATH set to `pathValue`, and restore it. */
function withPath<T>(pathValue: string, body: () => T): T {
  const was = process.env["PATH"];
  process.env["PATH"] = pathValue;
  try {
    return body();
  } finally {
    if (was === undefined) delete process.env["PATH"];
    else process.env["PATH"] = was;
  }
}

test("chroma-launch: a bare interpreter name is found on an absolute PATH entry, never in the current directory or a relative entry", () => {
  const cwd = path.join(root, "chroma-cwd");
  const abs = path.join(root, "chroma-abs");
  const marker = path.join(root, "chroma-marker");
  plant(cwd, "fake-python", marker);
  plant(path.join(cwd, "rel"), "fake-python", marker);
  plant(abs, "fake-python", marker);

  const found = inDir(cwd, () =>
    resolveInterpreter(
      "fake-python",
      { PATH: ["", ".", "rel", abs].join(path.delimiter) },
      "linux",
    ),
  );
  assert.equal(found, path.join(abs, "fake-python"));

  const relativeOnly = inDir(cwd, () =>
    resolveInterpreter("fake-python", { PATH: ["", ".", "rel"].join(path.delimiter) }, "linux"),
  );
  assert.equal(relativeOnly, undefined, "a relative PATH entry was searched");
});

test("assistant-config: the claude removal runs nothing when claude is not found, and runs the absolute one when it is", () => {
  const cwd = path.join(root, "claude-cwd");
  const empty = path.join(root, "claude-empty");
  const abs = path.join(root, "claude-abs");
  const marker = path.join(root, "claude-marker");
  fs.mkdirSync(empty, { recursive: true });
  plant(cwd, "claude", marker);
  plant(path.join(cwd, "rel"), "claude", marker);

  withPath(["", ".", "rel", empty].join(path.delimiter), () =>
    inDir(cwd, () => defaultClaudeRemover()),
  );
  assert.equal(fs.existsSync(marker), false, "a claude that is not on an absolute PATH entry ran");

  plant(abs, "claude", marker);
  withPath([empty, abs].join(path.delimiter), () => inDir(cwd, () => defaultClaudeRemover()));
  assert.equal(fs.existsSync(marker), true, "the absolute claude did not run");
});

test("doctor-pin: an interpreter that is not found runs nothing and gives the empty result of a failed spawn", () => {
  const cwd = path.join(root, "pin-cwd");
  const empty = path.join(root, "pin-empty");
  const abs = path.join(root, "pin-abs");
  const marker = path.join(root, "pin-marker");
  fs.mkdirSync(empty, { recursive: true });
  plant(cwd, "fake-python", marker, "probe=1");
  plant(path.join(cwd, "rel"), "fake-python", marker, "probe=1");

  // Not on any absolute PATH entry: no program runs and the probe text is empty, as for a spawn that fails.
  const notFound = inDir(cwd, () =>
    runProbe("fake-python", "pin.py", { PATH: ["", ".", "rel", empty].join(path.delimiter) }),
  );
  assert.equal(notFound, "");
  // An absolute path that is not there is the same failed spawn.
  assert.equal(runProbe(path.join(empty, "absent-python"), "pin.py", { PATH: empty }), "");
  assert.equal(fs.existsSync(marker), false, "a planted interpreter ran");

  // Found on an absolute PATH entry: it runs, and its output is the probe text.
  plant(abs, "fake-python", marker, "probe=1");
  assert.equal(
    runProbe("fake-python", "pin.py", { PATH: [empty, abs].join(path.delimiter) }),
    "probe=1",
  );
  assert.equal(fs.existsSync(marker), true);
});
