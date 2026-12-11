// manage-mcp-json.test.ts — tests of scripts/lib/manage/mcp-json.ts, the twin of the jq
// merge of manage-{copilot,antigravity,workspace}-component.sh (spec 0255 R8).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { ExtError } from "../lib/extension/types.ts";
import type { Io } from "../lib/extension/types.ts";
import { ANTIGRAVITY, COPILOT, CLAUDE, GEMINI } from "../lib/manage/descriptors.ts";
import { reservedOrgWarning } from "../lib/org-mcp.ts";
import { KEY_ROWS, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";
import { disposeForks, newFork, warningLines } from "./lib/mcp-neutral-rig.ts";
import { disposeBoxes, newBox, write } from "./lib/overlay-loop-box.ts";
import type { Box } from "./lib/overlay-loop-box.ts";
import { INITIAL_MCP_CONFIG, INITIAL_SETTINGS, mergeJsonEntry } from "../lib/manage/mcp-json.ts";

let work: string;
let n = 0;
const lines: string[] = [];
const io: Io = { out: (l) => lines.push(l), err: () => {}, errRaw: () => {} };

before(() => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), "manage-mcp-json-"));
});
after(disposeBoxes);
after(disposeForks);
after(() => {
  fs.rmSync(work, { recursive: true, force: true });
});

function fixture(declaration: string, config?: string) {
  const dir = path.join(work, `case-${n++}`);
  fs.mkdirSync(dir, { recursive: true });
  const declFile = path.join(dir, "playwright.json");
  fs.writeFileSync(declFile, declaration);
  const configFile = path.join(dir, "home", ".copilot", "mcp-config.json");
  if (config !== undefined) {
    fs.mkdirSync(path.dirname(configFile), { recursive: true });
    fs.writeFileSync(configFile, config);
  }
  lines.length = 0;
  return { declFile, configFile };
}

