// Tests the base the pre-push wrapper hands to the checks (spec 0279 R8e, R8f; issue #2478): the
// merge-base commit of HEAD and the target, so a branch behind a target that advanced is checked
// against the commit it was cut from. The REAL spec linter and the REAL check-skill-versions entry
// run over mkdtemp repositories; the base environment is built by the real selectForShas and taskEnv
// (draftRelax false, as ci:pre-ready).

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { taskEnv } from "../lib/ci-pre-push/run.ts";
import { selectForShas } from "../lib/ci-pre-push/select.ts";
import { writeReferenceDir } from "./lib/ci-reference-fixtures.ts";
import { runIn } from "./lib/governance-git-fixture.ts";
import { REPO } from "./lib/governance-sandbox.ts";
import { renderSkill } from "./lib/governance-skill-fixture.ts";
import {
  gitFixture,
  git,
  renderSpec,
  runLinter,
  type Fixture,
} from "./lib/spec-linter-fixtures.ts";

const SPEC_REL = "specs/0252-windows-service-management.md";
const SKILL_REL = "artifacts/core/skills/example/SKILL.md";
const CHECK_SKILL_VERSIONS = path.join(REPO, "scripts", "check-skill-versions.ts");

const spec = (version: string, title = "# Windows service management"): string =>
  renderSpec({
    id: "0252",
    slug: "windows-service-management",
    status: "implemented",
    version,
    title,
    extraFm: "interaction-mode: INTERMEDIATE",
  });

const CAPS = `capabilities:
  - id: lint-specs
    name: "Lint specs"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    command:
      - task ci:lint-specs
  - id: check-skill-versions
    name: "Check skill versions"
    trigger:
      - on: pull-request
        branches: [main]
    portability: portable
    command:
      - task ci:check-skill-versions
`;
const TIER = JSON.stringify({ "lint-specs": 1, "check-skill-versions": 1 });

/** Writes and commits `files` on the checked-out branch. */
function commit(fx: Fixture, files: Readonly<Record<string, string>>, message: string): void {
  for (const [rel, text] of Object.entries(files)) fx.put(rel, text);
  git(fx.root, "add", "--", ...Object.keys(files));
  git(fx.root, "commit", "-q", "-m", message);
}

/**
 * A repository on `main` holding the CI fixtures, the spec at 1.6.0 and `files`, fetched as
 * origin, with `feature` cut from that commit. Each case then commits on `feature` and advances
 * `main` (advanceMain), so the merge-base of HEAD and origin/main is the commit made here.
 */
function fixtureRepo(files: Readonly<Record<string, string>> = {}): Fixture {
  const fx = gitFixture({ remote: false, files: { [SPEC_REL]: spec("1.6.0") } });
  writeReferenceDir(fx.root, CAPS);
  for (const [rel, text] of Object.entries({ "ci/pre-push-tier.json": TIER, ...files }))
    fx.put(rel, text);
  git(fx.root, "add", "--", "ci", ...Object.keys(files));
  git(fx.root, "commit", "-q", "-m", "base: CI fixtures and the branch point");
  git(fx.root, "remote", "add", "origin", fx.root);
  git(fx.root, "fetch", "-q", "origin");
  git(fx.root, "checkout", "-q", "-b", "feature");
  return fx;
}

/** Commits `files` on main and fetches origin, so origin/main moves past the branch point. */
function advanceMain(fx: Fixture, files: Readonly<Record<string, string>>, message: string): void {
  git(fx.root, "checkout", "-q", "main");
  commit(fx, files, message);
  git(fx.root, "fetch", "-q", "origin");
  git(fx.root, "checkout", "-q", "feature");
}

/** The environment the wrapper gives a fast-tier task for HEAD: the real selection, then taskEnv. */
function baseEnv(root: string, id: string): NodeJS.ProcessEnv {
  const head = git(root, "rev-parse", "HEAD").trim();
  const sel = selectForShas(root, [head], {});
  return taskEnv(id, { cwd: root, env: {}, baseRef: sel.baseRef, draftRelax: false });
}

function lint(root: string): ReturnType<typeof runLinter> {
  return runLinter(root, ["specs"], { env: baseEnv(root, "lint-specs") });
}

function checkSkills(root: string): ReturnType<typeof runIn> {
  return runIn(CHECK_SKILL_VERSIONS, root, baseEnv(root, "check-skill-versions"));
}

