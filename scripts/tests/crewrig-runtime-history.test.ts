// crewrig-runtime-history.test.ts — the `history` family from the extracted archive (spec 0319 R2, R4, R6 to R9; the
// scenarios "history import finds nothing" and "history prune is a dry run until told otherwise").
//
// SAFETY (owner-approved, ticket #2236). `history import` reads the account's REAL transcripts and `history prune --apply`
// deletes drawers; the sources come from the HOME and from variables, and the interpreter from the PATH. So:
//   - `import` and `prune --apply` run only at MODULE level: `runFamilyAtModuleLevel` runs the version root's own
//     `runFamily` (the dispatch the entry calls, its worker, writer and modules) in a child Node.js process, in a temporary
//     HOME, after the strip the entry applies, with fixture transcripts and a fixture interpreter first on the PATH;
//   - through the launcher only an argument refusal and `prune` without `--apply` run, and the latter only with
//     MEMPALACE_PYTHON naming a fixture file (assertLauncherRunIsSafe in runtime-rig.ts).
// The fixture interpreter answers the importability probe, `-m mempalace mine` and the prune helper, records every call
// (names of files, never their content) and never reads standard input. Every child's environment passes the guard of the
// real account before it is spawned.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  NO_POSIX_FIXTURES,
  RAW_TERMINAL,
  RLO,
  SOURCE_VARIABLE,
  TRANSCRIPT_SENTINEL,
  digestsOf,
  fixtureInterpreter,
  newRuntimeWorld,
  requireIsolation,
  runFamilyAtModuleLevel,
  transcriptSource,
  writeTranscripts,
  type RuntimeWorld,
  type SourceCli,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

before(() => requireIsolation(rigs));

const CLIS: readonly SourceCli[] = ["claude", "gemini", "copilot", "antigravity"];
const LABEL: Record<SourceCli, string> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  copilot: "GitHub Copilot CLI",
  antigravity: "Antigravity CLI",
};
/** What a terminal acts on: no output line of a family command may hold one (the line feed ends a line). */
const RAW = RAW_TERMINAL;
const TASK_FORM =
  /\btask\s+(import-|prune-|[a-z][\w-]*:)|scripts\/prune-transcripts|scripts\/import-/;
const lines = (text: string): string[] => text.split(/\r?\n/);

/** A world, a fixture interpreter, and the PATH and environment that make a module-level run find it. */
async function setup(): Promise<{
  world: RuntimeWorld;
  fx: ReturnType<typeof fixtureInterpreter>;
  env: Record<string, string>;
}> {
  const world = await newRuntimeWorld(rigs, servers);
  const fx = fixtureInterpreter(world.rig);
  return { world, fx, env: { PATH: fx.pathWith(world) } };
}

const mines = (fx: ReturnType<typeof fixtureInterpreter>): ReturnType<typeof fx.records> =>
  fx.records().filter((record) => record.kind === "mine");

