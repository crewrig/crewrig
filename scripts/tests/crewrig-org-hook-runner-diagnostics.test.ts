// crewrig-org-hook-runner-diagnostics.test.ts — nothing from the standard input appears in a diagnostic (spec 0324 R19,
// R21): a unique marker is put in the command, a tool argument, the session id, the working directory and the script's
// standard error and output, on each error path; neither stream of the runner may carry it.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { INPUT_LIMIT } from "../lib/org-hooks/payload.ts";
import {
  digestOf,
  endRecordedPid,
  HANG_TIMEOUT,
  makeScriptCopy,
  removeTmp,
  startShim,
  tmp,
  type Run,
} from "./lib/org-hook-smoke.ts";

after(() => removeTmp(tmp));

const MARK = "Zq7-SECRET-4f9c1e";

/** A script that records it was given the marker, echoes its input to stderr, then behaves as `tail` says. */
const script = (seen: string, tail: string): string => `
import fs from "node:fs";
let input = "";
for await (const chunk of process.stdin) input += chunk;
fs.writeFileSync(${JSON.stringify(seen)}, String(input.includes(${JSON.stringify(MARK)})));
fs.writeFileSync(${JSON.stringify(`${seen}.pid`)}, String(process.pid));
process.stderr.write("${MARK} " + input);
${tail}
`;

const claude = (toolInput: unknown, extra: Record<string, unknown> = {}): string =>
  JSON.stringify({
    session_id: MARK,
    cwd: path.join(tmp, MARK),
    tool_name: "Bash",
    tool_input: toolInput,
    ...extra,
  });

const marked = claude({ command: `echo ${MARK}`, description: MARK });

interface Case {
  readonly name: string;
  readonly payload: string;
  readonly tail?: string;
  readonly timeout?: number;
  readonly event?: "session-end";
  readonly altered?: true;
  /** The script runs, so it must have been given the marker: the control that the case can bite. */
  readonly runs?: true;
}

const deep = `${"[".repeat(100_000)}${"]".repeat(100_000)}`;

const CASES: readonly Case[] = [
  { name: "a crash of the script", payload: marked, tail: "process.exit(3);", runs: true },
  {
    name: "an uncaught error of the script",
    payload: marked,
    tail: "throw new Error(input);",
    runs: true,
  },
  {
    name: "an output that is not JSON",
    payload: marked,
    tail: "process.stdout.write(input + ' x');",
    runs: true,
  },
  {
    name: "an output that is no verdict",
    payload: marked,
    tail: "process.stdout.write(input);",
    runs: true,
  },
  {
    name: "a timeout",
    payload: marked,
    tail: "setInterval(() => {}, 1000);",
    timeout: HANG_TIMEOUT,
    runs: true,
  },
  {
    name: "a failing session-end script",
    payload: marked,
    tail: "process.exit(3);",
    event: "session-end",
    runs: true,
  },
  { name: "an altered copy", payload: marked, altered: true },
  { name: "a payload that is not JSON", payload: `${MARK} {"command": "${MARK}"` },
  { name: "a payload that names no tool", payload: JSON.stringify({ tool_input: MARK }) },
  { name: "a payload that is not an object", payload: JSON.stringify([MARK]) },
  { name: "a shell command that is not a string", payload: claude({ command: [MARK] }) },
  {
    name: "an oversized call",
    payload: claude({ command: MARK }, { pad: "a".repeat(INPUT_LIMIT) }),
  },
  {
    name: "a call nested too deeply",
    payload: `{"cwd":"/","tool_name":"Bash","tool_input":{"command":"${MARK}","z":${deep}}}`,
  },
];

/** Both streams without the marker, and exactly one diagnostic line. */
function assertSilentAboutInput(run: Run): void {
  assert.ok(!run.stderr.includes(MARK), run.stderr);
  assert.ok(!run.stdout.includes(MARK), run.stdout);
  assert.match(run.stderr, /^crewrig: org hook probe: [^\n]+\n$/);
}

describe(
  "no diagnostic carries anything from the standard input (spec 0324 R19)",
  { concurrency: 8 },
  () => {
    CASES.forEach((scenario, index) => {
      for (const onError of ["allow", "deny"] as const) {
        test(`${scenario.name}, on-error ${onError}`, async () => {
          const base = path.join(tmp, `case-${index}-${onError}`);
          const seen = `${base}.seen`;
          const copy = makeScriptCopy(
            base,
            "claude",
            { "main.mjs": script(seen, scenario.tail ?? "") },
            { main: "main.mjs", timeout: scenario.timeout },
          );
          const digest = digestOf(copy);
          if (scenario.altered === true) fs.appendFileSync(path.join(copy, "main.mjs"), "\n//\n");

          try {
            const run = await startShim(
              ["claude", scenario.event ?? "pre-tool", copy, digest, onError],
              { payload: scenario.payload },
            );

            assertSilentAboutInput(run);
            if (scenario.runs === true) assert.equal(fs.readFileSync(seen, "utf8"), "true");
            else assert.equal(fs.existsSync(seen), false);
          } finally {
            // The runner ends a script at its timeout without waiting for it: the script's own pid is ended here.
            await endRecordedPid(`${seen}.pid`);
          }
        });
      }
    });
  },
);
