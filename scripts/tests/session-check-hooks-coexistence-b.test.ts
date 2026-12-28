// session-check-hooks-coexistence-b.test.ts — the coexistence group of the session-check writer (spec 0246 R9, R11,
// plan v4 steps 5 and 8, v3 step 9), half b: the opt-in writer first, then the check registered. Half a
// (session-check-hooks-coexistence.test.ts) runs the check registered first, and the antigravity case. The
// helpers are in lib/session-check-coexistence.ts; the writer groups are in session-check-hooks.test.ts.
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

import { assertNoCliInvoked, makeSandbox } from "./lib/session-check-harness.ts";
import {
  registrable,
  hookFile,
  checkHandlers,
  withoutCheck,
  readJson,
  writer,
} from "./lib/session-check-hooks-kit.ts";
import { ANSWERS, optin, optinFile } from "./lib/session-check-coexistence.ts";

describe("session-check writer: coexistence with session recording and usage capture (R11)", () => {
  for (const cli of (["claude", "gemini", "copilot"] as const).filter(registrable)) {
    for (const answer of ANSWERS) {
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
});
