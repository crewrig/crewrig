// crewrig-setup-org-hooks-faults.test.ts — the organization hooks at setup when a run cannot finish its work, or finds
// what an earlier one left unfinished (spec 0324 R14, R17; plan of issue #2116, step 12, "disagreements" and case
// table), in process and on the four CLIs, whose hook files differ.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test, type TestContext } from "node:test";

import {
  HOOK_FILE,
  hookDoc,
  OTHER_KEY,
  put,
  readHookFile,
  tempDir,
  textOf,
  under,
} from "./lib/org-hook-record.ts";
import {
  copyDir,
  endOfSetup,
  hook,
  kept,
  orgOf,
  wiredCommands,
  type EndOptions,
} from "./lib/org-hook-step.ts";
import { CLI_NAMES, type CliName } from "./lib/org-rig.ts";

/** A hook that `cli` wires: Copilot CLI has no `pre-tool`. */
const wired = (cli: CliName, name = "guard") =>
  hook(name, cli === "copilot" ? "session-end" : "pre-tool");
const recordOf = (cli: CliName) => `.crewrig/install-records/${cli}.json`;

/** A HOME with an operator's and a framework entry, and the organization of one hook for `cli`. */
function start(cli: CliName) {
  const home = tempDir();
  const org = orgOf(wired(cli));
  put(home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
  const run = async (answer: string, more: Partial<EndOptions> = {}) => {
    const done = await endOfSetup({ home, org, cli, answer, ...more });
    assert.equal(done.code, 0, done.text);
    return done;
  };
  return { home, org, run, before: readHookFile(home, cli) };
}

/** Every backup of a CLI file fails, while every other write succeeds. */
function failBackups(t: TestContext): () => void {
  const write = fs.writeFileSync;
  const mock = t.mock.method(fs, "writeFileSync", (...args: Parameters<typeof write>) => {
    if (String(args[0]).includes(".bak.")) throw new Error("no space left");
    write(...args);
  });
  return () => mock.mock.restore();
}

describe("R17: a CLI file with no backup is not written", () => {
  for (const cli of CLI_NAMES.filter((name) => name !== "copilot"))
    test(`${cli}: yes leaves the file and says so, and the next run wires`, async (t) => {
      const { home, run, before } = start(cli);
      const restore = failBackups(t);
      const failed = await run("yes");
      restore();
      assert.match(failed.text, /could not back up/);
      assert.match(failed.text, /copied but not wired; run setup again/);
      assert.equal(readHookFile(home, cli), before);
      await run("yes");
      assert.equal(wiredCommands(home, cli).length, 1);
    });

  for (const cli of CLI_NAMES)
    test(`${cli}: no leaves the entry, names it, and the next no removes it`, async (t) => {
      const { home, run } = start(cli);
      await run("yes");
      const installed = readHookFile(home, cli);
      const restore = failBackups(t);
      const failed = await run("no");
      restore();
      assert.equal(readHookFile(home, cli), installed, failed.text);
      assert.match(failed.text, /Left in place: .*the .* entry of the organization hook guard/);
      await run("no");
      assert.deepEqual(wiredCommands(home, cli), []);
    });
});

describe("R17: a run interrupted between the copy, the entry and the record", () => {
  for (const cli of CLI_NAMES) {
    /** Install, then put back what a run killed at that point had not written yet. */
    const interrupted = async (at: "before the entry" | "before the record") => {
      const world = start(cli);
      await world.run("yes");
      const clean = kept(world.home, cli);
      fs.rmSync(under(world.home, recordOf(cli)));
      if (at === "before the entry") put(world.home, HOOK_FILE[cli], world.before);
      return { ...world, clean };
    };

    for (const at of ["before the entry", "before the record"] as const)
      test(`${cli}, ${at}: the next yes repairs it, and no then removes it all`, async () => {
        const { home, run, clean } = await interrupted(at);
        await run("yes");
        assert.deepEqual(kept(home, cli), clean);
        await run("no");
        assert.deepEqual(wiredCommands(home, cli), []);
        assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false);
      });

    test(`${cli}, no record and no: the live entry is named and nothing is removed`, async () => {
      const { home, run } = await interrupted("before the record");
      const file = readHookFile(home, cli);
      const done = await run("no");
      assert.match(done.text, /Left in place: .*the .* entry of the organization hook guard/);
      assert.equal(readHookFile(home, cli), file);
      assert.ok(fs.existsSync(copyDir(home, cli, "guard")));
    });

    test(`${cli}, an update stopped before the record: no names the entry it leaves`, async () => {
      const { home, org, run } = start(cli);
      await run("yes");
      const record = fs.readFileSync(under(home, recordOf(cli)), "utf8");
      put(org, "artifacts/org/hooks/guard/check.mjs", "export const edited = 1;\n");
      await run("yes");
      put(home, recordOf(cli), record);
      const done = await run("no");
      assert.equal(wiredCommands(home, cli).length, 1, done.text);
      assert.match(done.text, /Left in place: .*the .* entry of the organization hook guard/);
      await run("yes");
      await run("no");
      assert.deepEqual(wiredCommands(home, cli), []);
    });
  }
});

