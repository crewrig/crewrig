// crewrig-runtime-usage-security.test.ts — the security pass of PR #2314 (spec 0319 R3, R5, R7, R8, R12): the commit SHA of
// `usage price --refresh-pricelist`, the `git` probe of the mirror, the detached mirror catch-up of a write from an archive,
// and the writer's set of line and order controls on usage output.
//
// SAFETY (owner-approved, ticket #2236). Nothing here reaches the network or the account: `--refresh-pricelist`,
// `--refresh-fx`, `--cross-check` and `--fx-mirror` are never run through the launcher (the rig refuses them; a bad `--sha`
// exits 2 before any module), and `refresh()` is run in a child process with a STUBBED fetch. Every run is in a temporary
// HOME with a usage root inside the rig and two unused ports; the MemPalace daemon of the mirror test is a fake.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { parseFamilyArguments } from "../lib/crewrig-cli/runtime/args.ts";
import { checkCommitSha } from "../lib/crewrig-cli/runtime/usage-checks.ts";
import { refusalAnswer } from "./lib/family-thread.ts";
import { REPO, testManifestEntries, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  NO_POSIX_FIXTURES,
  digestTree,
  digestsOf,
  filesUnder,
  fixtureInterpreter,
  requireIsolation,
  runModuleProbe,
  seedUsageRecords,
  writeUsageRecordsWithMirror,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";
import { RAW, lines, usageWorld, withFakeDaemon } from "./lib/usage-family-rig.ts";
import { makeRecord } from "./lib/usage-storage-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

const GOOD_SHA = "0123456789abcdef0123456789abcdef01234567";
const TRAVERSAL = "../../../attacker/repo/main/x.json?/../../../../.claude/settings";
const RLM = String.fromCharCode(0x200f);
const LINE_SEPARATOR = String.fromCharCode(0x2028);

describe("--sha of `usage price --refresh-pricelist` is a 40-hex commit SHA, checked by the family before any module runs", () => {
  const BAD: Array<[string, string]> = [
    ["a traversal", "../x"],
    ["a traversal with a query that swallows the rest of the URL", TRAVERSAL],
    ["a backslash traversal", "..\\x"],
    ["39 hex characters", "a".repeat(39)],
    ["41 hex characters", "a".repeat(41)],
    ["an upper-case hex SHA", GOOD_SHA.toUpperCase()],
    ["40 characters that are not all hex", `${"a".repeat(39)}g`],
    ["40 characters ending in a slash", `${"a".repeat(39)}/`],
    ["an empty value", ""],
  ];

  for (const [index, [label, sha]] of BAD.entries()) {
    test(`${label}: exit 2, one line, nothing written, the value is not echoed`, async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const usageRoot = env["CREWRIG_USAGE_ROOT"] ?? "";
      const before = { ...digestsOf(world), usage: digestTree(usageRoot) };

      const run = await refusalAnswer(
        world,
        ["usage", "price", "--refresh-pricelist", "--sha", sha],
        { env, spawned: index === 0 },
      );

      assert.equal(run.code, 2, run.out);
      assert.equal(run.stdout, "", "standard output");
      assert.equal(lines(run.stderr).filter((line) => line !== "").length, 1, run.stderr);
      assert.equal(run.stderr.trim(), "crewrig usage price: --sha must be a 40-hex commit SHA.");
      if (sha !== "") assert.ok(!run.out.includes(sha), "the value is echoed");
      assert.deepEqual(
        { ...digestsOf(world), usage: digestTree(usageRoot) },
        before,
        "something was written",
      );
    });
  }

  test("`--sha` is checked without --refresh-pricelist too, and with any other option before it", async () => {
    const { world, env } = await usageWorld(rigs, servers);

    for (const args of [
      ["price", "--sha", "../x"],
      ["price", "--period", "2026-12", "--sha", "nope"],
      ["price", "--sha", "../x", "--refresh-pricelist"],
    ]) {
      const run = await refusalAnswer(world, ["usage", ...args], { env });

      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
      assert.match(run.stderr, /--sha must be a 40-hex commit SHA\./);
    }
  });

  test("a 40-hex lower-case SHA passes the checker (it is the option of a run that the rig never starts)", () => {
    assert.equal(checkCommitSha(GOOD_SHA), undefined);
    assert.equal(checkCommitSha("f".repeat(40)), undefined);
    assert.equal(
      parseFamilyArguments("usage", ["price", "--refresh-pricelist", "--sha", GOOD_SHA]).ok,
      true,
    );
    for (const [, sha] of BAD) assert.notEqual(checkCommitSha(sha), undefined, JSON.stringify(sha));
  });

  test("the rig itself refuses to start a price run that would reach the network, so no test can fetch by mistake", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const launches = world.launches;

    for (const args of [
      ["price", "--refresh-pricelist"],
      ["price", "--refresh-pricelist", "--sha", GOOD_SHA],
      ["price", "--refresh-fx"],
      ["price", "--refresh-fx", "--fx-mirror", "frankfurter"],
      ["price", "--cross-check", "claude-sonnet-5"],
    ]) {
      assert.throws(
        () => world.run(["usage", ...args], { env }),
        /reaches the network/,
        args.join(" "),
      );
    }

    assert.equal(world.launches, launches, "a launcher process was started");
  });
});

