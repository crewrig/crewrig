// crewrig-extension-trees.test.ts — the checks that run before any write of the `extension` family (spec 0321 R1, R2, R4,
// R6): the archive's dist/extensions, the names the user types, the library tier, the entry points and the duplicates.
// Black box over runExtension with a fixture archive (crewrig-extension-rig.ts); the assertions are on the exit code, the
// lines the flow prints and the state of the HOME and of the archive, which must not change when a check fails.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  callsOf,
  installRequest,
  makeRig,
  runFlow,
  snapshot,
  stubCli,
} from "./lib/crewrig-extension-rig.ts";
import type { Rig } from "./lib/crewrig-extension-rig.ts";

/** Recording stubs of Claude Code and Gemini CLI, both present. */
function stubClaudeAndGemini(rig: Rig): void {
  stubCli(rig, "claude");
  stubCli(rig, "gemini");
}

/** Both trees are untouched: the HOME and the archive have the listing they had before the run. */
function untouched(rig: Rig, home: Record<string, string>, archive: Record<string, string>): void {
  assert.deepEqual(snapshot(rig.home), home, "the HOME is unchanged");
  assert.deepEqual(snapshot(rig.archive), archive, "the archive is unchanged");
}

describe("the archive's extension tree (R4)", () => {
  it("exits 1 and names dist/extensions when the archive holds none; nothing is written", async () => {
    const rig = makeRig([{ name: "hello-world" }], { withDist: false });
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["hello-world"]));
    assert.equal(res.status, 1);
    assert.ok(
      res.err.some((line) => line.includes("dist/extensions")),
      res.err.join("\n"),
    );
    untouched(rig, home, archive);
    assert.deepEqual(callsOf(rig, "claude"), []);
  });

  it("refuses the list the same way, exit 1, when the archive holds no dist/extensions", async () => {
    const rig = makeRig([{ name: "hello-world" }], { withDist: false });
    const res = await runFlow(rig, { subcommand: "list" });
    assert.equal(res.status, 1);
    assert.ok(res.err.some((line) => line.includes("dist/extensions")));
  });
});

describe("names the user types (R1, R6)", () => {
  it("exits 1 for a name no tier holds, names it and lists the available extensions; nothing is written", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["unknown-one", "hello-world"]));
    assert.equal(res.status, 1);
    assert.equal(res.err.length, 1, res.err.join("\n"));
    assert.ok(res.err[0]?.includes("'unknown-one'"));
    assert.ok(res.err[0]?.includes("available extensions: hello-world"));
    untouched(rig, home, archive);
    assert.deepEqual(
      callsOf(rig, "claude"),
      [],
      "no assistant is called for the valid name either",
    );
  });

  it("never joins a typed name into a path: a traversal is an unknown name, and nothing is written", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["../../../hello-world"]));
    assert.equal(res.status, 1);
    assert.ok(res.err[0]?.includes("no extension named"));
    untouched(rig, home, archive);
  });
});

