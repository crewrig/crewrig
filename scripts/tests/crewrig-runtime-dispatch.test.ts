// crewrig-runtime-dispatch.test.ts — the dispatch and the refusals of the family commands (spec 0319 R1 to R4; R14,
// first row). Run THROUGH THE LAUNCHER, from an organization clone, on the archive of manifest.txt cached under a
// temporary HOME. Every refusal exits 2 with the accepted list and writes nothing: the digests of the home, of the
// version root and of the organization working tree are the same before and after. The codes that a child ends with
// (10 to 14, which belong to the launcher) are reported as 1 by child.ts, exercised with a real child process.

import assert from "node:assert/strict";
import path from "node:path";
import { before, describe, test } from "node:test";
import { FAMILIES } from "../lib/crewrig-cli/runtime/families.ts";
import { parseFamilyArguments } from "../lib/crewrig-cli/runtime/args.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  LAUNCHER_READ_ONLY_ALLOWLIST,
  RAW_TERMINAL,
  RLO,
  assertLauncherRunIsSafe,
  fixtureInterpreter,
  fixtureShell,
  childFixture,
  digestsOf,
  newRuntimeWorld,
  requireIsolation,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const SUBCOMMANDS = [
  "doctor",
  "status",
  "switch-http",
  "rotate-token",
  "repair",
  "stop",
  "uninstall-daemon",
];
const BARE = ["doctor", "status", "switch-http", "rotate-token", "stop", "uninstall-daemon"];
/** The commands the entry serves, in the order its usage message lists them (spec 0315 R1 as delta-11 amends it, spec 0319 R51). */
const SERVED = ["init", "build", "setup", "update", "catalog", "mempalace", "history", "machine"];
const COMMANDS = SERVED.join(", ");

let world: RuntimeWorld;

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

before(async () => {
  world = await newRuntimeWorld(rigs, servers);
  await world.cache();
});

/** Run a refusal and check what R2 and R4 say of every one: exit 2, the accepted list, no output, nothing written. */
async function refused(args: readonly string[], accepted: RegExp): Promise<string> {
  const before = digestsOf(world);

  const run = await world.run(args);

  assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
  assert.equal(run.stdout, "", `${args.join(" ")}: standard output`);
  assert.match(run.stderr, accepted, args.join(" "));
  assert.deepEqual(digestsOf(world), before, `${args.join(" ")} wrote something`);
  assert.deepEqual(world.stubs.calls(), [], `${args.join(" ")} started a program`);
  return run.stderr;
}

describe("R1, R2: the family refuses what its table does not hold, and writes nothing", () => {
  test("no subcommand: exit 2, every served subcommand listed", async () => {
    const message = await refused(["mempalace"], /subcommand is required/);

    for (const name of SUBCOMMANDS)
      assert.ok(message.includes(name), `${name} missing from: ${message}`);
  });

  test("an unknown subcommand: exit 2, the accepted list", async () => {
    const message = await refused(["mempalace", "nope"], /unknown subcommand/);

    for (const name of SUBCOMMANDS) assert.ok(message.includes(name), name);
  });

  test("a task spelling of a subcommand (`task mempalace:status`, `status-mcp-server`) is no subcommand", async () => {
    await refused(["mempalace", "mempalace:status"], /unknown subcommand/);
    await refused(["mempalace", "status-mcp-server"], /unknown subcommand/);
  });

  test("--org-dir is refused for every subcommand, in both spellings", async () => {
    for (const name of SUBCOMMANDS) {
      await refused(["mempalace", name, "--org-dir", "."], /--org-dir is not accepted/);
    }
    await refused(["mempalace", "status", "--org-dir=."], /--org-dir is not accepted/);
    await refused(["mempalace", "--org-dir", ".", "status"], /--org-dir is not accepted/);
  });

  test("an argument or an option on a subcommand that takes none is refused with the accepted list", async () => {
    for (const name of BARE) {
      await refused(["mempalace", name, "extra"], /argument not accepted\. Accepted: none/);
      await refused(["mempalace", name, "--verbose"], /option not accepted\. Accepted: none/);
    }
  });

  test("`--rotate` and `-r` are refused on switch-http, so one spelling of rotation exists", async () => {
    await refused(["mempalace", "switch-http", "--rotate"], /option not accepted/);
    await refused(["mempalace", "switch-http", "-r"], /option not accepted/);
  });

  test("repair: both --restore-backup and --reset-none, a repeat and a stranger are refused", async () => {
    await refused(
      ["mempalace", "repair", "--restore-backup", "--reset-none"],
      /at most 1 of the options/,
    );
    await refused(
      ["mempalace", "repair", "--reset-none", "--restore-backup"],
      /at most 1 of the options/,
    );
    await refused(["mempalace", "repair", "--restore-backup", "--restore-backup"], /given twice/);
    const message = await refused(["mempalace", "repair", "--bogus"], /option not accepted/);

    assert.match(message, /--restore-backup/);
    assert.match(message, /--reset-none/);
  });
});

