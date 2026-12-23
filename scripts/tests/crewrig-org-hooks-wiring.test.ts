// crewrig-org-hooks-wiring.test.ts — the native wiring of an organization hook for each CLI (spec 0324 R8 to R10) and the
// parser that inverts the runner command line of hookCommandLine for every quoting form (spec 0324 R9). The wiring is
// pure, so each case asserts on the entry or the gap line it returns.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hookCommandLine, type Cli, type PathArg } from "../lib/hook-command.ts";
import {
  INSTALL_DIR,
  parseRunnerCommand,
  wiringOf,
  type HookFacts,
  type Wiring,
} from "../lib/org-hooks/wiring.ts";

const DIGEST = "a".repeat(64);
const RUNNER_POSIX = "/srv/crewrig/hooks/org-hook-runner.cjs";
const FACTS: HookFacts = {
  tier: "org",
  name: "guard",
  event: "pre-tool",
  onError: "allow",
  digest: DIGEST,
};

function entryOf(wiring: Wiring): unknown {
  assert.equal(wiring.kind, "entry", JSON.stringify(wiring));
  return wiring.kind === "entry" ? wiring.entry : undefined;
}

function commandOf(wiring: Wiring): string {
  assert.equal(wiring.kind, "entry", JSON.stringify(wiring));
  return wiring.kind === "entry" ? wiring.command : "";
}

describe("R9: each CLI's entry is the object its own file takes for the event", () => {
  test("Claude Code and Gemini CLI take a group of hooks under the native event", () => {
    const install = "/srv/ana/.crewrig/org-hooks/o-x/claude/guard";
    const command = `node "${RUNNER_POSIX}" claude pre-tool "${install}" ${DIGEST} allow`;
    assert.deepEqual(entryOf(wiringOf(FACTS, "claude", RUNNER_POSIX, "linux", install)), {
      hooks: { PreToolUse: [{ hooks: [{ type: "command", command }] }] },
    });
    const end = { ...FACTS, event: "session-end" as const };
    assert.deepEqual(entryOf(wiringOf(end, "gemini", RUNNER_POSIX, "darwin", INSTALL_DIR)), {
      hooks: {
        SessionEnd: [
          {
            hooks: [
              {
                type: "command",
                command: `node "${RUNNER_POSIX}" gemini session-end "<install-dir>" ${DIGEST} allow`,
              },
            ],
          },
        ],
      },
    });
  });

  test("Copilot CLI takes a flat handler under sessionEnd; its preToolUse is a gap", () => {
    const end = { ...FACTS, event: "session-end" as const };
    assert.deepEqual(entryOf(wiringOf(end, "copilot", RUNNER_POSIX, "linux", INSTALL_DIR)), {
      hooks: {
        sessionEnd: [
          {
            type: "command",
            command: `node "${RUNNER_POSIX}" copilot session-end "<install-dir>" ${DIGEST} allow`,
          },
        ],
      },
    });
    assert.deepEqual(wiringOf(FACTS, "copilot", RUNNER_POSIX, "linux", INSTALL_DIR), {
      kind: "gap",
      line: "crewrig build: organization hook guard (org tier): pre-tool for copilot is a gap, not wired: a preToolUse hook errored in the Copilot CLI session sandbox, and the measurement of spec 0324 R11 is not recorded yet (OQ3).",
    });
  });

  test("Antigravity CLI takes a named hook crewrig-org-<name>; its sessionEnd is a gap", () => {
    assert.deepEqual(entryOf(wiringOf(FACTS, "antigravity", RUNNER_POSIX, "linux", INSTALL_DIR)), {
      "crewrig-org-guard": {
        PreToolUse: [
          {
            type: "command",
            command: `node "${RUNNER_POSIX}" antigravity pre-tool "<install-dir>" ${DIGEST} allow`,
          },
        ],
      },
    });
    const end = { ...FACTS, event: "session-end" as const };
    assert.deepEqual(wiringOf(end, "antigravity", RUNNER_POSIX, "linux", INSTALL_DIR), {
      kind: "gap",
      line: "crewrig build: organization hook guard (org tier): session-end for antigravity is a gap, not wired: Antigravity CLI has no once-per-session event: its only candidate, Stop, fires once per turn (spec 0324 R4, OQ1).",
    });
  });

  test("on-error is written as the plain word of the manifest", () => {
    const deny = { ...FACTS, onError: "deny" as const };
    assert.match(commandOf(wiringOf(deny, "claude", RUNNER_POSIX, "linux", INSTALL_DIR)), / deny$/);
  });
});

