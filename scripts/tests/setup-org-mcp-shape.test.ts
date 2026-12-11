// setup-org-mcp-shape.test.ts — the shape gate of an MCP declaration, shared by both channels (spec 0315 delta-07
// R34, R35): the members outside the vocabulary of R21 (listed in code-point order), the refusal of a server with no
// endpoint (with the neutral replacement named for a native remote shape), the warning line, and its three prints
// (a checkout run's manifest read, a two-root run's silence, the preflight's tier scan). Pure functions and real
// files; the namespace imports make a missing export fail one test, not the whole file.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import { ExtError } from "../lib/extension/types.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import * as fold from "../lib/setup/org-mcp-fold.ts";
import * as shape from "../lib/setup/org-mcp-claude-argv.ts";
import { SetupExit } from "../lib/setup/exit.ts";
import * as tier from "../lib/setup/tier-preflight.ts";

const entry = (text: string): JsonValue => parseJson(text, "t");
const refusal = (name: string, text: string): string => {
  try {
    shape.checkOrgMcpEndpoint(name, entry(text));
  } catch (error) {
    if (error instanceof ExtError) return error.message;
    throw error;
  }
  return "";
};

describe("R34: droppedOrgMcpMembers lists the members the vocabulary does not define, in code-point order", () => {
  it("stdio: command, args, env, cwd, timeout and transport are kept", () => {
    assert.deepEqual(
      shape.droppedOrgMcpMembers(
        entry('{"transport":"stdio","command":"c","args":[],"env":{},"cwd":"/","timeout":1}'),
      ),
      [],
    );
  });

  it("members given in unsorted order come back sorted by code point (s3-F2)", () => {
    const dropped = shape.droppedOrgMcpMembers(
      entry('{"x-note":1,"command":"c","trust":true,"Zed":1,"includeTools":[]}'),
    );
    assert.deepEqual(dropped, ["Zed", "includeTools", "trust", "x-note"]);
  });

  it("remote: command is outside the vocabulary, url, headers and timeout are not", () => {
    assert.deepEqual(
      shape.droppedOrgMcpMembers(
        entry('{"transport":"sse","url":"u","headers":{},"timeout":1,"command":"c","type":"sse"}'),
      ),
      ["command", "type"],
    );
  });

  it("a null or false transport reads as stdio, as the translator reads it", () => {
    assert.deepEqual(
      shape.droppedOrgMcpMembers(entry('{"transport":null,"command":"c","url":"u"}')),
      ["url"],
    );
  });

  it("a value that is not an object has no members", () => {
    for (const text of ["null", "[]", '"s"', "3"])
      assert.deepEqual(shape.droppedOrgMcpMembers(entry(text)), [], text);
  });
});