describe("R1: an unknown command, and no command, are refused by the entry with its own message", () => {
  /** The commands that a message lists in its `(commands: …)`, as the entry printed them. */
  const listedBy = (message: string): string[] =>
    (/\(commands: ([^)]*)\)/.exec(message)?.[1] ?? "").split(", ");

  test("an unknown family: exit 2, every command that the entry serves is listed, no launcher code", async () => {
    const message = await refused(["extension", "install"], /unknown command "extension"/);

    assert.deepEqual(listedBy(message), SERVED);
    assert.ok(message.includes(`(commands: ${COMMANDS})`), message);
  });

  test("no command at all (the bare launcher, no argument): exit 2 with the usage line, which lists the same commands", async () => {
    const message = await refused([], /usage: node crewrig <command>/);

    assert.deepEqual(listedBy(message), SERVED);
  });
});

describe("R4: success is 0, and a code that the child ends with is the launcher's only as 0, 1 or 2", () => {
  test("a subcommand with nothing to repair exits 0 through the launcher", async () => {
    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "repair"], { allowRealServiceManagerReadOnly: true });

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /No residue found/);
  });

  test("a child that ends with 10, 11, 12, 13 or 14 is reported as 1 and the message names the step", async () => {
    const fixture = await childFixture(world.rig);

    for (const code of [10, 11, 12, 13, 14]) {
      const out: string[] = [];
      const err: string[] = [];
      const result = await fixture.runChild([{ exit: code }], {
        out: (t) => out.push(t),
        err: (t) => err.push(t),
      });

      assert.equal(result, 1, `code ${code}`);
      assert.match(
        err.join(""),
        new RegExp(`crewrig mempalace doctor: the step ended with code ${code}; reported as 1`),
      );
    }
  });

  test("any other code the child ends with is reported as 1 too; 0, 1 and 2 stay what they are", async () => {
    const fixture = await childFixture(world.rig);
    const sinks = { out: () => undefined, err: () => undefined };

    for (const [code, expected] of [
      [0, 0],
      [1, 1],
      [2, 2],
      [3, 1],
      [9, 1],
      [15, 1],
      [127, 1],
      [255, 1],
    ] as const) {
      assert.equal(await fixture.runChild([{ exit: code }], sinks), expected, `code ${code}`);
    }
  });

  test(
    "a child killed by a signal is reported as 1",
    { skip: process.platform === "win32" && "a signal is not an exit status on Windows" },
    async () => {
      const fixture = await childFixture(world.rig);
      const err: string[] = [];

      const result = await fixture.runChild([{ kill: "SIGKILL" }], {
        out: () => undefined,
        err: (t) => err.push(t),
      });

      assert.equal(result, 1);
      assert.match(err.join(""), /ended with signal SIGKILL; reported as 1/);
    },
  );
});

