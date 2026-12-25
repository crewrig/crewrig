// crewrig-org-hook-runner-verdicts.test.ts — the runner on a `pre-tool` hook that allows, denies, crashes, times out,
// prints garbage or has an altered copy, under on-error `allow` and `deny`, on the four CLIs (spec 0324 R5, R12, R15,
// R21). The expected answers are written out byte for byte rather than read from the runner's table, so that a changed
// form of a CLI fails here.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { VERDICTS, type Cli } from "../lib/org-hooks/verdict.ts";
import {
  CLIS,
  digestOf,
  HANG_TIMEOUT,
  makeCopy,
  markerOf,
  probeEnv,
  removeTmp,
  shellPayload,
  startShim,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => removeTmp(tmp));

const ALLOW: Readonly<Record<Cli, string>> = {
  claude: "",
  gemini: "",
  copilot: "",
  antigravity: '{"decision": "ask"}\n',
};

/** The deny of each CLI around a reason that needs no JSON escaping. */
const DENY: Readonly<Record<Cli, (reason: string) => string>> = {
  claude: (r) =>
    `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"${r}"}}\n`,
  gemini: (r) => `{"decision":"deny","reason":"${r}"}\n`,
  copilot: (r) => `{"permissionDecision":"deny","permissionDecisionReason":"${r}"}\n`,
  antigravity: (r) => `{"decision":"deny","reason":"${r}"}\n`,
};

interface Behaviour {
  readonly name: string;
  readonly mode: string;
  readonly timeout?: number;
  readonly altered?: true;
  /** The script's own decision, or the cause of an error under R12. */
  readonly expect: "allow" | { readonly deny: string } | { readonly error: string };
}

const BEHAVIOURS: readonly Behaviour[] = [
  { name: "allows", mode: "allow", expect: "allow" },
  { name: "allows with an empty output", mode: "silent", expect: "allow" },
  { name: "denies", mode: "deny", expect: { deny: "org-hook probe: denied by mode deny" } },
  { name: "crashes", mode: "throw", expect: { error: "it exited with status 3" } },
  {
    name: "times out",
    mode: "hang",
    timeout: HANG_TIMEOUT,
    expect: { error: `timed out after ${HANG_TIMEOUT} s` },
  },
  { name: "prints garbage", mode: "garbage", expect: { error: "its output is not a verdict" } },
  {
    name: "has an altered copy",
    mode: "deny",
    altered: true,
    expect: { error: "the installed copy does not match its digest" },
  },
];

describe(
  "pre-tool: each behaviour of a hook gets the CLI's exact answer (spec 0324 R5, R12, R15)",
  { concurrency: 8 },
  () => {
    for (const cli of CLIS) {
      for (const onError of ["allow", "deny"] as const) {
        for (const behaviour of BEHAVIOURS) {
          const id = `${behaviour.mode}-${behaviour.altered === true ? "altered-" : ""}${onError}`;
          test(`${cli}, on-error ${onError}: a hook that ${behaviour.name}`, async () => {
            const copy = makeCopy(path.join(tmp, id), cli, { timeout: behaviour.timeout ?? 10 });
            const marker = path.join(tmp, `${id}-${cli}.log`);
            const digest = digestOf(copy);
            if (behaviour.altered === true) {
              fs.appendFileSync(path.join(copy, "probe.mjs"), "\n// edited\n");
            }

            const run = await startShim([cli, "pre-tool", copy, digest, onError], {
              payload: shellPayload(cli, tmp, "echo ok"),
              env: probeEnv(marker, behaviour.mode),
            });

            const expect = behaviour.expect;
            let stdout = ALLOW[cli];
            let stderr = "";
            if (typeof expect === "object" && "deny" in expect) stdout = DENY[cli](expect.deny);
            if (typeof expect === "object" && "error" in expect) {
              const message = `crewrig: org hook probe: ${expect.error}`;
              if (onError === "deny") stdout = DENY[cli](message);
              stderr =
                onError === "deny"
                  ? `${message}; the call is refused (on-error deny)\n`
                  : `${message}; the call proceeds (on-error allow)\n`;
            }
            assert.equal(run.code, 0);
            assert.equal(run.stdout, stdout);
            assert.equal(run.stderr, stderr);
            assert.equal(markerOf(marker).length, behaviour.altered === true ? 0 : 1);
          });
        }
      }
    }
  },
);

describe("the event table: Copilot CLI pre-tool is a gap until measured (spec 0324 R4, R11)", () => {
  test("Copilot CLI has no pre-tool event in the table", () => {
    assert.equal(VERDICTS.copilot.events["pre-tool"], undefined);
  });

  test("the other CLIs keep the native pre-tool event of the matrix", () => {
    assert.equal(VERDICTS.claude.events["pre-tool"], "PreToolUse");
    assert.equal(VERDICTS.gemini.events["pre-tool"], "BeforeTool");
    assert.equal(VERDICTS.antigravity.events["pre-tool"], "PreToolUse");
  });

  test("the runner still answers a Copilot CLI pre-tool command line", async () => {
    const copy = makeCopy(path.join(tmp, "copilot-gap"), "copilot", { timeout: 10 });
    const marker = path.join(tmp, "copilot-gap.log");
    const run = await startShim(["copilot", "pre-tool", copy, digestOf(copy), "allow"], {
      payload: shellPayload("copilot", tmp, "echo ok"),
      env: probeEnv(marker, "allow"),
    });
    assert.equal(run.code, 0);
    assert.equal(run.stdout, ALLOW.copilot);
    assert.equal(markerOf(marker).length, 1);
  });
});