describe(
  "scenario: history import finds nothing (spec 0319 R9)",
  { skip: NO_POSIX_FIXTURES },
  () => {
    for (const cli of CLIS) {
      test(`${cli}: an existing source with no transcript exits 0 with one line, mines nothing and writes nothing in the home`, async () => {
        const { world, fx, env } = await setup();
        const source = transcriptSource(world.home, cli);
        if (cli === "antigravity") {
          fs.mkdirSync(path.dirname(source), { recursive: true });
          fs.writeFileSync(source, "");
        } else {
          fs.mkdirSync(source, { recursive: true });
        }
        await world.cache();
        const before = digestsOf(world);

        const run = await runFamilyAtModuleLevel(world, "history", ["import", cli], { env });

        assert.equal(run.code, 0, run.out);
        assert.deepEqual(mines(fx), []);
        assert.deepEqual(
          digestsOf(world),
          before,
          "the import wrote into the home, the version root or the organization",
        );
        if (cli !== "antigravity") {
          const naming = lines(run.stdout).filter((line) => /nothing to import/.test(line));
          assert.equal(naming.length, 1, run.stdout);
          assert.ok(naming[0]?.includes(source), naming[0]);
        }
        assert.doesNotMatch(run.out, TASK_FORM);
      });

      test(`${cli}: a home with no such source exits 1 and names the missing location (as the task form does)`, async () => {
        const { world, fx, env } = await setup();
        await world.cache();
        const before = digestsOf(world);

        const run = await runFamilyAtModuleLevel(world, "history", ["import", cli], { env });

        // The task form exits 1 here (`Error: ... not found`). The scenario of spec 0319 says 0 for "no transcript"; the
        // implementation keeps the task form's code, so this pins it and the report names the tension.
        assert.equal(run.code, 1, run.out);
        assert.match(run.out, /not found: /);
        assert.ok(run.out.includes(transcriptSource(world.home, cli)), run.out);
        assert.deepEqual(mines(fx), []);
        assert.deepEqual(digestsOf(world), before);
        assert.doesNotMatch(run.out, TASK_FORM);
      });
    }

    test("antigravity writes its Error lines to standard error and the three others to standard output", async () => {
      const { world, env } = await setup();

      const other = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], { env });
      const agy = await runFamilyAtModuleLevel(world, "history", ["import", "antigravity"], {
        env,
      });

      assert.match(other.stdout, /Error: Claude projects directory not found/);
      assert.match(agy.stderr, /Error: Antigravity CLI history file not found/);
    });

    test("no interpreter that imports mempalace: exit 1 and no mine call", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      writeTranscripts(world.home, "claude");

      // The rig's own python3 stub is first on the PATH and answers every probe with exit 1.
      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        stdin: "yes\nyes\n",
      });

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /'mempalace' is not importable from any candidate Python/);
      assert.deepEqual(
        world.stubs.calls().filter((call) => JSON.stringify(call.argv).includes("mine")),
        [],
      );
    });
  },
);

describe(
  "history import with consent: one `mine` per answer, for each of the four assistants",
  { skip: NO_POSIX_FIXTURES },
  () => {
    for (const cli of CLIS) {
      test(`${cli}: the answers no then yes run the real import once, on the fixture source, and nothing else`, async () => {
        const { world, fx, env } = await setup();
        const source = writeTranscripts(world.home, cli);

        const run = await runFamilyAtModuleLevel(world, "history", ["import", cli], {
          env,
          stdin: "no\nyes\n",
        });

        assert.equal(run.code, 0, run.out);
        assert.match(run.stdout, /Import complete/);
        const calls = mines(fx);
        assert.equal(calls.length, 1, JSON.stringify(calls));
        const mine = calls[0];
        assert.equal(mine?.dryRun, false);
        const base = path.basename(source);
        if (cli === "antigravity") {
          // `mempalace mine` reads a directory: the history file is staged into a temporary one.
          assert.notEqual(mine?.source, source);
          assert.deepEqual(mine?.files, [base]);
        } else {
          assert.equal(mine?.source, source);
          assert.ok((mine?.files?.length ?? 0) > 0);
        }
        assert.deepEqual(mine?.argv.slice(0, 3), ["-m", "mempalace", "mine"]);
        assert.deepEqual(mine?.argv.slice(4, 6), ["--mode", "convos"]);
        assert.equal(mine?.argv[mine.argv.indexOf("--wing") + 1], "transcripts");
        assert.equal(
          mine?.cwd,
          fs.realpathSync(world.versionRoot),
          "the child runs from the version root",
        );
        assert.match(run.stdout, new RegExp(`${LABEL[cli]} → MemPalace history import`));
      });

      test(`${cli}: the answers yes then yes run a dry run first and then the import`, async () => {
        const { world, fx, env } = await setup();
        writeTranscripts(world.home, cli);

        const run = await runFamilyAtModuleLevel(world, "history", ["import", cli], {
          env,
          stdin: "yes\nyes\n",
        });

        assert.equal(run.code, 0, run.out);
        assert.deepEqual(
          mines(fx).map((call) => call.dryRun),
          [true, false],
        );
      });
    }

    test("the transcript content (a sentinel line) is in no output line, no recorded argument vector and no environment", async () => {
      const { world, fx, env } = await setup();
      for (const cli of CLIS) writeTranscripts(world.home, cli);

      for (const cli of CLIS) {
        const run = await runFamilyAtModuleLevel(world, "history", ["import", cli], {
          env,
          stdin: "yes\nyes\n",
        });

        assert.equal(run.code, 0, run.out);
        assert.ok(!run.out.includes(TRANSCRIPT_SENTINEL), `${cli}: a line holds a transcript`);
      }
      for (const record of fx.records()) {
        assert.ok(!JSON.stringify(record).includes(TRANSCRIPT_SENTINEL), JSON.stringify(record));
        if (record.kind === "mine")
          assert.ok(path.isAbsolute(record.argv[3] ?? ""), "the source is given as a path");
      }
      assert.equal(mines(fx).length, 8);
      assert.deepEqual(
        world.stubs.calls().filter((call) => JSON.stringify(call).includes(TRANSCRIPT_SENTINEL)),
        [],
      );
    });
  },
);