describe("the launcher runner of the rig never reaches the real daemon (an isolated HOME does not isolate launchctl)", () => {
  const MUTATING = ["stop", "uninstall-daemon", "switch-http", "rotate-token"];

  test("stop, uninstall-daemon, switch-http and rotate-token throw before any process is started", () => {
    const launches = world.launches;
    const home = digestsOf(world);

    for (const sub of MUTATING) {
      assert.throws(() => world.run(["mempalace", sub]), /REFUSING TO RUN/, sub);
      assert.throws(
        () => world.run(["mempalace", sub], { allowRealServiceManagerReadOnly: true }),
        /act on the real service manager/,
        `${sub} with the read-only option`,
      );
    }

    assert.equal(world.launches, launches, "a launcher process was started");
    assert.deepEqual(world.stubs.calls(), []);
    assert.deepEqual(digestsOf(world), home);
  });

  test("repair with a flag throws before any process is started, with or without the read-only option", () => {
    const launches = world.launches;

    for (const flag of ["--restore-backup", "--reset-none"]) {
      assert.throws(() => world.run(["mempalace", "repair", flag]), /REFUSING TO RUN/, flag);
      assert.throws(
        () => world.run(["mempalace", "repair", flag], { allowRealServiceManagerReadOnly: true }),
        /REFUSING TO RUN/,
        flag,
      );
    }

    assert.equal(world.launches, launches);
  });

  test("doctor, status and repair with no flag throw unless the read-only option is passed", () => {
    const launches = world.launches;

    for (const sub of ["doctor", "status", "repair"]) {
      assert.throws(() => world.run(["mempalace", sub]), /allowRealServiceManagerReadOnly/, sub);
      assert.doesNotThrow(() => assertLauncherRunIsSafe(["mempalace", sub], true), sub);
    }

    assert.equal(world.launches, launches, "a launcher process was started");
  });

  test("a refusal case is allowed: the real argument checker says no, so exit 2 comes before any module", async () => {
    const launches = world.launches;

    const run = await world.run(["mempalace", "stop", "--org-dir", "."]);
    const other = await world.run(["mempalace", "switch-http", "--rotate"]);

    assert.equal(run.code, 2, run.out);
    assert.equal(other.code, 2, other.out);
    assert.equal(world.launches, launches + 2, "a refusal is run through the launcher");
  });

  test("a command that is not the mempalace family is not the family's concern", () => {
    for (const args of [
      ["init"],
      ["build"],
      ["setup", "--cli", "claude"],
      ["update"],
      ["nope"],
      [],
    ]) {
      assert.doesNotThrow(() => assertLauncherRunIsSafe(args, false), args.join(" "));
    }
  });
});

describe("the launcher runner is an ALLOWLIST: no subcommand of the table passes unless it is listed or the checker refuses it", () => {
  /** What the runner must let through with the read-only option: written here, not derived from the runner. */
  const EXPECTED_ALLOWLIST = ["mempalace doctor", "mempalace repair", "mempalace status"];

  /** Every way to call a subcommand: bare, with each option alone (with a value when it takes one), with all of them, and a stray argument. */
  function variants(
    family: (typeof FAMILIES)[number],
    sub: (typeof family.subcommands)[number],
  ): string[][] {
    // A later PR adds a positional argument to a subcommand (`history import <cli>`); the walk gives it a value then.
    const positional = (sub as { positional?: { values: readonly string[] } }).positional;
    const base = [
      family.name,
      sub.name,
      ...(positional === undefined ? [] : [positional.values[0] ?? "x"]),
    ];
    const withValue = (o: (typeof sub.options)[number]): string[] =>
      o.takesValue ? [o.name, "1"] : [o.name];
    return [
      base,
      ...sub.options.map((o) => [...base, ...withValue(o)]),
      [...base, ...sub.options.flatMap(withValue)],
      [...base, "extra"],
      [...base, "--bogus"],
    ];
  }

  test("every family and subcommand, with and without options: it throws unless allowlisted or refused by the checker", () => {
    const passes = new Set<string>();

    for (const family of FAMILIES) {
      for (const sub of family.subcommands) {
        for (const args of variants(family, sub)) {
          const parsed = parseFamilyArguments(family.name, args.slice(1));
          for (const allow of [false, true]) {
            let threw = false;
            try {
              assertLauncherRunIsSafe(args, allow);
            } catch {
              threw = true;
            }
            const listed =
              parsed.ok &&
              parsed.args.length === 0 &&
              EXPECTED_ALLOWLIST.includes(`${family.name} ${sub.name}`);
            const expectThrow = parsed.ok && !(listed && allow);
            assert.equal(threw, expectThrow, `${args.join(" ")} (allow ${allow})`);
            if (!threw && parsed.ok) passes.add(`${family.name} ${sub.name}`);
          }
        }
      }
    }

    assert.deepEqual(
      [...passes].sort(),
      EXPECTED_ALLOWLIST,
      "a subcommand passes that is not on the expected list",
    );
  });

  test("with a fixture interpreter and a fixture shell named, exactly two more runs pass: `history prune` without --apply and `machine doctor-shell`", () => {
    const interpreter = fixtureInterpreter(world.rig).file;
    const shell = fixtureShell(world.rig, []);
    const env = { MEMPALACE_PYTHON: interpreter, SHELL: shell };
    const passes = new Set<string>();

    for (const family of FAMILIES) {
      for (const sub of family.subcommands) {
        for (const args of variants(family, sub)) {
          const parsed = parseFamilyArguments(family.name, args.slice(1));
          for (const allow of [false, true]) {
            let threw = false;
            try {
              assertLauncherRunIsSafe(args, allow, env);
            } catch {
              threw = true;
            }
            const key = `${family.name} ${sub.name}`;
            const listed =
              parsed.ok && parsed.args.length === 0 && EXPECTED_ALLOWLIST.includes(key) && allow;
            const pruneDryRun = parsed.ok && key === "history prune" && !args.includes("--apply");
            const doctorShell = parsed.ok && key === "machine doctor-shell";
            const expectThrow = parsed.ok && !(listed || pruneDryRun || doctorShell);
            assert.equal(threw, expectThrow, `${args.join(" ")} (allow ${allow})`);
            if (!threw && parsed.ok) passes.add(key);
          }
        }
      }
    }

    assert.deepEqual(
      [...passes].sort(),
      [...EXPECTED_ALLOWLIST, "history prune", "machine doctor-shell"].sort(),
    );
  });

  test("the runner's own allowlist is exactly the three read-only mempalace subcommands", () => {
    assert.deepEqual([...LAUNCHER_READ_ONLY_ALLOWLIST].sort(), EXPECTED_ALLOWLIST);
  });

  test("a subcommand that a later change adds to a family is refused until it is allowlisted", () => {
    const added = {
      name: "future-subcommand",
      maxOptions: 0,
      options: [],
      stdin: false,
      stdoutJson: false,
    };
    const mempalace = FAMILIES.find((family) => family.name === "mempalace");
    assert.ok(mempalace !== undefined);
    const table = mempalace.subcommands as unknown as unknown[];
    table.push(added);
    try {
      assert.throws(
        () => assertLauncherRunIsSafe(["mempalace", "future-subcommand"], true),
        /not an allowlisted read-only run/,
      );
    } finally {
      table.pop();
    }
    assert.doesNotThrow(() => assertLauncherRunIsSafe(["mempalace", "status"], true));
  });

  test("a read-only allowlisted subcommand with an argument is refused by the checker, so it never reaches the runner's throw", () => {
    assert.doesNotThrow(() => assertLauncherRunIsSafe(["mempalace", "status", "extra"], false));
    assert.throws(
      () => assertLauncherRunIsSafe(["mempalace", "repair", "--reset-none"], true),
      /not an allowlisted/,
    );
  });
});

