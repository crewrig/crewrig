// crewrig-setup-org-mapping-fallback.test.ts — what `setup` says when the organization mapping could not be merged
// (issue #2273; spec 0199 R22: no override makes a resolution fail, it degrades to the core mapping and is recorded).
//
// The merge root is made unusable the way a hostile pre-created path would: `MAPPING_MERGE_DIR` is a link to a
// directory the user owns. The library tier is then recompiled with the core mapping, and `setup` must not print that
// it compiled with `model-mappings/<cli>.org.yml`. POSIX only: links are not modelled on Windows.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { AGENT_MD, IGNORE_TEXT, archiveOfVersion, newWorld } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const POSIX =
  process.platform === "win32" ? "skipped: links are not modelled on Windows" : undefined;

const CURATOR = "artifacts/library/agents/harness-curator/AGENT.md";

/** The shipped library agent given a model profile, so the recompile resolves a model and so merges the mapping. */
const WITH_PROFILE = fs
  .readFileSync(path.join(REPO, ...CURATOR.split("/")), "utf8")
  .replace(/^metadata:\n/m, "metadata:\n  model:\n    intelligence: medium\n");

const OVERRIDE = "target: claude\nremove:\n  - offerings/haiku\n";

describe("setup with an unusable merge root (issue #2273)", { skip: POSIX }, () => {
  test("the library tier falls back to the core mapping and setup says so, without claiming the org mapping", async () => {
    const world = await newWorld(
      rigs,
      servers,
      archiveOfVersion("1.0.0-test.1", { replace: { [CURATOR]: WITH_PROFILE } }),
    );
    const dir = world.makeOrg({
      files: {
        "artifacts/org/agents/acme-agent/AGENT.md": AGENT_MD("acme-agent"),
        "model-mappings/claude.org.yml": OVERRIDE,
      },
      gitignore: IGNORE_TEXT,
    });
    const target = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-link-target-"));
    const link = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-link-")), "root");
    fs.symlinkSync(target, link);

    const run = await world.setup(dir, "claude", [], { env: { MAPPING_MERGE_DIR: link } });

    try {
      assert.equal(run.code, 0, run.out + run.stderr);
      assert.match(run.stderr, /mapping-merge-note\tclaude\tmerge-unavailable\t/);
      assert.match(
        run.out,
        /crewrig setup: compiled the library tier for claude with the core mapping; model-mappings\/claude\.org\.yml was not applied/,
      );
      assert.doesNotMatch(run.out, /with model-mappings\/claude\.org\.yml\./);
      assert.deepEqual(fs.readdirSync(target), [], "nothing was written through the link");
    } finally {
      fs.rmSync(target, { recursive: true, force: true });
      fs.rmSync(path.dirname(link), { recursive: true, force: true });
    }
  });
});
