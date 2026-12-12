// crewrig-runtime-writer.test.ts — the terminal-safe output of the family commands (spec 0319 R8). The writer is
// exercised alone (every character of the classes, both forms), then through child.ts with a real fixture worker that
// spawns a GRANDCHILD writing the control characters to the pipes it inherits, and last through the launcher with an
// environment value that a module prints (`mempalace status` writes `MEMPALACE_MCP_HOST` into its endpoint line).

import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { createWriter, escapeJson, escapeText } from "../lib/crewrig-cli/runtime/writer.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { childFixture, newRuntimeWorld, requireIsolation } from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

const hex = (code: number, width: number): string => code.toString(16).padStart(width, "0");
const BIDI = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
/** Every character that R8 escapes: C0 but the line feed, DEL, C1 and the bidirectional controls. */
const CONTROLS: number[] = [];
for (let code = 0; code <= 0x9f; code += 1) {
  if (code === 0x0a) continue;
  if (code <= 0x1f || code >= 0x7f) CONTROLS.push(code);
}
CONTROLS.push(...BIDI);

/** The raw characters R8 forbids on a terminal line, as a pattern (the line feed is the terminator, so not one). */
const RAW = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

describe("R8, text lines: \\xNN up to U+009F, \\uNNNN for the bidirectional controls", () => {
  test("every C0 character but LF, DEL and every C1 character becomes \\x and two lower-case digits", () => {
    for (const code of CONTROLS.filter((c) => c <= 0x9f)) {
      assert.equal(
        escapeText(`a${String.fromCharCode(code)}b`),
        `a\\x${hex(code, 2)}b`,
        `U+${hex(code, 4)}`,
      );
    }
  });

  test("every bidirectional control (U+202A to U+202E, U+2066 to U+2069) becomes \\u and four lower-case digits", () => {
    for (const code of BIDI) {
      assert.equal(
        escapeText(`a${String.fromCharCode(code)}b`),
        `a\\u${hex(code, 4)}b`,
        `U+${hex(code, 4)}`,
      );
    }
  });

  test("the line feed ends the line and is kept; the characters around the classes are not changed", () => {
    const text = "line one\nTést é ✓ 日本 😀 U+00A0:\u00a0 U+2028:\u2028 U+200E:\u200e\n";

    assert.equal(escapeText(text), text);
  });

  test("a string that already holds a backslash is not altered, so the escape form stays one reading", () => {
    assert.equal(escapeText("C:\\x1b and \\u202e"), "C:\\x1b and \\u202e");
  });

  test("no escaped line holds a character that a terminal acts on", () => {
    const all = String.fromCharCode(...CONTROLS) + "\n";

    assert.doesNotMatch(escapeText(all), RAW);
    assert.equal(escapeText(all).split("\n").length, 2);
  });
});

describe("R8, JSON lines: \\u00XX and \\uNNNN, the document stays valid and parses to the same value", () => {
  test("DEL, C1 and the bidirectional controls in a string value are written as \\u escapes and parse back unchanged", () => {
    const value = { project: `a\u007fb\u0085c\u009fd\u202ee\u2066f\u2069g`, path: "/tmp/ok", n: 3 };
    const line = JSON.stringify(value);

    const escaped = escapeJson(line);

    assert.deepEqual(JSON.parse(escaped), value);
    assert.doesNotMatch(escaped, RAW);
    assert.ok(
      escaped.includes("\\u007f") && escaped.includes("\\u0085") && escaped.includes("\\u202e"),
      escaped,
    );
    assert.doesNotMatch(escaped, /\\x[0-9a-f]{2}/);
  });

  test("every character of the classes, one per line, parses back to the same value", () => {
    for (const code of CONTROLS) {
      const value = { text: `x${String.fromCharCode(code)}y` };

      const parsed = JSON.parse(escapeJson(JSON.stringify(value))) as { text: string };

      assert.equal(parsed.text, value.text, `U+${hex(code, 4)}`);
    }
  });

  test("a JSON stream and a text stream never share a form: one form per line", () => {
    const sinkOut: string[] = [];
    const sinkErr: string[] = [];
    const out = createWriter((t) => sinkOut.push(t), "json");
    const err = createWriter((t) => sinkErr.push(t), "text");

    out.write(`${JSON.stringify({ k: "\u0085\u202e" })}\n`);
    err.write("warning \u0085\u202e\n");

    assert.equal(sinkOut.join(""), '{"k":"\\u0085\\u202e"}\n');
    assert.equal(sinkErr.join(""), "warning \\x85\\u202e\n");
  });
});