describe("the library tier (R2)", () => {
  it("says in one line that an empty library holds none, installs the core one, and exits 0 for all", async () => {
    const rig = makeRig([{ name: "hello-world" }], { emptyTiers: ["library"] });
    stubClaudeAndGemini(rig);
    const res = await runFlow(rig, installRequest(["all"], ["gemini"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.equal(
      res.out.filter((line) => line.startsWith("library tier holds no extension")).length,
      1,
    );
    assert.deepEqual(
      res.out.filter((line) => line.startsWith("[")),
      ["[INSTALLED] gemini: hello-world"],
    );
    assert.ok(
      fs.existsSync(path.join(rig.home, ".gemini/extensions/hello-world/gemini-extension.json")),
    );
  });

  it("treats an absent library directory as the same empty library", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    const res = await runFlow(rig, installRequest(["all"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.ok(res.out.some((line) => line.startsWith("library tier holds no extension")));
  });

  it("exits 0 and writes nothing when no tier holds an extension to install", async () => {
    const rig = makeRig([], { emptyTiers: ["core", "library"] });
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["all"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.ok(res.out.some((line) => line.startsWith("No extension to install")));
    untouched(rig, home, archive);
  });

  it("installs a library extension by the same path as a core one, with no change to the flow", async () => {
    const rig = makeRig([{ name: "hello-world" }, { name: "fixture-lib", tier: "library" }]);
    stubClaudeAndGemini(rig);
    const res = await runFlow(rig, installRequest(["fixture-lib"], ["gemini"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.ok(
      fs.existsSync(path.join(rig.home, ".gemini/extensions/fixture-lib/gemini-extension.json")),
    );
    assert.equal(
      res.out.some((line) => line.startsWith("library tier holds no extension")),
      false,
    );
  });
});

describe("the checks run before the assistants are looked at (R5, R6)", () => {
  it("exits 1 for a missing entry point even when no assistant is present; a failure, not a skip", async () => {
    const rig = makeRig([{ name: "broken", mcp: "missing" }]);
    const home = snapshot(rig.home);
    const res = await runFlow(rig, installRequest(["broken"]));
    assert.equal(res.status, 1);
    assert.equal(
      res.out.some((line) => line.startsWith("[SKIPPED]")),
      false,
    );
    assert.ok(res.err.some((line) => /dist[\\/]index\.js/.test(line)));
    assert.deepEqual(snapshot(rig.home), home);
  });

  it("exits 1 for an unknown name even when no assistant is present", async () => {
    const rig = makeRig([{ name: "hello-world" }]);
    const res = await runFlow(rig, installRequest(["nope"]));
    assert.equal(res.status, 1);
    assert.equal(
      res.out.some((line) => line.startsWith("[SKIPPED]")),
      false,
    );
  });
});

describe("the entry points, checked before the first write (R6)", () => {
  it("stops the whole run when a named extension lacks its entry point: exit 1, nothing written for any extension", async () => {
    const rig = makeRig([{ name: "hello-world" }, { name: "broken", mcp: "missing" }]);
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const archive = snapshot(rig.archive);
    const res = await runFlow(rig, installRequest(["hello-world", "broken"]));
    assert.equal(res.status, 1);
    assert.ok(
      res.err.some((line) => line.includes("'broken'") && /dist[\\/]index\.js/.test(line)),
      res.err.join("\n"),
    );
    untouched(rig, home, archive);
    assert.deepEqual(callsOf(rig, "claude"), []);
  });

  it("stops `all` the same way, whatever the tier of the broken extension", async () => {
    const rig = makeRig([
      { name: "hello-world" },
      { name: "broken", tier: "library", mcp: "missing" },
    ]);
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const res = await runFlow(rig, installRequest(["all"]));
    assert.equal(res.status, 1);
    assert.deepEqual(snapshot(rig.home), home);
  });

  it("installs an extension that declares no MCP server, with no entry point required", async () => {
    const rig = makeRig([{ name: "plain", mcp: "none" }]);
    stubClaudeAndGemini(rig);
    const res = await runFlow(rig, installRequest(["plain"]));
    assert.equal(res.status, 0, res.err.join("\n"));
    assert.ok(fs.existsSync(path.join(rig.home, ".gemini/extensions/plain/gemini-extension.json")));
    assert.ok(
      fs.existsSync(
        path.join(rig.home, ".crewrig/claude-marketplace/plain/.claude-plugin/plugin.json"),
      ),
    );
  });
});

describe("duplicate names", () => {
  it("refuses a name held by both tiers, exit 1, nothing written", async () => {
    const rig = makeRig([{ name: "dup" }, { name: "dup", tier: "library" }]);
    stubClaudeAndGemini(rig);
    const home = snapshot(rig.home);
    const res = await runFlow(rig, installRequest(["dup"]));
    assert.equal(res.status, 1);
    assert.ok(res.err.some((line) => line.includes("more than one tier")));
    assert.deepEqual(snapshot(rig.home), home);
  });
});
