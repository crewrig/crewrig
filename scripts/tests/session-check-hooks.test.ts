// session-check-hooks.test.ts — the session-check writer (spec 0246 R9, R11,
// the *Platform* item of R11; plan v4 steps 5 and 8, v3 step 9).
//
// Black box: scripts/session-check-hooks.ts runs as a child process against a
// scratch HOME (session-check-harness.ts). The coexistence cases drive the REAL
// session-recording and usage-capture writers of retired scripts/lib/usage-capture-optin.sh
// and the Antigravity transcript deploy of retired scripts/lib/common.sh, in both orders.
// The check's entry is recognised here by the plan's command template, written
// independently of the writer's own matcher.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  type Cli,
  CLIS,
  REPO,
  WRITER_TS,
  assertNoCliInvoked,
  hookCommand,
  makeSandbox,
  run,
  shq,
  writeFileDeep,
  type Sandbox,
} from "./lib/session-check-harness.ts";
import {
  ANTIGRAVITY_SESSION_CHECK,
  SESSION_CHECK_CHANNELS,
} from "../lib/mempalace-registration.ts";
import {
  type Obj,
  HOOK_NAME,
  registrable,
  hookFile,
  installedCheck,
  expectedCommand,
  checkHandlers,
  withoutCheck,
  readJson,
  backups,
  mode,
  writer,
  operatorDoc,
  withLookAlikes,
  REGISTRABLE,
} from "./lib/session-check-hooks-kit.ts";

describe("session-check writer: one entry, idempotent, backup-first, 0600 (R11)", () => {
  for (const cli of REGISTRABLE) {
    test(`${cli}: repeated register runs leave exactly one entry with the template command`, async () => {
      const sb = makeSandbox();
      const file = hookFile(sb, cli);

      for (let i = 0; i < 3; i++) assert.equal((await writer(sb, "register", cli)).status, 0);

      const doc = readJson(file);
      const ours = checkHandlers(cli, doc);
      assert.equal(ours.length, 1, JSON.stringify(doc));
      assert.equal(ours[0]?.command, expectedCommand(sb, cli));
      assert.equal(mode(file), 0o600);
      assert.deepEqual(
        backups(file),
        [],
        "a run that changes nothing must neither write nor back up",
      );
      assertNoCliInvoked(sb);
    });

    test(`${cli}: an existing file is backed up before the first write, at 0600`, async () => {
      const sb = makeSandbox();
      const file = hookFile(sb, cli);
      const before = `${JSON.stringify(operatorDoc(cli), null, 2)}\n`;
      writeFileDeep(file, before, 0o644);

      assert.equal((await writer(sb, "register", cli)).status, 0);

      const baks = backups(file);
      assert.equal(baks.length, 1);
      assert.equal(fs.readFileSync(baks[0] as string, "utf8"), before);
      assert.equal(mode(baks[0] as string), 0o600);
      assert.equal(mode(file), 0o600);
      assertNoCliInvoked(sb);
    });

    test(`${cli}: register then unregister preserves every other hook, look-alike and key`, async () => {
      const sb = makeSandbox();
      const file = hookFile(sb, cli);
      const original = withLookAlikes(sb, cli, operatorDoc(cli));
      writeFileDeep(file, JSON.stringify(original));

      assert.equal((await writer(sb, "register", cli)).status, 0);
      const registered = readJson(file);
      assert.equal(
        checkHandlers(cli, registered).filter((h) => h.command === expectedCommand(sb, cli)).length,
        1,
      );
      assert.equal(
        checkHandlers(cli, registered).length,
        checkHandlers(cli, original).length + 1,
        "a look-alike was lost",
      );
      assert.deepEqual(withoutCheck(cli, registered), withoutCheck(cli, original));

      assert.equal((await writer(sb, "unregister", cli)).status, 0);
      assert.deepEqual(readJson(file), original);
      assertNoCliInvoked(sb);
    });
  }

  test("each CLI's handler carries its own timeout key and unit (v1-F8)", async () => {
    const expected: Partial<Record<Cli, Obj>> = {
      claude: { timeout: 5 },
      gemini: { timeout: 5000, name: HOOK_NAME },
      copilot: { timeoutSec: 5 },
    };
    for (const cli of REGISTRABLE) {
      const sb = makeSandbox();
      assert.equal((await writer(sb, "register", cli)).status, 0);
      const doc = readJson(hookFile(sb, cli));
      const [h] = checkHandlers(cli, doc);
      for (const [k, v] of Object.entries(expected[cli] ?? {}))
        assert.equal(h?.[k], v, `${cli}.${k}`);
      if (cli === "claude") {
        const groups = (doc.hooks as Obj).SessionStart as Obj[];
        assert.ok(groups.some((g) => g.matcher === "" && (g.hooks as Obj[]).includes(h as Obj)));
      }
      if (cli === "copilot") {
        assert.equal(doc.version, 1);
        assert.ok(((doc.hooks as Obj).sessionStart as Obj[]).includes(h as Obj));
      }
    }
  });

  test("register antigravity installs the named hook on PreInvocation, beside the other named hooks", async () => {
    assert.ok(registrable("antigravity"), "ANTIGRAVITY_SESSION_CHECK.registered is expected true");
    const sb = makeSandbox();
    const file = hookFile(sb, "antigravity");
    const others = {
      "crewrig-mempalace-transcript": {
        Stop: [{ type: "command", command: "bash /x/mempalace-transcript.sh Stop" }],
      },
      "operator-hook": { PreInvocation: [{ type: "command", command: "echo op" }] },
    };
    writeFileDeep(file, JSON.stringify(others));

    assert.equal((await writer(sb, "register", "antigravity")).status, 0);
    assert.equal((await writer(sb, "register", "antigravity")).status, 0);

    const doc = readJson(file);
    assert.deepEqual(doc[HOOK_NAME], {
      PreInvocation: [{ type: "command", command: expectedCommand(sb, "antigravity"), timeout: 5 }],
    });
    assert.deepEqual(withoutCheck("antigravity", doc), others);
    assert.equal(mode(file), 0o600);
    assertNoCliInvoked(sb);
  });

  test("a hook file that is not a JSON object is refused and left byte-identical", async () => {
    for (const cli of REGISTRABLE) {
      for (const content of ["[]\n", '{"hooks": \n', ""]) {
        const sb = makeSandbox();
        const file = hookFile(sb, cli);
        writeFileDeep(file, content);

        const r = await writer(sb, "register", cli);

        assert.equal(r.status, 1, `${cli} ${JSON.stringify(content)}: ${r.stdout}${r.stderr}`);
        assert.equal(fs.readFileSync(file, "utf8"), content);
        assert.deepEqual(backups(file), []);
      }
    }
  });
});

