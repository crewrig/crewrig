// manage-mcp-neutral.test.ts — fork mode reads a tier `mcp-servers/<name>.json` as one neutral server (spec 0315
// delta-07 R33, R34, R35, R37): a member outside the vocabulary never reaches a CLI and is named in one warning, a
// server with no endpoint is refused with an `Error:` line (siblings still installed, status 1), a native remote
// shape is refused with its neutral replacement named, a remote declaration registers on Claude Code, and the type
// `themes` stays verbatim. Real files in a scratch repository and HOME; `claude` is a stand-in behind the spawn seam.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { ANTIGRAVITY, CLAUDE, COPILOT, GEMINI } from "../lib/manage/descriptors.ts";
import type { CliDescriptor } from "../lib/manage/types.ts";
import { disposeForks, newFork, warningLines } from "./lib/mcp-neutral-rig.ts";
import type { Fork } from "./lib/mcp-neutral-rig.ts";
import { linesWithoutPlaceholderWarnings } from "./lib/placeholder-warning-lines.ts";

after(disposeForks);

const SENTINEL_A = "SENTINEL-VALUE-7f3a";
const SENTINEL_B = "SENTINEL-VALUE-9c2e";
const NATIVE = `{"command":"acme","trust":true,"includeTools":["${SENTINEL_A}"],"x-note":"${SENTINEL_B}"}`;
const SOURCE = "artifacts/community/mcp-servers/acme.json";

const JSON_CLIS: readonly [string, CliDescriptor, string][] = [
  ["gemini", GEMINI, ".gemini/settings.json"],
  ["copilot", COPILOT, ".copilot/mcp-config.json"],
  ["antigravity", ANTIGRAVITY, ".gemini/config/mcp_config.json"],
];

function config(f: Fork, rel: string): Record<string, Record<string, unknown>> {
  return JSON.parse(fs.readFileSync(path.join(f.home, ...rel.split("/")), "utf8")) as Record<
    string,
    Record<string, unknown>
  >;
}

function everything(f: Fork, rel?: string): string {
  const written = rel === undefined ? "" : fs.readFileSync(path.join(f.home, rel), "utf8");
  return [...f.out, ...f.err, ...f.calls.map((a) => a.join(" ")), written].join("\n");
}

describe("R34: a native key never reaches the CLI, and the run names it once", () => {
  const expected: Record<string, string> = {
    gemini: '{"command":"acme"}',
    copilot: '{"command":"acme","type":"stdio"}',
    antigravity: '{"command":"acme"}',
  };
  for (const [label, cli, rel] of JSON_CLIS) {
    test(`${label}: trust and includeTools are dropped, one warning names them, no value is printed`, () => {
      const f = newFork();
      f.declare("community", "acme.json", NATIVE);

      const result = f.run(cli, "mcp-servers", "acme");

      assert.equal(result.status, 0, f.err.join("\n"));
      assert.equal(JSON.stringify(config(f, rel)["mcpServers"]?.["acme"]), expected[label]);
      const warnings = warningLines(linesWithoutPlaceholderWarnings(f.out));
      assert.equal(warnings.length, 1, f.out.join("\n"));
      assert.ok(warnings[0]?.includes(SOURCE), warnings[0]);
      assert.ok(warnings[0]?.includes("acme"), warnings[0]);
      assert.ok(warnings[0]?.includes("includeTools, trust, x-note"), warnings[0]);
      assert.ok(!everything(f, rel).includes("SENTINEL-VALUE"), "a dropped value is never printed");
    });
  }

  test("claude: the argv holds no trust or includeTools, and one warning names the members", () => {
    const f = newFork();
    f.declare("community", "acme.json", NATIVE);

    const result = f.run(CLAUDE, "mcp-servers", "acme");

    assert.equal(result.status, 0, f.err.join("\n"));
    assert.deepEqual(f.adds(), [["--scope", "user", "acme", "--", "acme"]]);
    const warnings = warningLines(linesWithoutPlaceholderWarnings(f.out));
    assert.equal(warnings.length, 1, f.out.join("\n"));
    assert.ok(warnings[0]?.includes(SOURCE) && warnings[0].includes("includeTools, trust, x-note"));
    assert.ok(!everything(f).includes("SENTINEL-VALUE"));
  });

  test("an install of every declaration warns once for the server that has a dropped member, none for its sibling", () => {
    const f = newFork();
    f.declare("community", "acme.json", NATIVE);
    f.declare("community", "plain.json", '{"command":"plain"}');
    f.declare("org", "other.json", '{"command":"other"}');

    assert.equal(f.run(GEMINI, "mcp-servers").status, 0);

    assert.equal(warningLines(linesWithoutPlaceholderWarnings(f.out)).length, 1, f.out.join("\n"));
    assert.deepEqual(Object.keys(config(f, ".gemini/settings.json")["mcpServers"] ?? {}).sort(), [
      "acme",
      "other",
      "plain",
    ]);
  });

  test("a server with only vocabulary members prints no warning", () => {
    const f = newFork();
    f.declare(
      "community",
      "ok.json",
      '{"command":"c","args":["a"],"env":{"K":"v"},"cwd":"/w","timeout":5,"transport":"stdio"}',
    );
    f.declare(
      "community",
      "r.json",
      '{"transport":"sse","url":"https://r.example","headers":{"H":"v"},"timeout":3}',
    );

    assert.equal(f.run(COPILOT, "mcp-servers").status, 0);

    assert.deepEqual(warningLines(linesWithoutPlaceholderWarnings(f.out)), []);
  });
});

