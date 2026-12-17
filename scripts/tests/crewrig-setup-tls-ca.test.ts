// crewrig-setup-tls-ca.test.ts — CREWRIG_TLS_CA under `node crewrig setup` and `update` (spec 0319 R10, spec 0315 R52;
// parity row `tls-ca`, issue #2236). A user behind a TLS-intercepting proxy sets the variable once, as in a checkout:
// the TLS step offers delegation, and on consent `~/.crewrig/tls-env.sh` names the file. The value is only a path: a
// value outside the allowed form or a file that cannot be read is ignored with one warning on standard error, the exit
// code is unchanged, and the content of the file is never printed. `build` reads no TLS setting and still strips it.
//
// The download of the archive by the launcher itself, before the entry exists, is not covered (spec 0319, open
// question 2): the launcher reads NODE_EXTRA_CA_CERTS and SSL_CERT_FILE only, and the runbook says so.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { trackRigs, trackServers, type RunResult } from "./lib/launcher-rig.ts";
import {
  IGNORE_TEXT,
  answerArgs,
  newWorld,
  runEntryOf,
  withUpstream,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

/** A marker that must appear in no output line: the content of the bundle is never printed. */
const PEM_BODY = "MIIBsecretCONTENTofTHEbundle0123456789";
const PEM = `-----BEGIN CERTIFICATE-----\n${PEM_BODY}\n-----END CERTIFICATE-----\n`;

/** The standard trust variables, unset so that CREWRIG_TLS_CA is the only candidate of the test. */
const NO_BUNDLE: Record<string, undefined> = {
  SSL_CERT_FILE: undefined,
  REQUESTS_CA_BUNDLE: undefined,
  NODE_EXTRA_CA_CERTS: undefined,
  GIT_SSL_CAINFO: undefined,
  CURL_CA_BUNDLE: undefined,
  PIP_CERT: undefined,
  TLS_DELEGATION_CA: undefined,
  TLS_DELEGATION: undefined,
};

const tlsEnvFile = (world: World): string => path.join(world.rig.home, ".crewrig", "tls-env.sh");

function bundle(world: World, name = "corp-ca.pem"): string {
  const file = path.join(world.rig.root, name);
  fs.writeFileSync(file, PEM);
  return file;
}

/** The warning lines of a run that name the variable. */
const warningsOf = (run: RunResult): string[] =>
  run.stderr.split("\n").filter((line) => line.includes("CREWRIG_TLS_CA"));

function assertContentNeverPrinted(run: RunResult): void {
  assert.ok(!run.out.includes(PEM_BODY), "the content of the bundle reached an output line");
}

describe("spec 0319 R10, spec 0315 R52: setup honours CREWRIG_TLS_CA", () => {
  for (const cli of ["claude", "gemini", "copilot", "antigravity"] as const) {
    test(`${cli}: a readable bundle is offered and, on consent, named in tls-env.sh; its content is never printed`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const ca = bundle(world);

      const run = await world.run(
        dir,
        "setup",
        ["--cli", cli, ...answerArgs({ "tls-delegation": "yes" })],
        {
          env: { ...NO_BUNDLE, CREWRIG_TLS_CA: ca },
        },
      );

      assert.equal(run.code, 0, run.out);
      assert.deepEqual(warningsOf(run), [], "a usable bundle gives no warning");
      const written = fs.readFileSync(tlsEnvFile(world), "utf8");
      assert.ok(written.includes("NODE_EXTRA_CA_CERTS"), written);
      assert.ok(
        written
          .split("\n")
          .some((line) => line.startsWith("export ") && line.includes(path.basename(ca))),
        written,
      );
      assert.ok(!written.includes(PEM_BODY), "tls-env.sh holds a path, never content");
      assertContentNeverPrinted(run);
    });
  }

  test("declining the offer writes nothing", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude", [], {
      env: { ...NO_BUNDLE, CREWRIG_TLS_CA: bundle(world) },
    });

    assert.equal(run.code, 0, run.out);
    assert.ok(!fs.existsSync(tlsEnvFile(world)));
  });

  test("a standard bundle variable takes precedence over CREWRIG_TLS_CA", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    const standard = bundle(world, "standard-ca.pem");
    const custom = bundle(world, "custom-ca.pem");

    const run = await world.run(
      dir,
      "setup",
      ["--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
      {
        env: { ...NO_BUNDLE, SSL_CERT_FILE: standard, CREWRIG_TLS_CA: custom },
      },
    );

    assert.equal(run.code, 0, run.out);
    const written = fs.readFileSync(tlsEnvFile(world), "utf8");
    assert.ok(written.includes("standard-ca.pem"), written);
    assert.ok(!written.includes("custom-ca.pem"), written);
  });

  test("with only CREWRIG_TLS_CA set, the variable alone makes the run offer delegation", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(
      dir,
      "setup",
      ["--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
      {
        env: { ...NO_BUNDLE, CREWRIG_TLS_CA: bundle(world) },
      },
    );

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /Custom CA trust configured/);
  });
});