describe("R1, R2: the history and machine families refuse what their tables do not hold, and write nothing", () => {
  const CLIS = "<cli> \\(claude, gemini, copilot, antigravity\\)";

  test("no subcommand, an unknown subcommand and --org-dir name the accepted subcommands", async () => {
    await refused(
      ["history"],
      /crewrig history: a subcommand is required\. Accepted: import, prune\./,
    );
    await refused(["history", "nope"], /unknown subcommand\. Accepted: import, prune\./);
    await refused(["history", "prune", "--org-dir", "."], /--org-dir is not accepted/);
    await refused(
      ["machine"],
      /crewrig machine: a subcommand is required\. Accepted: playwright-mcp, doctor-shell\./,
    );
    await refused(
      ["machine", "nope"],
      /unknown subcommand\. Accepted: playwright-mcp, doctor-shell\./,
    );
    await refused(["machine", "doctor-shell", "--org-dir=."], /--org-dir is not accepted/);
  });

  test("history import: a missing, an unknown and a differently spelt <cli> are refused with the four accepted", async () => {
    await refused(["history", "import"], new RegExp(`<cli> is required\\. Accepted: ${CLIS}`));
    await refused(
      ["history", "import", "--days"],
      new RegExp(`<cli> is required\\. Accepted: ${CLIS}`),
    );
    for (const cli of ["codex", "Claude", "CLAUDE", "claude-code", "all", ".", "../claude"]) {
      await refused(
        ["history", "import", cli],
        new RegExp(`<cli> not accepted\\. Accepted: ${CLIS}`),
      );
    }
  });

  test("history import takes no option and no other argument: a path, a flag and a second <cli> are refused", async () => {
    await refused(
      ["history", "import", "claude", "--yes"],
      new RegExp(`option not accepted\\. Accepted: ${CLIS}`),
    );
    await refused(["history", "import", "claude", "--source", "/etc"], /option not accepted/);
    await refused(["history", "import", "claude", "/etc/passwd"], /argument not accepted/);
    await refused(["history", "import", "claude", "gemini"], /argument not accepted/);
    await refused(["history", "import", "gemini", "--apply"], /option not accepted/);
  });

  test("history prune: an unknown option, a stray argument and -h are refused with the accepted options", async () => {
    await refused(
      ["history", "prune", "--bogus"],
      /option not accepted\. Accepted: --days, --apply, --project, --help/,
    );
    await refused(["history", "prune", "extra"], /argument not accepted/);
    await refused(["history", "prune", "-h"], /option not accepted/);
    await refused(["history", "prune", "--apply=1"], /option not accepted/);
    await refused(["history", "prune", "--days=5"], /option not accepted/);
  });

  test("history prune: an option without a value, or whose value is another option, is refused", async () => {
    await refused(["history", "prune", "--days"], /--days needs a value/);
    await refused(["history", "prune", "--project"], /--project needs a value/);
    await refused(["history", "prune", "--days", "--apply"], /--days needs a value/);
    await refused(["history", "prune", "--project", "--apply"], /--project needs a value/);
    await refused(["history", "prune", "--apply", "--project"], /--project needs a value/);
  });

  test("history prune: a repeated option is refused, whatever its value", async () => {
    await refused(["history", "prune", "--days", "1", "--days", "2"], /--days is given twice/);
    await refused(["history", "prune", "--apply", "--apply"], /--apply is given twice/);
    await refused(
      ["history", "prune", "--project", "a", "--project", "b"],
      /--project is given twice/,
    );
    await refused(["history", "prune", "--help", "--help"], /--help is given twice/);
  });

  test("history prune: --days must be a positive integer (0, -1, 1.5, abc, empty, a sign, a huge number)", async () => {
    for (const days of [
      "0",
      "-1",
      "1.5",
      "abc",
      "",
      "+5",
      "1e3",
      " 5",
      "5 ",
      "0x10",
      "99999999999999999999",
    ]) {
      await refused(["history", "prune", "--days", days], /--days must be a positive integer\./);
    }
  });

  test("history prune: --project is a name, not a path: empty, `..`, a separator and a control character are refused", async () => {
    await refused(
      ["history", "prune", "--project", ""],
      /--project needs a name, and the name is empty/,
    );
    for (const name of [
      "..",
      "../x",
      "a/b",
      "a\\b",
      "/abs",
      "x..y",

      "a\u001bb",
      "a\u007fb",
      "a\u009bb",
      "a\u2028b",
      "a\u2029b",
      "a\u200eb",
      "a\u200fb",
      "a\u061cb",
    ]) {
      await refused(["history", "prune", "--project", name], /--project .* is not a project name/);
    }
  });

  test("a refused --project value is printed escaped, never raw, even with U+202E in it", async () => {
    for (const name of [
      `evil${RLO}name/x`,
      `a\u001b[31m/b`,
      `x\u009b..`,
      `a\u2028b/c`,
      `a\u2029b/c`,
      `a\u200eb/c`,
      `a\u200fb/c`,
      `a\u061cb/c`,
    ]) {
      const message = await refused(
        ["history", "prune", "--project", name],
        /is not a project name/,
      );

      assert.doesNotMatch(message, RAW_TERMINAL);
    }
    const message = await refused(
      ["history", "prune", "--project", `evil${RLO}name/x`],
      /not a project name/,
    );
    assert.match(message, /evil\\u202ename\/x/);
    const separator = await refused(
      ["history", "prune", "--project", "a\u2028b/c"],
      /not a project name/,
    );
    assert.match(separator, /a\\u2028b\/c/);
  });

  // R8: a character of U+0000 to U+001F other than the TERMINATING line feed is written as \x0a. The refusal message echoes
  // the value, and escapeText keeps every line feed, so a name with one splits the message and lets the value forge a line.
  test("a refused --project value with a line feed in it is printed on one line (no forged second line)", async () => {
    const message = await refused(
      ["history", "prune", "--project", "a\nError: forged line"],
      /is not a project name/,
    );

    assert.equal(message.trimEnd().split("\n").length, 1, message);
    assert.match(message, /a\\x0aError: forged line/);
  });

  test("machine playwright-mcp takes no argument and no option", async () => {
    await refused(["machine", "playwright-mcp", "extra"], /argument not accepted\. Accepted: none/);
    await refused(["machine", "playwright-mcp", "--force"], /option not accepted\. Accepted: none/);
    await refused(["machine", "playwright-mcp", "--org-dir", "."], /--org-dir is not accepted/);
  });

  test("machine doctor-shell takes --strict only: a second --strict, --help, -h and an argument are refused", async () => {
    await refused(["machine", "doctor-shell", "--strict", "--strict"], /--strict is given twice/);
    await refused(
      ["machine", "doctor-shell", "--help"],
      /option not accepted\. Accepted: --strict/,
    );
    await refused(["machine", "doctor-shell", "-h"], /option not accepted/);
    await refused(["machine", "doctor-shell", "extra"], /argument not accepted/);
    await refused(["machine", "doctor-shell", "--strict", "extra"], /argument not accepted/);
  });

  test("the entry's own message lists history and machine among the commands, and the families are no unknown command", async () => {
    const message = await refused(["extension", "install"], /unknown command "extension"/);

    assert.ok(message.includes("history, machine"), message);
    assert.ok(message.includes(`(commands: ${COMMANDS})`), message);
  });
});

