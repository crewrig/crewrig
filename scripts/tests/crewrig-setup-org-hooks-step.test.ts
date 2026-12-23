// crewrig-setup-org-hooks-step.test.ts — the `org-hooks` and `install-record` steps together, in process (spec 0324 R9,
// R14 to R17; plan of issue #2116, step 12 and its case table): a run changes no byte when nothing changed, one entry for
// each hook whatever changed, and every case where setup must leave what it finds. The hook files hold an operator's
// entries written by hand and the framework's own, written by session recording.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CLI_NAMES, HOOK_FILES, type CliName } from "./lib/org-rig.ts";
import { digestOf } from "./lib/org-hook-smoke.ts";
import {
  commandOf,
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
  versionRoot,
  wiredCommands,
  type EndOptions,
} from "./lib/org-hook-step.ts";

type Json = Record<string, unknown>;

const POSIX_USER = process.platform !== "win32" && process.getuid?.() !== 0;
const source = (org: string, name: string): string =>
  path.join(org, "artifacts", "org", "hooks", name);

/** A HOME where the hooks of `org` were installed for `cli`, beside an operator's entries. */
async function installedHome(org: string, cli: CliName, options: Partial<EndOptions> = {}) {
  const home = tempDir();
  put(home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
  const run = await endOfSetup({ home, org, cli, answer: "yes", ...options });
  assert.equal(run.code, 0, run.text);
  return home;
}

describe("R17: a second run changes no byte, with session recording rewriting the same file", () => {
  const sets = {
    "pre-tool only": [hook("guard")],
    "session-end only": [hook("audit", "session-end")],
    "both events": [hook("guard"), hook("audit", "session-end")],
  };
  for (const cli of ["claude", "gemini", "copilot"] as const)
    for (const [label, hooks] of Object.entries(sets))
      for (const operator of [false, true])
        test(`${cli}, ${label}, ${operator ? "with" : "without"} an operator's entries`, async () => {
          const org = orgOf(...hooks);
          const home = tempDir();
          if (operator) put(home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
          const options = { home, org, cli, transcripts: true };
          for (const answer of ["yes", "no", "yes"]) {
            const first = await endOfSetup({ ...options, answer });
            assert.equal(first.code, 0, first.text);
            const state = kept(home, cli);
            for (let again = 0; again < 2; again += 1) {
              await endOfSetup({ ...options, answer });
              assert.deepEqual(kept(home, cli), state, `after ${answer}`);
            }
          }
        });

  test("a removed hook leaves the other in place, and the run after it changes no byte", async () => {
    const org = orgOf(hook("guard"), hook("audit", "session-end"));
    const options = {
      home: tempDir(),
      org,
      cli: "claude",
      transcripts: true,
      answer: "yes",
    } as const;
    await endOfSetup(options);
    fs.rmSync(source(org, "audit"), { recursive: true });
    const run = await endOfSetup(options);
    assert.deepEqual(
      wiredCommands(options.home, "claude").map(({ event }) => event),
      ["PreToolUse"],
      run.text,
    );
    const state = kept(options.home, "claude");
    await endOfSetup(options);
    assert.deepEqual(kept(options.home, "claude"), state);
  });

  test("a file that needs no change is not written and not backed up", async () => {
    const org = orgOf(hook("guard"));
    for (const cli of ["claude", "antigravity"] as const) {
      const home = await installedHome(org, cli);
      const file = under(home, HOOK_FILE[cli]);
      const backups = fs.readdirSync(path.dirname(file)).length;
      const { ino, mtimeMs } = fs.statSync(file);
      const run = await endOfSetup({ home, org, cli, answer: "yes" });
      assert.equal(fs.readdirSync(path.dirname(file)).length, backups, run.text);
      assert.deepEqual([fs.statSync(file).ino, fs.statSync(file).mtimeMs], [ino, mtimeMs]);
    }
  });
});

describe("R17: exactly one entry for each hook, whatever changed since the last run", () => {
  test("a new event moves the entry, and says nothing of the one it replaced", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    for (const [rel, text] of Object.entries(hook("guard", "session-end"))) put(org, rel, text);
    const run = await endOfSetup({ home, org, cli: "claude", answer: "yes" });
    const [entry, ...others] = wiredCommands(home, "claude");
    assert.equal(entry?.event, "SessionEnd");
    assert.deepEqual(others, []);
    assert.ok(entry.command.includes(digestOf(source(org, "guard"))));
    assert.doesNotMatch(run.text, /Removed|Already gone|Left in place/);
  });

  test("a new event that is a gap on the CLI removes the entry and the copy, with the reason", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "antigravity");
    for (const [rel, text] of Object.entries(hook("guard", "session-end"))) put(org, rel, text);
    const run = await endOfSetup({ home, org, cli: "antigravity", answer: "yes" });
    assert.deepEqual(wiredCommands(home, "antigravity"), []);
    assert.equal(fs.existsSync(copyDir(home, "antigravity", "guard")), false);
    const removed = run.lines.filter((line) => line.startsWith("  Removed: "));
    assert.equal(removed.length, 2, run.text);
    for (const line of removed) assert.match(line, /this CLI has no event for the hook/);
  });

  test("a new feedback_repo gives a new copy and entry, and the intact old ones go", async () => {
    for (const cli of CLI_NAMES) {
      const org = orgOf(cli === "copilot" ? hook("guard", "session-end") : hook("guard"));
      const home = await installedHome(org, cli);
      put(
        org,
        "crewrig.config.toml",
        'canonical_repo = "https://github.com/crewrig/crewrig"\nfeedback_repo = "git@github.com:acme/config"\n',
      );
      const run = await endOfSetup({ home, org, cli, answer: "yes" });
      const commands = wiredCommands(home, cli);
      assert.equal(commands.length, 1, run.text);
      assert.ok(commands[0]?.command.includes(OTHER_KEY), run.text);
      assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false);
      assert.ok(fs.existsSync(copyDir(home, cli, "guard", OTHER_KEY)));
    }
  });

  test("two entries of one hook become one, and an entry edited by hand is written again", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    const good = readHookFile(home, "claude");
    const doc = JSON.parse(good) as { hooks: { PreToolUse: Json[] } };
    const ours = doc.hooks.PreToolUse.at(-1) ?? {};
    const edited = JSON.parse(JSON.stringify(ours).replace(/"timeout":\d+/, '"timeout":1')) as Json;
    doc.hooks.PreToolUse.unshift(ours, edited);
    put(home, HOOK_FILE.claude, textOf(doc));
    const run = await endOfSetup({ home, org, cli: "claude", answer: "yes" });
    assert.equal(run.code, 0, run.text);
    assert.equal(readHookFile(home, "claude"), good);
  });

  test("a damaged record and yes: the hook is recorded again with no second entry", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    const before = kept(home, "claude");
    put(home, ".crewrig/install-records/claude.json", "{");
    const run = await endOfSetup({ home, org, cli: "claude", answer: "yes" });
    assert.equal(run.lines.filter((line) => line.includes("is unreadable")).length, 1, run.text);
    assert.deepEqual(kept(home, "claude"), before);
  });
});