describe("R35: checkOrgMcpEndpoint refuses a server with no endpoint", () => {
  it("a stdio server needs a non-empty string command", () => {
    for (const text of [
      "null",
      "{}",
      '{"args":["x"]}',
      '{"command":""}',
      '{"command":null}',
      '{"command":false}',
      '{"command":7}',
      '{"command":["c"]}',
    ])
      assert.match(refusal("acme", text), /mcpServers\.acme.*"command"/, text);
  });

  it("a remote server (http, sse, or any other truthy transport) needs a non-empty string url (v1-F4)", () => {
    for (const t of ["http", "sse", "foo"])
      for (const rest of ["", ',"url":""', ',"url":null', ',"url":9'])
        assert.match(refusal("r", `{"transport":"${t}"${rest}}`), /mcpServers\.r.*"url"/, t + rest);
  });

  it("a server that has its endpoint is accepted", () => {
    for (const text of [
      '{"command":"c"}',
      '{"transport":"http","url":"https://x"}',
      '{"transport":"sse","url":"https://x"}',
    ])
      assert.equal(refusal("ok", text), "", text);
  });

  it("an entry that is not an object, other than null, is left to the translator", () => {
    for (const text of ["[]", '"s"', "3"]) assert.equal(refusal("ok", text), "", text);
  });

  it("v1-F1: the refusal of a native remote key names that key and the neutral replacement", () => {
    const httpUrl = refusal("jira", '{"httpUrl":"https://x.example/mcp"}');
    assert.ok(
      httpUrl.includes("httpUrl") &&
        httpUrl.includes('"transport": "http"') &&
        httpUrl.includes('"url"'),
      httpUrl,
    );
    const serverUrl = refusal("jira", '{"serverUrl":"https://x.example/mcp"}');
    assert.ok(
      serverUrl.includes("serverUrl") && serverUrl.includes('"transport": "http"'),
      serverUrl,
    );
    const typed = refusal("jira", '{"type":"sse","url":"https://x.example/mcp"}');
    assert.ok(typed.includes("type") && typed.includes('"transport": "sse"'), typed);
    const bare = refusal("jira", '{"url":"https://x.example/mcp"}');
    assert.ok(
      bare.includes('"url"') && bare.includes('"transport"') && /"http" or "sse"/.test(bare),
      bare,
    );
  });

  it("orgMcpClaudeArgv refuses it too, so both preflights do", () => {
    assert.throws(() => shape.orgMcpClaudeArgv("acme", entry('{"args":["x"]}')), ExtError);
    assert.throws(() => shape.orgMcpClaudeArgv("acme", entry("null")), ExtError);
  });
});

describe("R34: droppedOrgMcpWarning", () => {
  it("one line: WARNING:, the source, the server, the members, no value", () => {
    const line = shape.droppedOrgMcpWarning(
      "artifacts/community/mcp-servers/acme.json",
      "acme",
      ["includeTools", "trust"],
      entry('{"command":"acme","trust":true,"includeTools":["SENTINEL-VALUE-1"]}'),
    );
    assert.ok(line.startsWith("WARNING:"), line);
    assert.ok(!line.includes("\n"));
    for (const part of ["artifacts/community/mcp-servers/acme.json", "acme", "includeTools, trust"])
      assert.ok(line.includes(part), `${part}: ${line}`);
    assert.ok(!line.includes("SENTINEL-VALUE"));
  });

  it("control characters of the source, the server and a member are escaped", () => {
    const line = shape.droppedOrgMcpWarning(
      "a\u001b[2Jb.json",
      "n\u0007",
      ["m\u001b[31m"],
      entry("{}"),
    );
    assert.ok(!/[\u0000-\u001f\u007f]/.test(line), JSON.stringify(line));
  });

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

  it("a recognised native remote key adds the neutral replacement", () => {
    const line = shape.droppedOrgMcpWarning(
      "f.json",
      "jira",
      ["httpUrl"],
      entry('{"command":"c","httpUrl":"u"}'),
    );
    assert.ok(line.includes("httpUrl") && line.includes('"transport": "http"'), line);
  });
});

// ------------------------------------------------------------------ the manifest read, checkout and two-root

let root: string;
let out: string[];
let err: string[];
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "org-mcp-shape-")));
  fs.mkdirSync(path.join(root, "version"));
  fs.mkdirSync(path.join(root, "org"));
  out = [];
  err = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const io = { out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) };
const checkout = () => ({ io, repoDir: path.join(root, "version") });
const twoRoot = () => ({
  ...checkout(),
  org: { dir: path.join(root, "org"), staging: path.join(root, "s") },
});
const manifest = (dir: string, servers: Record<string, unknown>): void =>
  fs.writeFileSync(
    path.join(root, dir, "mcp-servers.org.json"),
    JSON.stringify({ mcpServers: servers }),
  );
const NATIVE = {
  command: "acme",
  trust: true,
  includeTools: ["SENTINEL-VALUE-7f3a"],
  "x-note": "SENTINEL-VALUE-9c2e",
};

