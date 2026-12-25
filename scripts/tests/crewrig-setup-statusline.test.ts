// crewrig-setup-statusline.test.ts — the usage statusline of Antigravity CLI is wired to the shim of the version root
// (spec 0318 R6 row `statusline`, R9).
//
// The template launcher runs unmodified, as a child process, from an organization directory against an archive built
// from the PRODUCTION manifest.txt and served by a local server (rig: lib/launcher-rig.ts, lib/org-rig.ts). The PATH
// holds node, git and the stubs of programs outside the archive only (claude, agy); the HOME is a temporary one and
// `--answer` covers every question. No file of the CrewRig checkout is read at runtime and no script of the archive
// is stubbed. Antigravity CLI: `statusLine.command` names hooks/antigravity-statusline-shim.ts of the version root,
// which exists there, and the keep/remove channel (`usage-capture-keep`) keeps it or restores the prior command. The
// other three CLIs wire no statusline and, in this two-root run, say so in one line; a single-root (checkout) run
// prints no such line, which the byte-compared checkout goldens keep true. Linux and windows-latest.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { trackRigs, trackServers, treeList } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, answerArgs, type CliName, type World } from "./lib/org-rig.ts";
import { isolatedWorld, NODE_INVOCATION, namedScripts } from "./lib/mode-b-stubs.ts";
import { withoutPlaceholderWarnings } from "./lib/placeholder-warning-lines.ts";

const rigs = trackRigs();
const servers = trackServers();

const SETTINGS = ".gemini/antigravity-cli/settings.json";
const MARKER = ".crewrig/usage/state/antigravity-statusline.json";
const SHIM = "antigravity-statusline-shim.ts";

/** The label each CLI's no-statusline line prints (scripts/lib/setup/steps-usage.ts, `LABEL`). */
const PRINTED_LABEL: Readonly<Record<Exclude<CliName, "antigravity">, string>> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  copilot: "Copilot CLI",
};

const same = (a: string, b: string): boolean =>
  a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();

const homeFile = (world: World, rel: string): string =>
  path.join(world.rig.home, ...rel.split("/"));

function readSettings(world: World): { statusLine?: { command?: string } } {
  const text = fs.readFileSync(homeFile(world, SETTINGS), "utf8");
  return JSON.parse(text) as { statusLine?: { command?: string } };
}

/** The home paths outside the version cache and the settings backups. */
function userHome(world: World): string[] {
  return treeList(world.rig.home).filter(
    (entry) => !entry.startsWith(".crewrig/versions/") && !/\.bak\.\d/.test(entry),
  );
}

describe("R6 statusline: Antigravity CLI", () => {
  test("setup wires statusLine.command to the shim of the version root, which exists there", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "antigravity");

    assert.equal(run.code, 0, run.out);
    const command = readSettings(world).statusLine?.command ?? "";
    const shim = path.join(world.versionRoot(), "hooks", SHIM);
    const [named = ""] = namedScripts(command, SHIM);
    assert.ok(path.isAbsolute(named), `the shim is named by an absolute path: ${command}`);
    assert.ok(
      same(named, shim),
      `the shim is named under the version root: ${named} (want ${shim})`,
    );
    assert.ok(fs.statSync(shim).isFile(), "the shim exists in the extracted version root");
    assert.ok(fs.existsSync(homeFile(world, MARKER)), "the install marker is recorded");
  });

  test("answered no, nothing is wired and the run says it is disabled", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(dir, "setup", [
      "--cli",
      "antigravity",
      ...answerArgs({ "usage-capture": "no" }),
    ]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Antigravity usage capture disabled/);
    const file = homeFile(world, SETTINGS);
    const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    assert.ok(!text.includes(SHIM), "the shim is not wired");
    assert.ok(!fs.existsSync(homeFile(world, MARKER)), "no marker is recorded");
  });

  test("a second run answering keep leaves the wiring in place and says it is kept", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    await world.setup(dir, "antigravity");
    const before = readSettings(world);
    const home = userHome(world);

    const run = await world.run(dir, "setup", [
      "--cli",
      "antigravity",
      ...answerArgs({ "usage-capture-keep": "keep" }),
    ]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Antigravity usage capture kept\./);
    assert.deepEqual(readSettings(world), before);
    assert.deepEqual(userHome(world), home, "a second run changes no path of the home");
  });

  test("answered remove, a settings file without a prior command loses the statusLine command and the marker", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    await world.setup(dir, "antigravity");

    const run = await world.run(dir, "setup", [
      "--cli",
      "antigravity",
      ...answerArgs({ "usage-capture-keep": "remove" }),
    ]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Antigravity usage capture removed; statusLine\.command restored/);
    assert.equal(readSettings(world).statusLine?.command, undefined);
    assert.ok(!fs.existsSync(homeFile(world, MARKER)), "the marker is dropped");
  });

  test("a statusLine.command of the user is never replaced, and no marker is recorded", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    const prior = "echo prior-status";
    fs.mkdirSync(path.dirname(homeFile(world, SETTINGS)), { recursive: true });
    fs.writeFileSync(
      homeFile(world, SETTINGS),
      JSON.stringify({ statusLine: { command: prior } }, null, 2) + "\n",
    );

    const run = await world.setup(dir, "antigravity");

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Leaving it untouched/);
    assert.equal(readSettings(world).statusLine?.command, prior);
    assert.ok(!fs.existsSync(homeFile(world, MARKER)), "no marker is recorded");
  });
});

describe("R6 statusline: the other three CLIs wire nothing and, in a two-root run, say so in one line", () => {
  for (const cli of CLI_NAMES.filter(
    (name): name is Exclude<CliName, "antigravity"> => name !== "antigravity",
  )) {
    test(`${cli}: no statusline is wired anywhere in the home`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      for (const entry of userHome(world)) {
        if (entry.endsWith("/") || entry.endsWith("@")) continue;
        const text = fs.readFileSync(homeFile(world, entry), "utf8");
        assert.ok(!text.includes(SHIM), `${entry} does not name the shim`);
        assert.doesNotMatch(text, /"statusLine"/, `${entry} holds no statusLine`);
      }
    });

    test(`${cli}: the output's one statusline line is exactly the no-statusline line of ${PRINTED_LABEL[cli]}`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

      const run = await world.setup(dir, cli);

      assert.equal(run.code, 0, run.out);
      const lines = run.out.split(/\r?\n/).filter((line) => /status ?line/i.test(line));
      assert.deepEqual(lines, [
        `No statusline to wire for ${PRINTED_LABEL[cli]} (only Antigravity CLI has one).`,
      ]);
    });
  }
});

describe("R9: an organization with no overlay, no extension and no hook", () => {
  test("antigravity: the statusline check gives its documented result and no error line", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "antigravity");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(
      withoutPlaceholderWarnings(run.out),
      /FAILED|^Error:|\bERROR\b|\bWARNING\b|NOT enabled/m,
    );
    assert.match(run.out, new RegExp(`Usage capture wired to ${NODE_INVOCATION}`));
  });
});