describe("mergeJsonEntry", () => {
  test("creates the config with the empty mcpServers object, then merges and prints Merged", () => {
    const { declFile, configFile } = fixture('{"command":"npx","args":["-y","x"]}');
    mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_MCP_CONFIG }, io);
    assert.equal(
      fs.readFileSync(configFile, "utf8"),
      '{\n  "mcpServers": {\n    "playwright": {\n      "command": "npx",\n      "args": [\n        "-y",\n        "x"\n      ]\n    }\n  }\n}\n',
    );
    assert.equal(fs.readFileSync(`${configFile}.bak`, "utf8"), INITIAL_MCP_CONFIG);
    assert.deepEqual(lines, ["  Merged: playwright into mcpServers"]);
  });

  test("a missing settings.json starts from {} and gains the key last", () => {
    const { declFile, configFile } = fixture('{"command":"c"}');
    mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_SETTINGS }, io);
    assert.equal(fs.readFileSync(`${configFile}.bak`, "utf8"), "{}\n");
    assert.equal(
      fs.readFileSync(configFile, "utf8"),
      '{\n  "mcpServers": {\n    "playwright": {\n      "command": "c"\n    }\n  }\n}\n',
    );
  });

  test("keeps the key order, replaces an entry in place and appends a new one; .bak is the old file", () => {
    const old = '{"theme":"dark","mcpServers":{"b":1,"playwright":{"old":true},"a":2},"z":[]}';
    const { declFile, configFile } = fixture('{"command":"c"}', old);
    mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_SETTINGS }, io);
    assert.equal(fs.readFileSync(`${configFile}.bak`, "utf8"), old);
    const out = fs.readFileSync(configFile, "utf8");
    assert.deepEqual(
      [...out.matchAll(/^ {2,4}"([^"]+)":/gm)].map((m) => m[1]),
      ["theme", "mcpServers", "b", "playwright", "a", "z"],
    );
    assert.match(out, /"playwright": \{\n {6}"command": "c"\n {4}\}/);
  });

  test("a key that is absent, null or false reads as {}; the workspace themes key works too", () => {
    for (const config of ['{"themes":null}', '{"themes":false}', '{"other":1}', "null"]) {
      const { declFile, configFile } = fixture('{"name":"x"}', config);
      mergeJsonEntry({ declFile, configFile, key: "themes", initial: INITIAL_SETTINGS }, io);
      assert.match(fs.readFileSync(configFile, "utf8"), /"themes": \{\n {4}"playwright": \{/);
      assert.equal(lines.at(-1), "  Merged: playwright into themes");
    }
  });

  test("integer-like keys keep their position (no JSON.parse reordering)", () => {
    const { declFile, configFile } = fixture(
      '{"command":"c"}',
      '{"mcpServers":{"b":1,"2":2,"1":3}}',
    );
    mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_SETTINGS }, io);
    assert.match(
      fs.readFileSync(configFile, "utf8"),
      /"b": 1,\n {4}"2": 2,\n {4}"1": 3,\n {4}"playwright"/,
    );
  });

  test("a declaration that is not JSON fails with the file name and leaves the config untouched", () => {
    const { declFile, configFile } = fixture("{not json", '{"mcpServers":{}}');
    assert.throws(
      () =>
        mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_SETTINGS }, io),
      (error: unknown) =>
        error instanceof ExtError && error.message.startsWith(`${declFile} is not valid JSON`),
    );
    assert.equal(fs.readFileSync(configFile, "utf8"), '{"mcpServers":{}}');
    assert.deepEqual(lines, []);
  });

  test("a config that is not JSON, or whose key is not an object, fails and is left untouched", () => {
    for (const config of ["{oops", "[1]", '{"mcpServers":[1]}']) {
      const { declFile, configFile } = fixture('{"command":"c"}', config);
      assert.throws(
        () =>
          mergeJsonEntry(
            { declFile, configFile, key: "mcpServers", initial: INITIAL_SETTINGS },
            io,
          ),
        ExtError,
      );
      assert.equal(fs.readFileSync(configFile, "utf8"), config);
    }
  });

  test(
    "a config that is a link stays a link, its target gets the merge and .bak is a plain copy beside the link",
    { skip: process.platform === "win32" },
    () => {
      const old = '{"mcpServers":{"a":1}}';
      const { declFile, configFile } = fixture('{"command":"c"}', old);
      const target = path.join(path.dirname(declFile), "dotfiles", "mcp-config.json");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(configFile, target);
      fs.symlinkSync(target, configFile);
      mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_MCP_CONFIG }, io);
      assert.ok(fs.lstatSync(configFile).isSymbolicLink());
      assert.equal(fs.readlinkSync(configFile), target);
      assert.match(fs.readFileSync(target, "utf8"), /"playwright": \{\n {6}"command": "c"/);
      assert.equal(fs.readFileSync(configFile, "utf8"), fs.readFileSync(target, "utf8"));
      assert.ok(fs.lstatSync(`${configFile}.bak`).isFile());
      assert.equal(fs.readFileSync(`${configFile}.bak`, "utf8"), old);
      assert.equal(fs.existsSync(`${target}.bak`), false);
    },
  );

  test(
    "a config that is a link into a missing directory fails naming the link, the target and the action; nothing is written",
    { skip: process.platform === "win32" },
    () => {
      for (const relative of [false, true]) {
        const { declFile, configFile } = fixture('{"command":"c"}');
        const missingDir = path.join(path.dirname(declFile), "absent");
        const target = path.join(missingDir, "mcp-config.json");
        const value = relative ? path.join("..", "..", "absent", "mcp-config.json") : target;
        fs.mkdirSync(path.dirname(configFile), { recursive: true });
        fs.symlinkSync(value, configFile);
        const request = { declFile, configFile, key: "mcpServers", initial: INITIAL_MCP_CONFIG };
        assert.throws(
          () => mergeJsonEntry(request, io),
          (error: unknown) =>
            error instanceof ExtError &&
            error.message.includes(configFile) &&
            error.message.includes(target) &&
            error.message.includes(`create the directory ${missingDir} or remove the link`),
        );
        assert.equal(fs.readlinkSync(configFile), value, "the link is unchanged");
        assert.equal(fs.existsSync(`${configFile}.bak`), false);
        assert.equal(fs.existsSync(missingDir), false, "nothing is created at the target");
        assert.deepEqual(lines, []);
      }
    },
  );

  test(
    "a config that is a link to a missing file in an existing directory is written through",
    { skip: process.platform === "win32" },
    () => {
      const { declFile, configFile } = fixture('{"command":"c"}');
      const target = path.join(path.dirname(declFile), "dotfiles", "mcp-config.json");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.mkdirSync(path.dirname(configFile), { recursive: true });
      fs.symlinkSync(target, configFile);
      mergeJsonEntry({ declFile, configFile, key: "mcpServers", initial: INITIAL_MCP_CONFIG }, io);
      assert.ok(fs.lstatSync(configFile).isSymbolicLink());
      assert.match(fs.readFileSync(target, "utf8"), /"playwright"/);
    },
  );
});

