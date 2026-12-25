// crewrig-setup-core-hooks.test.ts — the core hooks that `setup` wires are the scripts of the version root (spec 0318
// R6 row `core-hooks`, R9).
//
// The template launcher runs unmodified, as a child process, from an organization directory against an archive built
// from the PRODUCTION manifest.txt and served by a local server (rig: lib/launcher-rig.ts, lib/org-rig.ts). The PATH
// holds node, git and the stubs of programs outside the archive only (claude, agy); the HOME is a temporary one and
// `--answer` covers every question, session recording included. No file of the CrewRig checkout is read at runtime
// and no script of the archive is stubbed. For each CLI, the settings or hooks file written by `setup` names the
// session-recording hook and the worktree git guard by absolute paths under the version root, each of which exists
// there; and it registers the session check at its installed copy under `~/.crewrig/hooks/session-check` (spec 0246
// R9), outside the version root, which is byte-equal to the archive's `scripts/mempalace-session-check.ts` (spec 0318
// R6, amended in v1.1.0). The organization has no overlay, no extension and no hook (R9): the run succeeds without an
// error line. Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, answerArgs, type CliName, type World } from "./lib/org-rig.ts";
import { isolatedWorld, namedScripts } from "./lib/mode-b-stubs.ts";
import { withoutPlaceholderWarnings } from "./lib/placeholder-warning-lines.ts";

/** The session check is registered on darwin and linux only (scripts/session-check-hooks.ts). */
const POSIX = process.platform !== "win32";

const rigs = trackRigs();
const servers = trackServers();

/** The file, relative to the home, that holds each hook registration of each CLI. */
const HOOK_FILES: Readonly<Record<CliName, { hooks: string; sessionCheck: string }>> = {
  claude: { hooks: ".claude/settings.json", sessionCheck: ".claude/settings.json" },
  gemini: { hooks: ".gemini/settings.json", sessionCheck: ".gemini/settings.json" },
  copilot: {
    hooks: ".copilot/hooks/copilot-transcript-hooks.json",
    sessionCheck: ".copilot/hooks/crewrig-mempalace-session-check.json",
  },
  antigravity: { hooks: ".gemini/config/hooks.json", sessionCheck: ".gemini/config/hooks.json" },
};

/** The session check: its archive script, and the installed copy `setup` registers (outside the version root). */
const SESSION_CHECK = "mempalace-session-check.ts";
const SESSION_CHECK_INSTALLED = `.crewrig/hooks/session-check/${SESSION_CHECK}`;

const ANSWERS = answerArgs({ transcripts: "yes", "transcripts-confirm": "yes" });

/** Separators and letter case of a path do not count (a Windows path written with forward slashes). */
const same = (a: string, b: string): boolean =>
  a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();

const homeFile = (world: World, rel: string): string =>
  path.join(world.rig.home, ...rel.split("/"));

/** Every string value of a JSON document. */
function strings(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, into);
  else if (value !== null && typeof value === "object")
    for (const item of Object.values(value)) strings(item, into);
  return into;
}

/**
 * The absolute paths ending in `name` that the command strings of a JSON file launch: quoted on POSIX, bare on the
 * Windows surfaces measured as cmd.exe (namedScripts, shared with the statusline tests).
 */
function pathsNaming(file: string, name: string): string[] {
  const text = fs.readFileSync(file, "utf8");
  return strings(JSON.parse(text)).flatMap((command) => namedScripts(command, name));
}

function assertNamed(world: World, rel: string, name: string, dir: string): void {
  const file = homeFile(world, rel);
  assert.ok(fs.existsSync(file), `${rel} is written`);
  const named = pathsNaming(file, name);
  assert.ok(named.length > 0, `${rel} names ${name}`);
  const script = path.join(world.versionRoot(), dir, name);
  for (const one of named) {
    assert.ok(path.isAbsolute(one), `${name} is named by an absolute path: ${one}`);
    assert.ok(
      same(one, script),
      `${name} is named under the version root: ${one} (want ${script})`,
    );
  }
  assert.ok(fs.statSync(script).isFile(), `${script} exists in the extracted version root`);
}

describe("R6 core-hooks: setup wires the session-recording hook, the worktree guard and the session check", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: the session-recording hook and the worktree guard are named by absolute paths under the version root`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.run(dir, "setup", ["--cli", cli, ...ANSWERS]);

      assert.equal(run.code, 0, run.out);
      const files = HOOK_FILES[cli];
      assertNamed(world, files.hooks, "mempalace-transcript.ts", "hooks");
      assertNamed(world, files.hooks, "worktree-git-guard.ts", "hooks");
    });
  }

  // Spec 0318 R6 (v1.1.0): the session check is not under the version root. `setup` installs it at
  // ~/.crewrig/hooks/session-check (spec 0246 R9), and the registration names that installed absolute path. The check
  // is registered on macOS and Linux only (spec 0246 delta-01 R11, *Platform*): on win32 no CLI
  // carries a registration, and the copilot file is not created.
  for (const cli of CLI_NAMES) {
    test(`${cli}: the session-check registration names the installed script under ~/.crewrig/hooks/session-check, byte-equal to the archive's (darwin and linux; win32 registers none)`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.run(dir, "setup", ["--cli", cli, ...ANSWERS]);

      assert.equal(run.code, 0, run.out);
      const rel = HOOK_FILES[cli].sessionCheck;
      const file = homeFile(world, rel);
      if (!POSIX) {
        const named = fs.existsSync(file) ? pathsNaming(file, SESSION_CHECK) : [];
        assert.deepEqual(named, [], `${rel} names no session check on win32`);
        return;
      }
      assert.ok(fs.existsSync(file), `${rel} is written`);
      const named = pathsNaming(file, SESSION_CHECK);
      assert.equal(named.length, 1, `${rel} names the session check once`);
      const registered = named[0] as string;
      assert.ok(
        path.isAbsolute(registered),
        `the session check is named by an absolute path: ${registered}`,
      );
      const installed = homeFile(world, SESSION_CHECK_INSTALLED);
      assert.ok(
        same(registered, installed),
        `the session check is registered at ${installed} (got ${registered})`,
      );
      assert.ok(fs.statSync(installed).isFile(), `${installed} exists`);
      assert.deepEqual(
        fs.readFileSync(installed),
        fs.readFileSync(path.join(world.versionRoot(), "scripts", SESSION_CHECK)),
        "the installed session check is the archive's scripts/mempalace-session-check.ts, byte for byte",
      );
    });
  }

  test("a hook that is not wired is not invented: with session recording answered no, no transcript hook is named", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(dir, "setup", [
      "--cli",
      "claude",
      ...answerArgs({ transcripts: "no" }),
    ]);

    assert.equal(run.code, 0, run.out);
    const file = homeFile(world, ".claude/settings.json");
    assert.deepEqual(pathsNaming(file, "mempalace-transcript.ts"), []);
    assert.deepEqual(pathsNaming(file, "worktree-git-guard.ts"), []);
  });
});

describe("R9: an organization with no overlay, no extension and no hook", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: setup exits 0 with no error line, and the version root stays the source of the hooks`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      assert.deepEqual(fs.readdirSync(path.join(dir, "artifacts", "community", "hooks")), [
        ".gitkeep",
      ]);

      const run = await world.run(dir, "setup", ["--cli", cli, ...ANSWERS]);

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(
        withoutPlaceholderWarnings(run.out),
        /FAILED|^Error:|\bERROR\b|\bWARNING\b/m,
      );
      assert.match(run.out, /absent organization overlays, nothing is deployed for them/);
    });
  }
});
