// setup-mcp-env-argv.test.ts — the `env` of an MCP declaration on the Claude route (issue #2265): the name stays right
// after `--scope user` because `-e` is variadic, a malformed `env` is refused by the two-root preflight before any
// write (spec 0315 delta-04 R17), and an env key that is not a variable name is refused. The real-CLI case is opt-in:
// it runs only when `claude` is on PATH, with a throwaway HOME.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import { ExtError } from "../lib/extension/types.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import { orgMcpClaudeArgv } from "../lib/setup/org-mcp-claude-argv.ts";
import * as jsYaml from "js-yaml";
import { preflightOrganization } from "../lib/setup/org-preflight.ts";
import { tierAuthoredProblems } from "../lib/setup/tier-preflight.ts";

const entry = (text: string): JsonValue => parseJson(text, "t");
let scratch: string;
let n = 0;
before(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-env-argv-"));
});
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe("stdio argv order", () => {
  test("the name comes right after --scope user, before every -e", () => {
    const argv = orgMcpClaudeArgv("srv", entry('{"command":"c","env":{"A":"1","B":"2"}}'));
    assert.deepEqual(argv.slice(0, 3), ["--scope", "user", "srv"]);
    assert.ok(argv.indexOf("-e") > 2 && argv.indexOf("-e") < argv.indexOf("--"));
  });

  const claude = spawnSync("claude", ["--version"], { encoding: "utf8" });
  test("a real claude registers the name and its env", { skip: claude.status !== 0 }, () => {
    const home = fs.mkdtempSync(path.join(scratch, "home-"));
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: home,
    };
    const argv = orgMcpClaudeArgv(
      "probe",
      entry('{"command":"echo","args":["a"],"env":{"A":"1","B":"x=y"}}'),
    );
    const r = spawnSync("claude", ["mcp", "add", ...argv], {
      env,
      encoding: "utf8",
    });
    assert.equal(r.status, 0, r.stderr);
    const saved = parseJson(fs.readFileSync(path.join(home, ".claude.json"), "utf8"), "saved");
    const servers = saved instanceof Map ? saved.get("mcpServers") : undefined;
    const probe = servers instanceof Map ? servers.get("probe") : undefined;
    const registered = probe instanceof Map ? probe.get("env") : undefined;
    assert.deepEqual(registered instanceof Map ? Object.fromEntries(registered) : null, {
      A: "1",
      B: "x=y",
    });
  });
});

describe("env keys", () => {
  for (const key of ["", "A=B", "-x", "1A", "A B", "A\\u001b[2K"]) {
    test(`refuses the key ${JSON.stringify(key)}, value unprinted`, () => {
      const e = new Map<string, JsonValue>([
        ["command", "c"],
        ["env", new Map<string, JsonValue>([[key.replace("\\u001b", "\u001b"), "s3cret"]])],
      ]);
      assert.throws(
        () => orgMcpClaudeArgv("srv", e),
        (error: unknown) =>
          error instanceof ExtError &&
          !error.message.includes("s3cret") &&
          !error.message.includes("\u001b"),
      );
    });
  }
  test("accepts a usual variable name", () => {
    assert.ok(
      orgMcpClaudeArgv("srv", entry('{"command":"c","env":{"_A1":"v"}}')).includes("_A1=v"),
    );
  });
});

describe("the two-root preflight reads the env of a declaration", () => {
  for (const env of ['{"K":{"v":"s3cret"}}', '["s3cret"]', '"s3cret"', '{"K":["s3cret"]}']) {
    test(`env ${env}: exit 1, nothing written`, () => {
      const org = path.join(scratch, `org-${n++}`);
      const dir = path.join(org, "artifacts", "org", "mcp-servers");
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "srv.json"), `{"command":"c","env":${env}}`);
      const problems = tierAuthoredProblems(org);
      assert.equal(problems.length, 1);
      assert.ok(!problems[0]?.includes("s3cret"));
      const err: string[] = [];
      const io = {
        out: () => undefined,
        err: (l: string) => void err.push(l),
        errRaw: () => undefined,
      };
      const before = fs.readdirSync(org, { recursive: true }).length;
      assert.equal(
        preflightOrganization({
          orgDir: org,
          command: "setup",
          io,
          versionRoot: org,
          yaml: jsYaml,
        }),
        1,
      );
      assert.equal(fs.readdirSync(org, { recursive: true }).length, before);
      assert.ok(err.some((l) => l.includes("srv.json")));
    });
  }
});