describe("a framework-reserved declaration through the overlay loop (spec 0091 R10, #2270)", () => {
  const declareAll = (b: Box): void => {
    for (const n of ["mempalace", "playwright", "sequentialthinking", "zeta"])
      write(path.join(b.repo, `artifacts/community/mcp-servers/${n}.json`), '{"command":"npx"}');
  };

  test("claude: a reserved declaration is refused alone; its siblings still register", () => {
    const b = newBox();
    declareAll(b);
    assert.deepEqual(b.run(CLAUDE, "mcp-servers"), { status: 1, abort: true });
    assert.deepEqual(b.out, [
      reservedOrgWarning("mempalace"),
      "  playwright: registered (scope=user)",
      reservedOrgWarning("sequentialthinking"),
      "  zeta: registered (scope=user)",
    ]);
    const added = b.claudeCalls.filter((c) => c[1] === "add").map((c) => c[4]);
    assert.deepEqual(added, ["playwright", "zeta"]);
  });

  test("json-merge CLIs: a reserved declaration is refused, the framework entry stays byte-identical, siblings merge", () => {
    for (const [cli, config] of [
      [COPILOT, ".copilot/mcp-config.json"],
      [GEMINI, ".gemini/settings.json"],
    ] as const) {
      const b = newBox();
      const file = path.join(b.home, config);
      const framework = {
        mempalace: { command: "framework" },
        sequentialthinking: { command: "f" },
      };
      write(file, JSON.stringify({ mcpServers: framework }));
      declareAll(b);
      assert.deepEqual(b.run(cli, "mcp-servers"), { status: 1, abort: true }, cli.cli);
      assert.deepEqual(
        b.out,
        [
          reservedOrgWarning("mempalace"),
          "  Merged: playwright into mcpServers",
          reservedOrgWarning("sequentialthinking"),
          "  Merged: zeta into mcpServers",
        ],
        cli.cli,
      );
      const merged = JSON.parse(fs.readFileSync(file, "utf8")) as { mcpServers: object };
      // Copilot CLI gains "type": "stdio" (spec 0315 delta-07 R33).
      const entry = cli === COPILOT ? { command: "npx", type: "stdio" } : { command: "npx" };
      assert.deepEqual(merged.mcpServers, { ...framework, playwright: entry, zeta: entry });
    }
  });
});

describe("a malformed neutral declaration in fork mode is refused as the two-root preflight refuses it (spec 0315 R35, S1)", () => {
  const CONFIGS = [
    [GEMINI, ".gemini/settings.json"],
    [COPILOT, ".copilot/mcp-config.json"],
    [ANTIGRAVITY, ".gemini/antigravity-cli/settings.json"],
  ] as const;
  const MALFORMED: readonly (readonly [string, string])[] = [
    ["a transport that is an object", '{"transport":{"x":1},"url":"https://e.x"}'],
    ['an upper-case transport "HTTP"', '{"transport":"HTTP","url":"https://e.x"}'],
    ['a padded transport "http "', '{"transport":"http ","url":"https://e.x"}'],
    ["args given as an object", '{"command":"acme","args":{"trust":true}}'],
    ['an env key holding "="', '{"command":"acme","env":{"A=B":"1"}}'],
    [
      "a header name holding a newline",
      '{"transport":"http","url":"https://e.x","headers":{"K\\nX":"v"}}',
    ],
  ];

  for (const [label, body] of MALFORMED)
    for (const [cli, rel] of CONFIGS)
      test(`${cli.cli}: ${label} gets one Error line naming bad.json and bad, status 1, acme installed, bad not written`, () => {
        const f = newFork();
        f.declare("community", "bad.json", body);
        const config = path.join(f.home, ...rel.split("/"));

        assert.equal(f.run(cli, "mcp-servers").status, 1, f.err.join("\n"));
        const refusals = f.err.filter((l) => l.includes("bad.json"));
        assert.equal(refusals.length, 1, f.err.join("\n"));
        assert.match(refusals[0] ?? "", /^Error: .*bad\.json: mcpServers\.bad\./);
        assert.ok(!fs.existsSync(config) && !fs.existsSync(`${config}.bak`), "nothing written");

        f.declare("community", "acme.json", '{"command":"acme"}');
        assert.equal(f.run(cli, "mcp-servers").status, 1, f.err.join("\n"));
        const servers = JSON.parse(fs.readFileSync(config, "utf8")) as { mcpServers: object };
        assert.deepEqual(Object.keys(servers.mcpServers), ["acme"]);
      });
});

