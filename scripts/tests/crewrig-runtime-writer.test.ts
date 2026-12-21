// crewrig-runtime-writer.test.ts — the terminal-safe output of the family commands (spec 0319 R8). The writer is
// exercised alone (every character of the classes, both forms), then through child.ts with a real fixture worker that
// spawns a GRANDCHILD writing the control characters to the pipes it inherits, and last through the launcher with an
// environment value that a module prints (`mempalace status` writes `MEMPALACE_MCP_HOST` into its endpoint line).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import {
  createWriter,
  escapeJson,
  escapeLine,
  escapeText,
  LINE_AND_ORDER_CONTROL,
} from "../lib/crewrig-cli/runtime/writer.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  childFixture,
  newRuntimeWorld,
  RAW_TERMINAL,
  requireIsolation,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

// First: no child is spawned unless its environment is isolated from the real account.
before(() => requireIsolation(rigs));

const hex = (code: number, width: number): string => code.toString(16).padStart(width, "0");
const BIDI = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
/** The line and paragraph separators and the direction marks: the other characters that R8 escapes. */
const SEPARATORS_AND_MARKS = [0x2028, 0x2029, 0x200e, 0x200f, 0x061c];
/** Every character that R8 escapes: C0 but the line feed, DEL, C1 and the bidirectional controls. */
const CONTROLS: number[] = [];
for (let code = 0; code <= 0x9f; code += 1) {
  if (code === 0x0a) continue;
  if (code <= 0x1f || code >= 0x7f) CONTROLS.push(code);
}
CONTROLS.push(...BIDI, ...SEPARATORS_AND_MARKS);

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

  test("every line or paragraph separator and direction mark (U+2028, U+2029, U+200E, U+200F, U+061C) becomes \\u and four lower-case digits", () => {
    for (const code of SEPARATORS_AND_MARKS) {
      assert.equal(
        escapeText(`a${String.fromCharCode(code)}b`),
        `a\\u${hex(code, 4)}b`,
        `U+${hex(code, 4)}`,
      );
    }
  });

  test("the line feed ends the line and is kept; the characters around the classes are not changed", () => {
    const text = "line one\nTést é ✓ 日本 😀 U+00A0:\u00a0 U+200B:\u200b U+200D:\u200d\n";

    assert.equal(escapeText(text), text);
  });

  test("escapeLine writes the line feed too, so a value echoed in a refusal stays on one line", () => {
    assert.equal(escapeLine("a\nb\u2028c\u202ed\u009be"), "a\\x0ab\\u2028c\\u202ed\\x9be");
    const all = String.fromCharCode(...CONTROLS) + "\n";

    assert.doesNotMatch(escapeLine(all), RAW_TERMINAL);
    assert.equal(escapeLine(all).includes("\n"), false);
  });

  test("the shared set is the R8 classes exactly: it matches each of them and nothing else in the basic plane", () => {
    for (let code = 0; code <= 0xffff; code += 1) {
      const expected =
        code <= 0x1f ||
        (code >= 0x7f && code <= 0x9f) ||
        code === 0x061c ||
        (code >= 0x200e && code <= 0x200f) ||
        (code >= 0x2028 && code <= 0x2029) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069);
      assert.equal(
        LINE_AND_ORDER_CONTROL.test(String.fromCharCode(code)),
        expected,
        `U+${hex(code, 4)}`,
      );
    }
  });

  test("a string that already holds a backslash is not altered, so the escape form stays one reading", () => {
    assert.equal(escapeText("C:\\x1b and \\u202e"), "C:\\x1b and \\u202e");
  });

  test("no escaped line holds a character that a terminal acts on", () => {
    const all = String.fromCharCode(...CONTROLS) + "\n";

    assert.doesNotMatch(escapeText(all), RAW_TERMINAL);
    assert.equal(escapeText(all).split("\n").length, 2);
  });
});

describe("R8, JSON lines: \\u00XX and \\uNNNN, the document stays valid and parses to the same value", () => {
  test("DEL, C1 and the bidirectional controls in a string value are written as \\u escapes and parse back unchanged", () => {
    const value = { project: `a\u007fb\u0085c\u009fd\u202ee\u2066f\u2069g`, path: "/tmp/ok", n: 3 };
    const line = JSON.stringify(value);

    const escaped = escapeJson(line);

    assert.deepEqual(JSON.parse(escaped), value);
    assert.doesNotMatch(escaped, RAW_TERMINAL);
    assert.ok(
      escaped.includes("\\u007f") && escaped.includes("\\u0085") && escaped.includes("\\u202e"),
      escaped,
    );
    assert.doesNotMatch(escaped, /\\x[0-9a-f]{2}/);
  });

  test("the line and paragraph separators and the direction marks in a string value are \\u escapes and parse back unchanged", () => {
    const value = { project: "a\u2028b\u2029c\u200ed\u200fe\u061cf", n: 1 };

    const escaped = escapeJson(JSON.stringify(value));

    assert.deepEqual(JSON.parse(escaped), value);
    assert.doesNotMatch(escaped, RAW_TERMINAL);
    assert.ok(escaped.includes("\\u2028") && escaped.includes("\\u061c"), escaped);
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
    const ack = path.join(world.newDir("prompt-ack"), "prompt-seen");
    const seen: string[] = [];

    // The child holds at `waitFile` until the sink has the prompt, so the prompt can only have arrived
    // while the child was still running: the order is the proof, not a time threshold. A writer that
    // held the prompt back until the child ended would deadlock the child, which gives up with exit 9.
    const result = await fixture.runChild(
      [{ out: "Continue? [y/N] " }, { waitFile: ack }, { exit: 0 }],
      {
        out: (text) => {
          seen.push(text);
          if (text.includes("Continue?")) fs.writeFileSync(ack, "");
        },
        err: () => undefined,
      },
    );

    const prompt = seen.find((text) => text.includes("Continue?"));
    assert.equal(result, 0, "the prompt was not handed over before the child ended");
    assert.ok(prompt !== undefined, "the prompt never arrived");
    assert.ok(!prompt.includes("\n"));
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
    assert.doesNotMatch(out.join(""), RAW_TERMINAL);
    assert.doesNotMatch(err.join(""), RAW_TERMINAL);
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
    assert.doesNotMatch(lines[0] ?? "", RAW_TERMINAL);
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
    assert.doesNotMatch(run.stdout, RAW_TERMINAL);
    assert.doesNotMatch(run.stderr, RAW_TERMINAL);
  });
});