describe("pricelist.js: a sha that is not a 40-hex commit SHA is refused before any fetch and any write (stubbed fetch)", () => {
  /** The module under test, loaded in a child from a root, with a fetch that records its calls and never leaves the process. */
  const BODY = `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pricelist = require(path.join(root, "scripts", "lib", "usage-price", "pricelist.js"));
const calls = [];
const fetchImpl = async (url) => {
  calls.push(String(url));
  return { ok: true, status: 200, headers: { get: () => '"etag-fixture"' }, text: async () => JSON.stringify({ "model-a": { input_cost_per_token: 1e-6 } }) };
};
const results = [];
for (const sha of JSON.parse(args[0])) {
  try {
    results.push({ sha, ok: true, pointer: await pricelist.refresh({ sha, fetchImpl }) });
  } catch (error) {
    results.push({ sha, ok: false, message: error.message });
  }
}
process.stdout.write(JSON.stringify({ results, calls }));
`;
  interface Outcome {
    results: Array<{
      sha: string;
      ok: boolean;
      message?: string;
      pointer?: { sha: string; sourceUrl: string; bytes: number };
    }>;
    calls: string[];
  }

  /** Every file of the rig, without the probe's own scripts: a write outside the pricelist directory is a new name here. */
  const rigFiles = (world: RuntimeWorld): string[] =>
    filesUnder(world.rig.root).filter(
      (file) => !/^(probe-|family-probe-|seed-|mirror-write-)/.test(path.basename(file)),
    );

  const ROOTS: Array<[string, (world: RuntimeWorld) => string]> = [
    ["the archive", (world) => world.versionRoot],
    ["the checkout (the task form)", () => REPO],
  ];

  for (const [name, rootOf] of ROOTS) {
    test(`${name}: every hostile sha is refused, no fetch is made and nothing is written anywhere in the rig`, async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const hostile = [
        "../x",
        TRAVERSAL,
        "..\\x",
        "a".repeat(39),
        "a".repeat(41),
        GOOD_SHA.toUpperCase(),
        `${"a".repeat(39)}g`,
        `${"a".repeat(39)}/`,
        "../../../../outside",
      ];
      const before = rigFiles(world);

      const run = await runModuleProbe(world, BODY, [JSON.stringify(hostile)], env, {
        root: rootOf(world),
      });

      assert.equal(run.code, 0, run.out);
      const outcome = JSON.parse(run.stdout) as Outcome;
      for (const result of outcome.results) {
        assert.equal(result.ok, false, `${JSON.stringify(result.sha)} was accepted`);
        assert.match(result.message ?? "", /40-hex lower-case commit SHA/, result.sha);
      }
      assert.deepEqual(outcome.calls, [], "a fetch was made for a hostile sha");
      assert.deepEqual(rigFiles(world), before, "a file was written");
    });

    test(`${name}: a good sha fetches once, writes the blob directly inside the pricelist directory and the pointer, and pinned() reads it back`, async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const usageRoot = env["CREWRIG_USAGE_ROOT"] ?? "";
      const body = `${BODY}
const after = pricelist.pinned();
process.stdout.write("\\n" + JSON.stringify({ pinnedSha: after.sha, entries: Object.keys(after.entries) }));
`;

      const run = await runModuleProbe(world, body, [JSON.stringify([GOOD_SHA])], env, {
        root: rootOf(world),
      });

      assert.equal(run.code, 0, run.out);
      const [first, second] = run.stdout.split("\n");
      const outcome = JSON.parse(first ?? "") as Outcome;
      assert.equal(outcome.results[0]?.ok, true, run.out);
      assert.deepEqual(outcome.calls, [
        `https://raw.githubusercontent.com/BerriAI/litellm/${GOOD_SHA}/model_prices_and_context_window.json`,
      ]);
      const dir = path.join(usageRoot, "pricelist");
      assert.deepEqual(fs.readdirSync(dir).sort(), [`${GOOD_SHA}.json`, "PINNED.json"].sort());
      assert.equal(path.dirname(path.join(dir, `${GOOD_SHA}.json`)), dir);
      assert.equal(
        (JSON.parse(fs.readFileSync(path.join(dir, "PINNED.json"), "utf8")) as { sha: string }).sha,
        GOOD_SHA,
      );
      assert.deepEqual(JSON.parse(second ?? ""), { pinnedSha: GOOD_SHA, entries: ["model-a"] });
    });
  }

  test("pinned() refuses a PINNED.json that holds a traversal sha or an upper-case one, and reads no file outside the directory", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const usageRoot = env["CREWRIG_USAGE_ROOT"] ?? "";
    const dir = path.join(usageRoot, "pricelist");
    fs.mkdirSync(dir, { recursive: true });
    // a valid price list OUTSIDE the directory, which a traversal sha would reach, and one under an upper-case name inside
    fs.writeFileSync(path.join(usageRoot, "x.json"), JSON.stringify({ "stolen-model": {} }));
    fs.writeFileSync(
      path.join(dir, `${GOOD_SHA.toUpperCase()}.json`),
      JSON.stringify({ "upper-model": {} }),
    );
    const body = `import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const pricelist = require(path.join(root, "scripts", "lib", "usage-price", "pricelist.js"));
const out = [];
for (const sha of JSON.parse(args[0])) {
  fs.writeFileSync(path.join(process.env.CREWRIG_USAGE_ROOT, "pricelist", "PINNED.json"), JSON.stringify({ sha }));
  try { out.push({ sha, ok: true, entries: Object.keys(pricelist.pinned().entries) }); } catch (error) { out.push({ sha, ok: false, message: error.message }); }
}
process.stdout.write(JSON.stringify(out));
`;

    const run = await runModuleProbe(
      world,
      body,
      [JSON.stringify(["../x", GOOD_SHA.toUpperCase(), "..", "", "x"])],
      env,
    );

    assert.equal(run.code, 0, run.out);
    for (const result of JSON.parse(run.stdout) as Array<{
      sha: string;
      ok: boolean;
      message?: string;
    }>) {
      assert.equal(result.ok, false, `${JSON.stringify(result.sha)}: pinned() answered`);
      assert.match(result.message ?? "", /40-hex lower-case commit SHA/, result.sha);
    }
  });

  // FINDING, recorded as `todo` (production is not changed here). The message of a pointer that holds a bad sha says what a
  // sha must look like, not how to recover: the route of the R9 rule is `node crewrig usage price --refresh-pricelist`, which
  // the "no pinned price list" message names and this one does not. Delete `todo` when it does.
  test(
    "the error of a PINNED.json that holds a bad sha names the command that repairs it",
    { todo: "pinned() does not name --refresh-pricelist for a bad sha" },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const dir = path.join(env["CREWRIG_USAGE_ROOT"] ?? "", "pricelist");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "PINNED.json"), JSON.stringify({ sha: "../x" }));

      const run = await world.run(["usage", "price", "--period", "2026-12"], { env });

      assert.match(run.out, /--refresh-pricelist/);
    },
  );
});

