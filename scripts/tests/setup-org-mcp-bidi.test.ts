// setup-org-mcp-bidi.test.ts — the escaping of bidirectional controls and of C0 and C1 characters in the dropped-member
// warning line (spec 0315 delta-09 R44), split from setup-org-mcp-shape.test.ts to keep both under the size limit.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import * as shape from "../lib/setup/org-mcp-claude-argv.ts";

const entry = (text: string): JsonValue => parseJson(text, "t");

describe("R44: droppedOrgMcpWarning escapes bidirectional controls and C0 and C1 characters", () => {
  it("R44: bidirectional controls of the source, the server and a member are written as \\u and four lower-case hex digits", () => {
    const line = shape.droppedOrgMcpWarning(
      "a\u202eb.json",
      "s\u2066v\u2069",
      ["m\u202e", "n\u202a\u202b\u202c\u202d", "o\u2067\u2068"],
      entry("{}"),
    );
    for (const escaped of [
      "\\u202e",
      "\\u202a",
      "\\u202b",
      "\\u202c",
      "\\u202d",
      "\\u2066",
      "\\u2067",
      "\\u2068",
      "\\u2069",
    ])
      assert.ok(line.includes(escaped), `${escaped}: ${line}`);
    assert.ok(line.includes("a\\u202eb.json"), "the source is escaped");
    assert.ok(line.includes("m\\u202e"), "the member name is escaped");
    assert.ok(!/[\u202a-\u202e\u2066-\u2069]/.test(line), JSON.stringify(line));
  });

  it("R44: the C0 and C1 escaping of the line stays \\xNN", () => {
    const line = shape.droppedOrgMcpWarning("f.json", "n\u0007\u0085", ["m\u001b"], entry("{}"));
    assert.ok(line.includes("\\x07") && line.includes("\\x85") && line.includes("\\x1b"), line);
  });
});
