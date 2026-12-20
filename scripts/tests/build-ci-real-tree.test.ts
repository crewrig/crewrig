// Replaces scripts/tests/test-build-ci.sh (group R: real-tree cases A-F2e, spec 0048 and deltas).
// The committed .gitlab-ci.yml is the contract's output; `--check` writes nothing, so it runs
// on the checkout itself. js-yaml replaces the Bash `yq` reads.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { ciTaskCommands } from "./lib/ci-task-commands.ts";
import { jobText, REPO, runBuildCi, topLevelKeys } from "./lib/ci-reference-fixtures.ts";
import { yamlLib } from "./lib/yaml-lib.ts";
import { readReferenceText } from "./lib/ci-reference-fixtures.ts";

const referenceText = readReferenceText(REPO);
const outputText = fs.readFileSync(path.join(REPO, ".gitlab-ci.yml"), "utf8");

interface Capability {
  readonly id: string;
  readonly portability: string;
}
const reference = yamlLib.load(referenceText) as { capabilities: Capability[] };
const idsOf = (portability: string): string[] =>
  reference.capabilities.filter((c) => c.portability === portability).map((c) => c.id);
const keys = new Set(topLevelKeys(outputText));

// Reserved GitLab keywords, copied verbatim from the Bash suite (case D).
const RESERVED = [
  "stages",
  "workflow",
  "default",
  "include",
  "variables",
  "image",
  "before_script",
  "after_script",
  "cache",
  "services",
  "pages",
];

describe("build-ci real tree (group R)", () => {
  it("A: committed pipeline matches the reference (--check on the checkout)", () => {
    const res = runBuildCi(REPO, ["--check"]);
    assert.equal(res.status, 0);
    assert.equal(res.stdout, "OK: .gitlab-ci.yml matches the CI capability reference.\n");
    assert.equal(res.stderr, "");
  });

  it("B: every portable capability id is a GitLab job key (Scenario 1)", () => {
    const portable = idsOf("portable");
    assert.ok(portable.length > 0, "non-empty portable list (no vacuous pass)");
    assert.deepEqual(
      portable.filter((id) => !keys.has(id)),
      [],
    );
  });

  const build = jobText(outputText, "build");
  it("B1: build job script carries the command (delta-01 R10)", () => {
    assert.ok(build.includes("npm run build --workspaces --if-present"));
  });
  it("B2: build runtime node@24 becomes image node:24 (delta-02 R12, #2494)", () => {
    assert.ok(build.includes("node:24"));
  });
  it("B3: build job has the merge-request rule (trigger mapping)", () => {
    assert.ok(build.includes("merge_request_event"));
  });

  it("C: no engine-specific capability emits a job or placeholder (Scenario 3, R4)", () => {
    const specific = idsOf("specific");
    assert.ok(specific.length > 0, "non-empty specific list (no vacuous pass)");
    assert.deepEqual(
      specific.filter((id) => keys.has(id)),
      [],
    );
  });

  it("D: job count equals the portable capability count", () => {
    const jobs = [...keys].filter((k) => !RESERVED.includes(k) && !k.startsWith("."));
    assert.equal(jobs.length, idsOf("portable").length);
  });

  it("E: check-skill-versions history-depth full emits GIT_DEPTH", () => {
    assert.ok(jobText(outputText, "check-skill-versions").includes("GIT_DEPTH"));
  });

  const parity = jobText(outputText, "mempalace");
  it("F: mempalace tools:[yq] installs yq in before_script", () => {
    assert.ok(parity.includes("/usr/local/bin/yq"));
  });

  const mempalace = jobText(outputText, "mempalace");
  it("F1a: first requires.runtime entry (python@3.12) becomes the image", () => {
    assert.ok(mempalace.includes("image: python:3.12"));
  });
  it("F1b: a further runtime entry (node@24) installs Node in before_script", () => {
    assert.ok(mempalace.includes("setup_24.x"));
  });
  it("F1c: the secondary-runtime install keeps the tools:[yq] install", () => {
    assert.ok(mempalace.includes("/usr/local/bin/yq"));
  });

  for (const [label, text, why] of [
    ["F2a", "cache:", "cached capability emits cache:key:files"],
    [
      "F2b",
      "scripts/tests/mempalace-version-range.test.ts",
      "cache key derived from declared files",
    ],
    ["F2c", ".ci-cache/", "cache persists the .ci-cache/ dir"],
    ["F2d", "ci-cache-guard.ts", "hermetic command wrapped in cache-guard"],
    ["F2e", "setup-transcript-claude.test.ts", "cache-guard unwraps to the declared command"],
  ] as const) {
    it(`${label}: ${why}`, () => {
      // The declared command is `task ci:mempalace` since the migration: the suites the
      // cache-guard unwraps to live in the task body (spec 0283 R1).
      const haystack = label === "F2e" ? ciTaskCommands("mempalace").join("\n") : parity;
      assert.ok(haystack.includes(text), `mempalace job lacks ${text}`);
    });
  }
});

describe("build-ci stages (spec 0287 R11, R15)", () => {
  const doc = yamlLib.load(outputText.replaceAll("!reference ", "")) as Record<
    string,
    { stage?: string; needs?: unknown }
  >;
  it("emits stages in the shared taxonomy order", () => {
    assert.deepEqual(doc["stages"], [
      "gate",
      "modules",
      "governance",
      "extensions",
      "integration",
      "windows",
    ]);
  });
  it("emits stage: <group> on every grouped job and needs: [] on windows jobs only", () => {
    const groups = new Map(
      (reference.capabilities as { id: string; group?: string }[]).map((c) => [c.id, c.group]),
    );
    for (const [id, job] of Object.entries(doc)) {
      const group = groups.get(id);
      if (group === undefined) continue;
      assert.equal(job.stage, group, `${id} stage`);
      if (group === "windows") assert.deepEqual(job.needs, [], `${id} needs`);
      else assert.equal(job.needs, undefined, `${id} has no needs`);
    }
  });
});
