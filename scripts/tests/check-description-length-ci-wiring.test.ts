// check-description-length-ci-wiring.test.ts — the CI reference and the GitHub workflow wire
// the description-length check (spec 0269 R11): Node.js 24, production install, the script
// itself, and a path filter that covers the sources and every compiled output tree.
//
// Assertions are functions over parsed data so the mutation tests run the same functions on
// in-memory mutated copies. Paths are decided by the repo glob engine.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { globToRegExp } from "../lib/glob-engine.ts";
import { REPO } from "./lib/build-fixture-tree.ts";
import {
  ciMemberStep,
  ciTaskDelegatedCommands,
  effectivePaths,
  resolveCapabilityCommands,
} from "./lib/ci-task-commands.ts";
import { yamlLib } from "./lib/yaml-lib.ts";
import { gatePaths } from "./lib/capability-path-scan.ts";
import { readWorkflowUnionText } from "./lib/workflow-union.ts";
import { readReferenceText } from "./lib/ci-reference-fixtures.ts";

interface Capability {
  readonly id: string;
  readonly paths?: readonly string[];
  readonly trigger: readonly { readonly on?: string; readonly paths?: readonly string[] }[];
  readonly requires?: { readonly runtime?: string | readonly string[] };
  readonly command?: readonly string[];
}

const ID = "check-description-length";
const SCRIPT = "scripts/check-description-length.ts";
const COVERED = [
  "artifacts/core/skills/spec-author/SKILL.md",
  ".claude/skills/spec-author/SKILL.md",
  ".claude/agents/spec-author.md",
  ".gemini/skills/spec-author/SKILL.md",
  ".gemini/agents/spec-author.md",
  ".github/skills/spec-author/SKILL.md",
  ".github/agents/spec-author.md",
  ".agents/skills/spec-author/SKILL.md",
  ".agents/agents/spec-author.md",
  SCRIPT,
  "scripts/check-skill-quality.ts",
  "scripts/lib/skill-quality/run.ts",
  "scripts/lib/skill-citations/grammar.ts",
  "scripts/lib/skill-evals/schema.ts",
  "scripts/lib/paths.ts",
  "scripts/tests/lib/skill-quality-fixture.ts",
];

function loadCapability(): Capability {
  const text = readReferenceText(REPO);
  const caps = (yamlLib.load(text) as { capabilities?: Capability[] }).capabilities ?? [];
  const cap = caps.find((c) => c.id === ID);
  assert.ok(cap, `the capability reference has a capability '${ID}'`);
  return cap;
}

function assertCapability(cap: Capability): void {
  const runtime = cap.requires?.runtime;
  assert.equal(runtime, "node@24", "runs on node@24");
  assert.ok(
    [...resolveCapabilityCommands(cap.command), ...ciTaskDelegatedCommands(ID)].some((c) =>
      c.includes(SCRIPT),
    ),
    "the capability's task runs the script",
  );
  for (const on of ["pull-request", "push"]) {
    const trig = cap.trigger.find((t) => t.on === on);
    assert.ok(trig, `trigger ${on}`);
    const globs = effectivePaths(cap, trig);
    for (const file of COVERED) {
      assert.ok(
        globs.some((g) => globToRegExp(g).test(file)),
        `${on} paths select ${file}`,
      );
    }
    for (const glob of globs) {
      assert.ok(
        fs.globSync(glob, { cwd: REPO }).length > 0 || glob.includes("*") === false,
        `glob ${glob} matches a real path`,
      );
    }
  }
}

/**
 * The workflow text is the union of the `_ci-*.yml` files. The capability is a named step of the grouped job
 * `governance-checks` (spec 0287 R2), so its node comes from that job's `mode: setup` step and its production
 * install from the same step; the step's own `install` is its level.
 */
function assertJob(text: string): void {
  const member = ciMemberStep(text, ID);
  assert.ok(
    member?.call.includes("./.github/actions/ci-job"),
    "the thin ci-job call for this capability",
  );
  assert.equal(member?.node, "24", "node 24 (the grouped job's setup step)");
  assert.equal(
    member?.inputs.install ?? "omit-dev",
    "omit-dev",
    "the step's install level is production",
  );
  assert.equal(
    member?.production,
    "omit-dev",
    "production install before the check (the setup step)",
  );
  assert.equal(member?.inputs.task ?? "true", "true", "runs task ci:<id> (the ci-job default)");
  // A compiled tree is in the filter when a gate glob selects its description file (#2477 narrowed `.claude/skills/**`
  // to `.claude/skills/*/SKILL.md`, the files the check reads; spec 0325 R16 (a)).
  const selects = (file: string): boolean => gatePaths(ID).some((g) => globToRegExp(g).test(file));
  for (const dir of [".claude", ".gemini", ".github", ".agents"]) {
    assert.ok(selects(`${dir}/skills/spec-author/SKILL.md`), `${dir}/skills in the filter`);
    assert.ok(selects(`${dir}/agents/spec-author.md`), `${dir}/agents in the filter`);
  }
  assert.ok(gatePaths(ID).includes("artifacts/**"));
}

describe("check-description-length CI wiring", () => {
  test("the capability is wired", () => assertCapability(loadCapability()));
  test("the GitHub job is wired", () => assertJob(readWorkflowUnionText(REPO)));

  test("the job also lints the skill sources (spec 0293 R19): the capability's task runs the linter", () => {
    const delegated = ciTaskDelegatedCommands(ID).join("\n");
    assert.ok(delegated.includes("scripts/check-skill-quality.ts"), "the chain reaches the linter");
  });

  test("mutation: a capability without a compiled tree in its paths is rejected", () => {
    const cap = structuredClone(loadCapability()) as unknown as {
      paths?: string[];
      trigger: { paths?: string[] }[];
    };
    cap.paths = (cap.paths ?? []).filter((p) => p !== ".gemini/agents/**");
    for (const t of cap.trigger)
      if (t.paths) t.paths = t.paths.filter((p) => p !== ".gemini/agents/**");
    assert.throws(() => assertCapability(cap as unknown as Capability));
  });

  test("mutation: a capability on the wrong runtime is rejected", () => {
    const cap = { ...loadCapability(), requires: { runtime: "node@22" } };
    assert.throws(() => assertCapability(cap));
  });

  test("mutation: a step without the production install is rejected", () => {
    const text = readWorkflowUnionText(REPO);
    const flow = `with: {mode: run, id: ${ID}, install: omit-dev}`;
    assert.equal(
      text.split(flow).length,
      2,
      "the mutation applies to the one flow-style member call",
    );
    assert.throws(() =>
      assertJob(text.replace(flow, flow.replace("install: omit-dev", "install: none"))),
    );
  });
});