describe("R34, R35: readScreenedOrgMcpManifest", () => {
  it("checkout: one stdout warning per server with a dropped member, in server order, names only", () => {
    manifest("version", { zeta: NATIVE, alpha: NATIVE, clean: { command: "c" } });

    fold.readScreenedOrgMcpManifest(checkout());

    assert.equal(out.length, 2, out.join("\n"));
    assert.ok(
      out[0]?.startsWith("WARNING:") &&
        out[0].includes("mcp-servers.org.json") &&
        out[0].includes("alpha"),
    );
    assert.ok(out[1]?.includes("zeta") && out[1].includes("includeTools, trust, x-note"), out[1]);
    assert.deepEqual(err, []);
    assert.ok(!out.join("\n").includes("SENTINEL-VALUE"));
  });

  it("checkout: a framework-reserved name is never screened", () => {
    manifest("version", { mempalace: NATIVE });

    fold.readScreenedOrgMcpManifest(checkout());

    assert.deepEqual([out, err], [[], []]);
  });

  it("checkout: a server with no endpoint folds the whole manifest to nothing, one stderr line, existing wording (s3-F1)", () => {
    manifest("version", { acme: { command: "acme" }, broken: { args: ["x"] } });

    const servers = fold.readScreenedOrgMcpManifest(checkout());

    assert.equal(servers.size, 0);
    assert.equal(err.length, 1, err.join("\n"));
    assert.match(err[0] ?? "", /^ {2}WARNING: the org MCP manifest is ignored: .*broken/);
    assert.deepEqual(out, []);
  });

  it("two-root: a server with no endpoint ends the run with code 1 naming the file and the server", () => {
    manifest("org", { broken: { httpUrl: "https://x.example/mcp" } });

    assert.throws(
      () => fold.readScreenedOrgMcpManifest(twoRoot()),
      (error: unknown) => error instanceof SetupExit && error.status === 1,
    );
    assert.match(err[0] ?? "", /^Error: mcp-servers\.org\.json: .*broken.*httpUrl/);
  });

  it("two-root: the translation step prints no warning (the preflight prints it once)", () => {
    manifest("org", { acme: NATIVE });

    const servers = fold.readScreenedOrgMcpManifest(twoRoot());

    assert.deepEqual([...servers.keys()], ["acme"]);
    assert.deepEqual([out, err], [[], []]);
  });
});

describe("R34, R35: tierAuthoredWarnings scans the tier declarations for the preflight", () => {
  const declare = (rel: string, text: string): void => {
    const file = path.join(root, "org", rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };

  it("one warning per declaration with a dropped member, community before org, the relative file named", () => {
    declare("artifacts/org/mcp-servers/b.json", '{"command":"b","trust":true}');
    declare("artifacts/community/mcp-servers/a.json", '{"command":"a","x":1,"trust":true}');
    declare("artifacts/community/mcp-servers/clean.json", '{"command":"c"}');

    const warnings = tier.tierAuthoredWarnings(path.join(root, "org"));

    assert.equal(warnings.length, 2, JSON.stringify(warnings));
    assert.ok(
      warnings[0]?.startsWith("WARNING:") &&
        warnings[0].includes("artifacts/community/mcp-servers/a.json"),
    );
    assert.ok(warnings[0]?.includes("a") && warnings[0].includes("trust, x"), warnings[0]);
    assert.ok(warnings[1]?.includes("artifacts/org/mcp-servers/b.json"), warnings[1]);
  });

  it("a reserved name, a non-object file and a file that is not JSON yield no warning and no throw", () => {
    declare("artifacts/community/mcp-servers/mempalace.json", '{"command":"m","trust":true}');
    declare("artifacts/community/mcp-servers/list.json", "[]");
    declare("artifacts/community/mcp-servers/bad.json", "{nope");
    declare("artifacts/community/mcp-servers/notes.txt", "x");

    assert.deepEqual(tier.tierAuthoredWarnings(path.join(root, "org")), []);
  });
});