describe("R33: the type themes stays verbatim", () => {
  test("gemini: a theme with a member named type is written as authored, with no warning", () => {
    const f = newFork();
    const file = path.join(f.repo, "artifacts", "community", "themes", "acme.json");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{"name":"acme","type":"custom"}');

    const result = f.run(GEMINI, "themes", "acme.json");

    assert.equal(result.status, 0, f.err.join("\n"));
    assert.equal(
      JSON.stringify(config(f, ".gemini/settings.json")["themes"]?.["acme"]),
      '{"name":"acme","type":"custom"}',
    );
    assert.deepEqual(warningLines(linesWithoutPlaceholderWarnings(f.out)), []);
    assert.deepEqual(linesWithoutPlaceholderWarnings(f.err), []);
  });
});

describe("R35: a server with no endpoint is not installed", () => {
  for (const [label, cli, rel] of JSON_CLIS) {
    test(`${label}: broken.json gets one Error line, no null command is written, acme is installed, status 1`, () => {
      const f = newFork();
      f.declare("community", "broken.json", '{"args":["serve"]}');
      f.declare("community", "acme.json", '{"command":"acme"}');

      const result = f.run(cli, "mcp-servers");

      assert.equal(result.status, 1);
      const refusals = f.err.filter((l) => l.includes("broken.json"));
      assert.equal(refusals.length, 1, f.err.join("\n"));
      assert.match(refusals[0] ?? "", /^Error: /);
      const servers = config(f, rel)["mcpServers"] ?? {};
      assert.deepEqual(Object.keys(servers), ["acme"]);
      assert.ok(!fs.readFileSync(path.join(f.home, rel), "utf8").includes("null"));
    });
  }

  test("copilot: a refused declaration creates no configuration and no backup", () => {
    const f = newFork();
    f.declare("community", "broken.json", '{"command":""}');

    assert.equal(f.run(COPILOT, "mcp-servers").status, 1);

    assert.ok(!fs.existsSync(path.join(f.home, ".copilot", "mcp-config.json")));
    assert.ok(!fs.existsSync(path.join(f.home, ".copilot", "mcp-config.json.bak")));
  });

  test("claude: no claude mcp add is spawned for broken (no `-- null`), one Error names the file, acme is registered, status 1", () => {
    const f = newFork();
    f.declare("community", "broken.json", '{"args":["serve"]}');
    f.declare("community", "acme.json", '{"command":"acme"}');

    const result = f.run(CLAUDE, "mcp-servers");

    assert.equal(result.status, 1);
    assert.deepEqual(f.adds(), [["--scope", "user", "acme", "--", "acme"]]);
    const refusals = f.err.filter((l) => l.includes("broken.json"));
    assert.equal(refusals.length, 1, f.err.join("\n"));
    assert.match(refusals[0] ?? "", /^Error: /);
    assert.ok(!f.out.concat(f.err).some((l) => l.includes("missing 'command' field")));
    assert.ok(!f.calls.flat().includes("null"));
  });

  for (const body of [
    '{"command":null}',
    '{"command":false}',
    '{"command":7}',
    '{"transport":"http"}',
  ]) {
    test(`every handler refuses ${body}`, () => {
      for (const cli of [GEMINI, COPILOT, ANTIGRAVITY, CLAUDE]) {
        const f = newFork();
        f.declare("community", "bad.json", body);

        assert.equal(f.run(cli, "mcp-servers", "bad").status, 1, `${cli.cli} ${body}`);

        assert.equal(f.err.filter((l) => l.startsWith("Error:")).length, 1, f.err.join("\n"));
        assert.deepEqual(f.adds(), []);
      }
    });
  }

  test("a transport the translator reads as remote needs a url in every handler (v1-F4)", () => {
    for (const cli of [GEMINI, COPILOT, ANTIGRAVITY, CLAUDE]) {
      const f = newFork();
      f.declare("community", "odd.json", '{"transport":"foo"}');

      assert.equal(f.run(cli, "mcp-servers", "odd").status, 1, cli.cli);

      assert.equal(f.err.filter((l) => l.startsWith("Error:")).length, 1, f.err.join("\n"));
      assert.deepEqual(f.adds(), [], cli.cli);
    }
  });
});

