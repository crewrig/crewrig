// setup-org-mcp-two-root.test.ts — the organization MCP manifest of a two-root run (spec 0315 R16, R17, R21): it is
// read in the organization directory through the overlay table and never in the version root; an absent or
// whitespace-only manifest folds nothing and prints nothing (the preflight names it); a manifest the run cannot read,
// parse or translate ends the run with code 1 naming the file, where a checkout run keeps the degrade of spec 0091.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { parseJson } from "../lib/extension/json-ordered.ts";
import { ExtError } from "../lib/extension/types.ts";
import type { JsonValue } from "../lib/extension/types.ts";
import { SetupExit } from "../lib/setup/exit.ts";
import {
  foldOrgMcpNative,
  hasOrgMcpManifest,
  readOrgMcpManifest,
  refusedOrgMcpManifest,
} from "../lib/setup/org-mcp-fold.ts";

let root: string;
let repo: string;
let org: string;
let out: string[];
let err: string[];

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "setup-org-mcp-2r-")));
  repo = path.join(root, "version");
  org = path.join(root, "org");
  fs.mkdirSync(repo);
  fs.mkdirSync(org);
  out = [];
  err = [];
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const io = { out: (l: string) => void out.push(l), err: (l: string) => void err.push(l) };
/** A two-root run: the version root holds the framework, the organization directory the overlays. */
const twoRoot = () => ({
  io,
  repoDir: repo,
  org: { dir: org, staging: path.join(root, "staging") },
});
const checkout = () => ({ io, repoDir: repo });
const write = (dir: string, text: string): void =>
  fs.writeFileSync(path.join(dir, "mcp-servers.org.json"), text);
const names = (servers: ReadonlyMap<string, JsonValue>): string[] => [...servers.keys()];

/** Run `action` and return the status of the SetupExit it throws. */
function exitOf(action: () => unknown): number {
  try {
    action();
  } catch (error) {
    if (error instanceof SetupExit) return error.status;
    throw error;
  }
  return 0;
}

describe("the manifest is read in the organization directory (spec 0315 R16, R21)", () => {
  it("reads the organization's servers and never the version root's placeholder", () => {
    write(repo, '{"mcpServers":{"placeholder":{"command":"p"}}}');
    write(org, '{"mcpServers":{"acme":{"command":"a"}}}');

    assert.deepEqual(names(readOrgMcpManifest(twoRoot())), ["acme"]);
    assert.deepEqual(names(readOrgMcpManifest(checkout())), ["placeholder"]);
  });

  it("an organization without a manifest folds nothing, even when the version root holds one", () => {
    write(repo, '{"mcpServers":{"placeholder":{"command":"p"}}}');

    assert.equal(hasOrgMcpManifest(twoRoot()), false);
    assert.equal(readOrgMcpManifest(twoRoot()).size, 0);
    assert.deepEqual([out, err], [[], []]);
  });

  it("a whitespace-only manifest is absent in a two-root run (R17), a file in a checkout", () => {
    write(org, " \n\t\n");
    write(repo, " \n");

    assert.equal(hasOrgMcpManifest(twoRoot()), false);
    assert.equal(readOrgMcpManifest(twoRoot()).size, 0);
    assert.equal(hasOrgMcpManifest(checkout()), true);
    assert.deepEqual([out, err], [[], []]);
  });

  it("a manifest without mcpServers, or with an empty one, is valid and folds nothing", () => {
    for (const text of ['{"_note":"x"}', '{"mcpServers":{}}']) {
      write(org, text);
      assert.equal(readOrgMcpManifest(twoRoot()).size, 0, text);
    }
    assert.deepEqual(err, []);
  });
});

describe("a manifest the run cannot use ends a two-root run with code 1 (spec 0315 R17, R21)", () => {
  for (const [text, reason] of [
    ["{nope", /mcp-servers\.org\.json/],
    ["[1]", /the root is not an object/],
    ['{"mcpServers":[1]}', /mcpServers is not an object/],
    ['{"mcpServers":null}', /mcpServers is not an object/],
  ] as const) {
    it(`${text}: code 1 naming the file, where a checkout degrades silently`, () => {
      write(org, text);
      write(repo, text);

      assert.equal(
        exitOf(() => readOrgMcpManifest(twoRoot())),
        1,
      );
      assert.match(err.join("\n"), /^Error: mcp-servers\.org\.json: /);
      assert.match(err.join("\n"), reason);
      err.length = 0;
      assert.equal(readOrgMcpManifest(checkout()).size, 0);
      assert.deepEqual(err, []);
    });
  }

  // A file link needs a privilege on win32: the link cases of the Windows leg are in crewrig-org-roots.test.ts.
  const posix = { skip: process.platform === "win32" };
  it("a manifest that is a link out of the organization directory ends the run", posix, () => {
    const outside = path.join(root, "outside.json");
    fs.writeFileSync(outside, '{"mcpServers":{"x":{"command":"x"}}}');
    fs.symlinkSync(outside, path.join(org, "mcp-servers.org.json"));

    assert.equal(
      exitOf(() => hasOrgMcpManifest(twoRoot())),
      1,
    );
    assert.match(err.join("\n"), /mcp-servers\.org\.json is a link that resolves outside/);
  });

  it("a translator refusal is a warning in a checkout and the code 1 in a two-root run", () => {
    const refusal = new ExtError("mcpServers.a is not an object");

    refusedOrgMcpManifest({ io }, refusal);
    assert.deepEqual(err, [
      "  WARNING: the org MCP manifest is ignored: mcpServers.a is not an object",
    ]);
    err.length = 0;
    assert.equal(
      exitOf(() => refusedOrgMcpManifest(twoRoot(), refusal)),
      1,
    );
    assert.deepEqual(err, ["Error: mcp-servers.org.json: mcpServers.a is not an object"]);
  });

  it("the fold of a two-root run does not degrade a refused manifest to an empty fold", () => {
    const manifest = parseJson('{"a":"not an object"}', "t") as Map<string, JsonValue>;

    assert.equal(
      exitOf(() => foldOrgMcpNative(twoRoot(), "gemini", manifest, new Map())),
      1,
    );
    assert.equal(foldOrgMcpNative({ io }, "gemini", manifest, new Map()).size, 0);
  });
});