describe("session-check writer: the installed copy (R9)", () => {
  test("register installs a private tree outside the checkout, and its command runs from there", async () => {
    const cli = REGISTRABLE[0];
    assert.ok(cli !== undefined, "no CLI is registrable: nothing installs the check");
    const sb = makeSandbox();

    assert.equal((await writer(sb, "register", cli)).status, 0);

    const root = path.dirname(installedCheck(sb));
    for (const rel of [
      "mempalace-session-check.ts",
      "lib/mempalace-registration.ts",
      "lib/session-check-throttle.ts",
    ]) {
      assert.equal(mode(path.join(root, rel)), 0o600, rel);
    }
    assert.equal(mode(root), 0o700);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")), {
      type: "module",
    });
    // No launcher in this HOME: the installed check must run and stay silent (R6).
    const command = checkHandlers(cli, readJson(hookFile(sb, cli)))[0]?.command as string;
    const r = await run("sh", ["-c", command], { env: sb.env() });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
    // And once the installed tree is gone, the same command is a silent success.
    fs.rmSync(root, { recursive: true });
    const gone = await run("sh", ["-c", command], { env: sb.env() });
    assert.deepEqual([gone.status, gone.stdout, gone.stderr], [0, "", ""]);
    assertNoCliInvoked(sb);
  });
});

describe("session-check writer: unsupported platform (spec 0246 R11, the Platform item)", () => {
  test("register gemini on win32 removes only the earlier entry", async () => {
    const sb = makeSandbox();
    const file = hookFile(sb, "gemini");
    const original = withLookAlikes(sb, "gemini", operatorDoc("gemini"));
    writeFileDeep(file, JSON.stringify(original));
    if (registrable("gemini")) {
      assert.equal((await writer(sb, "register", "gemini")).status, 0);
    } else {
      // Seed the earlier entry by hand when Gemini is not registrable here.
      const seeded = structuredClone(original);
      ((seeded.hooks as Obj).SessionStart as Obj[]).push({
        hooks: [
          {
            name: HOOK_NAME,
            type: "command",
            command: expectedCommand(sb, "gemini"),
            timeout: 5000,
          },
        ],
      });
      writeFileDeep(file, JSON.stringify(seeded));
    }
    assert.equal(
      checkHandlers("gemini", readJson(file)).filter(
        (h) => h.command === expectedCommand(sb, "gemini"),
      ).length,
      1,
    );

    const r = await writer(sb, "register", "gemini", "win32");

    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(readJson(file), original);
    assertNoCliInvoked(sb);
  });

  test("register on win32 creates no hook file and installs nothing, on every CLI", async () => {
    for (const cli of CLIS) {
      const sb = makeSandbox();

      const r = await writer(sb, "register", cli, "win32");

      assert.equal(r.status, 0, `${cli}: ${r.stderr}`);
      assert.equal(fs.existsSync(hookFile(sb, cli)), false, cli);
      assert.equal(fs.existsSync(installedCheck(sb)), false, cli);
    }
  });
});

// --- coexistence with the opt-in writers (R11, both orders × each answer) ------

/** The file the session-recording and usage-capture writers edit for a CLI. */

describe("committed manifests never carry the check (R11)", () => {
  test("no hooks/*-transcript-hooks.json or hooks/*-usage-capture-hooks.json names mempalace-session-check", () => {
    const dir = path.join(REPO, "hooks");
    const manifests = fs
      .readdirSync(dir)
      .filter((n) => /-(transcript|usage-capture)-hooks\.json$/.test(n));
    assert.ok(
      manifests.length >= 7,
      `expected the committed manifests, found ${manifests.join(", ")}`,
    );

    const offenders = manifests.filter((n) =>
      fs.readFileSync(path.join(dir, n), "utf8").includes("mempalace-session-check"),
    );

    assert.deepEqual(offenders, []);
  });
});
