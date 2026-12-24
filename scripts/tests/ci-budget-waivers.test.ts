// Spec 0325 R15 (d), #2453: the budget side of the scan-cover waivers (lib/ci-budget/waivers.ts). A waiver is stale when
// its class stays within its maximum with the glob added to the capability's paths. The inputs are the real capability
// reference and graph, offline (as the R47 tests of ci-budget-check.test.ts); the class maxima are derived from measured
// counts, never hard-coded, and the capability is the first one whose paths gain a job of the class with the glob.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";

import { countClass, type ClassDeps } from "../lib/ci-budget/classes.ts";
import type { ClassBudget } from "../lib/ci-budget/data.ts";
import { loadGraph } from "../lib/ci-budget/graph.ts";
import { parseWaivers, staleWaivers } from "../lib/ci-budget/waivers.ts";
import { readReference } from "../lib/ci-parity/reference-read.ts";
import { addMarked } from "../lib/test-select/gap-paths.ts";
import type { ScanWaiver } from "../lib/test-select/gap-tables.ts";
import { trackedFiles } from "../lib/ts-scope.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const REFERENCE = "docs/merge-queue.md";
const GLOB = ["docs", "**"].join("/");
const TRACKED = new Set(trackedFiles());
const realFile = (rel: string): string | null => {
  const file = path.join(REPO, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
};
const entry = (cls: string, draft: number, ready: number): ClassBudget => ({
  class: cls,
  reference: REFERENCE,
  draft,
  ready,
  reason: "test",
  issue: 2453,
});
const waiver = (capability: string, cls = "docs-prose"): ScanWaiver => ({
  capability,
  glob: GLOB,
  class: cls,
  reason: "test",
});

describe("staleWaivers: a waiver is stale once its class has headroom (R15 (d))", () => {
  let deps: ClassDeps;
  let capability = "";
  let without = { draft: 0, ready: 0 };
  let withGlob = { draft: 0, ready: 0 };

  before(async () => {
    const ref = readReference(REPO);
    deps = { refText: ref.text, graph: loadGraph(realFile), isTracked: (r) => TRACKED.has(r) };
    without = await countClass(REFERENCE, deps);
    for (const id of ref.fileOf.keys()) {
      let text: string | undefined;
      try {
        text = addMarked(ref.text, id, GLOB);
      } catch {
        continue; // a capability with no pull-request paths takes no generated path
      }
      if (text === undefined) continue;
      const counts = await countClass(REFERENCE, { ...deps, refText: text });
      if (counts.draft > without.draft || counts.ready > without.ready) {
        capability = id;
        withGlob = counts;
        return;
      }
    }
  });

  it("the fixture is not vacuous: adding the glob to the capability starts one more job of the class", () => {
    assert.notEqual(capability, "");
    assert.ok(withGlob.draft > without.draft || withGlob.ready > without.ready);
  });

  it("a class that stays within its maximum with the glob added is a stale-waiver finding", async () => {
    const out = await staleWaivers(
      [waiver(capability)],
      [entry("docs-prose", withGlob.draft, withGlob.ready)],
      deps,
    );

    assert.equal(out.length, 1);
    assert.match(
      out[0] as string,
      new RegExp(
        `^stale-waiver: ${capability} ${GLOB.replace("*", "\\*")} \\(class docs-prose\\) is not needed: class 'docs-prose' stays within its maximum with it \\(draft ${withGlob.draft} of ${withGlob.draft}, ready ${withGlob.ready} of ${withGlob.ready}\\)`,
      ),
    );
  });

  it("a class that would exceed its maximum with the glob added is not stale", async () => {
    // The maximum is what the class starts now: the waiver is the only thing keeping the cover out.
    const out = await staleWaivers(
      [waiver(capability)],
      [entry("docs-prose", without.draft, without.ready)],
      deps,
    );

    assert.deepEqual(out, []);
  });

  it("exceeding the maximum at one tier only is enough to keep the waiver", async () => {
    const draftOnly = withGlob.draft > without.draft;
    const max = draftOnly
      ? entry("docs-prose", without.draft, withGlob.ready)
      : entry("docs-prose", withGlob.draft, without.ready);

    assert.deepEqual(await staleWaivers([waiver(capability)], [max], deps), []);
  });

  it("a class that is not in per_class_jobs is a finding", async () => {
    const out = await staleWaivers(
      [waiver(capability, "ghost")],
      [entry("docs-prose", 1, 1)],
      deps,
    );

    assert.equal(out.length, 1);
    assert.match(
      out[0] as string,
      /^stale-waiver: .*\(class ghost\) is not needed: class 'ghost' is not in per_class_jobs;/,
    );
  });

  it("a capability that is not in the reference is a finding", async () => {
    const out = await staleWaivers(
      [waiver("no-such-capability")],
      [entry("docs-prose", 99, 99)],
      deps,
    );

    assert.equal(out.length, 1);
    assert.match(out[0] as string, /capability 'no-such-capability' is not in the reference/);
  });

  it("each waiver is judged alone, in the order given", async () => {
    const out = await staleWaivers(
      [waiver("no-such-capability"), waiver(capability), waiver(capability, "ghost")],
      [entry("docs-prose", without.draft, without.ready)],
      deps,
    );

    assert.equal(out.length, 2);
    assert.match(out[0] as string, /no-such-capability/);
    assert.match(out[1] as string, /class 'ghost'/);
  });
});

describe("parseWaivers reads the scanCoverWaivers of a declarations file", () => {
  it("returns the waivers, and none for a file without the table", () => {
    const w = { capability: "c", glob: "g/**", class: "k", reason: "r" };

    assert.deepEqual(parseWaivers(JSON.stringify({ scanCoverWaivers: [w] })), [w]);
    assert.deepEqual(parseWaivers("{}"), []);
  });

  it("throws on a waiver with an empty field", () => {
    const bad = { capability: "c", glob: "", class: "k", reason: "r" };

    assert.throws(
      () => parseWaivers(JSON.stringify({ scanCoverWaivers: [bad] })),
      /scanCoverWaivers\[0\]/,
    );
  });
});