describe("mirror.js: git is found over absolute PATH entries only and the probe runs in the version root, never in the caller's directory", () => {
  const WIN = process.platform === "win32";

  /**
   * Plant a program named `git` in `dir`, where a lookup from the child's working directory would find it, and return the
   * marker file that it creates when it runs. POSIX: an executable `#!/bin/sh` program (found through a relative PATH
   * entry). Windows: a copy of node.exe named git.exe (libuv looks in the working directory before PATH) that a
   * `--require` hook recognises by the name of its executable; the hook is the NODE_OPTIONS the caller must pass.
   */
  function plantGit(
    world: RuntimeWorld,
    dir: string,
  ): { marker: string; options: Record<string, string | undefined>; path: string } {
    const marker = path.join(world.rig.root, `planted-git-ran-${path.basename(dir)}`);
    if (!WIN) {
      const file = path.join(dir, "git");
      fs.writeFileSync(file, `#!/bin/sh\nprintf ran > '${marker}'\nexit 1\n`, { mode: 0o755 });
      return {
        marker,
        options: { PATH: `.${path.delimiter}${world.env()["PATH"] ?? ""}` },
        path: file,
      };
    }
    const file = path.join(dir, "git.exe");
    fs.copyFileSync(process.execPath, file);
    const hook = path.join(world.rig.root, "planted-git-hook.cjs");
    fs.writeFileSync(
      hook,
      `if (/^git(\\.exe)?$/i.test(require("node:path").basename(process.execPath))) require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`,
    );
    return { marker, options: { NODE_OPTIONS: `--require ${hook}` }, path: file };
  }

  const WING_BODY = `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const mirror = require(path.join(root, "scripts", "lib", "usage-store", "mirror.js"));
process.stdout.write(JSON.stringify({ wing: mirror.resolveWing(args[0]), cwd: process.cwd() }));
`;

  test("a git planted in the working directory is not run by a wing resolution, and the real git (or the fallback) answers", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const planted = plantGit(world, world.org);

    const run = await runModuleProbe(world, WING_BODY, [world.org], { ...env, ...planted.options });

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.existsSync(planted.marker), false, "the planted git ran");
    const { wing } = JSON.parse(run.stdout) as { wing: { wing: string; wingDerivation: string } };
    assert.notEqual(
      wing.wingDerivation,
      "basename-fallback",
      "the real git was not found: the planted one is not the only candidate",
    );
    assert.equal(
      wing.wing,
      path.basename(fs.realpathSync(world.org)),
      "the wing is that of the clone",
    );
  });

  test("a store write from that directory does not run the planted git either (the sidecar of a record resolves its wing)", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const planted = plantGit(world, world.org);

    await seedUsageRecords(world, { ...env, ...planted.options }, [
      makeRecord({
        requestInstant: "2026-12-01T10:00:00.000Z",
        session: "s1",
        idem: "k1",
        projectRoot: world.org,
      }),
    ]);

    assert.equal(fs.existsSync(planted.marker), false, "the planted git ran during a write");
  });

  test("`usage mirror` through the launcher, run from the directory that holds the planted git, never runs it", async () => {
    const uw = await usageWorld(rigs, servers);
    const { mcp, env } = await withFakeDaemon(uw);
    const planted = plantGit(uw.world, uw.world.org);
    const withPlanted = { ...env, ...planted.options };
    await seedUsageRecords(uw.world, withPlanted, [
      makeRecord({
        requestInstant: "2026-12-01T10:00:00.000Z",
        session: "s1",
        idem: "k1",
        projectRoot: uw.world.org,
      }),
    ]);

    const run = await uw.world.run(["usage", "mirror"], { env: withPlanted });
    await mcp.close();

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.existsSync(planted.marker), false, "the planted git ran from `usage mirror`");
  });

  test(
    "the probe runs with the version root as its working directory (a git on an absolute PATH entry records where it ran)",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const bin = world.rig.newDir("recording-git");
      const where = path.join(world.rig.root, "git-ran-in");
      fs.writeFileSync(path.join(bin, "git"), `#!/bin/sh\npwd > '${where}'\nexit 1\n`, {
        mode: 0o755,
      });

      const run = await runModuleProbe(world, WING_BODY, [world.org], {
        ...env,
        PATH: `${bin}${path.delimiter}${world.env()["PATH"] ?? ""}`,
      });

      assert.equal(run.code, 0, run.out);
      assert.equal(
        fs.realpathSync(fs.readFileSync(where, "utf8").trim()),
        fs.realpathSync(world.versionRoot),
        "git ran in the caller's directory",
      );
      const { cwd } = JSON.parse(run.stdout) as { cwd: string };
      assert.equal(
        fs.realpathSync(cwd),
        fs.realpathSync(world.org),
        "the module itself still runs in the directory of the command",
      );
      assert.equal(
        (JSON.parse(run.stdout) as { wing: { wingDerivation: string } }).wing.wingDerivation,
        "basename-fallback",
      );
    },
  );

  test(
    "with no git on any absolute PATH entry the wing falls back to the directory name, and nothing from the working directory runs",
    { skip: NO_POSIX_FIXTURES },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const planted = plantGit(world, world.org);

      // the only PATH entry is relative: the planted git is the only one that a careless lookup would find
      const run = await runModuleProbe(world, WING_BODY, [world.org], { ...env, PATH: "." });

      assert.equal(run.code, 0, run.out);
      assert.equal(fs.existsSync(planted.marker), false, "the planted git ran");
      assert.equal(
        (JSON.parse(run.stdout) as { wing: { wingDerivation: string } }).wing.wingDerivation,
        "basename-fallback",
      );
    },
  );
});

