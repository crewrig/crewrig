// extension-run.ts — run the extension builders (the TypeScript entries) in a fixture root and
// collect what they produced (spec 0254 R22, R23). Shared by the golden, differential and
// Windows proofs so each compares exactly the same set of outputs.

import fs from "node:fs";
import path from "node:path";

import { buildMain } from "../../lib/extension/build-main.ts";
import { createFixtureTree } from "./build-fixture-tree.ts";
import type { FixtureTree, RunResult } from "./build-fixture-tree.ts";
import { writeTree } from "./extension-trees.ts";
import type { FileMap } from "./extension-trees.ts";

export type { FixtureTree, RunResult };

/** A fixture root with `subjects` written under `extensions/core/<name>/`. */
export function extensionRoot(subjects: Readonly<Record<string, FileMap>>): FixtureTree {
  const tree = createFixtureTree();
  for (const [name, files] of Object.entries(subjects)) {
    writeTree(path.join(tree.root, "extensions", "core", name), files);
  }
  return tree;
}

/** The skeleton container the `--check` run scans (an empty directory is enough). */
export function withSkeleton(tree: FixtureTree): void {
  fs.mkdirSync(path.join(tree.root, "extension-skeleton"), { recursive: true });
}

/** `node scripts/<script>.ts <args>` in the root (the TypeScript entry). */
export function runTs(tree: FixtureTree, script: string, args: readonly string[]): RunResult {
  // test-select: loads scripts/build-extension.ts, scripts/migrate-extension.ts
  return tree.run(args, { entry: `scripts/${script}.ts` });
}

/**
 * `build-extension <args>` in the root, in THIS process, on a build host reporting `platform` (the
 * `ctx.platform` the entry fills from `process.platform`). The only way a POSIX host exercises the
 * `win32` branch of the builder: the child-process entry of `runTs` always reports the real platform.
 */
export async function runBuildOn(
  tree: FixtureTree,
  args: readonly string[],
  platform: NodeJS.Platform,
): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const status = await buildMain({
    argv: args,
    env: process.env,
    platform,
    entryFile: path.join(tree.root, "scripts", "build-extension.ts"),
    io: {
      out: (line) => void out.push(`${line}\n`),
      err: (line) => void err.push(`${line}\n`),
      errRaw: (text) => void err.push(text),
    },
  });
  return { status, stdout: out.join(""), stderr: err.join("") };
}

/** Every regular file under `dir`, `/`-separated relative path to bytes; empty when absent. */
export function collectFiles(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (current: string, rel: string): void => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const next = rel === "" ? entry.name : `${rel}/${entry.name}`;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full, next);
      else if (entry.isFile()) out.set(next, fs.readFileSync(full));
    }
  };
  walk(dir, "");
  return out;
}

/**
 * The golden tree on disk: every file carries a `.golden` suffix, so no tracked file is a shell
 * script, a JavaScript file or a Markdown file for the ratchet and the linters (spec 0254 R22).
 * Returns the files under their real names.
 */
export function collectGolden(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const [rel, bytes] of collectFiles(dir)) {
    if (rel.endsWith(WIN32_OVERLAY)) continue;
    const text = bytes.subarray(0, SHEBANG_GUARD.length).equals(SHEBANG_GUARD)
      ? bytes.subarray(SHEBANG_GUARD.length)
      : bytes;
    out.set(rel.replace(/\.golden$/, ""), Buffer.from(text));
  }
  return out;
}

/**
 * The suffix of a win32 overlay golden, `<name>.win32.golden` beside `<name>.golden`: the bytes the
 * builder writes for `<name>` on a Windows build host when they differ from the base golden. Only the
 * Antigravity plugin's `hooks.json` has one (its command line carries `GUARDED_PREFIX` on `win32`;
 * spec 0258 requirement 17). `collectGolden` never returns an overlay as a file of its own.
 */
export const WIN32_OVERLAY = ".win32.golden";

/** The overlay files of the golden directory `dir`, under the real names of the files they replace. */
export function collectWin32Overlay(dir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const [rel, bytes] of collectFiles(dir))
    if (rel.endsWith(WIN32_OVERLAY)) out.set(rel.slice(0, -WIN32_OVERLAY.length), bytes);
  return out;
}

/**
 * The golden a build on `platform` must equal: the base golden, with each overlay file standing in
 * for the base file it names when `platform` is `win32`. Strict both ways: an overlay naming a file
 * the base does not hold is an error, and no other platform ever reads an overlay.
 */
export function expectedGolden(dir: string, platform: NodeJS.Platform): Map<string, Buffer> {
  const golden = collectGolden(dir);
  if (platform !== "win32") return golden;
  for (const [rel, bytes] of collectWin32Overlay(dir)) {
    if (!golden.has(rel)) throw new Error(`${dir}: the win32 overlay of ${rel} has no base golden`);
    golden.set(rel, bytes);
  }
  return golden;
}

/** What the ratchet sees as no shebang: a stored file that begins with `#!` is prefixed with this. */
export const SHEBANG_GUARD = Buffer.from("GOLDEN-STORED:");

/** The bytes to store for a golden file (see `SHEBANG_GUARD`). */
export function goldenBytes(bytes: Buffer): Buffer {
  return bytes.subarray(0, 2).toString("latin1") === "#!"
    ? Buffer.concat([SHEBANG_GUARD, bytes])
    : bytes;
}

/** The outputs of a full `--target all` build of `name`, by golden directory name. */
export function outputDirs(tree: FixtureTree, name: string): Readonly<Record<string, string>> {
  const r = tree.root;
  return {
    gemini: path.join(r, "build", "extensions", name),
    "claude-plugin": path.join(r, "extensions", "core", name, "dist-claude-plugin", name),
    "copilot-plugin": path.join(r, "dist-copilot-plugin", name),
    "antigravity-plugin": path.join(r, "dist-antigravity-plugin", name),
    gaps: path.join(r, "build", "gaps", name),
  };
}

/** Compare two file maps; returns the differences as readable lines (empty when equal). */
export function diffFiles(left: Map<string, Buffer>, right: Map<string, Buffer>): string[] {
  const out: string[] = [];
  for (const rel of [...new Set([...left.keys(), ...right.keys()])].sort()) {
    const a = left.get(rel);
    const b = right.get(rel);
    if (a === undefined) out.push(`only on the right: ${rel}`);
    else if (b === undefined) out.push(`only on the left: ${rel}`);
    else if (!a.equals(b)) out.push(`differs: ${rel}`);
  }
  return out;
}

/** Replace the root's physical and logical spellings with a fixed token in a message. */
export function normalise(text: string, tree: FixtureTree): string {
  const logical = tree.root.replace(/^\/private/, "");
  return text.split(tree.root).join("<ROOT>").split(logical).join("<ROOT>");
}