describe("lint-specs under a target that advanced after the branch point (issue #2478)", () => {
  it("(a) passes a branch cut before main bumped a spec the branch does not touch", () => {
    const fx = fixtureRepo();
    commit(fx, { "docs/feature.md": "branch work\n" }, "branch work");
    advanceMain(
      fx,
      { [SPEC_REL]: spec("1.7.0", "# Windows service management, revised") },
      "bump 0252",
    );
    const r = lint(fx.root);
    assert.equal(r.status, 0, r.output);
  });

  it("(b) still fails a branch that edits a spec without bumping its version", () => {
    const fx = fixtureRepo();
    commit(
      fx,
      { [SPEC_REL]: spec("1.6.0", "# Windows service management, branch edit") },
      "edit 0252",
    );
    advanceMain(
      fx,
      { [SPEC_REL]: spec("1.7.0", "# Windows service management, revised") },
      "bump 0252",
    );
    const r = lint(fx.root);
    assert.equal(r.status, 1, r.output);
    assert.match(
      r.output,
      /\[FAIL\] specs\/0252-windows-service-management\.md: content changed against/,
    );
  });
});

describe("check-skill-versions under a target that advanced after the branch point (issue #2478)", () => {
  const BASE_SKILL = renderSkill("1.0.0", "Alpha.\n\nOmega.");

  it("(c1) passes a branch cut before main bumped a skill the branch does not touch", () => {
    const fx = fixtureRepo({ [SKILL_REL]: BASE_SKILL });
    commit(fx, { "docs/feature.md": "branch work\n" }, "branch work");
    advanceMain(
      fx,
      { [SKILL_REL]: renderSkill("1.1.0", "Alpha, revised by main.\n\nOmega.") },
      "bump skill",
    );
    const r = checkSkills(fx.root);
    assert.equal(r.status, 0, r.stdout + r.stderr);
  });

  it("(c2) fails a branch that edits a skill without a bump while main bumped it (both sides, different regions)", () => {
    const fx = fixtureRepo({ [SKILL_REL]: BASE_SKILL });
    commit(
      fx,
      { [SKILL_REL]: renderSkill("1.0.0", "Alpha.\n\nOmega, revised by the branch.") },
      "edit skill",
    );
    advanceMain(
      fx,
      { [SKILL_REL]: renderSkill("1.1.0", "Alpha, revised by main.\n\nOmega.") },
      "bump skill",
    );
    const r = checkSkills(fx.root);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /FAIL artifacts\/core\/skills\/example\/SKILL\.md/);
  });

  it("(c3) fails a branch that edits a skill without a bump when main did not touch it", () => {
    const fx = fixtureRepo({ [SKILL_REL]: BASE_SKILL });
    commit(
      fx,
      { [SKILL_REL]: renderSkill("1.0.0", "Alpha.\n\nOmega, revised by the branch.") },
      "edit skill",
    );
    advanceMain(fx, { "docs/main.md": "main work\n" }, "main work");
    const r = checkSkills(fx.root);
    assert.equal(r.status, 1, r.stdout + r.stderr);
  });
});

describe("selectForShas baseRef (spec 0279 R8e, R8f; issue #2478)", () => {
  it("is the merge-base SHA of HEAD and the target, not the target name", () => {
    const fx = fixtureRepo();
    commit(fx, { "docs/feature.md": "branch work\n" }, "branch work");
    advanceMain(fx, { "docs/main.md": "main work\n" }, "main work");
    const sel = selectForShas(fx.root, [git(fx.root, "rev-parse", "HEAD").trim()], {});
    assert.equal(sel.baseRef, git(fx.root, "rev-parse", "HEAD~1").trim());
    assert.match(sel.baseRef ?? "", /^[0-9a-f]{40}$/);
  });

  it("falls back to the target name when the target resolves but has no merge-base", () => {
    const fx = fixtureRepo();
    git(fx.root, "checkout", "-q", "--orphan", "unrelated");
    git(fx.root, "commit", "-q", "--allow-empty", "-m", "unrelated history");
    git(fx.root, "checkout", "-q", "feature");
    const sel = selectForShas(fx.root, [git(fx.root, "rev-parse", "HEAD").trim()], {
      CREWRIG_PRE_PUSH_BASE: "unrelated",
    });
    assert.equal(sel.baseRef, "unrelated");
  });

  it("is null when the target does not resolve", () => {
    const fx = fixtureRepo();
    const sel = selectForShas(fx.root, [git(fx.root, "rev-parse", "HEAD").trim()], {
      CREWRIG_PRE_PUSH_BASE: "origin/nope",
    });
    assert.equal(sel.baseRef, null);
  });
});