describe("R33, R35: a native remote declaration is refused with its neutral replacement named", () => {
  const cases: [string, string, string][] = [
    ["httpUrl", '{"httpUrl":"https://x.example/mcp"}', "httpUrl"],
    ["serverUrl", '{"serverUrl":"https://x.example/mcp"}', "serverUrl"],
    ["type", '{"type":"http","url":"https://x.example/mcp"}', "type"],
    ["url", '{"url":"https://x.example/mcp"}', "url"],
  ];
  for (const [label, body, member] of cases) {
    test(`${label}: one Error names jira.json, jira, ${member} and "transport": ..., siblings install, status 1`, () => {
      for (const cli of [GEMINI, COPILOT, ANTIGRAVITY, CLAUDE]) {
        const f = newFork();
        f.declare("community", "jira.json", body);
        f.declare("community", "acme.json", '{"command":"acme"}');

        const result = f.run(cli, "mcp-servers");

        assert.equal(result.status, 1, cli.cli);
        const lines = f.err.filter((l) => l.includes("jira.json"));
        assert.equal(lines.length, 1, f.err.join("\n"));
        const line = lines[0] ?? "";
        assert.match(line, /^Error: /);
        assert.ok(line.includes("jira"), line);
        assert.ok(line.includes(member), `${cli.cli}: names the native member: ${line}`);
        assert.ok(line.includes('"transport"') && line.includes('"url"'), line);
        if (cli === CLAUDE) assert.deepEqual(f.adds(), [["--scope", "user", "acme", "--", "acme"]]);
        else {
          const rel = JSON_CLIS.find(([, d]) => d === cli)?.[2] ?? "";
          assert.deepEqual(Object.keys(config(f, rel)["mcpServers"] ?? {}), ["acme"]);
        }
      }
    });
  }

  test('httpUrl: the refusal names the replacement `"transport": "http"` exactly', () => {
    const f = newFork();
    f.declare("community", "jira.json", '{"httpUrl":"https://x.example/mcp"}');

    f.run(GEMINI, "mcp-servers");

    assert.ok((f.err[0] ?? "").includes('"transport": "http"'), f.err.join("\n"));
  });
});

describe("R33, R37: a remote tier declaration registers on Claude Code", () => {
  test("transport http, url and headers become the remote claude mcp add argv", () => {
    const f = newFork();
    f.declare(
      "community",
      "jira.json",
      '{"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}',
    );

    const result = f.run(CLAUDE, "mcp-servers", "jira");

    assert.equal(result.status, 0, f.err.join("\n"));
    assert.deepEqual(f.adds(), [
      [
        "--scope",
        "user",
        "--transport",
        "http",
        "jira",
        "https://jira.example/mcp",
        "--header",
        "Authorization: Bearer x",
      ],
    ]);
    assert.ok(f.out.includes("  jira: registered (scope=user)"), f.out.join("\n"));
    assert.ok(!f.out.some((l) => l.includes("missing 'command' field")));
  });

  test("a stdio declaration keeps the registered line and the env flags", () => {
    const f = newFork();
    f.declare("community", "acme.json", '{"command":"acme","args":["serve"],"env":{"TOKEN":"x"}}');

    assert.equal(f.run(CLAUDE, "mcp-servers", "acme").status, 0);

    assert.deepEqual(f.adds(), [
      ["--scope", "user", "acme", "-e", "TOKEN=x", "--", "acme", "serve"],
    ]);
    assert.deepEqual(f.out, ["  acme: registered (scope=user)"]);
  });
});
