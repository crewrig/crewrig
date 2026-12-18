// setup-writer-mode-mask-tier.test.ts — the tier skill and agent copies of tier-install.ts, of
// antigravity-tier.ts and the Copilot settings template copy never deploy a group or other write bit
// (spec 0255 delta-05 requirements 35 and 37, ticket #2272). Source modes are set with chmodSync and
// the placement runs under `process.umask(0)`. A link kept verbatim must not be chmod-ed through:
// its target outside the destination keeps its mode. Temporary directories only.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import { installAntigravityTier } from "../lib/setup/antigravity-tier.ts";
import { copilotSteps } from "../lib/setup/steps-copilot.ts";
import { installTierToHome } from "../lib/setup/tier-install.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";
import { descriptor, run, sandbox, useSandbox } from "./setup-flow-fixtures.ts";

const SKIP = process.platform === "win32" ? "NTFS has no POSIX mode bits" : false;
const CASES = [
  [0o666, 0o644],
  [0o755, 0o755],
  [0o644, 0o644],
  [0o600, 0o600],
] as const;

let base: string;
let home: string;
let repo: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "writer-mask-tier-")));
  home = path.join(base, "home");
  repo = path.join(base, "repo");
  fs.mkdirSync(home);
  fs.mkdirSync(repo);
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

const ctx = (): TierCtx => ({
  io: { out: () => {}, err: () => {}, errRaw: () => {} },
  env: { HOME: home },
  platform: process.platform,
  link: false,
  home,
  repoDir: repo,
});

const mode = (p: string): number => fs.statSync(p).mode & 0o777;

function umaskZero(fn: () => void): void {
  const previous = process.umask(0);
  try {
    fn();
  } finally {
    process.umask(previous);
  }
}

function put(p: string, bits: number): string {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "content\n");
  fs.chmodSync(p, bits);
  return p;
}

function dir(p: string, bits: number): string {
  fs.mkdirSync(p, { recursive: true });
  fs.chmodSync(p, bits);
  return p;
}

const LABELS = ["tier-install (Claude)", "antigravity-tier"];

/** One writer under test: where it reads its staged tree, where it places, how it runs. */
interface Writer {
  readonly name: string;
  readonly staged: string;
  readonly skills: string;
  readonly agents: string;
  readonly place: () => void;
}

const writers = (): Writer[] => [
  {
    name: "tier-install (Claude)",
    staged: path.join(repo, "dist", "library", ".claude"),
    skills: path.join(home, ".claude", "skills"),
    agents: path.join(home, ".claude", "agents"),
    place: () => installTierToHome({ ctx: ctx(), cli: "claude", tier: "library" }),
  },
  {
    name: "antigravity-tier",
    staged: path.join(repo, "dist", "library", ".agents"),
    skills: path.join(home, ".gemini", "config", "skills"),
    agents: path.join(home, ".gemini", "config", "agents"),
    place: () => void installAntigravityTier(ctx(), "library"),
  },
];

describe(
  "tier skill and agent copies mode mask (spec 0255 delta-05 R35, R37)",
  { skip: SKIP },
  () => {
    for (const [index, label] of LABELS.entries()) {
      for (const [from, to] of CASES) {
        test(`${label}: skill file ${from.toString(8)} lands ${to.toString(8)}`, () => {
          const w = writers()[index] as Writer;
          const src = put(path.join(w.staged, "skills", "alpha", "SKILL.md"), 0o644);
          put(path.join(w.staged, "skills", "alpha", "scripts", "run.sh"), from);
          umaskZero(w.place);
          assert.equal(mode(path.join(w.skills, "alpha", "scripts", "run.sh")), to);
          assert.equal(mode(src), 0o644);
        });

        test(`${label}: agent file ${from.toString(8)} lands ${to.toString(8)}`, () => {
          const w = writers()[index] as Writer;
          const src = put(path.join(w.staged, "agents", "dev.md"), from);
          umaskZero(w.place);
          assert.equal(mode(path.join(w.agents, "dev.md")), to);
          assert.equal(mode(src), from);
        });
      }

      test(`${label}: a 0777 skill directory and its 0777 subdirectory land 0755`, () => {
        const w = writers()[index] as Writer;
        const root = dir(path.join(w.staged, "skills", "alpha"), 0o777);
        put(path.join(root, "SKILL.md"), 0o666);
        dir(path.join(root, "sub"), 0o777);
        put(path.join(root, "sub", "note.md"), 0o666);
        dir(root, 0o777);
        dir(path.join(root, "sub"), 0o777);
        umaskZero(w.place);
        assert.equal(mode(path.join(w.skills, "alpha")), 0o755);
        assert.equal(mode(path.join(w.skills, "alpha", "sub")), 0o755);
        assert.equal(mode(root), 0o777);
      });

      test(`${label}: a 0755 skill directory lands 0755 under umask 0`, () => {
        const w = writers()[index] as Writer;
        const root = dir(path.join(w.staged, "skills", "alpha"), 0o755);
        put(path.join(root, "SKILL.md"), 0o644);
        umaskZero(w.place);
        assert.equal(mode(path.join(w.skills, "alpha")), 0o755);
      });

      test(`${label}: overwriting an agent at 0666 lands source & 0755`, () => {
        const w = writers()[index] as Writer;
        put(path.join(w.staged, "agents", "dev.md"), 0o644);
        const dest = put(path.join(w.agents, "dev.md"), 0o666);
        umaskZero(w.place);
        assert.equal(mode(dest), 0o644);
      });

      test(`${label}: a verbatim link keeps its target's 0666 outside the destination`, () => {
        const w = writers()[index] as Writer;
        const target = put(path.join(base, "outside", "target.txt"), 0o666);
        const root = dir(path.join(w.staged, "skills", "alpha"), 0o755);
        put(path.join(root, "SKILL.md"), 0o644);
        fs.symlinkSync(target, path.join(root, "link"));
        umaskZero(w.place);
        assert.ok(fs.lstatSync(path.join(w.skills, "alpha", "link")).isSymbolicLink());
        assert.equal(mode(target), 0o666);
      });
    }
  },
);

describe(
  "Copilot settings template copy mode mask (spec 0255 delta-05 R35, R37)",
  { skip: SKIP },
  () => {
    useSandbox();
    for (const [from, to] of CASES) {
      test(`template ${from.toString(8)} lands ${to.toString(8)}`, async () => {
        const template = put(path.join(sandbox.tmp, "config/copilot/settings.json.template"), from);
        const settings = path.join(sandbox.tmp, ".github", "copilot", "settings.json");
        const flow = descriptor(["copilot-workspace-files"], "copilot");
        const steps = {
          "copilot-workspace-files": copilotSteps["copilot-workspace-files"],
        };
        const previous = process.umask(0);
        try {
          assert.equal((await run(flow, steps)).status, 0);
        } finally {
          process.umask(previous);
        }
        assert.equal(mode(settings), to);
        assert.equal(mode(template), from);
      });
    }
  },
);
