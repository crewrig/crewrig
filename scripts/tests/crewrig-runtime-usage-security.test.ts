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
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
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

  for (const [label, sha] of BAD) {
    test(`${label}: exit 2, one line, nothing written, the value is not echoed`, async () => {
      const { world, env } = await usageWorld(rigs, servers);
      const usageRoot = env["CREWRIG_USAGE_ROOT"] ?? "";
      const before = { ...digestsOf(world), usage: digestTree(usageRoot) };

      const run = await world.run(["usage", "price", "--refresh-pricelist", "--sha", sha], { env });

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
      const run = await world.run(["usage", ...args], { env });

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
  /** Poll until `done()` holds, for at most `ms`: the catch-up is a detached process that outlives the write. */
  async function until(done: () => boolean, ms = 25_000): Promise<boolean> {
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