describe("the launcher runner refuses what reads real transcripts, deletes drawers, writes configurations or runs a shell", () => {
  test("history import <cli>, history prune --apply and machine playwright-mcp throw before any process is started", () => {
    const launches = world.launches;
    const home = digestsOf(world);

    for (const cli of ["claude", "gemini", "copilot", "antigravity"]) {
      assert.throws(
        () => world.run(["history", "import", cli]),
        /not an allowlisted read-only run/,
        cli,
      );
    }
    assert.throws(
      () => world.run(["history", "prune", "--apply"]),
      /not an allowlisted read-only run/,
    );
    assert.throws(
      () => world.run(["history", "prune", "--days", "1", "--apply", "--project", "x"]),
      /not an allowlisted read-only run/,
    );
    assert.throws(
      () => world.run(["machine", "playwright-mcp"]),
      /not an allowlisted read-only run/,
    );

    assert.equal(world.launches, launches, "a launcher process was started");
    assert.deepEqual(world.stubs.calls(), []);
    assert.deepEqual(digestsOf(world), home);
  });

  test("history prune without --apply throws unless MEMPALACE_PYTHON names a fixture file under the temporary root", () => {
    const fx = fixtureInterpreter(world.rig);
    const launches = world.launches;

    assert.throws(() => world.run(["history", "prune"]), /MEMPALACE_PYTHON is not set/);
    assert.throws(
      () =>
        world.run(["history", "prune"], {
          env: { MEMPALACE_PYTHON: path.join(world.rig.root, "missing") },
        }),
      /is not an existing file/,
    );
    assert.throws(
      () => world.run(["history", "prune"], { env: { MEMPALACE_PYTHON: "python3" } }),
      /is not an absolute path|not under the temporary root/,
    );
    assert.throws(
      () =>
        world.run(["history", "prune", "--days", "5"], {
          env: { MEMPALACE_PYTHON: "/usr/bin/python3" },
        }),
      /not under the temporary root|not isolated from the real account/,
    );
    assert.equal(world.launches, launches);
    assert.doesNotThrow(() =>
      assertLauncherRunIsSafe(["history", "prune"], false, { MEMPALACE_PYTHON: fx.file }),
    );
  });

  test("machine doctor-shell throws unless SHELL names a fixture file under the temporary root", () => {
    const shell = fixtureShell(world.rig, []);
    const launches = world.launches;

    assert.throws(() => world.run(["machine", "doctor-shell"]), /SHELL is not set/);
    assert.throws(
      () => world.run(["machine", "doctor-shell", "--strict"], { env: { SHELL: "/bin/zsh" } }),
      /not under the temporary root|not isolated/,
    );
    assert.equal(world.launches, launches);
    assert.doesNotThrow(() =>
      assertLauncherRunIsSafe(["machine", "doctor-shell", "--strict"], false, { SHELL: shell }),
    );
  });

  test("an argument refusal of the new families is allowed through the launcher: exit 2 comes before any module", async () => {
    const launches = world.launches;

    const run = await world.run(["history", "import", "codex"]);
    const other = await world.run(["history", "prune", "--days", "0", "--apply"]);
    const third = await world.run(["machine", "playwright-mcp", "extra"]);

    assert.deepEqual([run.code, other.code, third.code], [2, 2, 2]);
    assert.equal(world.launches, launches + 3);
  });
});
