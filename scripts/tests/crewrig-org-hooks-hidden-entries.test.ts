// crewrig-org-hooks-hidden-entries.test.ts — a hidden entry of a hooks home (spec 0324 R1, R7; finding i1-F9, an owner
// decision of issue #2116). At that level only, `artifacts/<tier>/hooks/`, an entry whose name starts with a dot is
// ignored whatever its type, so a `.DS_Store` never stops a build. A visible file is still an error, and nothing changes
// inside a hook directory. The check runs in process on temporary directories, the commands end to end.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { inspectHooks } from "../lib/org-hooks/manifest.ts";
import { tierDefinesComponent } from "../lib/setup/tier-authored.ts";
import { absentHomeResults } from "../lib/setup/tier-preflight.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { removeTmp, tmp } from "./lib/org-hook-smoke.ts";
import { HOOK_FILES, IGNORE_TEXT, newWorld } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
after(() => removeTmp(tmp));

const HOME = "artifacts/org/hooks";
const COMMUNITY = "artifacts/community/hooks";

function put(dir: string, files: Readonly<Record<string, string>>): string {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}
const orgWith = (files: Readonly<Record<string, string>>): string =>
  put(fs.mkdtempSync(path.join(tmp, "hidden-")), files);

/** A link at `rel` to a directory outside the organization; false where the platform refuses to make one. */
function linkOut(dir: string, rel: string): boolean {
  const outside = fs.mkdtempSync(path.join(tmp, "outside-"));
  try {
    const type = process.platform === "win32" ? "junction" : "dir";
    fs.symlinkSync(outside, path.join(dir, ...rel.split("/")), type);
    return true;
  } catch {
    return false;
  }
}

/** Hidden entries of each type that a file can hold; a hidden directory even looks like a hook. */
const HIDDEN: Readonly<Record<string, string>> = {
  [`${HOME}/.DS_Store`]: "\u0000\u0001Bud1",
  [`${HOME}/.idea/hook.json`]: "not JSON",
  [`${HOME}/.gitkeep`]: "",
};

describe("i1-F9: a hidden entry directly in a hooks home is ignored", () => {
  test("a home that holds only hidden entries is the absent case of R1", () => {
    const dir = orgWith(HIDDEN);
    assert.deepEqual(inspectHooks(dir), { hooks: [], problems: [], links: [] });
    assert.deepEqual(
      absentHomeResults(dir).map((result) => result.rel),
      [COMMUNITY, HOME],
    );
  });

  test("such a home does not make its tier one that setup offers, and a hook does", () => {
    const dir = orgWith(HIDDEN);
    assert.equal(tierDefinesComponent(dir, "org"), false);
    put(dir, HOOK_FILES("org", "guard"));
    assert.equal(tierDefinesComponent(dir, "org"), true);
  });

  test("a hook beside hidden entries is valid, and its home is not absent", () => {
    const dir = orgWith({ ...HIDDEN, ...HOOK_FILES("org", "guard") });
    const { hooks, problems } = inspectHooks(dir);
    assert.deepEqual(problems, []);
    assert.deepEqual(
      hooks.map((hook) => hook.name),
      ["guard"],
    );
    assert.deepEqual(
      absentHomeResults(dir).map((result) => result.rel),
      [COMMUNITY],
    );
  });

  test("a hidden link is ignored too", (t) => {
    const dir = orgWith(HOOK_FILES("org", "guard"));
    if (!linkOut(dir, `${HOME}/.elsewhere`)) return t.skip("no symbolic link here");
    const { hooks, problems, links } = inspectHooks(dir);
    assert.deepEqual([hooks.length, problems, links], [1, [], []]);
  });

  test("a visible file is still an error", () => {
    const dir = orgWith({ ...HIDDEN, [`${HOME}/README.md`]: "# hooks\n" });
    const { problems } = inspectHooks(dir);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0] ?? "", /^artifacts\/org\/hooks\/README\.md: a file directly in the/);
  });

  test("inside a hook directory a hidden link is still refused, and a hidden file still counts", (t) => {
    const linked = orgWith(HOOK_FILES("org", "guard"));
    if (!linkOut(linked, `${HOME}/guard/.elsewhere`)) return t.skip("no symbolic link here");
    assert.match(inspectHooks(linked).problems.join("\n"), /guard\/\.elsewhere/);
    const big = { [`${HOME}/guard/.cache`]: "x".repeat(1024 * 1024) };
    const heavy = orgWith({ ...HOOK_FILES("org", "guard"), ...big });
    assert.match(inspectHooks(heavy).problems.join("\n"), /at most 1 MiB/);
  });
});

describe("i1-F9: the commands ignore what the check ignores", () => {
  test("build and setup succeed, and the preview holds the hook alone", async (t) => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { ...HIDDEN, ...HOOK_FILES("org", "guard") },
      gitignore: IGNORE_TEXT,
    });
    // The link check of the whole tier directory (spec 0315 R16) runs in the same preflight.
    if (!linkOut(dir, `${HOME}/.elsewhere`)) t.diagnostic("no symbolic link here");

    const build = await world.run(dir, "build");
    assert.equal(build.code, 0, build.out);
    assert.deepEqual(fs.readdirSync(path.join(dir, "dist", "org", "hooks")), ["guard"]);
    const setup = await world.setup(dir, "claude");
    assert.equal(setup.code, 0, setup.out);
    assert.doesNotMatch(build.out + setup.out, /DS_Store|\.idea|elsewhere/);
  });

  test("a link out of the organization anywhere else in the tier still stops build", async (t) => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: HOOK_FILES("org", "guard"), gitignore: IGNORE_TEXT });
    if (!linkOut(dir, "artifacts/org/skills/.elsewhere")) return t.skip("no symbolic link here");
    const build = await world.run(dir, "build");
    assert.equal(build.code, 1, build.out);
    assert.match(build.out, /artifacts\/org\/skills\/\.elsewhere is a link that resolves outside/);
  });
});
