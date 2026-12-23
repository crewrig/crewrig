// setup-legacy-seqthink.test.ts — the recogniser and the document filters of legacy-seqthink.ts (issue #2551,
// spec 0089 R12): an entry is removed only when it is exactly a shape an earlier CrewRig setup wrote for the
// `sequentialthinking` server, with the key set of the CLI's writer (spelled out below, not derived).

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import type { Cli } from "../lib/setup/context.ts";
import {
  SEQTHINK_PACKAGE,
  dropCrewrigSeqthink,
  dropGeminiSeqthink,
  isCrewrigSeqthinkEntry,
  removedSeqthinkLine,
} from "../lib/setup/legacy-seqthink.ts";

const PKG = SEQTHINK_PACKAGE;
const CLIS: readonly Cli[] = ["claude", "copilot", "antigravity", "gemini"];
const NPXS = ["npx", "npx.cmd"] as const;

/** The entry as the CLI's writer stores it, for the given argv (command first). */
function entryOf(cli: Cli, argv: readonly string[]): string {
  const [command, ...args] = argv;
  switch (cli) {
    case "claude":
      return JSON.stringify({ type: "stdio", command, args, env: {} });
    case "copilot":
      return JSON.stringify({ type: "stdio", command, args });
    default:
      return JSON.stringify({ command, args });
  }
}

const parse = (text: string): JsonValue => parseJson(text, "entry.json");
const recognised = (cli: Cli, text: string): boolean => isCrewrigSeqthinkEntry(cli, parse(text));

/** Every argv the module recognises: F2 and F3, both npx spellings, every wrapper-path style. */
const F2_PATHS = [
  "/srv/a/crewrig/scripts/lib/tls-exec.sh",
  "C:\\src\\crewrig\\scripts\\lib\\tls-exec.sh",
];
const F3_PATHS = [
  "/srv/a/crewrig/scripts/tls-exec.ts",
  "C:\\src\\crewrig\\scripts\\tls-exec.ts",
  "C:/src/crewrig/scripts/tls-exec.ts",
  "C:\\Users\\a\\.crewrig\\tls-exec.ts",
  "/srv/a/.crewrig/tls-exec.ts",
];

describe("a shipped entry is recognised", () => {
  for (const cli of CLIS) {
    for (const npx of NPXS) {
      for (const wrapper of F2_PATHS) {
        test(`${cli}: F2 bash ${wrapper} ${npx}`, () => {
          assert.equal(recognised(cli, entryOf(cli, ["bash", wrapper, npx, "-y", PKG])), true);
        });
      }
      for (const wrapper of F3_PATHS) {
        test(`${cli}: F3 node ${wrapper} ${npx}`, () => {
          assert.equal(recognised(cli, entryOf(cli, ["node", wrapper, npx, "-y", PKG])), true);
        });
      }
    }
  }

  test("claude: the stored entry may omit type, and holds no env or an empty env", () => {
    const argv = ["node", F3_PATHS[0] ?? "", "npx", "-y", PKG];
    const [command, ...args] = argv;
    for (const stored of [
      { command, args },
      { type: "stdio", command, args },
      { command, args, env: {} },
    ]) {
      assert.equal(recognised("claude", JSON.stringify(stored)), true, JSON.stringify(stored));
    }
  });
});

