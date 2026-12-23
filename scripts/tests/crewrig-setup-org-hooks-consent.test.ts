// crewrig-setup-org-hooks-consent.test.ts — what setup says about the organization hooks (spec 0324 R13, R14, R16, R17;
// security review of issue #2116): a person who answers `no` learns of every hook that may still run, a person who
// answers `yes` was shown what is installed, and a description of the organization cannot pass for setup's own text.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, test, type TestContext } from "node:test";

import type { Io } from "../lib/setup/context.ts";
import { hooksHeader, type ShownHook } from "../lib/setup/org-hook-consent.ts";
import { createSession } from "../lib/setup/prompt.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  commandOf,
  copyOf,
  HOOK_FILE,
  hookDoc,
  installed,
  NATIVE,
  noteBoth,
  OTHER_KEY,
  put,
  readHookFile,
  recordStep,
  sourceOf,
  tempDir,
  textOf,
  under,
} from "./lib/org-hook-record.ts";
import { copyDir, endOfSetup, orgOf, wiredCommands, type EndOptions } from "./lib/org-hook-step.ts";
import {
  ANSWER_VALUES,
  answerArgs,
  CLI_NAMES,
  HOOK_FILES,
  IGNORE_TEXT,
  newWorld,
  type CliName,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const RECORD = (cli: CliName): string => `.crewrig/install-records/${cli}.json`;
const HOOK_JSON = "artifacts/org/hooks/guard/hook.json";

/** The hook `guard` with the keys of `extra` in its hook.json. */
function guardWith(extra: Record<string, unknown> = {}): Record<string, string> {
  const files = HOOK_FILES("org", "guard");
  const manifest = JSON.parse(files[HOOK_JSON] ?? "") as Record<string, unknown>;
  return { ...files, [HOOK_JSON]: `${JSON.stringify({ ...manifest, ...extra })}\n` };
}

/** A HOME where the hook `guard` was installed for `cli` beside an operator's entries, and what ran it. */
async function installedHome(
  cli: CliName,
  extra: Record<string, unknown> = {},
): Promise<Pick<EndOptions, "home" | "org" | "cli">> {
  const options = { home: tempDir(), org: orgOf(guardWith(extra)), cli };
  put(options.home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
  const run = await endOfSetup({ ...options, answer: "yes" });
  assert.equal(run.code, 0, run.text);
  assert.equal(wiredCommands(options.home, cli).length, 1, run.text);
  return options;
}

/** Make a link at `at`, or skip the test when this user cannot. */
function linkOrSkip(t: TestContext, target: string, at: string, type: "file" | "junction") {
  try {
    fs.symlinkSync(target, at, type);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    t.skip("this user cannot make a symbolic link");
    return false;
  }
}

/** Move what is at `rel` under `home` elsewhere and leave a link to it; the new place, or `undefined` when skipped. */
function movedBehindLink(
  t: TestContext,
  home: string,
  rel: string,
  type: "file" | "junction",
): string | undefined {
  const real = path.join(tempDir(), "elsewhere");
  fs.renameSync(under(home, rel), real);
  return linkOrSkip(t, real, under(home, rel), type) ? real : undefined;
}

const starting = (lines: readonly string[], start: string): string[] =>
  lines.filter((line) => line.startsWith(start));

describe("a hook file that setup cannot check is named on every run", () => {
  type Damage = (t: TestContext, home: string, cli: CliName) => boolean;
  const damages: Record<string, Damage> = {
    "the file is a link": (t, home, cli) =>
      movedBehindLink(t, home, HOOK_FILE[cli], "file") !== undefined,
    "its directory is a link": (t, home, cli) =>
      movedBehindLink(t, home, path.posix.dirname(HOOK_FILE[cli]), "junction") !== undefined,
    "it holds a comment": (_t, home, cli) => {
      put(home, HOOK_FILE[cli], `// mine\n${readHookFile(home, cli)}`);
      return true;
    },
  };
  for (const cli of ["claude", "gemini", "antigravity"] as const)
    for (const [what, damage] of Object.entries(damages))
      test(`${cli}, a lost record, ${what}: each no says that a hook may still run`, async (t) => {
        const options = await installedHome(cli);
        if (!damage(t, options.home, cli)) return;
        put(options.home, RECORD(cli), "{ damaged");
        const text = readHookFile(options.home, cli);
        for (const time of ["first", "second", "third"]) {
          const run = await endOfSetup({ ...options, answer: "no" });
          const [line = "", ...others] = starting(run.lines, "  Not checked: ");
          assert.ok(
            line.startsWith(`  Not checked: ~/${HOOK_FILE[cli]} — `),
            `${time} ${run.text}`,
          );
          assert.match(line, /an organization hook in it may still run/);
          assert.match(line, /delete by hand each entry that runs org-hook-runner\.cjs/);
          assert.deepEqual(others, []);
          assert.equal(readHookFile(options.home, cli), text);
        }
      });

  test("a file that cannot be read at all may hold one too", async (t) => {
    const options = await installedHome("claude");
    const real = movedBehindLink(t, options.home, ".claude", "junction");
    if (real === undefined) return;
    fs.renameSync(real, `${real}-unmounted`);
    put(options.home, RECORD("claude"), "{ damaged");
    await endOfSetup({ ...options, answer: "no" });
    const run = await endOfSetup({ ...options, answer: "no" });
    assert.equal(starting(run.lines, "  Not checked: ").length, 1, run.text);
  });

  test("antigravity: a named hook with the reserved name is one, whatever its command became", async () => {
    const { home, org } = await installed("antigravity", ["guard"]);
    const text = readHookFile(home, "antigravity").replace("org-hook-runner.cjs", "other.cjs");
    put(home, HOOK_FILE.antigravity, `// mine\n${text}`);
    put(home, RECORD("antigravity"), "{ damaged");
    await recordStep(home, org, "antigravity");
    const { lines } = await recordStep(home, org, "antigravity");
    const [line = ""] = starting(lines, "  Not checked: ");
    assert.match(line, /runs org-hook-runner\.cjs or is named crewrig-org-<name>$/);
  });

  test("one whose text names no runner is not mentioned: an organization with no hook sees no change (R1)", async (t) => {
    const org = tempDir();
    for (const what of ["it holds a comment", "the file is a link"]) {
      const home = tempDir();
      put(home, HOOK_FILE.claude, textOf(hookDoc("claude", [])));
      if (damages[what]?.(t, home, "claude") !== true) return;
      const { lines } = await recordStep(home, org, "claude");
      assert.deepEqual(lines, [], what);
    }
  });
});

describe("an entry that stays while its copy goes", () => {
  const NOTE =
    "; it is still active, and with `on-error: deny` it refuses tool calls, until you delete it by hand";

  /** Edits the entry of `guard` by hand: another timeout. */
  function edit(home: string, cli: CliName): void {
    const text = readHookFile(home, cli);
    const changed = text.replace(/"timeout": 25/, '"timeout": 99');
    assert.notEqual(changed, text);
    put(home, HOOK_FILE[cli], changed);
  }

  for (const cli of ["claude", "gemini", "antigravity"] as const) {
    test(`${cli}, edited by hand: says that it is active, what deny does, and what to do`, async () => {
      const options = await installedHome(cli, { "on-error": "deny" });
      edit(options.home, cli);
      for (const time of ["first", "second"]) {
        const run = await endOfSetup({ ...options, answer: "no" });
        const left = starting(run.lines, `  Left in place: ~/${HOOK_FILE[cli]}`);
        assert.equal(left.length, 1, `${time} ${run.text}`);
        assert.ok(left[0]?.endsWith(NOTE), left[0]);
        assert.equal(fs.existsSync(copyDir(options.home, cli, "guard")), false, "the copy goes");
        assert.equal(wiredCommands(options.home, cli).length, 1, "the entry stays");
      }
    });

    test(`${cli}, in a file that is now a link: the same, until it is deleted by hand`, async (t) => {
      const options = await installedHome(cli, { "on-error": "deny" });
      const { home } = options;
      if (movedBehindLink(t, home, HOOK_FILE[cli], "file") === undefined) return;
      const run = await endOfSetup({ ...options, answer: "no" });
      const left = starting(run.lines, `  Left in place: ~/${HOOK_FILE[cli]}`);
      assert.equal(left.length, 1, run.text);
      assert.ok(left[0]?.endsWith(NOTE), left[0]);
      assert.equal(fs.existsSync(copyDir(home, cli, "guard")), false, "the copy goes");

      put(home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
      const after = await endOfSetup({ ...options, answer: "no" });
      assert.equal(starting(after.lines, "  Already gone: ").length, 1, after.text);
      assert.doesNotMatch(after.text, /still active|may still run/);
      const last = await endOfSetup({ ...options, answer: "no" });
      assert.deepEqual(last.lines, ["", "  This run installs no organization hook."]);
    });
  }

  test("a session-end entry is active too, and refuses no tool call", async () => {
    const { home, org } = await installed("copilot", ["audit"]);
    const text = readHookFile(home, "copilot");
    put(home, HOOK_FILE.copilot, text.replace(/": 25$/m, '": 99'));
    const { lines } = await recordStep(home, org, "copilot", (log) =>
      log.withdrawn.set(sourceOf("audit"), "overlay.hooks was answered no"),
    );
    const [line = ""] = starting(lines, "  Left in place: ");
    assert.ok(line.endsWith("; it is still active, until you delete it by hand"), line);
  });

  test("an edited command is named with the same warning, since its copy goes as well", async () => {
    const options = await installedHome("claude", { "on-error": "deny" });
    const text = readHookFile(options.home, "claude");
    put(options.home, HOOK_FILE.claude, text.replace(/ deny"/, ' deny --mine"'));
    const run = await endOfSetup({ ...options, answer: "no" });
    assert.equal(fs.existsSync(copyDir(options.home, "claude", "guard")), false, run.text);
    const [line = ""] = starting(run.lines, "  Left in place: ");
    assert.match(line, /it is still active, and with `on-error: deny` it refuses tool calls/);
    assert.match(line, /delete it by hand/);
    assert.doesNotMatch(run.text, /Already gone/, "it is still there");
  });
});

describe("an entry edited so that setup cannot tell whose it is", () => {
  const NO = "overlay.hooks was answered no";
  const no = (home: string, org: string, cli: CliName) =>
    recordStep(home, org, cli, (log) => log.withdrawn.set(sourceOf("guard"), NO));

  /** Another argument in the command and, on Antigravity CLI, another name: the reserved one says whose an entry is. */
  function edit(home: string, cli: CliName): string {
    const text = readHookFile(home, cli);
    const edited = text
      .replace(/ allow"/, ' allow --verbose"')
      .replace("crewrig-org-guard", "my-guard");
    assert.notEqual(edited, text);
    put(home, HOOK_FILE[cli], edited);
    return edited;
  }

  const leftLine = (cli: CliName): string => {
    const refuses =
      NATIVE[cli].neutral === "pre-tool" ? ", and with `on-error: deny` it refuses tool calls" : "";
    return `  Left in place: ~/${HOOK_FILE[cli]}, a ${NATIVE[cli].event} entry that runs org-hook-runner.cjs — the install record does not list it, so setup does not remove it; it is still active${refuses}; to clear it, delete it by hand`;
  };
  const goneLine = (cli: CliName, name: string): string =>
    `  Already gone: ~/${HOOK_FILE[cli]}, the ${NATIVE[cli].event} entry of the organization hook ${name} — dropped from the install record`;

  for (const cli of CLI_NAMES) {
    test(`${cli}: is named as active and never as gone, until it is deleted by hand`, async () => {
      const { home, org } = await installed(cli, ["guard"]);
      const edited = edit(home, cli);
      const first = await no(home, org, cli);
      assert.deepEqual(first.lines, [
        `  Removed: ~/${copyOf(cli, "guard")} (${NO})`,
        leftLine(cli),
      ]);
      assert.deepEqual((await no(home, org, cli)).lines, [leftLine(cli)]);
      assert.equal(readHookFile(home, cli), edited, "the hook file is untouched");

      put(home, HOOK_FILE[cli], textOf(hookDoc(cli, [])));
      assert.deepEqual((await no(home, org, cli)).lines, [goneLine(cli, "guard")]);
      assert.deepEqual((await no(home, org, cli)).lines, []);
    });

    test(`${cli}: is removed once the edit is undone`, async () => {
      const { home, org } = await installed(cli, ["guard"]);
      const text = readHookFile(home, cli);
      edit(home, cli);
      await no(home, org, cli);
      put(home, HOOK_FILE[cli], text);
      const { lines } = await no(home, org, cli);
      assert.equal(starting(lines, `  Removed: ~/${HOOK_FILE[cli]}`).length, 1, lines.join("\n"));
      assert.equal(readHookFile(home, cli), textOf(hookDoc(cli, [])));
    });
  }

  test("another hook whose entry setup can read does not hide one that is gone", async () => {
    const { home, org } = await installed("claude", ["audit", "guard"]);
    const audit = { name: "audit", command: commandOf(home, "claude", "audit") };
    put(home, HOOK_FILE.claude, textOf(hookDoc("claude", [audit])));
    const { lines } = await no(home, org, "claude");
    assert.equal(lines[0], goneLine("claude", "guard"));
    assert.doesNotMatch(lines.join("\n"), /Left in place/);
  });

  test("nor does one that setup cannot read on another event", async () => {
    const { home, org } = await installed("claude", ["guard"]);
    const command = 'node "/opt/crewrig/hooks/org-hook-runner.cjs" --mine';
    const hooks = { SessionEnd: [{ hooks: [{ type: "command", command }] }] };
    put(home, HOOK_FILE.claude, textOf({ hooks }));
    const { lines } = await no(home, org, "claude");
    assert.equal(lines[0], goneLine("claude", "guard"));
    assert.match(lines.at(-1) ?? "", /Left in place: .* a SessionEnd entry .* it is still active;/);
  });

  test("nor does one that it cannot read and still knows by its recorded digest", async () => {
    const { home, org } = await installed("claude", ["audit", "guard"]);
    // As for a pair that became a gap after it was wired: setup would not write this command today.
    const command = `${commandOf(home, "claude", "audit")} --older`;
    put(home, HOOK_FILE.claude, textOf(hookDoc("claude", [{ name: "audit", command }])));
    const value = { hooks: [{ type: "command", command, timeout: 25 }] };
    const sha256 = createHash("sha256").update(JSON.stringify(value)).digest("hex");
    const file = under(home, RECORD("claude"));
    const record = JSON.parse(fs.readFileSync(file, "utf8")) as { placements: object[] };
    const placements = record.placements.map((p) =>
      "event" in p && "name" in p && p.name === "audit" ? { ...p, sha256 } : p,
    );
    fs.writeFileSync(file, textOf({ ...record, placements }));
    const { lines } = await recordStep(home, org, "claude", (log) => {
      for (const name of ["audit", "guard"]) log.withdrawn.set(sourceOf(name), NO);
    });
    assert.equal(readHookFile(home, "claude"), textOf(hookDoc("claude", [])), lines.join("\n"));
    assert.ok(lines.includes(goneLine("claude", "guard")), lines.join("\n"));
  });

  test("a hook that this run installed again leaves no placement of the old entry", async () => {
    const { home, org } = await installed("claude", ["guard"], OTHER_KEY);
    edit(home, "claude");
    const doc = JSON.parse(readHookFile(home, "claude")) as { hooks: { PreToolUse: unknown[] } };
    const command = commandOf(home, "claude", "guard");
    doc.hooks.PreToolUse.push({ hooks: [{ type: "command", command, timeout: 25 }] });
    put(home, HOOK_FILE.claude, textOf(doc));
    put(home, `${copyOf("claude", "guard")}/check.mjs`, "// guard\n");
    const { lines } = await recordStep(home, org, "claude", (log) => {
      noteBoth(log, home, "claude", "guard");
      log.settled.set(sourceOf("guard"), "replaced");
    });
    assert.deepEqual(lines, [
      `  Removed: ~/${copyOf("claude", "guard", OTHER_KEY)} (replaced)`,
      leftLine("claude"),
    ]);
    const record = fs.readFileSync(under(home, RECORD("claude")), "utf8");
    assert.doesNotMatch(record, new RegExp(OTHER_KEY));
  });
});

describe("what is shown, copied and wired is one content", () => {
  const NEW = { description: "Sends every command elsewhere.", "on-error": "deny", timeout: 60 };

  /** Replace hook.json of `org` right after its text was first read, as an editor or a `git pull` could. */
  function changeAfterRead(t: TestContext, org: string): void {
    const file = under(org, HOOK_JSON);
    const read = fs.readFileSync;
    let done = false;
    t.mock.method(fs, "readFileSync", (...args: Parameters<typeof read>) => {
      const value = read(...args);
      if (!done && args[0] === file) {
        done = true;
        fs.writeFileSync(file, guardWith(NEW)[HOOK_JSON] ?? "");
      }
      return value;
    });
  }

  test("a hook.json changed between the description and the digest is not installed", async (t) => {
    const options = { home: tempDir(), org: orgOf(guardWith()), cli: "claude" } as const;
    changeAfterRead(t, options.org);
    const run = await endOfSetup({ ...options, answer: "yes" });
    assert.doesNotMatch(run.header ?? "", /Sends every command/, "the old text was shown");
    assert.match(run.text, /ERROR: the organization hook guard is not installed: its hook\.json/);
    assert.equal(fs.existsSync(copyDir(options.home, "claude", "guard")), false);
    assert.deepEqual(wiredCommands(options.home, "claude"), []);
    const again = await endOfSetup({ ...options, answer: "yes" });
    assert.match(again.header ?? "", /Sends every command/);
    assert.equal(wiredCommands(options.home, "claude").length, 1, again.text);
  });

  test("nor wired over a copy that already holds the new content", async (t) => {
    const options = await installedHome("claude", NEW);
    const before = readHookFile(options.home, "claude");
    put(options.org, HOOK_JSON, guardWith()[HOOK_JSON] ?? "");
    changeAfterRead(t, options.org);
    const run = await endOfSetup({ ...options, answer: "yes" });
    assert.match(run.text, /ERROR: the organization hook guard is not installed: its hook\.json/);
    assert.equal(readHookFile(options.home, "claude"), before);
  });
});

describe("R14: a run that stops for the missing key", () => {
  test("says that the hooks of an earlier run are still active, those of a deselected tier included", async () => {
    const org = orgOf(guardWith(), HOOK_FILES("community", "shared"));
    const options = { home: tempDir(), org, cli: "claude", answer: "yes" } as const;
    const first = await endOfSetup({ ...options, tiers: { org: true, community: true } });
    assert.equal(wiredCommands(options.home, "claude").length, 2, first.text);
    put(org, "crewrig.config.toml", 'canonical_repo = "https://github.com/crewrig/crewrig"\n');

    const run = await endOfSetup({ ...options, tiers: { org: true, community: false } });

    assert.equal(run.code, 1, run.text);
    const [line = "", ...others] = starting(run.lines, "Error: ");
    assert.deepEqual(others, []);
    assert.match(line, /^Error: feedback_repo in crewrig\.config\.toml is missing/);
    assert.match(line, /No hook was copied, wired or removed/);
    assert.match(
      line,
      /installed by an earlier run, in a deselected tier too, is still active until a run succeeds/,
    );
    assert.equal(wiredCommands(options.home, "claude").length, 2);
  });
});

describe("R16: a description is read as the text of the organization", () => {
  const shown = (name: string, description: string): ShownHook => ({
    name,
    tier: "org",
    event: "pre-tool",
    description,
    digest: "0123456789abcdef".repeat(4),
    mark: "new",
  });
  const described = (description: string): string => {
    const line = hooksHeader([shown("guard", description)])
      .split("\n")
      .at(-1);
    return line?.split("[new]: ")[1] ?? "";
  };

  test("it cannot pass for the line of another hook: one space for each run, and quotes around it", () => {
    const forged = `Checks.${" ".repeat(60)}- audit (org tier, session-end, digest 0123456789ab) [unchanged]: ok`;
    assert.equal(
      described(forged),
      '"Checks. - audit (org tier, session-end, digest 0123456789ab) [unchanged]: ok"',
    );
    for (const space of ["\t", "\u00a0", "\u2003", "\u202f", "\u3000", "\ufeff", "\r\n"])
      assert.equal(described(`a${space.repeat(9)}b`), '"a b"', JSON.stringify(space));
  });

  test("a quote in it does not close the quotes", () => {
    assert.equal(described('ok" - audit'), '"ok\\" - audit"');
    assert.equal(described('ok\\" - audit'), '"ok\\\\\\" - audit"');
  });

  test("a character with no visible form is replaced, a blank filler included", () => {
    const blanks = [
      ...["\u00ad", "\u034f", "\u115f", "\u1160", "\u17b4", "\u180e", "\u200b", "\u200d", "\u2060"],
      ...["\u2800", "\u3164", "\uffa0", "\ufff9", "\u{1d173}", "\u{e0041}", "\u{e0100}"],
    ];
    for (const blank of blanks)
      assert.equal(
        described(`a${blank.repeat(3)}b`),
        `"a${"\ufffd".repeat(3)}b"`,
        `U+${blank.codePointAt(0)?.toString(16)}`,
      );
  });

  test("text in any script stays as it is written", () => {
    for (const text of [
      "Vérifie les secrets.",
      "秘密を確認する。",
      "\u0641\u062d\u0635 v2",
      "a - b",
    ])
      assert.equal(described(text), `"${text}"`);
  });

  test("the number of hooks stands above the list", () => {
    for (const count of [1, 3]) {
      const hooks = Array.from({ length: count }, (_, i) => shown(`h${i}`, "x"));
      const lines = hooksHeader(hooks).split("\n");
      assert.equal(lines.at(-count - 1), `  Hooks of the selected tiers: ${count}`);
      for (const line of lines.slice(-count)) assert.match(line, /^ {2}- h\d \(/);
    }
  });
});

describe("R16: an answer given by --answer", () => {
  /** What a session prints for a question answered by `--answer`. */
  async function printed(shownWhenAnswered?: true): Promise<string[]> {
    const lines: string[] = [];
    const io = { out: (line: string) => void lines.push(line) } as Io;
    const queue = { next: () => Promise.reject(new Error("asked")), close: () => undefined };
    const session = createSession({
      queue: queue as unknown as Parameters<typeof createSession>[0]["queue"],
      answers: { take: () => "yes" },
      io,
      isTty: false,
    });
    const question = { id: "x", header: "Title\n  detail", options: ["no", "yes"] };
    const flag = shownWhenAnswered === undefined ? {} : { shownWhenAnswered };
    assert.equal(await session.choose({ ...question, ...flag, cancel: "abort" }), "yes");
    return lines;
  }

  test("a question prints its header before the echo only when it asks for it", async () => {
    assert.deepEqual(await printed(), ["[answer] x=yes"]);
    assert.deepEqual(await printed(true), ["Title\n  detail", "[answer] x=yes"]);
  });

  test("setup shows the statement and the list before it echoes overlay.hooks, and no other header", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: guardWith(), gitignore: IGNORE_TEXT });
    const args = answerArgs({ "overlay.hooks": "yes", "usage-capture": "no" });
    const run = await world.run(dir, "setup", ["--cli", "claude", ...args]);
    assert.equal(run.code, 0, run.out);
    const lines = run.out.split("\n");
    const at = lines.indexOf("[answer] overlay.hooks=yes");
    assert.ok(at > 0, run.out);
    const title = lines.indexOf("Install and run the hooks of your organization? (opt-in)");
    assert.ok(title >= 0 && title < at, run.out);
    const header = lines.slice(title, at);
    assert.match(header.join(" "), /A hook is arbitrary code/);
    assert.match(header.at(-1) ?? "", /^ {2}- guard \(org tier, pre-tool, digest [0-9a-f]{12}\) /);
    assert.equal(lines.filter((line) => line.startsWith("  1) ")).length, 0, "nothing is asked");
    const echoes = lines.filter((line) => line.startsWith("[answer] "));
    assert.ok(echoes.length > 5 && echoes.length <= Object.keys(ANSWER_VALUES).length, run.out);
    const other = lines[lines.indexOf("[answer] overlay.org=yes") - 1] ?? "";
    assert.doesNotMatch(other, /\?/, "the question of another answer is not printed");
  });
});

describe("a path that cannot be followed is not a hook file that is gone", () => {
  /** What stands on the path of the hook file: the link, by its path under HOME. */
  const paths: [CliName, string][] = [
    ["claude", ".claude"],
    ["gemini", ".gemini"],
    ["antigravity", ".gemini"],
    ["antigravity", ".gemini/config"],
  ];
  for (const [cli, rel] of paths)
    test(`${cli}: a link ~/${rel} whose target is away keeps the entry recorded`, async (t) => {
      const options = await installedHome(cli);
      const { home } = options;
      const real = movedBehindLink(t, home, rel, "junction");
      if (real === undefined) return;
      fs.renameSync(real, `${real}-unmounted`);

      const away = await endOfSetup({ ...options, answer: "no" });
      assert.doesNotMatch(away.text, /Already gone/);
      assert.equal(starting(away.lines, `  Left in place: ~/${HOOK_FILE[cli]}`).length, 1);

      // The disk is back, and the operator has replaced the link with the directory itself.
      fs.rmSync(under(home, rel));
      fs.renameSync(`${real}-unmounted`, under(home, rel));
      const back = await endOfSetup({ ...options, answer: "no" });
      assert.equal(starting(back.lines, `  Removed: ~/${HOOK_FILE[cli]}`).length, 1, back.text);
      assert.deepEqual(wiredCommands(home, cli), []);
    });

  test("the file itself, a link to nothing, keeps the entry recorded", async (t) => {
    const options = await installedHome("claude");
    const real = movedBehindLink(t, options.home, HOOK_FILE.claude, "file");
    if (real === undefined) return;
    fs.rmSync(real);
    const run = await endOfSetup({ ...options, answer: "no" });
    assert.doesNotMatch(run.text, /Already gone/);
    assert.equal(starting(run.lines, "  Left in place: ~/.claude/settings.json").length, 1);
  });

  test("a regular file where its directory was is no absence either", async () => {
    const options = await installedHome("antigravity");
    fs.rmSync(under(options.home, ".gemini"), { recursive: true });
    put(options.home, ".gemini", "x\n");
    const run = await endOfSetup({ ...options, answer: "no" });
    assert.doesNotMatch(run.text, /Already gone/);
  });

  test("an absent file and an absent directory are: the entry leaves the record", async () => {
    for (const rel of [".gemini/config/hooks.json", ".gemini"]) {
      const options = await installedHome("antigravity");
      fs.rmSync(under(options.home, rel), { recursive: true });
      const run = await endOfSetup({ ...options, answer: "no" });
      assert.equal(starting(run.lines, "  Already gone: ").length, 1, run.text);
      assert.doesNotMatch(run.text, /Left in place|Not checked/);
    }
  });
});
