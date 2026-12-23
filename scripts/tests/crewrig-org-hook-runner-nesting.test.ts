// crewrig-org-hook-runner-nesting.test.ts — the nesting limit of a pre-tool call (spec 0324 R12): the native arguments of a
// call may nest up to 200 levels, the arguments value itself counting as level 1, and a deeper call is refused whatever
// on-error says. Copilot CLI sends its arguments as JSON text, and the depth is measured once that text is parsed.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { NESTING_LIMIT, nestingDepth } from "../lib/org-hooks/payload.ts";
import { VERDICTS } from "../lib/org-hooks/verdict.ts";
import { digestOf, makeCopy, markerOf, probeEnv, runShim, tmp } from "./lib/org-hook-smoke.ts";

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const NESTED = "the call is nested too deeply to be handed to the script";

/** Arguments with `command` at the top, and `levels` levels of nesting in all, the arguments value counted as level 1. */
function nestedArguments(levels: number, command: string): Record<string, unknown> {
  let inner: unknown = "leaf";
  for (let wraps = 1; wraps < levels; wraps += 1) inner = { next: inner };
  return { command, next: inner };
}

/** A shell call whose arguments nest `levels` deep, in the payload shape of its CLI. */
function deepCall(cli: "claude" | "copilot", levels: number): string {
  const args = nestedArguments(levels, "echo ok");
  if (cli === "copilot") {
    return JSON.stringify({ cwd: tmp, toolName: "bash", toolArgs: JSON.stringify(args) });
  }
  return JSON.stringify({ cwd: tmp, tool_name: "Bash", tool_input: args });
}

/** The reason of a deny answer, whatever the CLI's form. */
function reasonOf(stdout: string): string {
  const value = JSON.parse(stdout) as {
    reason?: string;
    permissionDecisionReason?: string;
    hookSpecificOutput?: { permissionDecisionReason: string };
  };
  return (
    value.reason ??
    value.permissionDecisionReason ??
    value.hookSpecificOutput?.permissionDecisionReason ??
    ""
  );
}

describe("a call whose arguments nest up to 200 levels reaches the script (spec 0324 R12)", () => {
  for (const cli of ["claude", "copilot"] as const) {
    test(`${cli}: arguments nested 200 levels are handed to the script, which runs`, () => {
      const copy = makeCopy(path.join(tmp, `reach-${cli}`), cli);
      const marker = path.join(tmp, `reach-${cli}.log`);
      const run = runShim([cli, "pre-tool", copy, digestOf(copy), "deny"], {
        payload: deepCall(cli, 200),
        env: probeEnv(marker, "allow"),
      });
      assert.equal(run.stdout, VERDICTS[cli].allow);
      assert.equal(run.stderr, "");
      assert.equal(markerOf(marker).length, 1);
      assert.equal(markerOf(marker)[0]?.["toolName"], cli === "copilot" ? "bash" : "Bash");
    });
  }
});

describe("a call whose arguments nest 201 levels is refused, whatever on-error says (spec 0324 R12)", () => {
  for (const cli of ["claude", "copilot"] as const) {
    for (const onError of ["allow", "deny"] as const) {
      test(`${cli}, on-error ${onError}: arguments nested 201 levels are refused, naming the cause`, () => {
        const copy = makeCopy(path.join(tmp, `refuse-${cli}-${onError}`), cli);
        const marker = path.join(tmp, `refuse-${cli}-${onError}.log`);
        const run = runShim([cli, "pre-tool", copy, digestOf(copy), onError], {
          payload: deepCall(cli, 201),
          env: probeEnv(marker, "allow"),
        });
        assert.equal(run.stdout, VERDICTS[cli].deny(reasonOf(run.stdout)));
        assert.ok(reasonOf(run.stdout).includes(NESTED), reasonOf(run.stdout));
        assert.match(
          run.stderr,
          /nested too deeply to be handed to the script; the call is refused/,
        );
        assert.deepEqual(markerOf(marker), []);
      });
    }
  }
});

describe("the limit applies to every call the tools filter lets through (spec 0324 R6, R12)", () => {
  for (const [label, tool, tools, refused] of [
    ["a non-shell call under tools: any is refused", "Write", "any", true],
    ["a shell call under tools: shell is refused", "Bash", "shell", true],
    [
      "a non-shell call under tools: shell is not refused: the hook does not see it",
      "Write",
      "shell",
      false,
    ],
  ] as const) {
    test(`201 levels: ${label}`, () => {
      const id = `filter-${tool}-${tools}`;
      const copy = makeCopy(path.join(tmp, id), "claude", { tools });
      const marker = path.join(tmp, `${id}.log`);
      const run = runShim(["claude", "pre-tool", copy, digestOf(copy), "allow"], {
        payload: JSON.stringify({
          cwd: tmp,
          tool_name: tool,
          tool_input: nestedArguments(201, "echo ok"),
        }),
        env: probeEnv(marker, "deny"),
      });
      if (refused) {
        assert.ok(reasonOf(run.stdout).includes(NESTED), run.stdout);
      } else {
        assert.equal(run.stdout, VERDICTS.claude.allow);
        assert.equal(run.stderr, "");
      }
      assert.deepEqual(markerOf(marker), []);
    });
  }
});

describe("nestingDepth counts the arguments value as level 1, and walks without recursion (spec 0324 R12)", () => {
  test("the limit is 200 levels", () => {
    assert.equal(NESTING_LIMIT, 200);
  });

  test("a scalar has no level; an empty object or array has one; each object or array inside adds one", () => {
    assert.equal(nestingDepth("x"), 0);
    assert.equal(nestingDepth(null), 0);
    assert.equal(nestingDepth({}), 1);
    assert.equal(nestingDepth([]), 1);
    assert.equal(nestingDepth({ a: { b: "x" } }), 2);
    assert.equal(nestingDepth([[], { a: [1] }]), 3);
  });

  test("the arguments of the 200-level call measure 200", () => {
    assert.equal(nestingDepth(nestedArguments(200, "echo ok")), 200);
  });

  test("a value nested 100000 levels is measured without recursion", () => {
    let value: unknown = "leaf";
    for (let level = 0; level < 100_000; level += 1) value = [value];
    assert.equal(nestingDepth(value), 100_000);
  });
});
