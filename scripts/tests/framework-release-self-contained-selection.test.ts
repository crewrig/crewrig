// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import type { ShippedFile } from "../lib/framework-release/manifest.ts";
import { formatReport } from "../lib/framework-release/self-contained.ts";
import {
  RAW_DANGEROUS,
  tmp,
  listOf,
  DEMO,
  demoSkill,
  check,
} from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: the shipped set is selected by archive path", () => {
  const TEXT = "See docs/x.md now.\n";

  const IN_SET = [
    "artifacts/library/skills/a/SKILL.md",
    "dist/library/.claude/skills/a/SKILL.md",
    ".claude/skills/init-team/SKILL.md",
    ".gemini/commands/init-soul.toml",
    "artifacts/core/rules/10-x.md",
    "artifacts/core/system-context/a.md",
    "artifacts/core/claude-profiles/a.md",
    "artifacts/core/fragments/a.md",
    "artifacts/core/shared/references/a.md",
  ];
  for (const archive of IN_SET) {
    it(`scans ${archive}`, () => {
      const result = check(listOf({ [archive]: TEXT }));

      assert.deepEqual(
        result.findings.map((f) => f.path),
        [archive],
      );
    });
  }

  const OUT_OF_SET = [
    `${DEMO}/evals/e.md`,
    `${DEMO}/tests/t.md`,
    `${DEMO}/assets/a.md`,
    `${DEMO}/assets/sub/a.md`,
    `${DEMO}/references/data.bin`,
    `${DEMO}/references/pic.png`,
    "config/teams/a.md",
    "scripts/lib/a.ts",
    "docs/a.md",
    ".claude/skills/not-an-init-skill/SKILL.md",
  ];
  for (const archive of OUT_OF_SET) {
    it(`does not scan ${archive}`, () => {
      const files = [...demoSkill(), ...listOf({ [archive]: TEXT })];

      assert.deepEqual(check(files).findings, []);
    });
  }

  it("scans every extension of the list and no other", () => {
    for (const ext of ["md", "json", "toml", "yml", "yaml", "txt", "ts", "js", "py", "sh"]) {
      const archive = `${DEMO}/references/e.${ext}`;
      const result = check([...demoSkill(), ...listOf({ [archive]: TEXT })]);
      assert.ok(
        result.findings.some((f) => f.path === archive),
        `.${ext} is scanned`,
      );
    }
    const other = check([...demoSkill(), ...listOf({ [`${DEMO}/references/e.csv`]: TEXT })]);
    assert.deepEqual(other.findings, []);
  });

  it("classifies a mapped entry by its archive path, wherever abs lives", () => {
    const abs = path.join(tmp, "elsewhere", "evals", "source.md");
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, TEXT);
    const scanned: ShippedFile = {
      path: `${DEMO}/references/mapped.md`,
      abs,
      mode: 0o644,
    };
    const ignored: ShippedFile = {
      path: `${DEMO}/evals/mapped.md`,
      abs,
      mode: 0o644,
    };

    const result = check([...demoSkill(), scanned, ignored]);

    assert.deepEqual(
      result.findings.map((f) => f.path),
      [scanned.path],
    );
  });
});

// ------------------------------------------------------------------- lines, order, hostile input

describe("self-contained check: lines, order and hostile content", () => {
  it("gives the line of each token, counting every line before it", () => {
    const files = listOf({
      "artifacts/core/rules/10-x.md": "a\n\nb docs/one.md\nc\n\n\n`task go` and specs/two.md\n",
    });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [
        [3, "docs/one.md"],
        [7, "task go"],
        [7, "specs/two.md"],
      ],
    );
  });

  it("counts CRLF lines once and keeps the carriage return out of the token", () => {
    const files = listOf({
      "artifacts/core/rules/10-x.md": "a\r\nSee docs/one.md\r\n\r\nSee specs/two.md\r\n",
    });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [
        [2, "docs/one.md"],
        [4, "specs/two.md"],
      ],
    );
  });

  it("sorts by archive path then numeric line, in byte order, whatever the input order", () => {
    const body = "x\n".repeat(9) + "docs/a.md\n" + "docs/b.md\n";
    const early = "docs/c.md\n";
    const files = listOf({
      "artifacts/core/rules/b.md": early,
      "artifacts/core/rules/a.md": body,
      "artifacts/core/rules/B.md": early,
      "artifacts/core/rules/a-.md": early,
    });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => `${f.path}:${f.line}`),
      [
        "artifacts/core/rules/B.md:1",
        "artifacts/core/rules/a-.md:1",
        "artifacts/core/rules/a.md:10",
        "artifacts/core/rules/a.md:11",
        "artifacts/core/rules/b.md:1",
      ],
    );
    assert.deepEqual(
      formatReport(result).map((l) => l.split(":")[1]),
      ["1", "1", "10", "11", "1"],
    );
  });

  it("handles a very long line with a token at its end", () => {
    const files = listOf({
      "artifacts/core/rules/10-x.md": `${"a ".repeat(400_000)}docs/end.md\n`,
    });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [[1, "docs/end.md"]],
    );
  });

  it("does not throw on NUL and invalid UTF-8 bytes, and keeps the report free of raw controls", () => {
    const bad = Buffer.concat([
      Buffer.from("a\0b\n"),
      Buffer.from([0xff, 0xfe, 0x20]),
      Buffer.from("see docs/odd.md here\n"),
    ]);
    const files = listOf({ "artifacts/core/rules/10-x.md": bad });

    const result = check(files);

    assert.ok(result.findings.some((f) => f.token === "docs/odd.md" && f.line === 2));
    for (const line of formatReport(result)) assert.doesNotMatch(line, RAW_DANGEROUS);
  });

  it("reports an empty file as clean", () => {
    assert.deepEqual(check(listOf({ "artifacts/core/rules/10-x.md": "" })).findings, []);
  });
});

// --------------------------------------------------------------------------------- adversarial
