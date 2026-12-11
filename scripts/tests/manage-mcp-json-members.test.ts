// manage-mcp-json-members.test.ts — fork-mode refusal of a malformed MCP member by scripts/lib/manage/mcp-json.ts
// (spec 0315 delta-09 R39, R40, R41), split from manage-mcp-json.test.ts to keep both files under the size limit.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { ANTIGRAVITY, COPILOT, GEMINI } from "../lib/manage/descriptors.ts";
import { KEY_ROWS, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";
import { disposeForks, newFork, warningLines } from "./lib/mcp-neutral-rig.ts";

after(disposeForks);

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