describe(
  "history import prompts: consent is an answer, and an end of input is never consent",
  { skip: NO_POSIX_FIXTURES },
  () => {
    test("the answers no and no print `Import canceled.`, exit 0 and mine nothing", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env,
        stdin: "no\nno\n",
      });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Import canceled\./);
      assert.doesNotMatch(run.stdout, /Import complete/);
      assert.deepEqual(mines(fx), []);
    });

    test("standard input closed at once: both questions are printed, nothing is mined, the import is canceled", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], { env });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Run a dry-run first to preview what will be filed\? \(yes\/no\)/);
      assert.match(run.stdout, /Proceed with the import\? \(yes\/no\)/);
      assert.match(run.stdout, /Import canceled\./);
      assert.deepEqual(mines(fx), []);
    });

    test("an answer and then an end of input: the dry run the user agreed to runs, the import never does", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env,
        stdin: "yes\n",
      });

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(
        mines(fx).map((call) => call.dryRun),
        [true],
      );
      assert.match(run.stdout, /Import canceled\./);
    });

    test("an answer that is not yes is a no: `maybe`, an empty line and `yes please`", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      for (const answer of ["maybe", "", "yes please", "n"]) {
        const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
          env,
          stdin: `${answer}\n${answer}\n`,
        });

        assert.equal(run.code, 0, `${answer}: ${run.out}`);
        assert.match(run.stdout, /Import canceled\./, answer);
      }
      assert.deepEqual(mines(fx), []);
    });

    test("y and YES (any case, spaces around) are consent", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env,
        stdin: "n\n  YES \n",
      });

      assert.equal(run.code, 0, run.out);
      assert.equal(mines(fx).length, 1);
    });

    test("the question is flushed to the terminal before the answer arrives (standard input is inherited, not buffered)", async () => {
      const { world, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env,
        stdin: "yes\nyes\n",
      });

      const asked = lines(run.stdout).indexOf(
        "Run a dry-run first to preview what will be filed? (yes/no)",
      );
      const mined = lines(run.stdout).findIndex((line) => line.startsWith("fixture mine:"));
      assert.ok(asked >= 0 && mined > asked, run.stdout);
    });
  },
);