describe("R14: the copy", () => {
  test("holds every file of the hook, a hidden one and a nested one too, with no execute permission", async () => {
    const org = orgOf(hook("guard"), {
      "artifacts/org/hooks/guard/lists/patterns.txt": "one\n",
      "artifacts/org/hooks/guard/.settings": "x\n",
    });
    fs.chmodSync(path.join(source(org, "guard"), "check.mjs"), 0o755);
    const home = await installedHome(org, "claude");
    const copy = copyDir(home, "claude", "guard");
    assert.equal(digestOf(copy), digestOf(source(org, "guard")));
    if (process.platform === "win32") return;
    for (const file of [".settings", "check.mjs", "hook.json", "lists/patterns.txt"])
      assert.equal(fs.statSync(path.join(copy, file)).mode & 0o777, 0o600, file);
  });
});

describe("R15 to R17: what setup does not own, or no longer recognizes, stays", () => {
  test("an entry whose command setup would not write stays beside a fresh one, and is named", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    const edited = readHookFile(home, "claude").replace(' allow"', ' allow --mine"');
    assert.notEqual(edited, readHookFile(home, "claude"));
    put(home, HOOK_FILE.claude, edited);
    for (const [answer, count] of [
      ["yes", 2],
      ["no", 1],
    ] as const) {
      const run = await endOfSetup({ home, org, cli: "claude", answer });
      assert.equal(wiredCommands(home, "claude").length, count, run.text);
      assert.ok(readHookFile(home, "claude").includes("allow --mine"));
      assert.match(run.text, /Left in place: .*a PreToolUse entry that runs org-hook-runner\.cjs/);
    }
  });

  test("the entry of another organization's hook of the same name stays, whatever the answer", async () => {
    const org = orgOf(hook("guard"));
    const home = tempDir();
    const command = commandOf(home, "claude", "guard", OTHER_KEY);
    put(home, HOOK_FILE.claude, textOf(hookDoc("claude", [{ name: "guard", command }])));
    for (const [answer, count] of [
      ["yes", 2],
      ["no", 1],
    ] as const) {
      const run = await endOfSetup({ home, org, cli: "claude", answer });
      const commands = wiredCommands(home, "claude").map((entry) => entry.command);
      assert.equal(commands.length, count, run.text);
      assert.ok(commands.includes(command));
      assert.match(
        run.text,
        /Left in place: .* the PreToolUse entry of the organization hook guard/,
      );
    }
  });

  test("an edited copy is restored by yes, and named and left by no", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    const script = path.join(copyDir(home, "claude", "guard"), "check.mjs");
    fs.writeFileSync(script, "// mine\n");
    const no = await endOfSetup({ home, org, cli: "claude", answer: "no" });
    assert.match(
      no.text,
      /Left in place: ~\/\.crewrig\/org-hooks\/.*it changed since setup wrote it/,
    );
    assert.equal(fs.readFileSync(script, "utf8"), "// mine\n");
    await endOfSetup({ home, org, cli: "claude", answer: "yes" });
    assert.equal(digestOf(path.dirname(script)), digestOf(source(org, "guard")));
  });

  test("on Antigravity CLI, a key an operator set in the named hook stays when setup writes it again", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "antigravity");
    const doc = JSON.parse(readHookFile(home, "antigravity")) as Record<string, Json>;
    put(
      home,
      HOOK_FILE.antigravity,
      textOf({ ...doc, "crewrig-org-guard": { ...doc["crewrig-org-guard"], enabled: false } }),
    );
    put(org, "artifacts/org/hooks/guard/check.mjs", "export const edited = 1;\n");
    await endOfSetup({ home, org, cli: "antigravity", answer: "yes" });
    const after = JSON.parse(readHookFile(home, "antigravity")) as Record<string, Json>;
    assert.equal(after["crewrig-org-guard"]?.["enabled"], false);
    assert.equal(wiredCommands(home, "antigravity").length, 1);
  });
});

