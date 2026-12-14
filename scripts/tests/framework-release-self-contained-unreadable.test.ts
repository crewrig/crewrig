// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import {
  type CheckResult,
  type Exemption,
  type Finding,
  findSelfContainedViolations,
  formatReport,
} from "../lib/framework-release/self-contained.ts";
import {
  SELF_CONTAINED,
  WIN,
  MAX_BYTES,
  RAW_DANGEROUS,
  tmp,
  listOf,
  check,
  ex,
} from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: unreadable files are findings, never followed", () => {
  function assertUnreadable(result: CheckResult, archive: string): void {
    assert.deepEqual(
      result.findings.map((f) => [f.path, f.rule]),
      [[archive, "unreadable"]],
    );
  }

  it("refuses a symlink abs and never reads the canary it points to", { skip: WIN }, () => {
    // Skipped on win32: creating a symlink there needs a privilege the runner may lack.
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-canary-"));
    try {
      const canary = path.join(outside, "canary.md");
      fs.writeFileSync(canary, "docs/CANARYSECRET.md\n");
      const abs = path.join(tmp, "link.md");
      fs.symlinkSync(canary, abs);
      const archive = "artifacts/core/rules/10-x.md";

      const result = check([{ path: archive, abs, mode: 0o644 }]);

      assertUnreadable(result, archive);
      const printed = JSON.stringify(result) + formatReport(result).join("\n");
      assert.ok(!printed.includes("CANARYSECRET"));
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });

  it("never lets an exemption hide an unreadable file", () => {
    const abs = path.join(tmp, "a-directory-exempt");
    fs.mkdirSync(abs);
    const archive = "artifacts/core/rules/10-x.md";
    const exemptions: Exemption[] = [
      {
        file: archive,
        token: "not a regular file",
        ticket: "#2155",
        note: "tries to hide the refusal",
        count: 1,
      },
    ];

    const result = findSelfContainedViolations([{ path: archive, abs, mode: 0o644 }], exemptions);

    assertUnreadable(result, archive);
  });

  it("refuses a directory as abs", () => {
    const abs = path.join(tmp, "a-directory");
    fs.mkdirSync(abs);
    const archive = "artifacts/core/rules/10-x.md";

    assertUnreadable(check([{ path: archive, abs, mode: 0o644 }]), archive);
  });

  it("refuses a FIFO as abs without blocking on it", { skip: WIN }, () => {
    // Skipped on win32: there is no mkfifo. The check runs in a child so that a read of the FIFO
    // (which blocks forever) fails this test by timeout instead of hanging the suite.
    const fifo = path.join(tmp, "pipe");
    const made = spawnSync("mkfifo", [fifo]);
    assert.equal(made.status, 0, `mkfifo: ${made.stderr}`);
    const archive = "artifacts/core/rules/10-x.md";
    const script = path.join(tmp, "child.mts");
    fs.writeFileSync(
      script,
      `import { findSelfContainedViolations } from ${JSON.stringify(pathToFileURL(SELF_CONTAINED).href)};\n` +
        `const r = findSelfContainedViolations([{ path: ${JSON.stringify(archive)}, abs: ${JSON.stringify(fifo)}, mode: 0o644 }], []);\n` +
        "process.stdout.write(JSON.stringify(r));\n",
    );

    const res = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", script],
      { encoding: "utf8", timeout: 20_000 },
    );

    assert.equal(res.status, 0, `child: ${res.stderr} ${res.error?.message ?? ""}`);
    assertUnreadable(JSON.parse(res.stdout) as CheckResult, archive);
  });

  it("refuses a file larger than 2 MiB and reports no token read from it", () => {
    const big = Buffer.alloc(MAX_BYTES + 1, "a");
    big.write("docs/hidden.md\n", 0);
    const archive = "artifacts/core/rules/10-x.md";

    const result = check(listOf({ [archive]: big }));

    assertUnreadable(result, archive);
  });

  it("refuses a file whose abs does not exist", () => {
    const archive = "artifacts/core/rules/10-x.md";

    assertUnreadable(check([{ path: archive, abs: path.join(tmp, "gone"), mode: 0o644 }]), archive);
  });

  it("does not read a file outside the list: only the listed abs is opened", () => {
    const neighbour = path.join(tmp, "neighbour.md");
    fs.writeFileSync(neighbour, "docs/neighbour.md\n");
    const files = listOf({ "artifacts/core/rules/10-x.md": "clean\n" });

    assert.deepEqual(check(files).findings, []);
  });
});

describe("self-contained check: reports escape what they print", () => {
  const HOSTILE = "a\u001b[31m\nb‮c⁦d\u009be";

  it("escapes ESC, newline, bidi override and isolate in a path, token and stale entry", () => {
    const result: CheckResult = {
      findings: [
        {
          path: `x/${HOSTILE}.md`,
          line: 4,
          token: `docs/${HOSTILE}`,
          rule: "r",
        },
      ],
      staleExemptions: [
        {
          file: `f/${HOSTILE}`,
          token: `t${HOSTILE}`,
          ticket: `#1${HOSTILE}`,
          note: "n",
          count: 1,
        },
      ],
      countMismatches: [],
    };

    const lines = formatReport(result);

    assert.equal(lines.length, 2, "an embedded newline does not split a line");
    for (const line of lines) assert.doesNotMatch(line, RAW_DANGEROUS);
    assert.ok(lines[0]?.includes("\\x1b"));
    assert.ok(lines[0]?.includes("\\x0a"));
    assert.ok(lines[1]?.startsWith("stale exemption: "));
  });

  it("prints no raw control or bidi character for hostile content and a hostile archive path", () => {
    const archive = `artifacts/core/rules/${HOSTILE}.md`;
    const files = listOf({
      [archive]: "See docs/a\u001b[2J‮⁦b.md here\nand AGENTS.md\n",
    });

    const result = check(files);

    assert.ok(result.findings.length >= 1);
    const lines = formatReport(result);
    assert.ok(lines.length >= 1);
    for (const line of lines) assert.doesNotMatch(line, RAW_DANGEROUS);
  });

  it("formats a finding as <path>:<line>: <token> (<rule>), then each stale entry", () => {
    const finding: Finding = {
      path: "a/b.md",
      line: 3,
      token: "docs/x.md",
      rule: "repo-path",
    };
    const stale = ex("a/c.md", "docs/gone.md", "#2236");

    const lines = formatReport({
      findings: [finding],
      staleExemptions: [stale],
      countMismatches: [],
    });

    assert.deepEqual(lines, [
      "a/b.md:3: docs/x.md (repo-path)",
      "stale exemption: a/c.md docs/gone.md (owner #2236): remove the entry",
    ]);
  });

  it("formats a clean result as no line", () => {
    assert.deepEqual(formatReport({ findings: [], staleExemptions: [], countMismatches: [] }), []);
  });
});

// ---------------------------------------------------------------------------------- exemptions
