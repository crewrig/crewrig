// build-components-conformance.test.ts — the shell/TypeScript conformance of model
// resolution (spec 0250 R21, requirement 19; scenario 16). The shell side is REPLAYED from
// fixtures/model-resolve-oracle (spec 0262 R17): the shell library is retired (row I2), so
// model-resolve-golden-regen.ts reconciles the goldens against the twin, and this suite
// compares them with it.
//
// Per (agent, target) pair the offering id, native value, directed frontmatter lines, prose,
// diagnostics, `mapping_in_force` handle and standard error are compared between the stored
// `resolve_agent` outcome and `resolveAgent`. The corpus is the 6 core agents on the four targets,
// every fixture of scripts/tests/fixtures/agent-profiles/, and every builder of lib/mapping-fixtures.ts
// (the inline cases of test-model-resolution.sh plus an axis matrix); organisation-channel cases are
// the sibling suite's. A guard fails when a fixture-defining section of the Bash suite has no
// builder, so the two cannot drift. Where the twin differs on purpose, the case is listed in
// RESOLVE_DOCUMENTED with its clause: an unlisted difference fails, and so does a listed one that
// vanishes. In reconcile mode each group is reconciled against the twin first (reconcileGroup).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { reconcileGroup } from "./lib/model-resolve-golden.ts";
import { reconciling } from "./lib/golden-reconcile.ts";
import { RESOLVE_DOCUMENTED } from "./lib/resolve-documented.ts";
import {
  checkCase,
  diffOutcomes,
  limited,
  REPO,
  runShellResolve,
  runTwinResolve,
  type Outcome,
  type ResolveCase,
} from "./lib/shell-resolve-harness.ts";
import { BUILDERS, casesOf, oracleRoot, type Builder } from "./lib/mapping-fixtures.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conformance-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

interface Result {
  readonly c: ResolveCase;
  readonly shell: Outcome;
  readonly twin: Outcome;
}
const results = new Map<string, Result[]>();
/** Merge directories that a case group left non-empty: nothing here may merge (core tree, no org file). */
const leaks: string[] = [];
/** What reconcile refused, by group and case (always empty when replaying). */
const refusals: string[] = [];

/** One stored group per case group (the twin runs in-process), each in its own merge directories. */
async function compare(group: string, cases: ResolveCase[]): Promise<void> {
  const [ms, mt] = ["shell", "twin"].map((side) => fs.mkdtempSync(path.join(tmp, `${side}-`)));
  const shell = await runShellResolve(
    cases.map((c) => ({ ...c, mergeDir: ms })),
    `conformance/${group}`,
  );
  const twinCases = cases.map((c) => ({ ...c, mergeDir: mt }));
  const twin = runTwinResolve(twinCases);
  if (reconciling())
    refusals.push(...reconcileGroup(twinCases, `conformance/${group}`, twin, RESOLVE_DOCUMENTED));
  results.set(
    group,
    cases.map((c, i) => ({ c, shell: shell[i] as Outcome, twin: twin[i] as Outcome })),
  );
  for (const dir of [ms, mt]) if (fs.readdirSync(dir as string).length > 0) leaks.push(group);
}
const groupOf = (b: Builder) => () =>
  compare(`builder ${b.label}: ${b.name}`, casesOf(b, tmp, b.build(tmp)));

const agentsDir = path.join(REPO, "artifacts", "core", "agents");
const agents = fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir).sort() : [];
// Issue #1937: the live core profiles now declare `reasoning`, which the frozen shell never knew, so
// the core agents (six since #2569 retired doc-writer, #2577 spec-author, #2375 ci-parity, #2375 ci-configurator and #2375 ci-debugger) are read from a frozen copy
// (`oracle-agents/`) of their sources as on main before that change, the way `oracle-mappings/`
// freezes the mappings.
// The goldens stay keyed and valued as recorded; the live state is checked by
// agent-profile-committed.test.ts.
const frozenAgentsDir = path.join(
  REPO,
  "scripts",
  "tests",
  "fixtures",
  "build-components",
  "oracle-agents",
);
const frozenAgents = new Set(fs.existsSync(frozenAgentsDir) ? fs.readdirSync(frozenAgentsDir) : []);
const agentDirOf = (a: string): string => (frozenAgents.has(a) ? frozenAgentsDir : agentsDir);
const TARGETS = ["claude", "gemini", "copilot", "antigravity"];
const profileDir = path.join(REPO, "scripts", "tests", "fixtures", "agent-profiles");
const fixtures = fs.existsSync(profileDir) ? fs.readdirSync(profileDir).sort() : [];
const plain = BUILDERS.filter((b) => b.org !== true);

