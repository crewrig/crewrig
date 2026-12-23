// crewrig-setup-org-hooks-shared-home.test.ts — the organization hooks of several CLIs and organizations on one HOME,
// and `update` after a pin bump, through the real commands (spec 0324 R5, R14, R16, R17, R21). The launcher runs
// unmodified from the cached version root (org-rig.ts), on a temporary HOME.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { pinOf, serveArchive, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { HOOK_FILE, KEY, put, under } from "./lib/org-hook-record.ts";
import { removeTmp, tmp } from "./lib/org-hook-smoke.ts";
import { wiredCommands } from "./lib/org-hook-step.ts";
import {
  answerArgs,
  archiveOfVersion,
  CLI_NAMES,
  HOOK_FILES,
  IGNORE_TEXT,
  newWorld,
  withUpstream,
  type CliName,
  type World,
} from "./lib/org-rig.ts";
import { invocation, LEGS } from "./lib/windows-invocation.ts";

const rigs = trackRigs();
const servers = trackServers();
after(() => removeTmp(tmp));

/** A hook that `cli` wires: Copilot CLI has no `pre-tool`, Antigravity CLI no `session-end`. */
const FILES = { ...HOOK_FILES("org", "guard"), ...HOOK_FILES("org", "audit", "session-end") };
const WIRED: Readonly<Record<CliName, readonly string[]>> = {
  claude: ["audit", "guard"],
  gemini: ["audit", "guard"],
  copilot: ["audit"],
  antigravity: ["guard"],
};

const hooks = (answer: "yes" | "no"): string[] => answerArgs({ "overlay.hooks": answer });

async function setup(world: World, dir: string, cli: CliName, answer: "yes" | "no" | undefined) {
  const args = hooks(answer ?? "no");
  if (answer === undefined) args.splice(args.indexOf("overlay.hooks=no") - 1, 2);
  return world.run(dir, "setup", ["--cli", cli, ...args]);
}

/** The bytes of what setup keeps for the organization hooks of `cli`: hook file, record and copies of every key. */
function stateOf(world: World, cli: CliName): Record<string, string> {
  const { home } = world.rig;
  const found: Record<string, string> = {};
  const read = (rel: string): void => {
    const stat = fs.statSync(under(home, rel), { throwIfNoEntry: false });
    if (stat === undefined) return;
    if (stat.isDirectory())
      for (const name of fs.readdirSync(under(home, rel))) read(`${rel}/${name}`);
    else found[rel] = fs.readFileSync(under(home, rel), "utf8");
  };
  read(HOOK_FILE[cli]);
  read(`.crewrig/install-records/${cli}.json`);
  const copies = under(home, ".crewrig/org-hooks");
  if (fs.existsSync(copies))
    for (const key of fs.readdirSync(copies)) read(`.crewrig/org-hooks/${key}/${cli}`);
  return found;
}

const others = (world: World, actor: CliName) =>
  CLI_NAMES.filter((cli) => cli !== actor).map((cli) => [cli, stateOf(world, cli)] as const);

