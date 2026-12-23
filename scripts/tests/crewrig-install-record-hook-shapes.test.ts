// crewrig-install-record-hook-shapes.test.ts — what a record may hold for an organization hook, and the leftovers of an
// interrupted removal (spec 0324 R14, R17; plan of issue #2116, steps 13.3 to 13.5; finding v4-F2). A placement of any
// other shape makes the whole record unreadable, so a crafted one never reaches an operator's file; one of the right
// shape is still removed only when its digest is the recorded one. In process, against a throwaway HOME.

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";

import type { PlacementLog } from "../lib/setup/install-record.ts";
import { recordFile } from "../lib/setup/install-record-file.ts";
import { pathDigest } from "../lib/setup/tree-digest.ts";
import {
  HOOK_FILE,
  KEY,
  OTHER_KEY,
  copyOf,
  installed,
  put,
  readHookFile,
  recordStep,
  sourceOf,
  textOf,
  under,
} from "./lib/org-hook-record.ts";

const NO = "overlay.hooks was answered no";
const LEFT = ".crewrig-removing-0123456789ab";
const RECORD = ".crewrig/install-records/claude.json";

const writeRecordOf = (home: string, placements: readonly object[]): string =>
  put(home, RECORD, textOf({ version: 1, cli: "claude", placements }));
const placementsOf = (home: string): { kind: string; path?: string }[] =>
  (JSON.parse(fs.readFileSync(recordFile(home, "claude"), "utf8")) as { placements: [] })
    .placements;

describe("the shapes a record may hold for a hook", () => {
  const sha256 = "0".repeat(64);
  const copy = (over: object) => ({
    kind: "path",
    path: copyOf("claude", "guard"),
    source: sourceOf("guard"),
    type: "dir",
    sha256,
    ...over,
  });
  const hook = (over: object) => ({
    kind: "hook",
    file: HOOK_FILE.claude,
    event: "PreToolUse",
    key: KEY,
    name: "guard",
    source: sourceOf("guard"),
    type: "entry",
    sha256,
    ...over,
  });
  const damaged: [string, object][] = [
    ["a copy with `..`", copy({ path: `.crewrig/org-hooks/${KEY}/claude/../guard` })],
    ["a copy under a bad key", copy({ path: ".crewrig/org-hooks/mine/claude/guard" })],
    ["a copy of another CLI", copy({ path: copyOf("gemini", "guard") })],
    ["a path below a copy", copy({ path: `${copyOf("claude", "guard")}/hook.json` })],
    ["the hooks home itself", copy({ path: `.crewrig/org-hooks/${KEY}/claude` })],
    ["an install record", copy({ path: ".crewrig/install-records/claude.json", type: "file" })],
    ["a copy that is a file", copy({ type: "file" })],
    ["a copy from another kind of source", copy({ source: "artifacts/org/skills/guard" })],
    ["a copy from another hook", copy({ source: sourceOf("audit") })],
    ["an entry of another file", hook({ file: ".claude/settings.local.json" })],
    ["an entry of an event setup never wires", hook({ event: "Stop" })],
    ["an entry under a bad key", hook({ key: "../x" })],
    ["an entry with a bad name", hook({ name: "Guard" })],
    ["an entry from another hook", hook({ source: sourceOf("audit") })],
    ["an entry typed as a file", hook({ type: "file" })],
  ];
  for (const [what, placement] of damaged) {
    test(`${what} makes the record unreadable`, async () => {
      const { home, org } = await installed("claude", ["guard"]);
      const text = readHookFile(home, "claude");
      put(
        home,
        ".crewrig/install-records/claude.json",
        textOf({ version: 1, cli: "claude", placements: [placement] }),
      );
      const { lines } = await recordStep(home, org, "claude", (log) =>
        log.withdrawn.set(sourceOf("guard"), NO),
      );
      assert.match(lines[0] ?? "", /is unreadable or not of the expected shape/);
      assert.equal(readHookFile(home, "claude"), text);
      assert.equal(fs.existsSync(under(home, copyOf("claude", "guard"))), true);
    });
  }
});