describe("a near miss is not recognised", () => {
  const F3 = ["node", "/srv/a/crewrig/scripts/tls-exec.ts", "npx", "-y", PKG];
  const F2 = ["bash", "/srv/a/crewrig/scripts/lib/tls-exec.sh", "npx", "-y", PKG];

  /** The argv shapes that differ from F2/F3 by one fact. */
  const NEAR: readonly (readonly [string, readonly string[]])[] = [
    ["the direct form F1 (npx -y PKG)", ["npx", "-y", PKG]],
    ["the direct form F1 with npx.cmd", ["npx.cmd", "-y", PKG]],
    ["a missing -y", ["node", F3[1] ?? "", "npx", PKG]],
    ["a changed flag", ["node", F3[1] ?? "", "npx", "--yes", PKG]],
    ["an extra word after the package", [...F3, "--verbose"]],
    ["another package", ["node", F3[1] ?? "", "npx", "-y", "@playwright/mcp@latest"]],
    ["a version suffix on the package", ["node", F3[1] ?? "", "npx", "-y", `${PKG}@1.0.0`]],
    ["another first word", ["sh", F3[1] ?? "", "npx", "-y", PKG]],
    ["bash running the Node wrapper path", ["bash", F3[1] ?? "", "npx", "-y", PKG]],
    ["node running the shell wrapper path", ["node", F2[1] ?? "", "npx", "-y", PKG]],
    ["another launcher than npx", ["node", F3[1] ?? "", "pnpx", "-y", PKG]],
    ["a relative wrapper path", ["node", "scripts/tls-exec.ts", "npx", "-y", PKG]],
    [
      "a path with another ending",
      ["node", "/srv/a/crewrig/scripts/tls-exec.js", "npx", "-y", PKG],
    ],
    [
      "a path under another directory",
      ["node", "/srv/a/crewrig/bin/tls-exec.ts", "npx", "-y", PKG],
    ],
    [
      "a path with a longer last segment",
      ["node", "/srv/a/crewrig/scripts/my-tls-exec.ts", "npx", "-y", PKG],
    ],
    [
      "a shell wrapper path with another ending",
      ["bash", "/srv/a/crewrig/scripts/tls-exec.sh", "npx", "-y", PKG],
    ],
    ["a relative shell wrapper path", ["bash", "scripts/lib/tls-exec.sh", "npx", "-y", PKG]],
    ["no wrapper word at all", ["node", "npx", "-y", PKG]],
  ];

  for (const cli of CLIS) {
    for (const [label, argv] of NEAR) {
      test(`${cli}: ${label}`, () => {
        assert.equal(recognised(cli, entryOf(cli, argv)), false);
      });
    }
  }

  const [, ...f3args] = F3;
  const [command] = F3;

  test("an extra key makes any CLI's entry the operator's", () => {
    for (const cli of CLIS) {
      const base = JSON.parse(entryOf(cli, F3)) as Record<string, unknown>;
      for (const extra of [{ timeout: 5 }, { cwd: "/w" }, { trust: true }, { url: "https://h" }]) {
        assert.equal(
          recognised(cli, JSON.stringify({ ...base, ...extra })),
          false,
          `${cli} ${JSON.stringify(extra)}`,
        );
      }
    }
  });

  test("an env member (or a non-empty env) is not recognised", () => {
    assert.equal(
      recognised(
        "claude",
        JSON.stringify({
          type: "stdio",
          command,
          args: f3args,
          env: { A: "1" },
        }),
      ),
      false,
    );
    for (const cli of ["copilot", "antigravity", "gemini"] as const) {
      assert.equal(
        recognised(cli, JSON.stringify({ ...JSON.parse(entryOf(cli, F3)), env: {} })),
        false,
        `${cli}: env is not one of its keys`,
      );
    }
  });

  test("copilot: a type other than stdio, or no type, is not recognised", () => {
    for (const type of ["local", "http", "STDIO", "", null]) {
      assert.equal(
        recognised("copilot", JSON.stringify({ type, command, args: f3args })),
        false,
        String(type),
      );
    }
    assert.equal(recognised("copilot", JSON.stringify({ command, args: f3args })), false);
  });

  test("claude: a type other than stdio is not recognised", () => {
    for (const type of ["http", "sse", "local"]) {
      assert.equal(
        recognised("claude", JSON.stringify({ type, command, args: f3args, env: {} })),
        false,
        type,
      );
    }
  });

  test("a key set of another CLI is not recognised (type on Gemini or Antigravity)", () => {
    for (const cli of ["antigravity", "gemini"] as const) {
      assert.equal(
        recognised(cli, JSON.stringify({ type: "stdio", command, args: f3args })),
        false,
        cli,
      );
    }
  });

  test("a non-object, a non-string command or args, and non-string words are not recognised", () => {
    for (const text of [
      "null",
      '"npx -y pkg"',
      "[]",
      '{"command":5,"args":[]}',
      `{"command":"node","args":"${F3[1]} npx -y ${PKG}"}`,
      `{"command":"node","args":["${F3[1]}","npx","-y",7]}`,
      "{}",
    ]) {
      for (const cli of CLIS) assert.equal(recognised(cli, text), false, `${cli} ${text}`);
    }
    assert.equal(isCrewrigSeqthinkEntry("claude", undefined), false);
  });
});