describe("spec 0319 R10: a bad CREWRIG_TLS_CA is ignored with one warning and never changes the exit code", () => {
  const CASES: ReadonlyArray<readonly [string, (world: World) => string, RegExp]> = [
    ["a missing file", (world) => path.join(world.rig.root, "no-such-ca.pem"), /cannot be read/],
    ["a directory", (world) => world.rig.root, /cannot be read/],
    [
      "a value that holds a line feed",
      (world) => `${bundle(world)}\nexport X=1`,
      /control or bidirectional/,
    ],
    [
      "a value that holds U+202E",
      (world) => `${bundle(world)}${String.fromCodePoint(0x202e)}pem.`,
      /control or bidirectional/,
    ],
    [
      "a value that holds ESC",
      (world) => `${bundle(world)}${String.fromCodePoint(0x1b)}[2J`,
      /control or bidirectional/,
    ],
  ];

  for (const [label, value, defect] of CASES) {
    test(`${label}: exit 0, one warning naming the variable and the defect with the value escaped, nothing written for it`, async () => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const bad = value(world);

      const run = await world.run(
        dir,
        "setup",
        ["--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
        {
          env: { ...NO_BUNDLE, CREWRIG_TLS_CA: bad },
        },
      );

      assert.equal(run.code, 0, run.out);
      const warnings = warningsOf(run);
      assert.equal(warnings.length, 1, run.stderr);
      assert.match(warnings[0] ?? "", defect);
      // A control or bidirectional character never reaches a terminal raw, and the warning is one line.
      // eslint-disable-next-line no-control-regex
      assert.doesNotMatch(
        run.stderr,
        /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/,
      );
      assert.ok(!run.out.includes("export X=1\n"), "the value did not start a second line");
      if (fs.existsSync(tlsEnvFile(world))) {
        const written = fs.readFileSync(tlsEnvFile(world), "utf8");
        assert.ok(!written.includes("no-such-ca.pem"), written);
        assert.ok(!written.includes("export X=1"), written);
      }
      assertContentNeverPrinted(run);
    });
  }

  test("a relative value (named from the working directory) is ignored with one warning: it is not an absolute path", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    fs.writeFileSync(path.join(dir, "planted-ca.pem"), PEM);

    const run = await world.run(
      dir,
      "setup",
      ["--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
      { env: { ...NO_BUNDLE, CREWRIG_TLS_CA: "planted-ca.pem" } },
    );

    assert.equal(run.code, 0, run.out);
    assert.equal(warningsOf(run).length, 1, run.stderr);
    assert.match(warningsOf(run)[0] ?? "", /not an absolute local path/);
    assert.ok(
      !fs.existsSync(tlsEnvFile(world)) ||
        !fs.readFileSync(tlsEnvFile(world), "utf8").includes("planted-ca.pem"),
      "a path relative to the organization directory never reaches tls-env.sh",
    );
  });

  test("an empty CREWRIG_TLS_CA counts as unset: no warning", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude", [], {
      env: { ...NO_BUNDLE, CREWRIG_TLS_CA: "" },
    });

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(warningsOf(run), []);
  });

  test("TLS_DELEGATION=off declines the step before the variable is read: no warning", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude", [], {
      env: {
        ...NO_BUNDLE,
        TLS_DELEGATION: "off",
        CREWRIG_TLS_CA: path.join(world.rig.root, "missing.pem"),
      },
    });

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(warningsOf(run), []);
  });

  test("an unreadable file (no read permission) is ignored with the same warning", async (t) => {
    if (process.platform === "win32" || (process.getuid?.() ?? 1) === 0) {
      t.skip("permission bits do not apply to this user or platform");
      return;
    }
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    const ca = bundle(world);
    fs.chmodSync(ca, 0o000);

    const run = await world.run(
      dir,
      "setup",
      ["--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
      {
        env: { ...NO_BUNDLE, CREWRIG_TLS_CA: ca },
      },
    );

    assert.equal(run.code, 0, run.out);
    assert.equal(warningsOf(run).length, 1, run.stderr);
    assert.ok(
      !fs.existsSync(tlsEnvFile(world)) ||
        !fs.readFileSync(tlsEnvFile(world), "utf8").includes("corp-ca.pem"),
    );
  });
});