describe("a record written from an archive with the mirror enabled is drained by the shipped mirror.js, not by scripts/usage-mirror.ts", () => {
  /**
   * Poll until `done()` holds: the catch-up is a detached process that outlives the write, so there is no
   * handle to await and the state is the only event. `ms` is a hang guard, not a property of the code: it
   * is wide because it must outlast the start of a detached Node.js process on a host that runs several
   * suites at once; a passing run returns as soon as the marker moves.
   */
  async function until(done: () => boolean, ms = 120_000): Promise<boolean> {
    const stop = Date.now() + ms;
    while (Date.now() < stop) {
      if (done()) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return done();
  }

  test("the pending marker becomes a mirrored marker, and the drawer reached the fake daemon with a bearer", async () => {
    const uw = await usageWorld(rigs, servers);
    const { world } = uw;
    const { mcp, env } = await withFakeDaemon(uw);
    const interpreter = fixtureInterpreter(world.rig).file;
    assert.equal(
      fs.existsSync(path.join(world.versionRoot, "scripts", "usage-mirror.ts")),
      false,
      "the entry script of the task form is in the archive",
    );

    const [written] = await writeUsageRecordsWithMirror(
      world,
      { ...env, MEMPALACE_PYTHON: NO_POSIX_FIXTURES ? undefined : interpreter },
      [makeRecord({ requestInstant: "2026-12-01T10:00:00.000Z", session: "s1", idem: "k1" })],
    );

    assert.equal(written?.status, "stored");
    const drained = await until(
      () => fs.existsSync(written?.mirrored ?? "") && !fs.existsSync(written?.pending ?? ""),
    );
    const adds = mcp.calls().filter((call) => call.tool === "mempalace_add_drawer");
    await mcp.close();
    assert.equal(drained, true, "the detached catch-up never drained the pending marker");
    assert.equal(adds.length, 1);
    assert.equal(adds[0]?.hasBearer, true);
    assert.match(String(adds[0]?.args["room"]), /usage-records/);
    assert.match(String(adds[0]?.args["source_file"]), /journal/);
  });

  test("with the mirror switched off (CREWRIG_USAGE_MIRROR=0) the same write leaves the marker pending and starts nothing", async () => {
    const uw = await usageWorld(rigs, servers);
    const { world } = uw;
    const { mcp, env } = await withFakeDaemon(uw);

    await seedUsageRecords(world, env, [
      makeRecord({ requestInstant: "2026-12-01T10:00:00.000Z", session: "s2", idem: "k2" }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const adds = mcp.calls().filter((call) => call.tool === "mempalace_add_drawer");
    await mcp.close();

    assert.deepEqual(adds, [], "a catch-up ran with the mirror switched off");
  });
});

describe("R8: the set of line and order controls of the writer is the set that usage output is checked against", () => {
  test("RAW is built from the writer's set: it holds U+2028, U+2029, U+200E, U+200F, U+061C and every C0, C1 and bidirectional control, and not the line feed", () => {
    for (const code of [
      0x2028, 0x2029, 0x200e, 0x200f, 0x061c, 0x202e, 0x2069, 0x9b, 0x7f, 0x1b, 0x00,
    ]) {
      assert.equal(RAW.test(String.fromCharCode(code)), true, `U+${code.toString(16)}`);
    }
    assert.equal(RAW.test("\n"), false);
    assert.equal(RAW.test("a é 日本 😀"), false);
  });

  test("`usage query`: U+2028 and U+200F in the project, task key and session fields come out as \\uNNNN JSON escapes that parse back to the same values", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const wanted = {
      projectRoot: `/home/p${LINE_SEPARATOR}q${RLM}r`,
      taskKey: `k${LINE_SEPARATOR}${RLM}`,
      session: `s${RLM}${LINE_SEPARATOR}`,
    };
    await seedUsageRecords(world, env, [
      makeRecord({ requestInstant: "2026-12-03T10:00:00.000Z", idem: "k9", ...wanted }),
    ]);

    const run = await world.run(["usage", "query", "--period", "2026-12"], { env });

    assert.equal(run.code, 0, run.out);
    const docs = lines(run.stdout).filter((line) => line !== "");
    assert.equal(docs.length, 1, "a U+2028 split the record into two lines");
    assert.doesNotMatch(run.out, RAW);
    const record = JSON.parse(docs[0] ?? "") as {
      identity: { projectRoot: string; sessionId: string };
      attribution: { taskHandoffKey: string };
    };
    assert.equal(record.identity.projectRoot, wanted.projectRoot);
    assert.equal(record.identity.sessionId, wanted.session);
    assert.equal(record.attribution.taskHandoffKey, wanted.taskKey);
    assert.match(docs[0] ?? "", /\\u2028/);
    assert.match(docs[0] ?? "", /\\u200f/);
    assert.doesNotMatch(docs[0] ?? "", /\\x[0-9a-f]{2}/, "a JSON line must not use the \\x form");
  });

  test("a text line: a task key with U+2028 and U+200F is written \\u2028 and \\u200f on one line, and the document still parses to the same value", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    const key = `k${LINE_SEPARATOR}${RLM}z`;

    const set = await world.run(
      ["usage", "task", "set", "--task-key", key, "--channel", "explicit"],
      { env },
    );

    assert.equal(set.code, 0, set.out);
    assert.equal(lines(set.stdout).filter((line) => line !== "").length, 1, set.stdout);
    assert.doesNotMatch(set.stdout, RAW);
    assert.match(set.stdout, /k\\u2028\\u200fz/);
    assert.equal((JSON.parse(set.stdout) as { taskHandoffKey: string }).taskHandoffKey, key);
  });

  test("a standard error line: a usage root named with U+2028 and U+200F is written escaped, on one line", async () => {
    const uw = await usageWorld(rigs, servers);
    const { world } = uw;
    const root = path.join(world.rig.root, `root-${LINE_SEPARATOR}-${RLM}`);
    fs.mkdirSync(root, { recursive: true });
    const env = { ...uw.env, CREWRIG_USAGE_ROOT: root };
    await seedUsageRecords(world, env, [
      makeRecord({ requestInstant: "2026-12-01T10:00:00.000Z" }),
    ]);

    const run = await world.run(["usage", "price", "--period", "2026-12"], { env });

    assert.equal(run.code, 1, run.out);
    assert.doesNotMatch(run.stderr, RAW);
    assert.match(run.stderr, /root-\\u2028-\\u200f/);
    assert.equal(
      lines(run.stderr).filter((line) => line.startsWith("FATAL")).length,
      1,
      run.stderr,
    );
  });
});

describe("record.js: the version probe of an assistant CLI resolves the program over ABSOLUTE PATH entries only, and runs in the version root", () => {
  const POSIX_ONLY =
    process.platform === "win32" &&
    "the probe is off on Windows (a .cmd shim needs a shell): the Windows leg asserts that nothing runs";

  /** `cliVersionFor(cli, {binary})` of the archive's record.js, run in a child whose working directory is the clone. */
  const VERSION_BODY = `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const record = require(path.join(root, "scripts", "lib", "usage-capture", "record.js"));
process.stdout.write(JSON.stringify({ version: record.cliVersionFor(args[0], { binary: args[1] }), cwd: process.cwd() }));
`;
  const BINARIES: Array<[string, string]> = [
    ["gemini-cli", "gemini"],
    ["copilot-cli", "copilot"],
    ["claude-code", "claude"],
    ["antigravity", "agy"],
  ];

  /** A `#!/bin/sh` program that records that it ran (and where) in `marker`, and prints `version`. */
  function program(file: string, marker: string, version = "9.9.9-planted"): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `#!/bin/sh\npwd > '${marker}'\nprintf '%s' '${version}'\n`, {
      mode: 0o755,
    });
  }

  async function probe(
    world: RuntimeWorld,
    env: Record<string, string | undefined>,
    cli: string,
    binary: string,
    pathValue: string,
  ): Promise<{ version: string | null; cwd: string }> {
    const run = await runModuleProbe(world, VERSION_BODY, [cli, binary], {
      ...env,
      PATH: pathValue,
    });
    assert.equal(run.code, 0, run.out);
    return JSON.parse(run.stdout) as { version: string | null; cwd: string };
  }

  for (const [cli, binary] of BINARIES) {
    test(
      `${binary}: an executable planted in the working directory is never run, under the entries ".", "", "rel/bin" and a trailing ":"`,
      { skip: POSIX_ONLY },
      async () => {
        const { world, env } = await usageWorld(rigs, servers);
        const empty = world.rig.newDir("no-programs");
        const marker = path.join(world.rig.root, `ran-${binary}`);
        program(path.join(world.org, binary), marker);
        program(path.join(world.org, "rel", "bin", binary), marker);
        const entries = [".", "", "rel/bin", "./rel/bin", empty, ""];

        const found = await probe(world, env, cli, binary, entries.join(path.delimiter));

        assert.equal(fs.existsSync(marker), false, `the planted ${binary} ran`);
        assert.equal(found.version, null, "a program of the caller's directory was used");
        assert.equal(
          fs.realpathSync(found.cwd),
          fs.realpathSync(world.org),
          "the module runs in the directory of the command",
        );
      },
    );
  }

  test(
    "a program on an ABSOLUTE entry is probed, its version is used, and it runs with the version root as its working directory",
    { skip: POSIX_ONLY },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const bin = world.rig.newDir("absolute-bin");
      const marker = path.join(world.rig.root, "gemini-ran-in");
      program(path.join(bin, "gemini"), marker, "gemini 1.2.3");
      program(
        path.join(world.org, "gemini"),
        path.join(world.rig.root, "planted-ran"),
        "6.6.6-planted",
      );

      const found = await probe(
        world,
        env,
        "gemini-cli",
        "gemini",
        [".", "", bin].join(path.delimiter),
      );

      assert.equal(found.version, "gemini 1.2.3");
      assert.equal(
        fs.realpathSync(fs.readFileSync(marker, "utf8").trim()),
        fs.realpathSync(world.versionRoot),
        "the probe ran in the caller's directory",
      );
      assert.equal(
        fs.existsSync(path.join(world.rig.root, "planted-ran")),
        false,
        "the planted program ran",
      );
    },
  );

  test(
    "a file that is not executable and a directory named like the binary are ignored; the executable after them is used",
    { skip: POSIX_ONLY },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const plain = world.rig.newDir("plain-file");
      fs.writeFileSync(path.join(plain, "copilot"), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
      const directory = world.rig.newDir("directory-entry");
      fs.mkdirSync(path.join(directory, "copilot"));
      const good = world.rig.newDir("good-bin");
      program(path.join(good, "copilot"), path.join(world.rig.root, "good-ran"), "copilot 3.1.4");

      // `none` comes first: once a version is memoized, an unresolvable program answers with the cached one by design.
      const none = await probe(
        world,
        env,
        "copilot-cli",
        "copilot",
        [plain, directory].join(path.delimiter),
      );
      const found = await probe(
        world,
        env,
        "copilot-cli",
        "copilot",
        [plain, directory, good].join(path.delimiter),
      );

      assert.equal(found.version, "copilot 3.1.4");
      assert.equal(
        none.version,
        null,
        "a non-executable file or a directory was taken for the program",
      );
    },
  );

  test(
    "a memoized version is not used for another program: the cache is keyed on the resolved absolute path",
    { skip: POSIX_ONLY },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const first = world.rig.newDir("bin-one");
      const second = world.rig.newDir("bin-two");
      program(path.join(first, "gemini"), path.join(world.rig.root, "m1"), "gemini 1.0.0");
      program(path.join(second, "gemini"), path.join(world.rig.root, "m2"), "gemini 2.0.0");

      const one = await probe(world, env, "gemini-cli", "gemini", first);
      const two = await probe(world, env, "gemini-cli", "gemini", second);

      assert.equal(one.version, "gemini 1.0.0");
      assert.equal(two.version, "gemini 2.0.0");
    },
  );

  test(
    "`usage backfill` through the launcher, from a directory that holds planted gemini, copilot, claude and agy, runs none of them",
    { skip: POSIX_ONLY },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const markers: string[] = [];
      for (const [, binary] of BINARIES) {
        const marker = path.join(world.rig.root, `backfill-ran-${binary}`);
        markers.push(marker);
        program(path.join(world.org, binary), marker);
      }

      const run = await world.run(["usage", "backfill"], {
        env: { ...env, PATH: `.${path.delimiter}${world.env()["PATH"] ?? ""}` },
      });

      assert.equal(run.code, 0, run.out);
      for (const marker of markers)
        assert.equal(
          fs.existsSync(marker),
          false,
          `${path.basename(marker)}: a planted program ran`,
        );
    },
  );

  test(
    "on Windows nothing is run: a gemini.exe planted in the working directory stays off, and the version is unknown",
    { skip: process.platform !== "win32" && "a Windows-only leg: the probe is off there" },
    async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const marker = path.join(world.rig.root, "ran-gemini-exe");
      const hook = path.join(world.rig.root, "gemini-hook.cjs");
      fs.copyFileSync(process.execPath, path.join(world.org, "gemini.exe"));
      fs.writeFileSync(
        hook,
        `if (/^gemini(\\.exe)?$/i.test(require("node:path").basename(process.execPath))) require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n`,
      );

      const run = await runModuleProbe(world, VERSION_BODY, ["gemini-cli", "gemini"], {
        ...env,
        NODE_OPTIONS: `--require ${hook}`,
      });

      assert.equal(run.code, 0, run.out);
      assert.equal(fs.existsSync(marker), false, "the planted gemini.exe ran");
      assert.equal((JSON.parse(run.stdout) as { version: string | null }).version, null);
    },
  );
});