describe("the removal line", () => {
  test("names the backup, or (none) when there is none", () => {
    assert.equal(
      removedSeqthinkLine("/h/.copilot/mcp-config.json.bak.1"),
      "  sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: /h/.copilot/mcp-config.json.bak.1)",
    );
    assert.equal(
      removedSeqthinkLine(""),
      "  sequentialthinking: removed the entry an earlier CrewRig setup wrote (backup: (none))",
    );
  });
});

describe("the capture filter (Copilot and Antigravity)", () => {
  const F3 = ["node", "/srv/a/crewrig/scripts/tls-exec.ts", "npx", "-y", PKG];
  const io = () => {
    const out: string[] = [];
    return { out, io: { out: (l: string) => void out.push(l) } };
  };

  for (const cli of ["copilot", "antigravity"] as const) {
    test(`${cli}: a shipped entry leaves the capture and one line is printed`, () => {
      const { out, io: sink } = io();
      const servers = parse(`{"mine":{"command":"m"},"sequentialthinking":${entryOf(cli, F3)}}`);

      const kept = dropCrewrigSeqthink(sink, cli, {
        servers,
        backup: "/b/x.bak.1",
      });

      assert.deepEqual([...(kept.servers as Map<string, JsonValue>).keys()], ["mine"]);
      assert.equal(kept.backup, "/b/x.bak.1");
      assert.deepEqual(out, [removedSeqthinkLine("/b/x.bak.1")]);
      assert.ok(
        (servers as Map<string, JsonValue>).has("sequentialthinking"),
        "the input is not mutated",
      );
    });

    test(`${cli}: a capture with nothing to remove is returned as it is, silently`, () => {
      const { out, io: sink } = io();
      const captured = {
        servers: parse(`{"sequentialthinking":${entryOf(cli, ["npx", "-y", PKG])}}`),
        backup: "/b/x.bak.1",
      };

      assert.equal(dropCrewrigSeqthink(sink, cli, captured), captured);
      assert.deepEqual(out, []);
    });
  }

  test("a capture that is not an object is returned as it is", () => {
    const { out, io: sink } = io();
    const captured = { servers: null, backup: "" };

    assert.equal(dropCrewrigSeqthink(sink, "copilot", captured), captured);
    assert.deepEqual(out, []);
  });
});

describe("the Gemini document filter", () => {
  const F3 = ["node", "/srv/a/crewrig/scripts/tls-exec.ts", "npx", "-y", PKG];

  test("a shipped entry is deleted in place and the line is returned", () => {
    const doc = parse(
      `{"mcpServers":{"mine":{"command":"m"},"sequentialthinking":${entryOf("gemini", F3)}}}`,
    ) as Map<string, JsonValue>;

    const line = dropGeminiSeqthink(doc, "/b/settings.json.bak.1");

    assert.equal(line, removedSeqthinkLine("/b/settings.json.bak.1"));
    assert.deepEqual([...(doc.get("mcpServers") as Map<string, JsonValue>).keys()], ["mine"]);
  });

  test("another entry, or no mcpServers, leaves the document alone and returns nothing", () => {
    const direct = parse(
      `{"mcpServers":{"sequentialthinking":${entryOf("gemini", ["npx", "-y", PKG])}}}`,
    ) as Map<string, JsonValue>;
    const before = JSON.stringify([...(direct.get("mcpServers") as Map<string, JsonValue>)]);

    assert.equal(dropGeminiSeqthink(direct, "/b"), undefined);
    assert.equal(JSON.stringify([...(direct.get("mcpServers") as Map<string, JsonValue>)]), before);
    assert.equal(dropGeminiSeqthink(parse("{}") as Map<string, JsonValue>, "/b"), undefined);
    assert.equal(
      dropGeminiSeqthink(parse('{"mcpServers":[1]}') as Map<string, JsonValue>, "/b"),
      undefined,
    );
  });
});
