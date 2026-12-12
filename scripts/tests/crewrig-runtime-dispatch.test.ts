// crewrig-runtime-dispatch.test.ts — the dispatch and the refusals of the family commands (spec 0319 R1 to R4; R14,
// first row). Run THROUGH THE LAUNCHER, from an organization clone, on the archive of manifest.txt cached under a
// temporary HOME. Every refusal exits 2 with the accepted list and writes nothing: the digests of the home, of the
// version root and of the organization working tree are the same before and after. The codes that a child ends with
// (10 to 14, which belong to the launcher) are reported as 1 by child.ts, exercised with a real child process.

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  assertLauncherRunIsSafe,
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
const SERVED = ["init", "build", "setup", "update", "catalog", "mempalace"];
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
