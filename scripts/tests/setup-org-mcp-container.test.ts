// setup-org-mcp-container.test.ts — the container type checks of the checkout fold: an `env` or `headers` that is a
// string, an `args` that is a string, and the same three that are an empty string, a number or an array (spec 0315 delta-09 R40; security review finding L2). The manifest folds nothing and
// one warning names the server and the member, on the manifest reader and, for Gemini CLI, Copilot CLI and Antigravity,
// through `applyOrgMcpServers`, which then writes nothing. Split from setup-org-mcp-fold.test.ts and
// setup-org-mcp-channel-parity.test.ts to keep every file under the size limit.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { Cli } from "../lib/setup/context.ts";
import { applyOrgMcpServers, readScreenedOrgMcpManifest } from "../lib/setup/org-mcp-fold.ts";

const SECRET = "SECRET-7f3a";

const ROWS = [
  { label: "env that is a string", body: `{"command":"acme","env":"${SECRET}"}`, member: "env" },
  {
    label: "headers that is a string",
    body: `{"transport":"http","url":"https://e.x","headers":"${SECRET}"}`,
    member: "headers",
  },
  { label: "args that is a string", body: `{"command":"acme","args":"${SECRET}"}`, member: "args" },
  // An empty string, a number and an array are not objects either: the `env` and `headers` checks themselves refuse
  // them with this exact text (a non-empty string is also split and refused as a pair, which hides a missing check).
  {
    label: 'env that is ""',
    body: '{"command":"acme","env":""}',
    member: "env",
    message: "mcpServers.bad.env is not an object",
  },
  {
    label: "env that is 5",
    body: '{"command":"acme","env":5}',
    member: "env",
    message: "mcpServers.bad.env is not an object",
  },
  {
    label: "headers that is []",
    body: '{"transport":"http","url":"https://e.x","headers":[]}',
    member: "headers",
    message: "mcpServers.bad.headers is not an object",
  },
] as readonly {
  readonly label: string;
  readonly body: string;
  readonly member: string;
  readonly message?: string;
}[];
const CLIS: readonly Cli[] = ["gemini", "copilot", "antigravity"];

let dir: string;
let out: string[];
let err: string[];
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "org-mcp-container-")));
  out = [];
  err = [];
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const io = () => ({ out: (l: string) => out.push(l), err: (l: string) => err.push(l) });
const screen = (body: string) => {
  fs.writeFileSync(
    path.join(dir, "mcp-servers.org.json"),
    `{"mcpServers":{"good":{"command":"g"},"bad":${body}}}`,
  );
  return readScreenedOrgMcpManifest({ io: io(), repoDir: dir });
};
const assertOneWarning = (member: string, message?: string): void => {
  assert.equal(err.length, 1, err.join("\n"));
  const line = err[0] ?? "";
  assert.match(line, /^ {2}WARNING: the org MCP manifest is ignored: /);
  assert.ok(line.includes("mcpServers.bad") && line.includes(member), line);
  if (message !== undefined) assert.ok(line.includes(message), line);
  assert.ok(!out.concat(err).join("\n").includes(SECRET), "no value in any output line");
};

describe("L2: the checkout fold refuses a container of the wrong type", () => {
  for (const row of ROWS)
    it(`${row.label}: the manifest folds nothing, one warning names bad and ${row.member}`, () => {
      const servers = screen(row.body);

      assert.equal(servers.size, 0, "the manifest folds nothing");
      assertOneWarning(row.member, row.message);
    });
});

describe("L2: for Gemini CLI, Copilot CLI and Antigravity the refused manifest writes nothing", () => {
  for (const cli of CLIS)
    for (const row of ROWS)
      it(`${cli}, ${row.label}: nothing is folded and the configuration file stays as it was`, () => {
        const file = path.join(dir, "config.json");
        fs.writeFileSync(file, "{}\n");

        const servers = screen(row.body);
        const wrote = applyOrgMcpServers(
          { io: io(), platform: process.platform },
          cli,
          servers,
          file,
          new Map(),
          "",
        );

        assert.equal(servers.size, 0, "the manifest folds nothing");
        assert.equal(wrote, false);
        assert.equal(fs.readFileSync(file, "utf8"), "{}\n");
        assertOneWarning(row.member, row.message);
      });
});