describe("R17: a removed hook and a hand-edited entry, on each CLI", () => {
  for (const cli of CLI_NAMES) {
    test(`${cli}: a deleted source takes its copy and entry, and nothing else`, async () => {
      const { home, org, run, before } = start(cli);
      await run("yes");
      fs.rmSync(path.join(org, "artifacts", "org", "hooks", "guard"), { recursive: true });
      const done = await run("yes");
      assert.equal(done.lines.filter((line) => line.startsWith("  Removed: ")).length, 2);
      assert.deepEqual(JSON.parse(readHookFile(home, cli)), JSON.parse(before), done.text);
      assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false);
    });

    test(`${cli}: an edited entry is named and left by no, its intact copy removed`, async () => {
      const { home, run } = start(cli);
      await run("yes");
      const edited = readHookFile(home, cli).replace(/("timeout(?:Sec)?": )25/, "$199");
      assert.notEqual(edited, readHookFile(home, cli));
      put(home, HOOK_FILE[cli], edited);
      assert.equal(wiredCommands(home, cli).length, 1);
      const done = await run("no");
      assert.match(done.text, /Left in place: .*it changed since setup wrote it/);
      assert.equal(readHookFile(home, cli), edited);
      assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false);
    });
  }

  for (const cli of ["copilot", "antigravity"] as const)
    test(`${cli}: a CLI file that is a link is neither written nor removed from`, async (t) => {
      const { home, run } = start(cli);
      await run("yes");
      const file = under(home, HOOK_FILE[cli]);
      const real = path.join(home, "elsewhere.json");
      fs.renameSync(file, real);
      try {
        fs.symlinkSync(real, file);
      } catch {
        return t.skip("this user cannot make a symbolic link");
      }
      const held = fs.readFileSync(real, "utf8");
      for (const answer of ["yes", "no"]) {
        const done = await run(answer);
        assert.equal(fs.readFileSync(real, "utf8"), held, done.text);
        assert.ok(fs.lstatSync(file).isSymbolicLink());
        assert.match(done.text, /symbolic link|Left in place: /);
      }
    });
});

describe("R17: an operator's entry on one event only, with session recording", () => {
  for (const cli of ["claude", "gemini"] as const)
    for (const event of [cli === "claude" ? "PreToolUse" : "BeforeTool", "SessionEnd"])
      for (const hooks of [["guard"], ["audit"], ["guard", "audit"]])
        test(`${cli}, operator on ${event}, ${hooks.join(" and ")}: no restores the bytes`, async () => {
          const home = tempDir();
          const events = hooks.map((name) =>
            hook(name, name === "audit" ? "session-end" : "pre-tool"),
          );
          const mine = [{ hooks: [{ type: "command", command: "mine --check" }] }];
          put(home, HOOK_FILE[cli], textOf({ hooks: { [event]: mine } }));
          const options = { home, org: orgOf(...events), cli, transcripts: true };
          const seen = new Map<string, string>();
          for (const answer of ["no", "yes", "yes", "no", "no", "yes"]) {
            const done = await endOfSetup({ ...options, answer });
            assert.equal(done.code, 0, done.text);
            const now = readHookFile(home, cli);
            assert.equal(now, seen.get(answer) ?? now, `after ${answer}`);
            seen.set(answer, now);
          }
        });
});

describe("R14, R17: a second organization and a changed key", () => {
  const otherConfig =
    'canonical_repo = "https://github.com/crewrig/crewrig"\nfeedback_repo = "git@github.com:acme/config"\n';

  for (const cli of CLI_NAMES)
    test(`${cli}: a second organization's yes removes the first one's recorded hooks`, async () => {
      const { home, run } = start(cli);
      await run("yes");
      const other = orgOf(wired(cli, "other"));
      put(other, "crewrig.config.toml", otherConfig);
      const done = await endOfSetup({ home, org: other, cli, answer: "yes" });
      const commands = wiredCommands(home, cli).map((entry) => entry.command);
      assert.equal(commands.length, 1, done.text);
      assert.ok(commands[0]?.includes(`${OTHER_KEY}/${cli}/other`), done.text);
      assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false);
    });

  test("an old-key copy edited after setup is named and left, and again by a later no", async () => {
    const { home, org, run } = start("claude");
    await run("yes");
    const script = path.join(copyDir(home, "claude", "guard"), "check.mjs");
    fs.writeFileSync(script, "// mine\n");
    put(org, "crewrig.config.toml", otherConfig);
    for (const answer of ["yes", "no"]) {
      const done = await run(answer);
      assert.match(done.text, /Left in place: ~\/\.crewrig\/org-hooks\/.*it changed since/);
      assert.equal(fs.readFileSync(script, "utf8"), "// mine\n");
    }
    assert.deepEqual(wiredCommands(home, "claude"), []);
    assert.equal(fs.existsSync(copyDir(home, "claude", "guard", OTHER_KEY)), false);
  });

  test("with every hook a gap, a missing feedback_repo ends nothing: no hook would be installed", async () => {
    const home = tempDir();
    const org = orgOf(hook("audit", "session-end"));
    put(org, "crewrig.config.toml", 'canonical_repo = "https://github.com/crewrig/crewrig"\n');
    const done = await endOfSetup({ home, org, cli: "antigravity", answer: "yes" });
    assert.equal(done.code, 0, done.text);
    assert.equal(fs.existsSync(under(home, ".crewrig/org-hooks")), false);
  });
});