describe("R8, a prompt without a line feed is flushed as it arrives", () => {
  test("the writer hands each write to the sink at once, escaped, without waiting for a line feed", () => {
    const seen: string[] = [];
    const writer = createWriter((t) => seen.push(t), "text");

    writer.write("Import the history? [y/N] \u001b[0m");

    assert.deepEqual(seen, ["Import the history? [y/N] \\x1b[0m"]);
  });

  test("through a child: the prompt reaches the sink while the child is still waiting for an answer", async () => {
    const world = rigs.make();
    const fixture = await childFixture(world);
    const arrivals: Array<{ text: string; at: number }> = [];
    const started = performance.now();

    const result = await fixture.runChild(
      [{ out: "Continue? [y/N] " }, { sleep: 1200 }, { exit: 0 }],
      {
        out: (text) => arrivals.push({ text, at: performance.now() - started }),
        err: () => undefined,
      },
    );

    const prompt = arrivals.find((a) => a.text.includes("Continue?"));
    assert.equal(result, 0);
    assert.ok(prompt !== undefined, "the prompt never arrived");
    assert.ok(
      prompt.at < 1000,
      `the prompt waited ${Math.round(prompt.at)} ms for the child to end`,
    );
    assert.ok(!prompt.text.includes("\n"));
  });
});

describe("R8, a grandchild of the worker reaches the terminal only through the writer", () => {
  test("U+202E and U+009B written to the inherited standard output are escaped; standard error stays separate", async () => {
    const fixture = await childFixture(rigs.make());
    const out: string[] = [];
    const err: string[] = [];

    const result = await fixture.runChild(
      [
        {
          gc: {
            out: "project \u202eevil\u009b2J\n",
            err: "failure \u0085 \u001b]0;title\u0007 \u2066x\n",
          },
        },
        { out: "own line\n" },
        { exit: 0 },
      ],
      { out: (t) => out.push(t), err: (t) => err.push(t) },
    );

    assert.equal(result, 0);
    assert.equal(out.join(""), "project \\u202eevil\\x9b2J\nown line\n");
    assert.equal(err.join(""), "failure \\x85 \\x1b]0;title\\x07 \\u2066x\n");
    assert.doesNotMatch(out.join(""), RAW);
    assert.doesNotMatch(err.join(""), RAW);
  });

  test("a grandchild's JSON stream line still parses to the same value on a JSON-mode standard output", async () => {
    const fixture = await childFixture(rigs.make());
    const value = { project: "p\u202eq\u009br", n: 1 };
    const out: string[] = [];

    await fixture.runChild(
      [{ gc: { out: `${JSON.stringify(value)}\n` } }, { exit: 0 }],
      { out: (t) => out.push(t), err: () => undefined },
      "json",
    );

    const lines = out.join("").split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0] ?? ""), value);
    assert.doesNotMatch(lines[0] ?? "", RAW);
  });
});

describe("R8, through the launcher: an environment value that a module prints is escaped", () => {
  test("`mempalace status` writes the host it was given with U+202E and U+009B as escapes, on standard output", async () => {
    const world = await newRuntimeWorld(rigs, servers);

    // Read-only, but it queries the machine's own service manager: opted in on purpose (runtime-rig.ts, assertLauncherRunIsSafe).
    const run = await world.run(["mempalace", "status"], {
      allowRealServiceManagerReadOnly: true,
      env: { MEMPALACE_MCP_HOST: "127.0.0.1\u202e\u009b2J", MEMPALACE_MCP_PORT: "9" },
    });

    assert.equal(run.code, 1, run.out);
    assert.match(run.stdout, /endpoint: http:\/\/127\.0\.0\.1\\u202e\\x9b2J:9\/mcp/);
    assert.doesNotMatch(run.stdout, RAW);
    assert.doesNotMatch(run.stderr, RAW);
  });
});