describe("a crafted record of the right shape", () => {
  test("names another organization's copy and entry: a mismatched digest leaves both", async () => {
    const { home, org } = await installed("claude", ["guard"], OTHER_KEY);
    const text = readHookFile(home, "claude");
    const crafted = placementsOf(home).map((p) => ({ ...p, sha256: "0".repeat(64) }));
    writeRecordOf(home, crafted);
    fs.rmSync(under(org, sourceOf("guard")), { recursive: true });
    const { lines } = await recordStep(home, org, "claude");
    assert.equal(lines.length, 2, lines.join("\n"));
    for (const line of lines) assert.match(line, /^ {2}Left in place: .* it changed since setup/);
    assert.equal(readHookFile(home, "claude"), text);
    assert.equal(fs.existsSync(under(home, copyOf("claude", "guard", OTHER_KEY))), true);
  });
});

describe("v4-F2: the aside of an interrupted removal of a hook copy whose source is held", () => {
  const aside = `.crewrig/org-hooks/${KEY}/claude/${LEFT}`;

  /** A HOME whose removal of the copy of `guard` stopped after the rename: the record lists the aside. */
  async function interrupted(): Promise<{ home: string; org: string }> {
    const { home, org } = await installed("claude", ["guard"]);
    fs.renameSync(under(home, copyOf("claude", "guard")), under(home, aside));
    writeRecordOf(
      home,
      placementsOf(home).map((p) => (p.kind === "path" ? { ...p, path: aside } : p)),
    );
    return { home, org };
  }

  const reasons: [string, (log: PlacementLog) => void][] = [
    ["withdrawn", (log) => log.withdrawn.set(sourceOf("guard"), NO)],
    ["settled", (log) => log.settled.set(sourceOf("guard"), "replaced")],
  ];
  for (const [what, change] of reasons) {
    test(`${what}: the aside is removed at the next run and leaves the record`, async () => {
      const { home, org } = await interrupted();
      const { lines } = await recordStep(home, org, "claude", change);
      assert.equal(fs.existsSync(under(home, aside)), false);
      const swept = `  Removed: ~/${aside} — left over by an earlier removal that did not finish`;
      assert.ok(lines.includes(swept), lines.join("\n"));
      assert.deepEqual(placementsOf(home), []);
    });
  }

  test("neither: the aside stays recorded and is named as held by its source", async () => {
    const { home, org } = await interrupted();
    const before = pathDigest(under(home, aside));
    const { lines } = await recordStep(home, org, "claude");
    assert.equal(lines.length, 1);
    assert.match(lines[0] ?? "", /its source is in the organization directory/);
    assert.deepEqual(pathDigest(under(home, aside)), before);
    assert.equal(placementsOf(home).filter((p) => p.path === aside).length, 1);
  });

  test("an aside that changed is named and left, whatever the answer", async () => {
    const { home, org } = await interrupted();
    put(home, `${aside}/check.mjs`, "// edited\n");
    const { lines } = await recordStep(home, org, "claude", (log) =>
      log.withdrawn.set(sourceOf("guard"), NO),
    );
    assert.match(lines.join("\n"), /Left in place: .*crewrig-removing-0123456789ab — it changed/);
    assert.equal(fs.existsSync(under(home, `${aside}/check.mjs`)), true);
  });

  test("an unrecorded aside beside a copy is named and left", async () => {
    const { home, org } = await installed("claude", ["guard"]);
    put(home, `${aside}/check.mjs`, "x\n");
    const { lines } = await recordStep(home, org, "claude");
    assert.equal(lines.length, 1, lines.join("\n"));
    assert.match(lines[0] ?? "", /not in the install record, so setup does not remove it/);
    assert.equal(fs.existsSync(under(home, `${aside}/check.mjs`)), true);
  });
});