describe("a check that fails leaves everything an earlier run installed", () => {
  /** Breaks the CLI's hook file under `home`; returns what the message must say. */
  const broken: Record<string, (home: string) => RegExp> = {
    "is not JSON": (home) => {
      put(home, HOOK_FILE.claude, "{ // mine\n}");
      return /is not readable as a JSON object/;
    },
    "holds a duplicate key": (home) => {
      put(home, HOOK_FILE.claude, readHookFile(home, "claude").replace("{", '{"a": 1, "a": 2,'));
      return /cannot be rewritten without loss: duplicate key/;
    },
    "holds hooks that are no object": (home) => {
      put(home, HOOK_FILE.claude, '{ "hooks": [] }\n');
      return /in ~\/\.claude\/settings\.json, "hooks" is not an object/;
    },
    "holds an event that is no list": (home) => {
      put(home, HOOK_FILE.claude, '{ "hooks": { "SessionEnd": {} } }\n');
      return /"hooks\.SessionEnd" is not an array/;
    },
    "is a link": (home) => {
      const file = under(home, HOOK_FILE.claude);
      const real = path.join(home, "settings-elsewhere.json");
      fs.renameSync(file, real);
      fs.symlinkSync(real, file);
      return /~\/\.claude\/settings\.json is a symbolic link/;
    },
    "lies under a link": (home) => {
      const real = path.join(home, "claude-elsewhere");
      fs.renameSync(path.join(home, ".claude"), real);
      fs.symlinkSync(real, path.join(home, ".claude"), "junction");
      return /\.claude is a symbolic link to /;
    },
  };
  for (const [label, damage] of Object.entries(broken))
    test(`the hook file ${label}`, async (t) => {
      const org = orgOf(hook("guard"));
      const home = await installedHome(org, "claude");
      let message: RegExp;
      try {
        message = damage(home);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
        return t.skip("this user cannot make a symbolic link");
      }
      put(org, "artifacts/org/hooks/guard/check.mjs", "export const edited = 1;\n");
      const before = kept(home, "claude");
      const run = await endOfSetup({ home, org, cli: "claude", answer: "yes" });
      assert.equal(run.code, 0, run.text);
      assert.match(run.text, message);
      assert.match(run.text, /No organization hook was copied or wired/);
      assert.deepEqual(kept(home, "claude"), before);
    });

  test("Node.js is below the floor: nothing changes with yes, and no still removes", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    put(org, "artifacts/org/hooks/guard/check.mjs", "export const edited = 1;\n");
    const before = kept(home, "claude");
    const floor = { status: 1, stdout: "", stderr: "crewrig: Node.js v18 is too old\n" };
    const run = await endOfSetup({ home, org, cli: "claude", answer: "yes", floor });
    assert.match(run.text, /v18 is too old/);
    assert.match(run.text, /Install a Node\.js .* then run setup again/);
    assert.deepEqual(kept(home, "claude"), before);
    await endOfSetup({ home, org, cli: "claude", answer: "no", floor });
    assert.deepEqual(wiredCommands(home, "claude"), []);
    assert.equal(fs.existsSync(copyDir(home, "claude", "guard")), false);
  });

  test("a hook edited while the question is on screen is not installed, and its old copy stays", async () => {
    const org = orgOf(hook("guard"), hook("other"));
    const home = await installedHome(org, "claude");
    put(org, "artifacts/org/hooks/guard/check.mjs", "export const shown = 1;\n");
    const before = kept(home, "claude");
    const answer = (): string => {
      put(org, "artifacts/org/hooks/guard/check.mjs", "export const unseen = 1;\n");
      return "yes";
    };
    const run = await endOfSetup({ home, org, cli: "claude", answer });
    assert.match(run.text, /hook guard is not installed: its files changed after the question/);
    assert.deepEqual(kept(home, "claude"), before);
    const held = fs.readdirSync(path.dirname(copyDir(home, "claude", "guard"))).sort();
    assert.deepEqual(held, ["guard", "other"], "no stage is left");
  });

  test("a command line the platform cannot write is refused by name, and the hook is not copied", async () => {
    const home = path.join(tempDir(), "my home");
    fs.mkdirSync(home);
    const org = orgOf(hook("guard"));
    const run = await endOfSetup({
      home,
      org,
      cli: "antigravity",
      answer: "yes",
      platform: "win32",
    });
    assert.match(run.text, /^crewrig setup: organization hook guard .* is not wired: /m);
    assert.deepEqual(kept(home, "antigravity"), {
      ".crewrig/install-records/antigravity.json": kept(home, "antigravity")[
        ".crewrig/install-records/antigravity.json"
      ],
    });
  });

  test("the copies lie under a link: named, and nothing is written through it", async (t) => {
    const home = tempDir();
    const elsewhere = tempDir();
    fs.mkdirSync(path.join(home, ".crewrig"));
    try {
      fs.symlinkSync(elsewhere, path.join(home, ".crewrig", "org-hooks"), "junction");
    } catch {
      return t.skip("this user cannot make a symbolic link");
    }
    const run = await endOfSetup({ home, org: orgOf(hook("guard")), cli: "claude", answer: "yes" });
    assert.match(run.text, /org-hooks is a symbolic link to /);
    assert.match(run.text, /the organization hook guard is not installed/);
    assert.deepEqual(fs.readdirSync(elsewhere), []);
    assert.deepEqual(wiredCommands(home, "claude"), []);
  });

  test("the hook file cannot be written after the copy: a later no removes the copy and the entry", async (t) => {
    if (!POSIX_USER) return t.skip("a directory mode does not stop a write here");
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude", { root: versionRoot("v1") });
    const file = readHookFile(home, "claude");
    const dir = path.join(home, ".claude");
    fs.chmodSync(dir, 0o500);
    let run;
    try {
      run = await endOfSetup({ home, org, cli: "claude", answer: "yes", root: versionRoot("v2") });
    } finally {
      fs.chmodSync(dir, 0o700);
    }
    assert.equal(run.code, 0, run.text);
    assert.match(run.text, /copied but not wired; run setup again/);
    assert.equal(readHookFile(home, "claude"), file);
    await endOfSetup({ home, org, cli: "claude", answer: "no" });
    assert.deepEqual(wiredCommands(home, "claude"), []);
    assert.equal(fs.existsSync(copyDir(home, "claude", "guard")), false);
  });
});

