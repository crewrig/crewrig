// crewrig-org-hook-runner-session-end.test.ts — a `session-end` hook that fails changes nothing (spec 0324 R5, R12,
// R21): exit 0 and no standard output, whatever on-error says, with one line on standard error naming the hook and the
// cause; what the script writes is never read as a verdict.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import {
  CLIS,
  digestOf,
  HANG_TIMEOUT,
  makeCopy,
  markerOf,
  probeEnv,
  removeTmp,
  startShim,
  tmp,
} from "./lib/org-hook-smoke.ts";

after(() => removeTmp(tmp));

const payload = (): string => JSON.stringify({ session_id: "s9", sessionId: "s9", cwd: tmp });

interface Failure {
  readonly name: string;
  readonly mode: string;
  readonly cause: string;
  /** The manifest timeout of the case; the fixture default when absent. */
  readonly timeout?: number;
}

const FAILURES: readonly Failure[] = [
  { name: "exits with a status", mode: "throw", cause: "it exited with status 3" },
  {
    name: "times out",
    mode: "hang",
    timeout: HANG_TIMEOUT,
    cause: `timed out after ${HANG_TIMEOUT} s`,
  },
  {
    name: "has an altered copy",
    mode: "allow",
    cause: "the installed copy does not match its digest",
  },
];

const IGNORED = ["garbage", "deny"] as const;

describe("session-end: the session is never changed", { concurrency: 8 }, () => {
  for (const cli of CLIS) {
    for (const failure of FAILURES) {
      test(`${cli}: a script that ${failure.name} is one line, exit 0, and no output`, async () => {
        const copy = makeCopy(path.join(tmp, `end-${failure.mode}`), cli, {
          timeout: failure.timeout ?? 10,
        });
        const marker = path.join(tmp, `end-${failure.mode}-${cli}.log`);
        const digest = digestOf(copy);
        if (failure.mode === "allow") {
          fs.appendFileSync(path.join(copy, "probe.mjs"), "\n// edited\n");
        }

        const run = await startShim([cli, "session-end", copy, digest, "deny"], {
          payload: payload(),
          env: probeEnv(marker, failure.mode),
        });

        assert.equal(run.code, 0);
        assert.equal(run.stdout, "");
        assert.equal(
          run.stderr,
          `crewrig: org hook probe: ${failure.cause}; the session is unchanged\n`,
        );
        assert.equal(markerOf(marker).length, failure.mode === "allow" ? 0 : 1);
      });
    }

    for (const mode of IGNORED) {
      test(`${cli}: what a script writes is ignored (${mode}): no output and no line`, async () => {
        const copy = makeCopy(path.join(tmp, `ignored-${mode}`), cli);
        const marker = path.join(tmp, `ignored-${mode}-${cli}.log`);

        const run = await startShim([cli, "session-end", copy, digestOf(copy), "deny"], {
          payload: payload(),
          env: probeEnv(marker, mode),
        });

        assert.equal(run.code, 0);
        assert.equal(run.stdout, "");
        assert.equal(run.stderr, "");
        assert.equal(markerOf(marker)[0]?.["event"], "session-end");
      });
    }
  }
});