describe("the archive ships every usage-record schema that the inventory reads, and says which directory is missing without them", () => {
  const SCHEMAS = path.join(REPO, "schemas", "usage-record");
  const schemaFiles = (): string[] =>
    fs
      .readdirSync(SCHEMAS)
      .filter((name) => name.endsWith(".schema.json"))
      .sort();

  test("the manifest holds every *.schema.json file of schemas/usage-record (the reader loads them all), and no stale entry", () => {
    const entries = testManifestEntries();

    const listed = entries
      .filter((entry) => /^schemas\/usage-record\/[^/]+\.schema\.json$/.test(entry))
      .map((entry) => path.basename(entry))
      .sort();

    assert.ok(schemaFiles().length > 0, "the directory holds no schema: the test is vacuous");
    assert.deepEqual(
      listed,
      schemaFiles(),
      "a schema of the directory is not in the manifest, or the manifest names one that is not there",
    );
  });

  test("the archive's version root holds exactly those files, byte for byte", async () => {
    const { world } = await usageWorld(rigs, servers);

    const shipped = fs
      .readdirSync(path.join(world.versionRoot, "schemas", "usage-record"))
      .filter((name) => name.endsWith(".schema.json"))
      .sort();

    assert.deepEqual(shipped, schemaFiles());
    for (const name of shipped) {
      assert.equal(
        fs.readFileSync(path.join(world.versionRoot, "schemas", "usage-record", name), "utf8"),
        fs.readFileSync(path.join(SCHEMAS, name), "utf8"),
        name,
      );
    }
  });

  test("`usage inventory` with the whole directory missing exits 1 on one line that names schemas/usage-record, and deletes nothing", async () => {
    const uw = await usageWorld(rigs, servers);
    const { mcp, env } = await withFakeDaemon(uw, [
      {
        drawer_id: "d1",
        wing: "w1",
        room: "usage-records",
        content: JSON.stringify(makeRecord({ requestInstant: "2026-12-01T10:00:00.000Z" })),
      },
    ]);
    fs.rmSync(path.join(uw.world.versionRoot, "schemas", "usage-record"), { recursive: true });

    const list = await uw.world.run(["usage", "inventory", "list"], { env });
    const del = await uw.world.run(["usage", "inventory", "delete", "--wing", "w1", "--commit"], {
      env,
    });
    await mcp.close();

    assert.equal(list.code, 1, list.out);
    assert.equal(lines(list.stderr).filter((line) => line !== "").length, 1, list.stderr);
    assert.match(list.stderr, /UNCONFIRMED \(schemas: .*schemas[\\/]usage-record/);
    assert.equal(del.code, 1, del.out);
    assert.deepEqual(
      mcp.calls().filter((call) => call.tool === "mempalace_delete_drawer"),
      [],
    );
    assert.equal(mcp.drawerIds().length, 1);
  });
});

describe("i1-F8: the two --sha validators accept and refuse exactly the same values", () => {
  /** `[value, accepted]`: the verdict that BOTH validators must give. Built from escapes: no raw control or look-alike character. */
  const LOWER = "0123456789abcdef0123456789abcdef01234567";
  const TABLE: Array<[string, string, boolean]> = [
    ["a 40-hex lower-case sha", LOWER, true],
    ["forty zeros", "0".repeat(40), true],
    ["forty f", "f".repeat(40), true],
    ["digits only", "1234567890".repeat(4), true],
    ["39 hex characters", LOWER.slice(1), false],
    ["41 hex characters", `${LOWER}a`, false],
    ["a 64-hex digest", LOWER + LOWER.slice(0, 24), false],
    ["an empty value", "", false],
    ["upper-case hex", LOWER.toUpperCase(), false],
    ["mixed case", `A${LOWER.slice(1)}`, false],
    ["a non-hex letter", `${LOWER.slice(0, 39)}g`, false],
    ["a traversal", "../x", false],
    ["a bare ..", "..", false],
    [
      "a traversal with a query",
      "../../../attacker/repo/main/x.json?/../../../../.claude/settings",
      false,
    ],
    ["a query after 39 hex characters", `${LOWER.slice(0, 39)}?`, false],
    ["a trailing slash", `${LOWER.slice(0, 39)}/`, false],
    ["a trailing backslash", `${LOWER.slice(0, 39)}\\`, false],
    ["a trailing line feed", `${LOWER}\n`, false],
    ["a trailing space", `${LOWER} `, false],
    ["a leading space", ` ${LOWER}`, false],
    ["a trailing tab", `${LOWER}\t`, false],
    [
      "40 characters ending in an Arabic-Indic digit",
      LOWER.slice(0, 39) + String.fromCharCode(0x0660),
      false,
    ],
    [
      "40 characters with a full-width letter",
      LOWER.slice(0, 39) + String.fromCharCode(0xff41),
      false,
    ],
    ["a NUL in 40 characters", `${LOWER.slice(0, 39)}${String.fromCharCode(0)}`, false],
    ["a 0x prefix on 38 hex characters", `0x${LOWER.slice(0, 38)}`, false],
  ];

  /** The verdict of pricelist.js: a sha is accepted iff refresh() goes on to fetch (the check precedes the fetch). */
  const BODY = `import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pricelist = require(path.join(root, "scripts", "lib", "usage-price", "pricelist.js"));
const verdicts = [];
for (const sha of JSON.parse(args[0])) {
  let fetched = false;
  const fetchImpl = async () => { fetched = true; return { ok: false, status: 404, headers: { get: () => null }, text: async () => "{}" }; };
  let refused = false;
  try { await pricelist.refresh({ sha, fetchImpl }); } catch (error) { refused = /40-hex lower-case commit SHA/.test(error.message); }
  verdicts.push({ sha, fetched, refused });
}
process.stdout.write(JSON.stringify(verdicts));
`;

  test("over a table of hostile and good values, checkCommitSha (TypeScript) and pricelist.js (CommonJS) agree with each other and with the table", async () => {
    const { world, env } = await usageWorld(rigs, servers);
    // an empty sha is the "resolve the latest" default of refresh(), not a value: only the family refuses it
    const values = TABLE.filter(([, sha]) => sha !== "").map(([, sha]) => sha);

    const run = await runModuleProbe(world, BODY, [JSON.stringify(values)], env);

    assert.equal(run.code, 0, run.out);
    const verdicts = new Map(
      (JSON.parse(run.stdout) as Array<{ sha: string; fetched: boolean; refused: boolean }>).map(
        (v) => [v.sha, v],
      ),
    );
    for (const [label, sha, accepted] of TABLE) {
      assert.equal(checkCommitSha(sha) === undefined, accepted, `checkCommitSha: ${label}`);
      if (sha === "") continue;
      const module = verdicts.get(sha);
      assert.ok(module !== undefined, label);
      assert.equal(module.fetched, accepted, `pricelist.js (fetched): ${label}`);
      assert.equal(module.refused, !accepted, `pricelist.js (refused): ${label}`);
    }
  });

  test("the table discriminates: a regex that accepts upper case, or a longer or newline-terminated value, would fail it", () => {
    const loose = [
      /^[0-9a-fA-F]{40}$/,
      /^[0-9a-f]{40,}$/,
      /^[0-9a-f]{40}\s*$/,
      /^[\w]{40}$/u,
      /^[0-9a-f]{40}/,
    ];

    for (const regex of loose) {
      const wrong = TABLE.filter(([, sha, accepted]) => regex.test(sha) !== accepted);
      assert.ok(wrong.length > 0, `${regex} would pass the table`);
    }
  });
});

describe("mirror.js gitOnPath() accepts a PATH entry on Windows only when it is drive-absolute or UNC (a drive-relative one is not absolute)", () => {
  /**
   * The module runs with `process.platform` set to win32 BEFORE it is loaded, and every `fs.statSync` of a path that names a git
   * program is recorded: an entry that gitOnPath() accepts is looked up (`<entry>\\git.exe`), one that it refuses is never
   * looked at. So the acceptance is observed on any platform, with no program planted anywhere, and on Windows itself it is the
   * very code path that runs.
   */
  const BODY = `import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
Object.defineProperty(process, "platform", { value: "win32" });
const looked = [];
const stat = fs.statSync;
fs.statSync = function (target, ...rest) {
  if (/git(\\.exe)?$/i.test(String(target))) looked.push(String(target));
  return stat.call(this, target, ...rest);
};
process.env.PATH = args[0];
process.env.CREWRIG_USAGE_WING = "";
const mirror = require(path.join(root, "scripts", "lib", "usage-store", "mirror.js"));
const wing = mirror.resolveWing(args[1]);
process.stdout.write(JSON.stringify({ looked, wing }));
`;

  const ACCEPTED = ["C:\\tools\\bin", "c:/tools/bin", "D:\\", "\\\\server\\share\\bin"];
  const REFUSED = [
    "\\planted",
    "\\planted\\bin",
    "/planted",
    "/planted/bin",
    "C:planted",
    "C:",
    "planted",
    "planted\\bin",
    ".",
    "..\\planted",
    "",
  ];

  /** The `git` paths that gitOnPath() looked up for a PATH, given as entries. */
  async function looked(entries: readonly string[]): Promise<string[]> {
    const { world, env } = await usageWorld(rigs, servers);
    const run = await runModuleProbe(world, BODY, [entries.join(";"), world.org], env);
    assert.equal(run.code, 0, run.out);
    return (JSON.parse(run.stdout) as { looked: string[] }).looked;
  }

  const norm = (value: string): string => value.replace(/\\/g, "/").toLowerCase();

  test("a drive-absolute and a UNC entry are looked up for git.exe", async () => {
    const seen = (await looked(ACCEPTED)).map(norm);

    for (const entry of ACCEPTED) {
      assert.ok(
        seen.some((path) => path.startsWith(norm(entry).replace(/\/$/, ""))),
        `${entry} was not looked at: ${JSON.stringify(seen)}`,
      );
    }
  });

  /** A path that a lookup under an accepted entry produces: drive-absolute (`C:\\...`, `C:/...`) or UNC (`\\\\server\\...`). */
  const DRIVE_ABSOLUTE = /^(?:[A-Za-z]:[\\/]|\\\\)/;

  test("each refused entry (\\planted, a rooted one without a drive, a drive without a root, a relative one) is never looked at: every path looked up is drive-absolute", async () => {
    for (const entry of REFUSED.filter((value) => value !== "")) {
      const seen = await looked([entry, "C:\\tools\\bin"]);

      assert.ok(
        seen.length > 0,
        `${entry}: the accepted entry after it was not looked at either (the test would be vacuous)`,
      );
      assert.deepEqual(
        seen.filter((path) => !DRIVE_ABSOLUTE.test(path)),
        [],
        `${entry} was looked at`,
      );
    }
  });

  test("with only refused entries nothing at all is looked up for git, and the wing resolves without it", async () => {
    const seen = await looked(REFUSED);

    assert.deepEqual(seen, [], "a git was looked up under a refused entry");
  });

  test("the refusal is by entry, not for the whole PATH: `\\planted;C:\\Windows\\System32` still looks under System32 and not under \\planted", async () => {
    const seen = (await looked(["\\planted", "C:\\Windows\\System32"])).map(norm);

    assert.ok(
      seen.some((path) => path.startsWith("c:/windows/system32/")),
      JSON.stringify(seen),
    );
    assert.deepEqual(
      seen.filter((path) => !DRIVE_ABSOLUTE.test(path)),
      [],
      JSON.stringify(seen),
    );
  });
});