const agentCase = (a: string, target: string): ResolveCase => ({
  label: `core agent ${a}/${target}`,
  repoDir: oracleRoot(tmp),
  agent: a,
  source: path.join(agentDirOf(a), a, "AGENT.md"),
  target,
});
const fixtureCases = fixtures.flatMap((f) =>
  TARGETS.map((target) => ({
    ...agentCase("probe", target),
    label: `fixture ${f}/${target}`,
    source: path.join(profileDir, f),
  })),
);
await limited([
  ...TARGETS.map(
    (t) => () =>
      compare(
        `core agents on ${t}`,
        agents.map((a) => agentCase(a, t)),
      ),
  ),
  () => compare("agent-profiles fixtures", fixtureCases),
  ...plain.map(groupOf),
]);

const problems = (rs: readonly Result[]): string[] =>
  rs.flatMap((r) => checkCase(r.c, r.shell, r.twin, RESOLVE_DOCUMENTED));

describe("resolution: the shell library and its twin agree", () => {
  for (const [group, rs] of results) test(group, () => assert.deepEqual(problems(rs), []));
  test("reconcile refuses no case group (vacuous when replaying)", () =>
    assert.deepEqual(refusals, []));
  test("no case group merged anything", () => assert.deepEqual(leaks, []));

  test("the corpus is the whole surface and is not vacuous", (t) => {
    const all = [...results.values()].flat();
    const real = all.filter((r) => r.c.label.startsWith("core agent"));
    assert.equal(agents.length, 6, "6 core agent sources");
    assert.equal(real.length, 24, "6 agents x 4 targets");
    assert.ok(fixtures.length >= 1, "scripts/tests/fixtures/agent-profiles/ holds a fixture");
    const served = real.filter((r) => r.shell.offeringId !== "");
    const recorded = real.filter((r) => r.shell.diagLines.length > 0 || r.shell.fmLines.length > 0);
    assert.ok(served.length >= 18, `only ${served.length} of 24 real pairs select an offering`);
    assert.ok(
      recorded.length >= 18,
      `only ${recorded.length} of 24 real pairs record a drop, note or line`,
    );
    for (const target of TARGETS) {
      const mine = real.filter((r) => r.c.target === target);
      const count = (f: (r: Result) => boolean): number => mine.filter(f).length;
      t.diagnostic(
        `${target}: offering ${count((r) => r.shell.offeringId !== "")}, drop/note ${count((r) => r.shell.diagLines.length > 0)}, frontmatter ${count((r) => r.shell.fmLines.length > 0)}, prose ${count((r) => r.shell.prose !== "")}`,
      );
    }
    assert.ok(all.some((r) => r.shell.prose !== "") && all.some((r) => r.shell.fmLines.length > 0));
    assert.ok(all.length >= 184, `only ${all.length} pairs compared`);
    const listed = all.filter(
      (r) => problems([r]).length === 0 && diffOutcomes(r.shell, r.twin).length > 0,
    );
    assert.equal(listed.length, 4, "the documented differences all fire (a vanished one fails)");
    t.diagnostic(
      `${all.length} pairs (${real.length} real), ${results.size} groups, ${listed.length} listed differences`,
    );
    t.diagnostic(
      `${execFileSync("yq", ["--version"], { encoding: "utf8" }).trim()}; documented: ${RESOLVE_DOCUMENTED.map((d) => d.id)}`,
    );
  });

  test("a difference names the pair and the differing output (scenario 16)", () => {
    const [first] = [...results.values()].flat();
    assert.ok(first !== undefined);
    const twin: Outcome = {
      ...first.twin,
      offeringId: "mutant",
      fmLines: ["effort: bogus"],
      derivedAfter: 7,
    };
    const message = checkCase(first.c, first.shell, twin, [])[0] ?? "";
    for (const part of [
      first.c.label,
      "offeringId",
      "mutant",
      "fmLines",
      "effort: bogus",
      "derivedAfter",
    ]) {
      assert.ok(message.includes(part), `${part} missing from: ${message}`);
    }
    assert.deepEqual(checkCase(first.c, first.shell, first.shell, []), []);
  });
});

// The guard that tied every fixture of the Bash suite test-model-resolution.sh to a builder retired
// with that suite (spec 0262 requirement 17, row I2); the builders stay, keyed by unique name.
describe("fixture builders", () => {
  test("builder names are unique", () => {
    assert.equal(new Set(BUILDERS.map((b) => b.name)).size, BUILDERS.length);
  });
});
