// session-check-hooks-coexistence.test.ts — the coexistence group of the session-check writer (spec 0246 R9, R11,
// plan v4 steps 5 and 8, v3 step 9); the writer groups are in session-check-hooks.test.ts.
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
  HOOK_NAME,
  registrable,
  hookFile,
  expectedCommand,
  checkHandlers,
  withoutCheck,
  readJson,
  writer,
} from "./lib/session-check-hooks-kit.ts";

function optinFile(sb: Sandbox, cli: Exclude<Cli, "antigravity">): string {
  if (cli === "copilot")
    return path.join(sb.home, ".copilot", "hooks", "copilot-transcript-hooks.json");
  return hookFile(sb, cli);
}

const ANSWERS = ["sr-accept", "uc-yes", "uc-no", "uc-cancel", "uc-keep", "uc-remove"] as const;
type Answer = (typeof ANSWERS)[number];

/** One opt-in step as the setup runs it, through the usage-capture entry. */
function optin(sb: Sandbox, cli: Exclude<Cli, "antigravity">, answer: Answer): void {
  const cfg = optinFile(sb, cli);
  const entry = path.join(REPO, "scripts", "usage-capture-optin.ts");
  const manifest = path.join(REPO, "hooks", `${cli}-transcript-hooks.json`);
  const node = (...args: string[]): string => {
    const r = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", entry, ...args],
      { env: sb.env(), encoding: "utf8", cwd: sb.root },
    );
    assert.equal(r.status, 0, `${cli} ${answer} ${args[0]}: ${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  const apply = (ans: string): void => {
    node("apply", cli, cfg, REPO, node("state", cli, cfg), ans);
  };
  if (answer === "sr-accept") {
    fs.mkdirSync(path.dirname(cfg), { recursive: true });
    node("merge-session-recording-hooks", cli, cfg, manifest);
  } else if (answer === "uc-yes") apply("yes");
  else if (answer === "uc-no") apply("no");
  else if (answer === "uc-cancel") apply("");
  else if (answer === "uc-keep") {
    apply("yes");
    apply("keep");
  } else {
    apply("yes");
    apply("remove");
  }
}

describe("session-check writer: coexistence with session recording and usage capture (R11)", () => {
  for (const cli of (["claude", "gemini", "copilot"] as const).filter(registrable)) {
    for (const answer of ANSWERS) {
      test(`${cli} ${answer}: check registered first, opt-in writer second, entry untouched`, async () => {
        const sb = makeSandbox();
        assert.equal((await writer(sb, "register", cli)).status, 0);
        const ours = checkHandlers(cli, readJson(hookFile(sb, cli)));

        optin(sb, cli, answer);

        assert.deepEqual(checkHandlers(cli, readJson(hookFile(sb, cli))), ours);
        if (cli === "copilot" && fs.existsSync(optinFile(sb, cli))) {
          assert.deepEqual(checkHandlers(cli, readJson(optinFile(sb, cli))), []);
        }
        assertNoCliInvoked(sb);
      });

      test(`${cli} ${answer}: opt-in writer first, check registered second, opt-in entries untouched`, async () => {
        const sb = makeSandbox();
        optin(sb, cli, answer);
        const before = fs.existsSync(optinFile(sb, cli)) ? readJson(optinFile(sb, cli)) : null;

        assert.equal((await writer(sb, "register", cli)).status, 0);

        const after = readJson(hookFile(sb, cli));
        assert.equal(checkHandlers(cli, after).length, 1);
        if (cli === "copilot") {
          assert.deepEqual(before === null ? null : readJson(optinFile(sb, cli)), before);
        } else if (before !== null) {
          assert.deepEqual(withoutCheck(cli, after), before);
        }
        assertNoCliInvoked(sb);
      });
    }
  }

  test(`antigravity: register ${registrable("antigravity") ? "keeps one entry" : "removes only the earlier entry (R8 fallback)"} beside the transcript hooks`, async () => {
    const sb = makeSandbox();
    const target = hookFile(sb, "antigravity");
    const others = {
      "crewrig-mempalace-transcript": {
        Stop: [{ type: "command", command: "bash /x/mempalace-transcript.sh Stop" }],
      },
      "operator-hook": { PreInvocation: [{ type: "command", command: "echo op" }] },
    };
    const seeded = {
      ...others,
      [HOOK_NAME]: {
        PreInvocation: [
          { type: "command", command: expectedCommand(sb, "antigravity"), timeout: 5 },
        ],
      },
    };
    writeFileDeep(target, JSON.stringify(seeded));

    assert.equal((await writer(sb, "register", "antigravity")).status, 0);

    const doc = readJson(target);
    if (registrable("antigravity")) {
      assert.equal(checkHandlers("antigravity", doc).length, 1);
      assert.deepEqual(withoutCheck("antigravity", doc), others);
    } else {
      assert.deepEqual(doc, others);
    }
    assertNoCliInvoked(sb);
  });
});
