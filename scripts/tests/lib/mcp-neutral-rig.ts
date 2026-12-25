// mcp-neutral-rig.ts — the fork-mode rig of the neutral MCP declaration tests (spec 0315 delta-07 R33 to R35):
// a scratch repository holding `artifacts/<tier>/mcp-servers/*.json`, a scratch HOME, and `runOverlayLoop` over
// them. `claude` is a file on PATH behind the spawn seam (it records every argument list and accepts all of them,
// including the remote `--transport` shape that `assertAddArgv` of claude-add-argv.ts does not know). Not a test file.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Io } from "../../lib/extension/types.ts";
import { runOverlayLoop } from "../../lib/manage/overlay-loop.ts";
import type { LoopResult } from "../../lib/manage/overlay-loop.ts";
import { newPlaceCtx } from "../../lib/manage/place.ts";
import type { CliDescriptor } from "../../lib/manage/types.ts";

const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "mcp-neutral-")));
let n = 0;

export function disposeForks(): void {
  fs.rmSync(work, { recursive: true, force: true });
}

/** The printed forms of the scratch root: as made, its real path, and as `os.tmpdir()` joins it (macOS `/var`). */
export const scratchRoots: readonly string[] = [
  ...new Set([work, fs.realpathSync.native(work), path.join(os.tmpdir(), path.basename(work))]),
];

/**
 * `text` with every printed form of `roots` replaced, whatever separator each form uses (`\`, `/`, both, or doubled by
 * JSON). An absence check reads this result: the random suffix of a mkdtemp path can hold any two letters.
 */
export function withoutScratch(text: string, roots: readonly string[] = scratchRoots): string {
  const patterns = roots.map((root) =>
    root
      .split(/[\\/]+/)
      .filter((part) => part !== "")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("[\\\\/]+"),
  );
  return text.replace(new RegExp(patterns.join("|"), "gi"), "<scratch>");
}

/** The stand-in `claude` of a PATH directory: an empty executable (and `claude.exe` where Windows looks for one). */
export function standInClaude(bin: string): void {
  fs.mkdirSync(bin, { recursive: true });
  for (const file of process.platform === "win32" ? ["claude.exe"] : ["claude"])
    fs.writeFileSync(path.join(bin, file), "", { mode: 0o755 });
}

export interface Fork {
  readonly repo: string;
  readonly home: string;
  readonly out: string[];
  readonly err: string[];
  /** Every argument list handed to `claude`, `mcp list` included. */
  readonly calls: string[][];
  /** The `mcp add` argument lists only, without the leading `mcp add`. */
  adds(): string[][];
  /** Write `artifacts/<tier>/mcp-servers/<file>`. */
  declare(tier: string, file: string, text: string): string;
  run(cli: CliDescriptor, type: string, name?: string): LoopResult;
}

export function newFork(): Fork {
  const root = path.join(work, `f${(n += 1)}`);
  const repo = path.join(root, "repo");
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(home);
  standInClaude(bin);
  const out: string[] = [];
  const err: string[] = [];
  const calls: string[][] = [];
  const io: Io = { out: (l) => out.push(l), err: (l) => err.push(l), errRaw: (t) => err.push(t) };
  return {
    repo,
    home,
    out,
    err,
    calls,
    adds: () => calls.filter((a) => a[1] === "add").map((a) => a.slice(2)),
    declare(tier, file, text) {
      const target = path.join(repo, "artifacts", tier, "mcp-servers", file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, text);
      return target;
    },
    run(cli, type, name = "") {
      return runOverlayLoop(
        { cli, type, name, mode: "install", repoDir: repo, home },
        {
          io,
          place: newPlaceCtx(io, {}, process.platform),
          claude: {
            env: { PATH: bin },
            platform: process.platform,
            spawn: (_file, args) => {
              calls.push([...args]);
              return { status: 0, stdout: "" };
            },
          },
        },
      );
    },
  };
}

/** The `WARNING:` lines of `lines` (after any indent): the scenarios count them, none other is expected. */
export function warningLines(lines: readonly string[]): string[] {
  return lines.filter((l) => l.trimStart().startsWith("WARNING:"));
}

/** A fixed neutral stdio server and a remote one, as the parity and the scenarios declare them. */
export const STDIO = '{"command":"acme","args":["serve"],"env":{"TOKEN":"x"}}';
export const HTTP =
  '{"transport":"http","url":"https://x.example","headers":{"Authorization":"Bearer x"}}';
