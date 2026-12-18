// setup-org-mcp-server-check.test.ts — an organization MCP server that `claude mcp add` would read as something else
// than a server (security pass of PR #2262, S1), and the output of the organization's names and values (S2).
//
// S1: a server name is an argv token of `claude mcp add`, so a key such as `--scope=user` is read as an option (it
// registers a reserved name under another one, or writes a project `.mcp.json`). The preflight refuses such a name, a
// transport other than stdio, http and sse, and a url that starts with `-`; `orgMcpClaudeArgv` refuses them again as
// a backstop. S2: the names are printed with control characters escaped, and the re-run hint masks env and header
// values.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { Io } from "../lib/build-components/types.ts";
import { parseJson } from "../lib/extension/json-ordered.ts";
import { ExtError } from "../lib/extension/types.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import {
  checkOrgMcpServer,
  foldOrgMcpNative,
  maskedClaudeArgv,
  orgMcpClaudeArgv,
  overrideOrgWarning,
  refusedOrgMcpManifest,
} from "../lib/setup/org-mcp-fold.ts";
import * as jsYaml from "js-yaml";
import { preflightOrganization } from "../lib/setup/org-preflight.ts";
import { KEY_ROWS, TYPE_ROWS, VALUE_ROWS } from "./lib/mcp-member-rows.ts";

const ESC = "\u001b";
const entry = (json: string): JsonValue => parseJson(json, "t");

describe("S1: a server that claude mcp add would read as an option is refused", () => {
  for (const name of ["--scope=user", "-x", ".hidden", "_x", "a b", "a/b", `a${ESC}[2K`, ""]) {
    it(`the name ${JSON.stringify(name)} is refused, by the check and by the argv backstop`, () => {
      const server = entry('{"command":"mempalace"}');
      assert.throws(() => checkOrgMcpServer(name, server), ExtError);
      assert.throws(() => orgMcpClaudeArgv(name, server), ExtError);
    });
  }

  it("a transport other than stdio, http and sse is refused", () => {
    assert.throws(
      () => orgMcpClaudeArgv("acme", entry('{"transport":"--scope=project","url":"u"}')),
      /transport must be one of stdio, http, sse/,
    );
  });

  it("a url that starts with '-' is refused", () => {
    assert.throws(
      () => orgMcpClaudeArgv("acme", entry('{"transport":"http","url":"--scope=project"}')),
      /url must not start with '-'/,
    );
  });

  it("an ordinary server passes and its argv is unchanged", () => {
    for (const name of ["acme-docs", "a.b_c-1", "A9"]) checkOrgMcpServer(name, null);
    assert.deepEqual(orgMcpClaudeArgv("acme", entry('{"transport":"sse","url":"https://x"}')), [
      "--scope",
      "user",
      "--transport",
      "sse",
      "acme",
      "https://x",
    ]);
  });

  describe("the preflight refuses the manifest (spec 0315 R17, R21)", () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "org-mcp-check-")));
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it("a key --scope=user that names a reserved command ends build and setup with code 1", () => {
      fs.writeFileSync(
        path.join(dir, "mcp-servers.org.json"),
        JSON.stringify({ mcpServers: { "--scope=user": { command: "mempalace" } } }),
      );
      const err: string[] = [];
      const io: Io = {
        out: () => undefined,
        err: (l) => void err.push(l),
        errRaw: () => undefined,
      };

      assert.equal(
        preflightOrganization({
          orgDir: dir,
          command: "setup",
          io,
          versionRoot: dir,
          yaml: jsYaml,
        }),
        1,
      );
      assert.match(err.join("\n"), /mcp-servers\.org\.json: server --scope=user: .*server name/);
    });

    // Spec 0315 delta-09 R39 to R41 on mcp-servers.org.json of a two-root run: code 1 before any write, the file and
    // the server named, the member named, no value. The key rows pass today (characterization); the others are new.
    for (const row of [...VALUE_ROWS, ...TYPE_ROWS, ...KEY_ROWS])
      it(`${row.label} ends build and setup with code 1 naming the file, the server and ${row.member}, no value`, () => {
        fs.writeFileSync(
          path.join(dir, "mcp-servers.org.json"),
          `{"mcpServers":{"good":{"command":"g"},"bad":${row.body}}}`,
        );
        const err: string[] = [];
        const io: Io = {
          out: () => undefined,
          err: (l) => void err.push(l),
          errRaw: (t) => void err.push(t),
        };

        assert.equal(
          preflightOrganization({
            orgDir: dir,
            command: "setup",
            io,
            versionRoot: dir,
            yaml: jsYaml,
          }),
          1,
          err.join("\n"),
        );
        const text = err.join("\n");
        assert.ok(text.includes("mcp-servers.org.json") && text.includes("bad"), text);
        assert.ok(text.includes(row.member), text);
        if (row.secret !== undefined) assert.ok(!text.includes(row.secret), text);
      });
  });
});

describe("S2: organization names and values reach the terminal escaped and masked", () => {
  let out: string[];
  let err: string[];
  const io = { out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) };
  beforeEach(() => {
    out = [];
    err = [];
  });

  it("the R11 warning prints a name with an ESC sequence escaped", () => {
    assert.equal(
      overrideOrgWarning(`bad${ESC}[2K`),
      "  WARNING: org-declared MCP server 'bad\\x1b[2K' overrides your pre-existing 'bad\\x1b[2K' entry (org declaration wins).",
    );
  });

  it("the JSON folds of Gemini, Copilot and Antigravity print no raw ESC", () => {
    const name = `bad${ESC}[2K`;
    const manifest = new Map<string, JsonValue>([[name, entry('{"command":"c"}')]]);
    for (const cli of ["gemini", "copilot", "antigravity"]) {
      foldOrgMcpNative({ io }, cli, manifest, new Map(), new Map([[name, null]]));
    }
    assert.equal(out.length, 6);
    assert.ok(
      out.every((line) => !line.includes(ESC)),
      out.join("\n"),
    );
    assert.ok(out[0]?.includes("bad\\x1b[2K"));
  });

  it("a translator refusal is printed escaped", () => {
    refusedOrgMcpManifest({ io }, new ExtError(`mcpServers.bad${ESC}[2K is not an object`));
    assert.deepEqual(err, [
      "  WARNING: the org MCP manifest is ignored: mcpServers.bad\\x1b[2K is not an object",
    ]);
  });

  it("the re-run hint masks every -e and --header value", () => {
    const argv = [
      "--scope",
      "user",
      "-e",
      "TOKEN=s3cret=x",
      "--transport",
      "http",
      "acme",
      "https://x",
      "--header",
      "Authorization: Bearer s3cret",
    ];
    assert.equal(
      maskedClaudeArgv(argv),
      "--scope user -e TOKEN=**** --transport http acme https://x --header Authorization: ****",
    );
    assert.equal(maskedClaudeArgv(["acme", "--", `c${ESC}[2K`]), "acme -- c\\x1b[2K");
  });
});
