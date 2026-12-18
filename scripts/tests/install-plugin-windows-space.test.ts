// install-plugin-windows-space.test.ts — the fork-mode installers of Copilot CLI and Antigravity CLI on
// Windows when the render path holds a space (bug #2380, spec 0321 R11). The assistants are real `.cmd`
// shims on PATH, the way npm installs them, so the Windows launch planner (scripts/lib/worktree-claim/
// launch-windows.ts) runs for real: a call that does not pass `allowSpaces` for the render path is refused
// with "argument 3 ... is not a run of letters, digits and ...", and nothing is started. Windows only: the
// planner resolves `.cmd` files and `cmd.exe`; the POSIX legs of the same installers are in
// install-extension-inputs.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";

import type { EntryInput } from "../lib/extension/entry-ctx.ts";
import type { Io } from "../lib/extension/types.ts";
import { installAntigravityExtension } from "../lib/install/antigravity-plugin.ts";
import { installCopilotPlugin } from "../lib/install/copilot-plugin.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { minimalTree, writeTree } from "./lib/extension-trees.ts";

const SKIP = process.platform === "win32" ? false : "Windows only: the assistants are .cmd shims";
const NAME = "minimal";

const roots: string[] = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

interface Rig {
  readonly entry: EntryInput;
  /** Everything the installer printed, on both streams, for the assertion messages. */
  readonly printed: string[];
  readonly err: string[];
  /** `<root>\with space\render`: the render root, a path with a space in it. */
  readonly renderRoot: string;
  readonly treeDir: string;
  /** The argument lines the `.cmd` shim of `cli` logged. */
  calls(cli: string): string[];
}

function rig(): Rig {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-winspace-"));
  roots.push(root);
  const bin = path.join(root, "bin");
  fs.mkdirSync(bin);
  for (const cli of ["copilot", "agy"]) {
    fs.writeFileSync(
      path.join(bin, `${cli}.cmd`),
      `@echo off\r\necho %* >> "%~dp0..\\${cli}.argv"\r\nexit /b 0\r\n`,
    );
  }
  const repo = createFixtureTree();
  roots.push(repo.root);
  const treeDir = path.join(root, "archive", "dist", "extensions");
  writeTree(path.join(treeDir, "core", NAME), minimalTree());
  const home = path.join(root, "home");
  fs.mkdirSync(home);
  const err: string[] = [];
  const printed: string[] = [];
  const io: Io = {
    out: (line) => void printed.push(line),
    err: (line) => void (err.push(line), printed.push(line)),
    errRaw: (text) => void (err.push(text), printed.push(text)),
  };
  // Windows spells the variable `Path`: a second `PATH` key would lose to it in the planner's lookup.
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key.toLowerCase() !== "path") env[key] = value;
  }
  env["PATH"] = `${bin};${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32`;
  env["HOME"] = home;
  env["USERPROFILE"] = home;
  return {
    entry: {
      argv: [NAME],
      env,
      platform: "win32",
      entryFile: path.join(repo.root, "scripts", "install.ts"),
      io,
    },
    err,
    printed,
    renderRoot: path.join(root, "with space", "render"),
    treeDir,
    calls: (cli) => {
      const log = path.join(root, `${cli}.argv`);
      return fs.existsSync(log)
        ? fs
            .readFileSync(log, "utf8")
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line !== "")
        : [];
    },
  };
}

describe("a render path with a space, through a .cmd shim (bug #2380)", { skip: SKIP }, () => {
  it("copilot: the fork mode's call (no input about spaces) installs instead of being refused", async () => {
    const r = rig();
    const status = await installCopilotPlugin(r.entry, {
      treeDir: r.treeDir,
      renderRoot: r.renderRoot,
    });
    assert.equal(status, 0, r.printed.join("\n"));
    assert.deepEqual(r.err, []);
    assert.deepEqual(r.calls("copilot"), [`plugin install "${path.join(r.renderRoot, NAME)}"`]);
  });

  it("antigravity: the fork mode's call (no input about spaces) installs instead of being refused", async () => {
    const r = rig();
    const status = await installAntigravityExtension(r.entry, {
      treeDir: r.treeDir,
      renderRoot: r.renderRoot,
    });
    assert.equal(status, 0, r.printed.join("\n"));
    assert.deepEqual(r.err, []);
    assert.deepEqual(r.calls("agy"), [`plugin install "${path.join(r.renderRoot, NAME)}"`]);
  });
});
