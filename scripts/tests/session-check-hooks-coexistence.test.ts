// session-check-hooks-coexistence.test.ts — the coexistence group of the session-check writer (spec 0246 R9, R11,
// plan v4 steps 5 and 8, v3 step 9), half a: the check registered first, and the antigravity case. Half b
// (session-check-hooks-coexistence-b.test.ts) runs the opt-in writer first. The helpers are in
// lib/session-check-coexistence.ts; the writer groups are in session-check-hooks.test.ts.
//
// Black box: scripts/session-check-hooks.ts runs as a child process against a
// scratch HOME (session-check-harness.ts). The coexistence cases drive the REAL
// session-recording and usage-capture writers of retired scripts/lib/usage-capture-optin.sh
// and the Antigravity transcript deploy of retired scripts/lib/common.sh, in both orders.
// The check's entry is recognised here by the plan's command template, written
// independently of the writer's own matcher.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { assertNoCliInvoked, makeSandbox, writeFileDeep } from "./lib/session-check-harness.ts";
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
import { ANSWERS, optin, optinFile } from "./lib/session-check-coexistence.ts";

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