describe("R14, R21: the CLIs of one HOME keep their own copy, entries and record", () => {
  test("a yes that refreshes an edited hook, a no and a code 2 for one CLI leave the three others as they were", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
    for (const cli of CLI_NAMES) assert.equal((await setup(world, dir, cli, "yes")).code, 0);

    let edition = 0;
    for (const actor of CLI_NAMES) {
      for (const name of ["guard", "audit"])
        put(dir, `artifacts/org/hooks/${name}/check.mjs`, `export const n = ${++edition};\n`);
      const before = others(world, actor);
      for (const [answer, code] of [
        ["yes", 0],
        [undefined, 2],
        ["no", 0],
      ] as const) {
        const own = stateOf(world, actor);
        const run = await setup(world, dir, actor, answer);
        assert.equal(run.code, code, run.out);
        assert.deepEqual(others(world, actor), before, `${actor}, ${String(answer)}`);
        const wired = wiredCommands(world.rig.home, actor).length;
        assert.equal(wired, answer === "no" ? 0 : WIRED[actor].length, run.out);
        // Code 2 comes before any organization hook write: copies and record as they were.
        if (code === 2) {
          const { [HOOK_FILE[actor]]: _file, ...kept } = stateOf(world, actor);
          const { [HOOK_FILE[actor]]: _was, ...was } = own;
          assert.deepEqual(kept, was, run.out);
        }
      }
      assert.equal((await setup(world, dir, actor, "yes")).code, 0);
    }
  });

  test("another organization set up for another CLI leaves the first one's state as it was", async () => {
    const world = await newWorld(rigs, servers);
    const first = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
    const second = world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT });
    const config = path.join(second, "crewrig.config.toml");
    const text = fs.readFileSync(config, "utf8");
    fs.writeFileSync(config, text.replace("acme/crewrig-config", "acme/config"));
    assert.equal((await setup(world, first, "claude", "yes")).code, 0);
    const state = stateOf(world, "claude");
    assert.ok(Object.keys(state).some((rel) => rel.includes(`/${KEY}/claude/`)));

    for (const answer of ["yes", "no"] as const) {
      const run = await setup(world, second, "gemini", answer);
      assert.equal(run.code, 0, run.out);
      assert.deepEqual(stateOf(world, "claude"), state, `after ${answer}`);
    }
  });
});

/** Run an installed command line as its CLI would: `sh -c`, or the interpreter of docs/cli-matrix.md on Windows. */
function runLine(cli: CliName, command: string, input: string) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env["NODE_OPTIONS"];
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  env[key] = `${path.dirname(process.execPath)}${path.delimiter}${env[key] ?? ""}`;
  const inv =
    process.platform === "win32"
      ? invocation(LEGS.find((leg) => leg.cli === cli)?.interpreter ?? "git-bash", command)
      : { file: "/bin/sh", args: ["-c", command], verbatim: false };
  return spawnSync(inv.file, inv.args, {
    cwd: tmp,
    env,
    input,
    encoding: "utf8",
    timeout: 60_000,
    windowsVerbatimArguments: inv.verbatim,
  });
}

describe("R5, R9: the installed session-end line runs the hook", () => {
  for (const cli of ["claude", "gemini", "copilot"] as const)
    test(`${cli}: the line of the settings file runs the installed script`, async () => {
      const world = await newWorld(rigs, servers);
      const marker = path.join(world.rig.newDir("marker"), "ran");
      const script = `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(marker)}, "ran");\n`;
      const dir = world.makeOrg({
        gitignore: IGNORE_TEXT,
        files: {
          ...HOOK_FILES("org", "audit", "session-end"),
          "artifacts/org/hooks/audit/check.mjs": script,
        },
      });
      assert.equal((await setup(world, dir, cli, "yes")).code, 0);
      const [entry] = wiredCommands(world.rig.home, cli);

      const run = runLine(cli, entry?.command ?? "", JSON.stringify({ cwd: tmp, sessionId: "s" }));

      assert.equal(run.status, 0, run.stderr);
      assert.ok(fs.existsSync(marker), `the script did not run: ${run.stderr}`);
    });
});

describe("R17, R21: update after a pin bump", () => {
  test("each CLI's entries name the runner of the new version root, one for each hook", async () => {
    const world = await newWorld(rigs, servers);
    const up = withUpstream(world.rig, world.makeOrg({ files: FILES, gitignore: IGNORE_TEXT }));
    for (const cli of CLI_NAMES) {
      const run = await setup(world, up.clone, cli, "yes");
      assert.equal(run.code, 0, run.out);
    }
    const next = archiveOfVersion("1.0.0-test.2");
    serveArchive(world.server, next);
    put(up.author, "crewrig.pin.json", JSON.stringify(pinOf(next)));
    up.publish("move the pin");

    for (const cli of CLI_NAMES) {
      const run = await world.run(up.clone, "update", ["--cli", cli, ...hooks("yes")]);

      assert.equal(run.code, 0, run.out);
      const commands = wiredCommands(world.rig.home, cli).map((entry) => entry.command);
      assert.equal(commands.length, WIRED[cli].length, run.out);
      for (const command of commands)
        assert.ok(command.includes("1.0.0-test.2/hooks/org-hook-runner.cjs"), command);
    }
  });
});
