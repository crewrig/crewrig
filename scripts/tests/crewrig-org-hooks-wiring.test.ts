// crewrig-org-hooks-wiring.test.ts — the native wiring of an organization hook for each CLI (spec 0324 R8 to R10) and the
// parser that inverts the runner command line of hookCommandLine for every quoting form (spec 0324 R9). The wiring is
// pure, so each case asserts on the entry or the gap line it returns.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { GUARDED_PREFIX, hookCommandLine, type Cli, type PathArg } from "../lib/hook-command.ts";
import { VERDICTS, type NeutralEvent } from "../lib/org-hooks/verdict.ts";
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
  timeout: 10,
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
      hooks: { PreToolUse: [{ hooks: [{ type: "command", command, timeout: 25 }] }] },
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
                timeout: 25000,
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
            timeoutSec: 25,
          },
        ],
      },
    });
    assert.deepEqual(wiringOf(FACTS, "copilot", RUNNER_POSIX, "linux", INSTALL_DIR), {
      kind: "gap",
      line: "crewrig build: organization hook guard (org tier): pre-tool for copilot is a gap, not wired: a preToolUse hook errored in the Copilot CLI session sandbox, and the measurement of spec 0324 R11 is not recorded yet (OQ3).",
    });
  });

  test("Antigravity CLI takes a named hook crewrig-org-<name>, its tool event grouped under a matcher; its sessionEnd is a gap", () => {
    assert.deepEqual(entryOf(wiringOf(FACTS, "antigravity", RUNNER_POSIX, "linux", INSTALL_DIR)), {
      "crewrig-org-guard": {
        PreToolUse: [
          {
            matcher: "*",
            hooks: [
              {
                type: "command",
                command: `node "${RUNNER_POSIX}" antigravity pre-tool "<install-dir>" ${DIGEST} allow`,
                timeout: 25,
              },
            ],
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
    const install = "/opt/crew rig/.crewrig/org-hooks/o-x/claude/guard";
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
      args: ["claude", "pre-tool", { path: "/opt/crew rig/.crewrig/x" }, DIGEST, "deny"],
      expectScript: RUNNER_POSIX,
      expectArgs: ["claude", "pre-tool", "/opt/crew rig/.crewrig/x", DIGEST, "deny"],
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
    const parsed = parseRunnerCommand(
      `node "/a b/org-hook-runner.cjs" claude pre-tool "/x y" ${DIGEST} allow`,
    );
    assert.deepEqual(
      parsed?.args.map((word) => word.quoted),
      [false, false, true, false, false],
    );
    assert.equal(parsed?.script, "/a b/org-hook-runner.cjs");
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

const REPO = path.resolve(import.meta.dirname, "..", "..");

/**
 * The framework file that ships each CLI's entry for an event, read by the shape test so that its expectation is the
 * vendor shape the framework already uses, not the wiring's own.
 */
const FRAMEWORK_FILES: readonly { cli: Cli; file: string; event: NeutralEvent }[] = [
  { cli: "claude", file: "claude-transcript-hooks.json", event: "pre-tool" },
  { cli: "gemini", file: "gemini-transcript-hooks.json", event: "pre-tool" },
  { cli: "copilot", file: "copilot-transcript-hooks.json", event: "session-end" },
  { cli: "antigravity", file: "antigravity-transcript-hooks.json", event: "pre-tool" },
];

/**
 * The optional keys the framework's own file writes on an entry and this entry omits, per CLI; the shape test sets them
 * aside and checks nothing else about them. An omitted matcher matches every tool: Gemini CLI's section says a group with
 * no tool filter omits its `matcher` (docs/extension-hook-events.md:83-85), the Copilot probe records the same for Copilot
 * CLI (docs/runbooks/extension-hook-probe.md:170, Copilot section), and the vendor pages say it for Claude Code
 * (https://code.claude.com/docs/en/hooks: `"*"`, `""` or an omitted matcher, "Match all, so the hook fires on every
 * occurrence of the event.") and for Gemini CLI (https://geminicli.com/docs/hooks/reference/: `matcher` and the handler's
 * `name` are both marked not required; `name` is "A friendly name for identifying the hook in logs and CLI commands.").
 */
const OMITTED_KEYS: Partial<
  Record<Cli, { group?: readonly string[]; handler?: readonly string[] }>
> = {
  claude: { group: ["matcher"] },
  gemini: { handler: ["name"] },
};

/** The timeout key each CLI reads (spec 0324 R8); the shape test sets it aside, and its value is checked on its own. */
const TIMEOUT_KEY: Readonly<Record<Cli, string>> = {
  claude: "timeout",
  gemini: "timeout",
  copilot: "timeoutSec",
  antigravity: "timeout",
};

type Json = Record<string, unknown>;

/** Whether a value is an array, which its elements are not checked for. */
function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** The array under `key` in the first place of `tree` that holds one, searched depth first. */
function arrayUnder(tree: unknown, key: string): unknown[] | undefined {
  if (typeof tree !== "object" || tree === null) return undefined;
  if (!Array.isArray(tree) && Object.hasOwn(tree, key)) {
    const found = (tree as Json)[key];
    if (isList(found)) return found;
  }
  for (const child of Object.values(tree)) {
    const found = arrayUnder(child, key);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The shape of an event's elements: grouped under a `hooks` array or flat, with the keys of a group and of a handler. */
function shapeOf(elements: readonly unknown[]): {
  grouped: boolean;
  groupKeys: string[];
  handler: Json;
  handlerKeys: string[];
} {
  const first = elements[0] as Json;
  const grouped = Array.isArray(first.hooks);
  const handler = (grouped ? (first.hooks as Json[])[0] : first) as Json;
  return {
    grouped,
    groupKeys: grouped ? Object.keys(first).sort() : [],
    handler,
    handlerKeys: Object.keys(handler).sort(),
  };
}

const without = (keys: readonly string[], drop: readonly string[] = []): string[] =>
  keys.filter((key) => !drop.includes(key));

describe("R9: each entry has the shape the framework's own hooks/ files take for the event", () => {
  for (const { cli, file, event } of FRAMEWORK_FILES) {
    test(`${cli}: the entry groups or flattens its handler as ${file} does, timeout aside`, () => {
      const native = VERDICTS[cli].events[event];
      assert.ok(native !== undefined, `${cli} has a native ${event}`);
      const framework = JSON.parse(
        fs.readFileSync(path.join(REPO, "hooks", file), "utf8"),
      ) as unknown;
      const shipped = arrayUnder(framework, native);
      assert.ok(shipped && shipped.length > 0, `${file} holds ${native}`);
      const entry = entryOf(wiringOf({ ...FACTS, event }, cli, RUNNER_POSIX, "linux", INSTALL_DIR));
      const wired = arrayUnder(entry, native);
      assert.ok(wired && wired.length > 0, `the entry holds ${native}`);
      const want = shapeOf(shipped);
      const got = shapeOf(wired);
      const omitted = OMITTED_KEYS[cli] ?? {};
      const plain = (keys: readonly string[]): string[] =>
        keys.filter((key) => key !== TIMEOUT_KEY[cli]);
      assert.equal(got.grouped, want.grouped);
      if (want.grouped) assert.deepEqual(got.groupKeys, without(want.groupKeys, omitted.group));
      assert.deepEqual(plain(got.handlerKeys), without(plain(want.handlerKeys), omitted.handler));
      assert.equal(got.handler.type, "command");
    });
  }
});

describe("R8: every entry carries its CLI's timeout, the hook's timeout plus a margin of 15 seconds", () => {
  const CASES: readonly { cli: Cli; event: NeutralEvent; field: string; value: number }[] = [
    { cli: "claude", event: "pre-tool", field: "timeout", value: 22 },
    { cli: "claude", event: "session-end", field: "timeout", value: 22 },
    { cli: "gemini", event: "pre-tool", field: "timeout", value: 22000 },
    { cli: "gemini", event: "session-end", field: "timeout", value: 22000 },
    { cli: "copilot", event: "session-end", field: "timeoutSec", value: 22 },
    { cli: "antigravity", event: "pre-tool", field: "timeout", value: 22 },
  ];
  for (const { cli, event, field, value } of CASES) {
    test(`${cli} ${event}: the handler's ${field} is ${value}, for a hook whose timeout is 7 seconds`, () => {
      const native = VERDICTS[cli].events[event];
      assert.ok(native !== undefined, `${cli} has a native ${event}`);
      const hook = { ...FACTS, event, timeout: 7 };
      const wired = arrayUnder(
        entryOf(wiringOf(hook, cli, RUNNER_POSIX, "linux", INSTALL_DIR)),
        native,
      );
      assert.ok(wired && wired.length > 0, `the entry holds ${native}`);
      const handler = shapeOf(wired).handler;
      assert.deepEqual(
        Object.keys(handler).filter((key) => key.startsWith("timeout")),
        [field],
      );
      assert.equal(handler[field], value);
    });
  }
});

describe("R9: the parser accepts exactly a line the builder writes, and returns undefined for any other", () => {
  const LINE = `node "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`;

  test("the line the builder writes is read back, with its five arguments", () => {
    const parsed = parseRunnerCommand(LINE);
    assert.ok(parsed, LINE);
    assert.deepEqual(
      parsed.args.map((word) => word.text),
      ["claude", "pre-tool", "/opt/crewrig/g", DIGEST, "allow"],
    );
  });

  test("a word after the fifth argument, or a second command, is not ours", () => {
    for (const line of [
      `${LINE} && echo pwned`,
      `${LINE};`,
      `${LINE} extra`,
      `echo pwned && ${LINE}`,
      `node "${RUNNER_POSIX}" claude; rm -rf x`,
    ]) {
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });

  test("spacing other than one space between two words is not ours", () => {
    for (const line of [
      ` ${LINE}`,
      `${LINE} `,
      `node  "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`,
      `node "${RUNNER_POSIX}"  claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`,
      `node "${RUNNER_POSIX}" claude pre-tool  "/opt/crewrig/g" ${DIGEST} allow`,
      `node\t"${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`,
      `node "${RUNNER_POSIX}"claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`,
    ]) {
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });

  test("the script is the runner, by its exact file name", () => {
    for (const script of [
      "/srv/run.cjs",
      "/srv/org-hook-runner.js",
      "/srv/evil-org-hook-runner.cjs",
      "/srv/Org-Hook-Runner.cjs",
      "/srv/org-hook-runner.cjs.bak",
      "/srv/org-hook-runner.cjs/x",
    ]) {
      const line = `node "${script}" claude pre-tool "/opt/crewrig/g" ${DIGEST} allow`;
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });

  test("the five arguments are a known CLI, a known event, a directory, a lower-case 64-digit digest, and allow or deny", () => {
    const runner = (cli: string, event: string, dir: string, digest: string, onError: string) =>
      `node "${RUNNER_POSIX}" ${cli} ${event} "${dir}" ${digest} ${onError}`;
    for (const line of [
      runner("nope", "pre-tool", "/opt/crewrig/g", DIGEST, "allow"),
      runner("claude", "stop", "/opt/crewrig/g", DIGEST, "allow"),
      runner("claude", "pre-tool", "/opt/crewrig/g", "A".repeat(64), "allow"),
      runner("claude", "pre-tool", "/opt/crewrig/g", "a".repeat(63), "allow"),
      runner("claude", "pre-tool", "/opt/crewrig/g", DIGEST, "maybe"),
      runner("claude", "pre-tool", "", DIGEST, "allow"),
      `node "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/g" ${DIGEST}`,
      `node "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/g" ${DIGEST} allow extra`,
      `node "${RUNNER_POSIX}" copilot pre-tool "/opt/crewrig/g" ${DIGEST} allow`,
    ]) {
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });

  test("a quote, a backslash or a dollar in a word is not ours, and the guard prefix is read only where the builder writes it", () => {
    for (const line of [
      `node "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig/"g" ${DIGEST} allow`,
      `node "${RUNNER_POSIX}" claude pre-tool "/opt/crewrig\\g" ${DIGEST} allow`,
      `node "${RUNNER_POSIX}" claude pre-tool "/home/$HOME/g" ${DIGEST} allow`,
      `${GUARDED_PREFIX}${LINE}`,
    ]) {
      assert.equal(parseRunnerCommand(line), undefined, line);
    }
  });

  test("a line that parses rebuilds to the same bytes on the platform it was written for", () => {
    const cases: readonly {
      readonly cli: Cli;
      readonly event: "pre-tool" | "session-end";
      readonly platform: NodeJS.Platform;
      readonly runner: string;
      readonly dir: string;
    }[] = [
      {
        cli: "claude",
        event: "pre-tool",
        platform: "linux",
        runner: RUNNER_POSIX,
        dir: "/opt/crew rig/.crewrig/g",
      },
      {
        cli: "gemini",
        event: "session-end",
        platform: "win32",
        runner: "C:/crewrig/hooks/org-hook-runner.cjs",
        dir: "C:/Users/ana/org hooks/g",
      },
      {
        cli: "copilot",
        event: "session-end",
        platform: "win32",
        runner: "C:/crewrig/hooks/org-hook-runner.cjs",
        dir: "C:/Users/ana/g",
      },
      {
        cli: "antigravity",
        event: "pre-tool",
        platform: "win32",
        runner: "C:/crewrig/hooks/org-hook-runner.cjs",
        dir: "C:/Users/ana/g",
      },
      {
        cli: "claude",
        event: "pre-tool",
        platform: "linux",
        runner: RUNNER_POSIX,
        dir: INSTALL_DIR,
      },
    ];
    for (const kase of cases) {
      const facts = { ...FACTS, event: kase.event };
      const command = commandOf(wiringOf(facts, kase.cli, kase.runner, kase.platform, kase.dir));
      const parsed = parseRunnerCommand(command);
      assert.ok(parsed, command);
      const rebuilt = commandOf(
        wiringOf(facts, kase.cli, parsed.script, kase.platform, parsed.args[2]?.text ?? ""),
      );
      assert.equal(rebuilt, command);
    }
  });
});