describe("fork mode refuses a malformed member as the two-root preflight does (spec 0315 delta-09 R39, R40, R41)", () => {
  const CONFIGS = [
    [GEMINI, ".gemini/settings.json"],
    [COPILOT, ".copilot/mcp-config.json"],
    [ANTIGRAVITY, ".gemini/antigravity-cli/settings.json"],
  ] as const;

  /** One bad declaration: one Error line naming the file, the server and the member, no value, nothing written, siblings installed. */
  const refused = (
    cli: (typeof CONFIGS)[number][0],
    rel: string,
    row: { body: string; member: string; secret?: string },
  ): void => {
    const f = newFork();
    f.declare("community", "bad.json", row.body);
    const config = path.join(f.home, ...rel.split("/"));

    assert.equal(f.run(cli, "mcp-servers").status, 1, f.err.join("\n"));
    const refusals = f.err.filter((l) => l.includes("bad.json"));
    assert.equal(refusals.length, 1, f.err.join("\n"));
    const line = refusals[0] ?? "";
    assert.match(line, /^Error: .*bad\.json: /);
    assert.ok(line.includes("mcpServers.bad"), line);
    assert.ok(line.includes(row.member), `${row.member}: ${line}`);
    assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(line), JSON.stringify(line));
    if (row.secret !== undefined)
      assert.ok(!f.err.concat(f.out).join("\n").includes(row.secret), "no value is printed");
    assert.ok(!fs.existsSync(config) && !fs.existsSync(`${config}.bak`), "nothing written");

    f.declare("community", "acme.json", '{"command":"acme"}');
    assert.equal(f.run(cli, "mcp-servers").status, 1, f.err.join("\n"));
    const servers = JSON.parse(fs.readFileSync(config, "utf8")) as { mcpServers: object };
    assert.deepEqual(Object.keys(servers.mcpServers), ["acme"]);
  };

  // Regression: R39 and R40 are new refusals.
  for (const row of [...VALUE_ROWS, ...TYPE_ROWS])
    for (const [cli, rel] of CONFIGS)
      test(`${cli.cli}: ${row.label} gets one Error line naming bad.json, bad and ${row.member}, no value, status 1, acme installed`, () =>
        refused(cli, rel, row));

  // Characterization: `joined` enforces the key rules in fork mode today (R41).
  for (const row of KEY_ROWS)
    for (const [cli, rel] of CONFIGS)
      test(`${cli.cli}: ${row.label} gets one Error line naming bad.json and bad, status 1, acme installed`, () =>
        refused(cli, rel, row));

  test("empty-string values, null values and a timeout of 0 stay accepted (R39, R40)", () => {
    for (const [cli, rel] of CONFIGS) {
      const f = newFork();
      f.declare(
        "community",
        "ok.json",
        '{"command":"acme","env":{"A":"","B":null},"timeout":0,"cwd":"","args":[]}',
      );
      assert.equal(f.run(cli, "mcp-servers").status, 0, f.err.join("\n"));
      assert.ok(fs.existsSync(path.join(f.home, ...rel.split("/"))), cli.cli);
    }
  });

  test("v1-F2: a stdio member of the wrong type on a remote server is dropped with the R34 warning, not refused", () => {
    for (const [cli, rel] of CONFIGS) {
      const f = newFork();
      f.declare(
        "community",
        "ok.json",
        '{"transport":"http","url":"https://e.x","cwd":{"x":1},"env":7,"args":{}}',
      );
      assert.equal(f.run(cli, "mcp-servers").status, 0, `${cli.cli}: ${f.err.join("\n")}`);
      assert.deepEqual(f.err, []);
      const warnings = warningLines(f.out);
      assert.equal(warnings.length, 1, f.out.join("\n"));
      for (const member of ["args", "cwd", "env"]) assert.ok(warnings[0]?.includes(member));
      assert.ok(fs.existsSync(path.join(f.home, ...rel.split("/"))), cli.cli);
    }
  });

  test("v1-F2: headers of the wrong type on a stdio server are dropped with the R34 warning, not refused", () => {
    for (const [cli, rel] of CONFIGS) {
      const f = newFork();
      f.declare("community", "ok.json", '{"command":"acme","headers":"x","url":"u"}');
      assert.equal(f.run(cli, "mcp-servers").status, 0, `${cli.cli}: ${f.err.join("\n")}`);
      assert.deepEqual(f.err, []);
      const warnings = warningLines(f.out);
      assert.equal(warnings.length, 1, f.out.join("\n"));
      assert.ok(warnings[0]?.includes("headers"));
      assert.ok(fs.existsSync(path.join(f.home, ...rel.split("/"))), cli.cli);
    }
  });
});