describe("R8: the install location is the literal placeholder in a preview, and a real path is quoted", () => {
  test("a preview writes <install-dir> between double quotes on the POSIX form", () => {
    assert.equal(
      commandOf(wiringOf(FACTS, "claude", RUNNER_POSIX, "linux", INSTALL_DIR)),
      `node "${RUNNER_POSIX}" claude pre-tool "<install-dir>" ${DIGEST} allow`,
    );
  });

  test("on cmd.exe the placeholder is written bare, and is not refused for its angle brackets", () => {
    const runner = "C:/crewrig/hooks/org-hook-runner.cjs";
    const command = commandOf(wiringOf(FACTS, "antigravity", runner, "win32", INSTALL_DIR));
    assert.equal(
      command,
      `set NoDefaultCurrentDirectoryInExePath=1&& node ${runner} antigravity pre-tool <install-dir> ${DIGEST} allow`,
    );
  });

  test("a real install directory with a space is quoted on POSIX and refused on cmd.exe", () => {
    const install = "/home/Jo Doe/.crewrig/org-hooks/o-x/claude/guard";
    assert.equal(
      commandOf(wiringOf(FACTS, "claude", RUNNER_POSIX, "linux", install)),
      `node "${RUNNER_POSIX}" claude pre-tool "${install}" ${DIGEST} allow`,
    );
    const refused = wiringOf(
      FACTS,
      "antigravity",
      "C:/crewrig/hooks/org-hook-runner.cjs",
      "win32",
      "C:/Users/Jo Doe/.crewrig/org-hooks/o-x/antigravity/guard",
    );
    assert.deepEqual(refused.kind, "refused");
    assert.match(
      refused.kind === "refused" ? refused.line : "",
      /^crewrig build: organization hook guard \(org tier\): pre-tool for antigravity is not wired: the hook path C:\/Users\/Jo Doe\/\.crewrig\/org-hooks\/o-x\/antigravity\/guard contains whitespace, which cmd\.exe would read as syntax/,
    );
  });

  test("a runner path that cmd.exe would read as syntax refuses the pair, and only that pair", () => {
    const refused = wiringOf(
      FACTS,
      "antigravity",
      "C:/Program Files/crewrig/hooks/org-hook-runner.cjs",
      "win32",
      INSTALL_DIR,
    );
    assert.equal(refused.kind, "refused");
    const claude = wiringOf(
      FACTS,
      "claude",
      "C:/Program Files/crewrig/hooks/org-hook-runner.cjs",
      "win32",
      INSTALL_DIR,
    );
    assert.equal(claude.kind, "entry", "Claude Code's form quotes the runner path");
  });
});

describe("R9: the parser inverts hookCommandLine for every quoting form", () => {
  const cases: readonly {
    readonly cli: Cli;
    readonly platform: NodeJS.Platform;
    readonly script: string;
    readonly args: readonly (string | PathArg)[];
    readonly expectScript: string;
    readonly expectArgs: readonly string[];
    readonly guarded: boolean;
  }[] = [
    {
      cli: "claude",
      platform: "linux",
      script: RUNNER_POSIX,
      args: ["claude", "pre-tool", { path: "/home/Jo Doe/.crewrig/x" }, DIGEST, "deny"],
      expectScript: RUNNER_POSIX,
      expectArgs: ["claude", "pre-tool", "/home/Jo Doe/.crewrig/x", DIGEST, "deny"],
      guarded: false,
    },
    {
      cli: "gemini",
      platform: "win32",
      script: "C:\\Program Files\\crewrig\\hooks\\org-hook-runner.cjs",
      args: ["gemini", "session-end", { path: "C:\\Users\\ana\\org hooks\\g" }, DIGEST, "allow"],
      expectScript: "C:/Program Files/crewrig/hooks/org-hook-runner.cjs",
      expectArgs: ["gemini", "session-end", "C:/Users/ana/org hooks/g", DIGEST, "allow"],
      guarded: false,
    },
    {
      cli: "copilot",
      platform: "win32",
      script: "C:/crewrig/hooks/org-hook-runner.cjs",
      args: ["copilot", "session-end", { path: "C:/Users/ana/g" }, DIGEST, "allow"],
      expectScript: "C:/crewrig/hooks/org-hook-runner.cjs",
      expectArgs: ["copilot", "session-end", "C:/Users/ana/g", DIGEST, "allow"],
      guarded: false,
    },
    {
      cli: "antigravity",
      platform: "win32",
      script: "C:/crewrig/hooks/org-hook-runner.cjs",
      args: ["antigravity", "pre-tool", { path: "C:/Users/ana/g" }, DIGEST, "deny"],
      expectScript: "C:/crewrig/hooks/org-hook-runner.cjs",
      expectArgs: ["antigravity", "pre-tool", "C:/Users/ana/g", DIGEST, "deny"],
      guarded: true,
    },
  ];

  for (const kase of cases) {
    test(`${kase.cli} on ${kase.platform}: the command hookCommandLine writes reads back to its words`, () => {
      const built = hookCommandLine({
        cli: kase.cli,
        surface: "hooks",
        platform: kase.platform,
        scriptPath: kase.script,
        args: kase.args,
      });
      assert.equal(built.ok, true, JSON.stringify(built));
      const parsed = parseRunnerCommand(built.ok ? built.command : "");
      assert.ok(parsed, "the parser reads the line");
      assert.equal(parsed.guarded, kase.guarded);
      assert.equal(parsed.script, kase.expectScript);
      assert.deepEqual(
        parsed.args.map((word) => word.text),
        kase.expectArgs,
      );
    });
  }

  test("a quoted word is marked quoted, and a bare word is not", () => {
    const parsed = parseRunnerCommand(`node "/a b/run.cjs" claude pre-tool "/x y" ${DIGEST} allow`);
    assert.deepEqual(
      parsed?.args.map((word) => word.quoted),
      [false, false, true, false, false],
    );
    assert.equal(parsed?.script, "/a b/run.cjs");
  });

  test("a line of another shape is not a runner command", () => {
    for (const line of [
      "",
      "python run.py",
      'node "/unterminated claude',
      'node "/a"b claude',
      '"node" /a.cjs claude',
      'node a"b',
    ]) {
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });
});