describe("spec 0315 R52: update starts the run that reads CREWRIG_TLS_CA", () => {
  test("update with a readable bundle writes the same tls-env.sh lines as setup and prints no content", async () => {
    const world = await newWorld(rigs, servers);
    const seed = world.makeOrg();
    assert.equal((await world.run(seed, "build")).code, 0, "caches the version root");
    const org = world.makeOrg({ gitignore: IGNORE_TEXT });
    const { clone } = withUpstream(world.rig, org);
    const ca = bundle(world);

    const run = await runEntryOf(
      world,
      world.versionRoot(),
      clone,
      ["update", "--cli", "claude", ...answerArgs({ "tls-delegation": "yes" })],
      { env: { ...NO_BUNDLE, CREWRIG_TLS_CA: ca } },
    );

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(warningsOf(run), []);
    const written = fs.readFileSync(tlsEnvFile(world), "utf8");
    assert.ok(written.includes("corp-ca.pem"), written);
    assertContentNeverPrinted(run);
  });

  test("update with a missing bundle exits as without the variable and warns once", async () => {
    const world = await newWorld(rigs, servers);
    const seed = world.makeOrg();
    assert.equal((await world.run(seed, "build")).code, 0, "caches the version root");
    const org = world.makeOrg({ gitignore: IGNORE_TEXT });
    const { clone } = withUpstream(world.rig, org);

    const run = await runEntryOf(
      world,
      world.versionRoot(),
      clone,
      ["update", "--cli", "claude", ...answerArgs({})],
      {
        env: {
          ...NO_BUNDLE,
          CREWRIG_TLS_CA: path.join(world.rig.root, "gone.pem"),
        },
      },
    );

    assert.equal(run.code, 0, run.out);
    assert.equal(warningsOf(run).length, 1, run.stderr);
    assert.ok(!fs.existsSync(tlsEnvFile(world)));
  });
});

describe("spec 0315 R52: build reads no TLS setting and still strips CREWRIG_TLS_CA", () => {
  test("build with a bad and with a good CREWRIG_TLS_CA exits 0 and mentions neither", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    for (const value of [path.join(world.rig.root, "gone.pem"), bundle(world)]) {
      const run = await world.run(dir, "build", [], {
        env: { ...NO_BUNDLE, CREWRIG_TLS_CA: value },
      });
      assert.equal(run.code, 0, run.out);
      assert.deepEqual(warningsOf(run), []);
      assert.ok(!fs.existsSync(tlsEnvFile(world)));
    }
  });
});