describe("R16: the question", () => {
  test("lists the hooks of the selected tiers alone, and marks what changed since the record", async () => {
    const org = orgOf(
      hook("guard"),
      hook("audit", "session-end"),
      HOOK_FILES("community", "shared"),
    );
    const home = await installedHome(org, "claude");
    put(org, "artifacts/org/hooks/guard/check.mjs", "export const edited = 1;\n");
    for (const [rel, text] of Object.entries(hook("fresh"))) put(org, rel, text);
    const run = await endOfSetup({ home, org, cli: "claude", answer: "no" });
    const marks = [...(run.header ?? "").matchAll(/^ {2}- (\S+) .*\[([^\]]+)\]:/gm)];
    assert.deepEqual(
      marks.map(([, name, mark]) => [name, mark]),
      [
        ["audit", "unchanged"],
        ["fresh", "new"],
        ["guard", "changed"],
      ],
    );
    assert.equal(run.code, 0, run.text);
  });

  test("is asked for a hook that is a gap here, after the line that says why; yes then writes nothing", async () => {
    const home = tempDir();
    const org = orgOf(hook("audit", "session-end"));
    const run = await endOfSetup({ home, org, cli: "antigravity", answer: "yes" });
    assert.match(run.header ?? "", /audit .*\[not wired on this CLI\]/);
    assert.match(run.text, /^crewrig setup: organization hook audit .* is a gap, not wired: /m);
    assert.equal(fs.existsSync(under(home, HOOK_FILE.antigravity)), false);
    assert.equal(fs.existsSync(under(home, ".crewrig/org-hooks")), false);
  });

  test("a deselected tier removes its recorded hooks with no question, and says why", async () => {
    const org = orgOf(hook("guard"));
    const home = await installedHome(org, "claude");
    const run = await endOfSetup({ home, org, cli: "claude", tiers: { org: false } });
    assert.deepEqual([run.code, run.header], [0, undefined], run.text);
    const removed = run.lines.filter((line) => line.startsWith("  Removed: "));
    assert.equal(removed.length, 2, run.text);
    for (const line of removed) assert.match(line, /\(overlay\.org was answered no\)$/);
    assert.deepEqual(wiredCommands(home, "claude"), []);
  });

  test("is not asked when no selected tier holds a hook", async () => {
    const org = orgOf(HOOK_FILES("community", "shared"));
    const run = await endOfSetup({
      home: tempDir(),
      org,
      cli: "claude",
      tiers: { org: true, community: false },
    });
    assert.deepEqual([run.code, run.header, run.text], [0, undefined, ""]);
  });
});

describe("R17: disableAllHooks on Copilot CLI", () => {
  test("is reported as leaving the organization hooks inactive, and left as it is", async () => {
    const home = tempDir();
    put(home, HOOK_FILE.copilot, textOf({ version: 1, disableAllHooks: true, hooks: {} }));
    const org = orgOf(hook("audit", "session-end"));
    const run = await endOfSetup({ home, org, cli: "copilot", answer: "yes" });
    assert.match(run.text, /WARNING: .*crewrig-org-hooks\.json keeps "disableAllHooks": true/);
    assert.match(run.text, /the organization hooks included/);
    assert.equal((JSON.parse(readHookFile(home, "copilot")) as Json)["disableAllHooks"], true);
    assert.equal(wiredCommands(home, "copilot").length, 1);
  });
});