describe(
  "history import: R8 terminal-safe output, R7 no secret, R6 the parity gap",
  { skip: NO_POSIX_FIXTURES },
  () => {
    test("a source whose path holds C0, DEL, C1 and U+202E is written with escapes, on every output line", async () => {
      const { world, env } = await setup();
      const odd = path.join(world.rig.newDir("sources"), `pro${RLO}jects\u001b[31m\u009bx\u007fy`);
      writeTranscripts(world.home, "claude", odd);

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: { ...env, CLAUDE_PROJECTS_DIR: odd },
        stdin: "yes\nyes\n",
      });

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(run.stdout, RAW);
      assert.doesNotMatch(run.stderr, RAW);
      assert.match(run.stdout, /Source:\s+.*pro\\u202ejects\\x1b\[31m\\x9bx\\x7fy/);
      // the child (`mine`) prints the same path: that line is escaped as well, though it came from a grandchild
      assert.match(run.stdout, /fixture mine: .*pro\\u202ejects\\x1b\[31m\\x9bx\\x7fy/);
    });

    test("an error text that carries the path is escaped too (a missing source with U+202E in its name)", async () => {
      const { world, env } = await setup();
      const missing = path.join(world.rig.root, `gone${RLO}evil`);

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: { ...env, CLAUDE_PROJECTS_DIR: missing },
      });

      assert.equal(run.code, 1, run.out);
      assert.doesNotMatch(run.out, RAW);
      assert.match(run.stdout, /not found: .*gone\\u202eevil/);
    });

    // R4: a code other than 0, 1 or 2 is reported as 1, so 12 stays the launcher's. The worker maps the code itself
    // (worker.ts, commandCode), so the parent never sees the 12 and prints no line that names the failed step: `mine`'s own
    // output is the only text. R4 also asks for one message that names the step at fault; this is reported as a gap.
    test("a failing `mine` (exit 12) is reported as 1, never 12", async () => {
      const { world, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: { ...env, FIXTURE_MINE_EXIT: "12" },
        stdin: "no\nyes\n",
      });

      assert.equal(run.code, 1, run.out);
      assert.doesNotMatch(run.out, /Import complete/);
    });

    test("the six MEMPALACE_* settings reach `mine`; every other one, a test seam and CREWRIG_TLS_CA do not", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");
      const palace = path.join(world.rig.root, "palace");
      fs.mkdirSync(palace);

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: {
          ...env,
          MEMPALACE_MCP_HOST: "127.0.0.9",
          MEMPALACE_MCP_PORT: "9",
          MEMPALACE_CHROMA_HOST: "127.0.0.8",
          MEMPALACE_CHROMA_PORT: "8",
          MEMPALACE_PALACE_PATH: palace,
          MEMPALACE_PYTHON: fx.file,
          MEMPALACE_MCP_HTTP_TOKEN: "SENTINEL-ENV-TOKEN",
          CREWRIG_TEST_SERVICE_PLATFORM: "linux",
          CREWRIG_TLS_CA: path.join(world.rig.root, "ca.pem"),
        },
        stdin: "no\nyes\n",
      });

      assert.equal(run.code, 0, run.out);
      const seen = mines(fx)[0]?.env ?? {};
      assert.equal(seen["MEMPALACE_MCP_HOST"], "127.0.0.9");
      assert.equal(seen["MEMPALACE_PALACE_PATH"], palace);
      assert.equal(seen["MEMPALACE_PYTHON"], fx.file);
      assert.equal(seen["MEMPALACE_MCP_HTTP_TOKEN"], undefined);
      assert.equal(seen["CREWRIG_TEST_SERVICE_PLATFORM"], undefined);
      assert.equal(seen["CREWRIG_TLS_CA"], undefined);
      assert.doesNotMatch(run.out, /SENTINEL-ENV-TOKEN/);
    });

    // PARITY GAP, pinned on purpose. The task form reads MEMPALACE_HISTORY_WING, MEMPALACE_HISTORY_AGENT and
    // MEMPALACE_EXTRACT (history-import/flow.ts). The closed table of spec 0319 R6 lets the `history` family keep ONLY the
    // six MEMPALACE_* settings of spec 0315 R12, so the three are stripped by the entry and an organization user cannot change
    // the wing, the agent label or the extract mode. An amendment of spec 0319 that adds them to the table turns this test around.
    test("MEMPALACE_HISTORY_WING, MEMPALACE_HISTORY_AGENT and MEMPALACE_EXTRACT are stripped: the defaults apply (documented parity gap)", async () => {
      const { world, fx, env } = await setup();
      writeTranscripts(world.home, "claude");

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: {
          ...env,
          MEMPALACE_HISTORY_WING: "other-wing",
          MEMPALACE_HISTORY_AGENT: "other-agent",
          MEMPALACE_EXTRACT: "general",
        },
        stdin: "no\nyes\n",
      });

      assert.equal(run.code, 0, run.out);
      const argv = mines(fx)[0]?.argv ?? [];
      assert.equal(argv[argv.indexOf("--wing") + 1], "transcripts");
      assert.equal(argv[argv.indexOf("--agent") + 1], "claude-code");
      assert.equal(argv[argv.indexOf("--extract") + 1], "exchange");
    });

    test("a source variable that the importer reads (CLAUDE_PROJECTS_DIR) is not in a stripped class and keeps its meaning", async () => {
      const { world, fx, env } = await setup();
      const elsewhere = writeTranscripts(
        world.home,
        "claude",
        path.join(world.rig.newDir("elsewhere"), "projects"),
      );

      const run = await runFamilyAtModuleLevel(world, "history", ["import", "claude"], {
        env: { ...env, [SOURCE_VARIABLE.claude]: elsewhere },
        stdin: "no\nyes\n",
      });

      assert.equal(run.code, 0, run.out);
      assert.equal(mines(fx)[0]?.source, elsewhere);
    });
  },
);

