// Spec 0318 R3 and R5, spec 0310 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  type Exemption,
  INTERIM_EXEMPTIONS,
  formatReport,
} from "../lib/framework-release/self-contained.ts";
import { listOf, check, tokensOf, ex } from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: exemptions are exact and expire", () => {
  const A = "artifacts/core/rules/a.md";
  const B = "artifacts/core/rules/b.md";

  it("hides only the exact (file, token) pair", () => {
    const files = listOf({
      [A]: "See docs/x.md and docs/y.md\n",
      [B]: "See docs/x.md\n",
    });

    const result = check(files, [ex(A, "docs/x.md")]);

    assert.deepEqual(
      result.findings.map((f) => [f.path, f.token]),
      [
        [A, "docs/y.md"],
        [B, "docs/x.md"],
      ],
    );
    assert.deepEqual(result.staleExemptions, []);
  });

  it("reports an entry that matches no token as stale, and the result then fails", () => {
    const files = listOf({ [A]: "clean\n" });
    const stale = ex(A, "docs/gone.md", "#2155");

    const result = check(files, [stale]);

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.staleExemptions, [stale]);
    assert.deepEqual(formatReport(result), [
      `stale exemption: ${A} docs/gone.md (owner #2155): remove the entry`,
    ]);
  });

  it("reports an entry as stale when the token it names is only present in another file", () => {
    const files = listOf({ [A]: "clean\n", [B]: "See docs/x.md\n" });
    const stale = ex(A, "docs/x.md");

    const result = check(files, [stale]);

    assert.deepEqual(result.staleExemptions, [stale]);
    assert.deepEqual(tokensOf(result, B), ["docs/x.md"]);
  });

  it("reports a paired checkout form's entry as stale once the pairing exists", () => {
    const files = listOf({
      [A]: "Run `task mempalace:status` or `node crewrig mempalace status`.\n",
    });
    const stale = ex(A, "task mempalace:status");

    const result = check(files, [stale]);

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.staleExemptions, [stale]);
  });

  const BAD: { name: string; entry: Exemption }[] = [
    { name: "an empty ticket", entry: ex(A, "docs/x.md", "") },
    { name: "a wildcard ticket", entry: ex(A, "docs/x.md", "*") },
    {
      name: "a ticket that is not an issue number",
      entry: ex(A, "docs/x.md", "TBD"),
    },
    { name: "a ticket that is only a hash", entry: ex(A, "docs/x.md", "#") },
    { name: "a wildcard token", entry: ex(A, "*") },
    { name: "a glob token", entry: ex(A, "docs/*") },
    { name: "an empty token", entry: ex(A, "") },
    {
      name: "a wildcard file",
      entry: ex("artifacts/core/rules/*", "docs/x.md"),
    },
    { name: "a globstar file", entry: ex("artifacts/**", "docs/x.md") },
    { name: "an empty file", entry: ex("", "docs/x.md") },
  ];
  for (const bad of BAD) {
    it(`refuses ${bad.name}`, () => {
      const files = listOf({ [A]: "See docs/x.md\n" });

      assert.throws(() => check(files, [bad.entry]));
    });
  }
});

describe("self-contained check: the interim exemption list", () => {
  it("is empty, and holds only well-formed, exact entries", () => {
    assert.equal(INTERIM_EXEMPTIONS.length, 0);
    const seen = new Set<string>();
    for (const e of INTERIM_EXEMPTIONS) {
      assert.match(e.ticket, /^#[0-9]+$/, `ticket of ${e.file} ${e.token}`);
      assert.ok(e.file !== "" && !/[*?]/.test(e.file), `file ${e.file}`);
      assert.ok(e.token !== "" && !e.token.includes("*"), `token ${e.token}`);
      assert.ok(e.note.trim() !== "", `note of ${e.file} ${e.token}`);
      const key = `${e.file}\0${e.token}`;
      assert.ok(!seen.has(key), `duplicate entry ${e.file} ${e.token}`);
      seen.add(key);
    }
  });
});

// ------------------------------------------------------------------- relative and call-built forms

describe("self-contained check: an exemption pins the number of occurrences", () => {
  const A = "artifacts/core/rules/a.md";

  it("reports a count mismatch for an extra occurrence on another line and on the same line", () => {
    const files = listOf({ [A]: "See docs/x.md\nand docs/x.md\nthen docs/x.md docs/x.md\n" });

    const result = check(files, [ex(A, "docs/x.md", "#2236", "n", 1)]);

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.staleExemptions, []);
    assert.deepEqual(result.countMismatches, [
      { file: A, token: "docs/x.md", ticket: "#2236", expected: 1, actual: 4 },
    ]);
    const line = formatReport(result).find((l) => l.startsWith("count mismatch:"));
    assert.ok(line, "a count mismatch line");
    for (const part of [A, "docs/x.md", "#2236", "expected 1", "found 4"])
      assert.ok(line.includes(part), `${part} in ${line}`);
  });

  it("reports a mismatch for two occurrences on one line alone", () => {
    const files = listOf({ [A]: "See docs/x.md and docs/x.md\n" });

    const result = check(files, [ex(A, "docs/x.md")]);

    assert.equal(result.countMismatches.length, 1);
    assert.equal(result.countMismatches[0]?.actual, 2);
  });

  it("passes when the count is exact", () => {
    const files = listOf({ [A]: "See docs/x.md\nand docs/x.md\n" });

    const result = check(files, [ex(A, "docs/x.md", "#2236", "n", 2)]);

    assert.deepEqual(result.countMismatches, []);
    assert.deepEqual(result.staleExemptions, []);
    assert.deepEqual(formatReport(result), []);
  });

  const BAD_COUNTS: { name: string; count: unknown }[] = [
    { name: "a count of zero", count: 0 },
    { name: "a negative count", count: -1 },
    { name: "a non-integer count", count: 1.5 },
    { name: "a missing count", count: undefined },
  ];
  for (const bad of BAD_COUNTS) {
    it(`refuses ${bad.name}`, () => {
      const files = listOf({ [A]: "See docs/x.md\n" });
      const entry = { ...ex(A, "docs/x.md"), count: bad.count } as unknown as Exemption;

      assert.throws(() => check(files, [entry]), /count/);
    });
  }
});

// ------------------------------------------------------------------------------- bounded import regex