describe(
  "scenario: history prune is a dry run until told otherwise",
  { skip: NO_POSIX_FIXTURES },
  () => {
    const ROOMS = [
      "app-2020-01-01-abcdef12",
      "app-2099-01-01-abcdef12",
      `ev${RLO}il-2020-06-01-0123abcd`,
      "other-2021-03-04-89abcdef",
      "no-date-room",
    ];

    test("through the launcher, with no flag: exit 0, deletes nothing and lists what it would delete with U+202E escaped", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);
      await world.cache();
      const before = digestsOf(world);

      const run = await world.run(["history", "prune"], { env: { MEMPALACE_PYTHON: fx.file } });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Dry run:\s+true/);
      assert.match(run.stdout, /would delete: app-2020-01-01-abcdef12/);
      assert.match(run.stdout, /would delete: ev\\u202eil-2020-06-01-0123abcd/);
      assert.doesNotMatch(run.stdout, /would delete: app-2099/);
      assert.doesNotMatch(run.out, RAW);
      assert.deepEqual(fx.drawers(world.home), ROOMS, "a dry run deleted a drawer");
      assert.deepEqual(digestsOf(world).versionRoot, before.versionRoot);
      assert.deepEqual(digestsOf(world).org, before.org);
      assert.doesNotMatch(run.out, TASK_FORM);
    });

    test("`--days 30` states the same dry run, and the cutoff and the project filter reach the helper", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);

      const run = await world.run(["history", "prune", "--days", "30", "--project", "app"], {
        env: { MEMPALACE_PYTHON: fx.file },
      });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Cutoff date: \d{4}-\d{2}-\d{2} \(older than 30 days\)/);
      assert.match(run.stdout, /Project:\s+app \(filter only\)/);
      const helper = fx.records().find((record) => record.kind === "prune");
      assert.equal(helper?.project, "app");
      assert.equal(helper?.dryRun, "true");
      assert.deepEqual(
        lines(run.stdout).filter((line) => line.startsWith("would delete:")),
        ["would delete: app-2020-01-01-abcdef12"],
      );
    });

    test("with `--apply`, at module level, it deletes exactly the older drawers and keeps every other one", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);

      const run = await runFamilyAtModuleLevel(
        world,
        "history",
        ["prune", "--days", "30", "--apply"],
        { env: { MEMPALACE_PYTHON: fx.file } },
      );

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Dry run:\s+false/);
      assert.deepEqual(
        lines(run.stdout).filter((line) => line.startsWith("deleted:")),
        [
          "deleted: app-2020-01-01-abcdef12",
          "deleted: ev\\u202eil-2020-06-01-0123abcd",
          "deleted: other-2021-03-04-89abcdef",
        ],
      );
      assert.deepEqual(fx.drawers(world.home), ["app-2099-01-01-abcdef12", "no-date-room"]);
      assert.doesNotMatch(run.out, RAW);
    });

    test("with `--apply --project`, only the drawers of that project are deleted", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);

      const run = await runFamilyAtModuleLevel(
        world,
        "history",
        ["prune", "--apply", "--project", "other"],
        { env: { MEMPALACE_PYTHON: fx.file } },
      );

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(
        fx.drawers(world.home),
        ROOMS.filter((room) => !room.startsWith("other-")),
      );
    });

    test("`--days` moves the cutoff: a huge retention deletes nothing, 1 day deletes every older drawer", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);

      await runFamilyAtModuleLevel(world, "history", ["prune", "--days", "36500", "--apply"], {
        env: { MEMPALACE_PYTHON: fx.file },
      });
      assert.deepEqual(fx.drawers(world.home), ROOMS);
      await runFamilyAtModuleLevel(world, "history", ["prune", "--days", "1", "--apply"], {
        env: { MEMPALACE_PYTHON: fx.file },
      });

      assert.deepEqual(fx.drawers(world.home), ["app-2099-01-01-abcdef12", "no-date-room"]);
    });

    test("`--help` names the launcher form, not the script, and exits 0 with no helper call", async () => {
      const { world, fx } = await setup();

      const run = await world.run(["history", "prune", "--help"], {
        env: { MEMPALACE_PYTHON: fx.file },
      });

      assert.equal(run.code, 0, run.out);
      assert.match(
        run.stdout,
        /Usage: node crewrig history prune \[--days <days>\] \[--apply\] \[--project <name>\]/,
      );
      assert.doesNotMatch(run.stdout, /scripts\/prune-transcripts|task prune-transcripts/);
      assert.deepEqual(fx.records(), []);
    });

    test("an interpreter that does not exist: exit 1 and one message that names it, with the pipx route", async () => {
      const { world } = await setup();
      const missing = path.join(world.rig.root, "no-such-python");
      // MEMPALACE_PYTHON must name a fixture FILE through the launcher; at module level a missing one is the case to test.

      const run = await runFamilyAtModuleLevel(world, "history", ["prune"], {
        env: { MEMPALACE_PYTHON: missing },
      });

      assert.equal(run.code, 1, run.out);
      assert.match(
        run.stderr,
        new RegExp(`Error: ${missing.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} not found`),
      );
      assert.match(run.stderr, /Install MemPalace via pipx: pipx install 'mempalace/);
    });

    test("the six settings reach the helper and a stripped one does not", async () => {
      const { world, fx } = await setup();
      fx.setDrawers(world.home, ROOMS);

      await runFamilyAtModuleLevel(world, "history", ["prune"], {
        env: {
          MEMPALACE_PYTHON: fx.file,
          MEMPALACE_MCP_PORT: "9",
          MEMPALACE_HISTORY_WING: "other-wing",
          CREWRIG_TEST_X: "1",
        },
      });

      const helper = fx.records().find((record) => record.kind === "prune");
      assert.equal(helper?.env["MEMPALACE_MCP_PORT"], "9");
      assert.equal(helper?.env["MEMPALACE_HISTORY_WING"], undefined);
      assert.equal(helper?.env["CREWRIG_TEST_X"], undefined);
    });
  },
);
