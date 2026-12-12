// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { pathToFileURL } from "node:url";

import { main } from "../lib/framework-release/build-main.ts";
import { resolveManifest } from "../lib/framework-release/manifest.ts";
import type { ShippedFile } from "../lib/framework-release/manifest.ts";
import {
  type CheckResult,
  type Exemption,
  type Finding,
  INTERIM_EXEMPTIONS,
  findSelfContainedViolations,
  formatReport,
} from "../lib/framework-release/self-contained.ts";
import { Fixture } from "./lib/framework-release-fixture.ts";
import { testManifestRecords } from "./lib/launcher-rig.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const SELF_CONTAINED = path.join(REPO, "scripts", "lib", "framework-release", "self-contained.ts");
const WIN = process.platform === "win32";
const MAX_BYTES = 2 * 1024 * 1024;
/** Any C0, DEL, C1 control or bidirectional formatting character. */
const RAW_DANGEROUS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

// ------------------------------------------------------------------------------------------ helpers

let tmp = "";
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-selfc-"));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
/** Real files beneath the temp dir, one per archive path; `abs` is never the archive path. */
function listOf(entries: Record<string, string | Buffer>): ShippedFile[] {
  return Object.entries(entries).map(([archive, content]) => {
    counter += 1;
    const abs = path.join(tmp, "src", String(counter), "content");
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    return { path: archive, abs, mode: 0o644 };
  });
}

const DEMO = "artifacts/library/skills/demo";
/** A skill that holds scripts/ and references/, so bundled paths resolve. */
function demoSkill(extra: Record<string, string> = {}): ShippedFile[] {
  return listOf({
    [`${DEMO}/SKILL.md`]: "# demo\n",
    [`${DEMO}/scripts/run.ts`]: "export {};\n",
    [`${DEMO}/references/r.md`]: "reference\n",
    ...extra,
  });
}

function check(files: ShippedFile[], exemptions: readonly Exemption[] = []): CheckResult {
  return findSelfContainedViolations(files, exemptions);
}

function tokensOf(result: CheckResult, archivePath: string): string[] {
  return result.findings.filter((f) => f.path === archivePath).map((f) => f.token);
}

function ex(
  file: string,
  token: string,
  ticket = "#2236",
  note = "owner removes it",
  count = 1,
): Exemption {
  return { file, token, ticket, note, count };
}

// ---------------------------------------------------------------------------------- token classes

/** One fixture per token class of R3: file content and the token the check reports. */
// built from parts so that this test file itself is not a direct reader of the root Taskfile
const ROOT_TASKFILE = ["Task", "file.yml"].join("");

const FINDING_CLASSES: {
  name: string;
  file: string;
  content: string;
  token: string;
}[] = [
  {
    name: "docs/ path",
    file: "artifacts/library/skills/c-docs/SKILL.md",
    content: "# c\nSee `docs/guide.md` for more.\n",
    token: "docs/guide.md",
  },
  {
    name: "specs/ path",
    file: "artifacts/library/skills/c-specs/SKILL.md",
    content: "# c\nSee `specs/0001-x.md` for more.\n",
    token: "specs/0001-x.md",
  },
  {
    name: "scripts/ path outside the skill",
    file: "artifacts/library/skills/c-scripts/SKILL.md",
    content: "# c\nRun `scripts/build.ts` now.\n",
    token: "scripts/build.ts",
  },
  {
    name: "taskfiles/ path",
    file: "artifacts/library/skills/c-taskfiles/SKILL.md",
    content: "# c\nSee `taskfiles/ci/a.yml` for more.\n",
    token: "taskfiles/ci/a.yml",
  },
  {
    name: "extensions/ path",
    file: "artifacts/library/skills/c-ext/SKILL.md",
    content: "# c\nSee `extensions/x/y.md` for more.\n",
    token: "extensions/x/y.md",
  },
  {
    name: "ci/ path",
    file: "artifacts/library/skills/c-ci/SKILL.md",
    content: "# c\nSee `ci/matrix.yml` for more.\n",
    token: "ci/matrix.yml",
  },
  {
    name: "artifacts/ path",
    file: "artifacts/library/skills/c-art/SKILL.md",
    content: "# c\nSee `artifacts/core/rules/10-x.md` for more.\n",
    token: "artifacts/core/rules/10-x.md",
  },
  {
    name: "AGENTS.md",
    file: "artifacts/library/skills/c-agents/SKILL.md",
    content: "# c\nRead `AGENTS.md` first.\n",
    token: "AGENTS.md",
  },
  {
    name: "AGENTS.org.md",
    file: "artifacts/library/skills/c-agents-org/SKILL.md",
    content: "# c\nRead `AGENTS.org.md` first.\n",
    token: "AGENTS.org.md",
  },
  {
    name: "the root task file",
    file: "artifacts/library/skills/c-taskfile/SKILL.md",
    content: `# c\nRead \`${ROOT_TASKFILE}\` first.\n`,
    token: ROOT_TASKFILE,
  },
  {
    name: "ADR-NNNN",
    file: "artifacts/library/skills/c-adr/SKILL.md",
    content: "# c\nSee ADR-0001 for the model.\n",
    token: "ADR-0001",
  },
  {
    name: "task command",
    file: "artifacts/library/skills/c-task/SKILL.md",
    content: "# c\nRun `task build` first.\n",
    token: "task build",
  },
];

describe("self-contained check: each token class of R3 is a finding", () => {
  for (const c of FINDING_CLASSES) {
    it(`reports ${c.name} with its archive path, line and token`, () => {
      const result = check(listOf({ [c.file]: c.content }));

      assert.deepEqual(
        result.findings.map((f) => [f.path, f.line, f.token]),
        [[c.file, 2, c.token]],
      );
      assert.ok(result.findings[0]?.rule, "the finding names the rule that flagged it");
      assert.deepEqual(result.staleExemptions, []);
    });
  }

  it("reports a relative import that leaves the skill root, and not one that stays inside", () => {
    const files = demoSkill({
      [`${DEMO}/scripts/imp.ts`]:
        'import { a } from "./run.ts";\nimport { b } from "../references/data.ts";\nimport { c } from "../../shared/helper.ts";\n',
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0]?.path, `${DEMO}/scripts/imp.ts`);
    assert.equal(result.findings[0]?.line, 3);
    assert.ok(result.findings[0]?.token.includes("../../shared/helper.ts"));
  });

  it("reports a version-cache path whose <path> is absent from the archive list", () => {
    const files = demoSkill({
      [`${DEMO}/references/v.md`]: "Open `~/.crewrig/versions/<version>/scripts/nowhere.ts` now.\n",
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0]?.path, `${DEMO}/references/v.md`);
    assert.ok(result.findings[0]?.token.includes("nowhere.ts"));
  });

  it("accepts a version-cache path whose <path> is in the archive list", () => {
    const files = demoSkill({
      [`${DEMO}/references/v.md`]:
        "Open `~/.crewrig/versions/<version>/scripts/crewrig-cli.ts` now.\n",
      "scripts/crewrig-cli.ts": "export {};\n",
    });

    assert.deepEqual(check(files).findings, []);
  });

  it("reports a placeholder path whose literal prefix resolves to no file of the skill", () => {
    const files = demoSkill({
      [`${DEMO}/references/p.md`]: "Run `scripts/setup-<cli>-interactive.ts` now.\n",
    });

    const result = check(files);

    assert.equal(result.findings.length, 1);
    assert.ok(result.findings[0]?.token.startsWith("scripts/setup-"));
  });

  it("reports a bundled-looking scripts/ path that names no file of the skill", () => {
    const files = demoSkill({
      [`${DEMO}/references/m.md`]: "Run `scripts/missing.ts` now.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/m.md`), ["scripts/missing.ts"]);
  });
});

describe("self-contained check: non-finding classes pass", () => {
  const NON_FINDINGS: { name: string; line: string }[] = [
    { name: "a bundled scripts/ path", line: "Run `scripts/run.ts` now." },
    { name: "a bundled references/ path", line: "Read `references/r.md` now." },
    {
      name: "a placeholder path that resolves",
      line: "Run `scripts/<name>.ts` now.",
    },
    {
      name: "an organization path under artifacts/org/",
      line: "See `artifacts/org/skills/x.md`.",
    },
    {
      name: "an organization config/ path",
      line: "See `config/teams/a.md` now.",
    },
    { name: "crewrig.pin.json", line: "Edit `crewrig.pin.json` now." },
    { name: "crewrig.config.toml", line: "Edit `crewrig.config.toml` now." },
    { name: "a dist/ path", line: "See `dist/library/x.md` now." },
    {
      name: "a home ~/.crewrig/ path",
      line: "See `~/.crewrig/system-context/a.md` now.",
    },
    {
      name: "a home ~/.claude/ path",
      line: "See `~/.claude/settings.json` now.",
    },
    {
      name: "a home ~/.copilot/ path",
      line: "See `~/.copilot/config.json` now.",
    },
    {
      name: "a home ~/.gemini/ path",
      line: "See `~/.gemini/settings.json` now.",
    },
    {
      name: "a checkout form paired with its launcher form in one sentence",
      line: "Run `task mempalace:status` (or `node crewrig mempalace status`) to check.",
    },
    {
      name: "a checkout form paired with its launcher form in one list item",
      line: "- `task mempalace:status` or `node crewrig mempalace status`: the palace state.",
    },
  ];
  for (const c of NON_FINDINGS) {
    it(`does not report ${c.name}`, () => {
      const files = demoSkill({ [`${DEMO}/references/n.md`]: `${c.line}\n` });

      const result = check(files);

      assert.deepEqual(result.findings, []);
      assert.deepEqual(result.staleExemptions, []);
    });
  }

  it("reports a checkout form whose launcher form stands in another sentence", () => {
    const files = demoSkill({
      [`${DEMO}/references/n.md`]:
        "Run `task mempalace:status`.\n\nElsewhere, `node crewrig mempalace status` also works.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/n.md`), ["task mempalace:status"]);
  });

  it("reports a task target that the launcher form beside it does not pair", () => {
    const files = demoSkill({
      [`${DEMO}/references/n.md`]: "Run `task build` or `node crewrig mempalace status`.\n",
    });

    assert.deepEqual(tokensOf(check(files), `${DEMO}/references/n.md`), ["task build"]);
  });
});

// ------------------------------------------------------------------------- shipped-set selection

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
  it("holds only well-formed, exact entries", () => {
    assert.ok(INTERIM_EXEMPTIONS.length > 0);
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

describe("self-contained check: relative links, commands and call-built paths that leave the component", () => {
  const FORMS: { name: string; file: string; content: string; token: string }[] = [
    {
      name: "a markdown relative link",
      file: `${DEMO}/references/link.md`,
      content: "# l\nSee [x](../../../docs/guide.md) for more.\n",
      token: "../../../docs/guide.md",
    },
    {
      name: "a node command on a ./scripts/ path in a markdown file",
      file: `${DEMO}/references/cmd.md`,
      content: "# c\nRun node ./scripts/foo.ts now.\n",
      token: "./scripts/foo.ts",
    },
    {
      name: "a quoted string in a ts file",
      file: `${DEMO}/scripts/str.ts`,
      content: 'const target = "../../../../scripts/lib/x.ts";\nexport { target };\n',
      token: "../../../../scripts/lib/x.ts",
    },
    {
      name: "a template-literal dynamic import",
      file: `${DEMO}/scripts/dyn.ts`,
      content: "const m = await import(`../../../../scripts/lib/x.ts`);\nexport { m };\n",
      token: "../../../../scripts/lib/x.ts",
    },
    {
      name: "a path.join of segments",
      file: `${DEMO}/scripts/join.ts`,
      content: 'const p = path.join(root, "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a path.resolve of segments",
      file: `${DEMO}/scripts/res.ts`,
      content: 'const p = path.resolve(here, "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a sys.path.insert in a python file",
      file: `${DEMO}/scripts/ins.py`,
      content: 'import sys\nsys.path.insert(0, "../../../scripts/lib")\n',
      token: "../../../scripts/lib",
    },
    {
      name: "a node command on a $DIR-relative path in a shell file",
      file: `${DEMO}/scripts/run.sh`,
      content: '#!/bin/sh\nnode "$DIR/../../../scripts/lib/x.ts"\n',
      token: "../../../scripts/lib/x.ts",
    },
  ];
  for (const form of FORMS) {
    it(`reports ${form.name} with its token`, () => {
      const files = demoSkill({ [form.file]: form.content });
      assert.ok(files.some((f) => f.path === form.file));

      const result = check(files);

      assert.ok(
        tokensOf(result, form.file).includes(form.token),
        `${form.token} in ${JSON.stringify(tokensOf(result, form.file))}`,
      );
    });
  }

  const CONTROLS: { name: string; content: string }[] = [
    { name: "a home path", content: "# c\nSee ~/scripts/x for more.\n" },
    { name: "a home path with a parent segment", content: "# c\nSee ~/../docs/x for more.\n" },
    { name: "an in-component scripts/ path that exists", content: "# c\nRun `scripts/run.ts`.\n" },
    {
      name: "a relative link that stays inside the component",
      content: "# c\nSee [o](../references/other.md) for more.\n",
    },
    { name: "a plain ./references/ path", content: "# c\nSee [a](./references/a.md).\n" },
  ];
  for (const control of CONTROLS) {
    it(`does not report ${control.name}`, () => {
      const files = demoSkill({
        [`${DEMO}/references/other.md`]: "other\n",
        [`${DEMO}/references/a.md`]: "a\n",
        [`${DEMO}/references/ctl.md`]: control.content,
      });

      const result = check(files);

      assert.deepEqual(tokensOf(result, `${DEMO}/references/ctl.md`), []);
    });
  }
});

describe("self-contained check: literal runs of path segments, whatever surrounds them", () => {
  const FORMS: { name: string; file: string; content: string; token: string }[] = [
    {
      name: "a nested path.join with a dirname and a parent segment",
      file: `${DEMO}/scripts/nested.ts`,
      content:
        'const p = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "../scripts/lib/x.ts",
    },
    {
      name: "a python os.path.join with a nested dirname",
      file: `${DEMO}/scripts/nested.py`,
      content: 'import os\np = os.path.join(os.path.dirname(__file__), "..", "scripts", "lib")\n',
      token: "../scripts/lib",
    },
    {
      name: "a pathlib slash chain",
      file: `${DEMO}/scripts/chain.py`,
      content: 'from pathlib import Path\np = Path(__file__).parents[3] / "scripts" / "lib"\n',
      token: "scripts/lib",
    },
    {
      name: "a template literal after an interpolation",
      file: `${DEMO}/scripts/tpl.ts`,
      content: "const p = `${root}/docs/x.md`;\nexport { p };\n",
      token: "docs/x.md",
    },
    {
      name: "a join whose last literal holds a slash",
      file: `${DEMO}/scripts/slash.ts`,
      content: 'const p = join(root, "scripts", "lib/x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a join with one argument per line",
      file: `${DEMO}/scripts/multi.ts`,
      content: 'const p = join(\n  root,\n  "scripts",\n  "lib",\n  "x.ts",\n);\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
  ];
  for (const form of FORMS) {
    it(`reports ${form.name} with its token`, () => {
      const files = demoSkill({ [form.file]: form.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, form.file), [form.token]);
    });
  }

  const CONTROLS: { name: string; content: string }[] = [
    { name: "a first segment alone", content: 'const s = "scripts";\nexport { s };\n' },
    {
      name: "a join of one first segment",
      content: 'const p = join(dir, "scripts");\nexport { p };\n',
    },
    {
      name: "a join with an interpolated argument before the first segment",
      content: 'const p = join(root, `${name}`, "scripts");\nexport { p };\n',
    },
    {
      name: "a run that resolves among the bundled scripts",
      content: 'const p = join(root, "scripts", "run.ts");\nexport { p };\n',
    },
    {
      name: "a run inside the exempted org artifacts path",
      content: 'const p = join(root, "artifacts", "org", "x.md");\nexport { p };\n',
    },
  ];
  for (const control of CONTROLS) {
    it(`does not report ${control.name}`, () => {
      const file = `${DEMO}/scripts/ctl.ts`;
      const files = demoSkill({ [file]: control.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, file), []);
    });
  }

  // The boundary of the literal-run scan, asserted as it is: a path a variable takes part in is not read.
  const NOT_COVERED: { name: string; content: string; tokens: string[] }[] = [
    {
      name: "not covered: a join whose last segment is a variable",
      content: 'const p = join(root, "scripts", name);\nexport { p };\n',
      tokens: [],
    },
    {
      name: "not covered: a path split across a variable that holds the first segment",
      content:
        'const d = join(root, "scripts");\nconst p = join(d, "lib", "x.ts");\nexport { p };\n',
      tokens: [],
    },
    {
      name: "not covered: a single literal with a variable prefix",
      content: 'const p = "$REPO_ROOT/scripts/x.ts";\nexport { p };\n',
      tokens: [],
    },
  ];
  for (const nc of NOT_COVERED) {
    it(nc.name, () => {
      const file = `${DEMO}/scripts/nc.ts`;
      const files = demoSkill({ [file]: nc.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, file), nc.tokens);
    });
  }
});

// ---------------------------------------------------------------------- scan time on one very long line

describe("self-contained check: a near-limit line of many matches is scanned in the budget", () => {
  const NEAR_MAX = MAX_BYTES - 16;
  const BUDGET_MS = 10_000;

  function timed(entries: Record<string, string>): { result: CheckResult; elapsed: number } {
    const files = listOf(entries);
    const started = performance.now();
    const result = check(files);
    return { result, elapsed: performance.now() - started };
  }
  const repeated = (unit: string): string => unit.repeat(Math.floor(NEAR_MAX / unit.length));

  it("finishes a markdown line of repeated path and AGENTS.md tokens", () => {
    const { result, elapsed } = timed({
      [`${DEMO}/references/long.md`]: repeated("docs/x.md AGENTS.md "),
    });

    assert.ok(result.findings.length > 0);
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  it("finishes a line of repeated vault phrases", () => {
    const unit = "`AGENTS.md` file exists at the root of the Obsidian vault ";
    const { result, elapsed } = timed({ [`${DEMO}/references/vault.md`]: repeated(unit) });

    assert.deepEqual(tokensOf(result, `${DEMO}/references/vault.md`), []);
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  it("reports every occurrence of a repeated AGENTS.md without a RangeError", () => {
    const unit = "AGENTS.md ";
    const text = repeated(unit);

    const { result, elapsed } = timed({ [`${DEMO}/references/agents.md`]: text });

    assert.equal(
      tokensOf(result, `${DEMO}/references/agents.md`).length,
      text.length / unit.length,
    );
    assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
  });

  for (const [name, unit] of [
    ["repeated literal segments", '"scripts", "lib"; '],
    ["repeated template literals", "`${a}/docs/x`"],
  ] as const) {
    it(`finishes a script line of ${name}`, () => {
      const { result, elapsed } = timed({ [`${DEMO}/scripts/long.ts`]: repeated(unit) });

      assert.ok(Array.isArray(result.findings));
      assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
    });
  }
});

// -------------------------------------------------------------------------- exemption occurrence count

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

describe("self-contained check: the import scan is bounded", () => {
  const NEAR_MAX = MAX_BYTES - 16;
  // Generous fixed budget: the scan takes well under a second on a development machine.
  const BUDGET_MS = 10_000;

  for (const [name, unit] of [
    ["import and a space", "import "],
    ["import and a newline", "import\n"],
  ] as const) {
    it(`finishes in the budget on a near-limit file of repeated ${name}`, () => {
      const files = listOf({
        [`${DEMO}/scripts/bomb.ts`]: unit.repeat(Math.floor(NEAR_MAX / unit.length)),
      });

      const started = performance.now();
      const result = check(files);
      const elapsed = performance.now() - started;

      assert.ok(Array.isArray(result.findings));
      assert.ok(elapsed < BUDGET_MS, `took ${Math.round(elapsed)} ms`);
    });
  }

  it("still checks the specifier of a long legitimate import list", () => {
    const names = Array.from({ length: 40 }, (_, i) => `name${i}`).join(", ");
    assert.ok(names.length < 512);
    const files = demoSkill({
      [`${DEMO}/scripts/long.ts`]: `import { ${names} } from "../../../../scripts/x.ts";\n`,
    });

    const result = check(files);

    assert.deepEqual(tokensOf(result, `${DEMO}/scripts/long.ts`), ["../../../../scripts/x.ts"]);
  });
});

// ------------------------------------------------------------------------ the Obsidian vault AGENTS.md

describe("self-contained check: the vault AGENTS.md mention is not a finding", () => {
  const FILE = "artifacts/core/system-context/obsidian-protocol.md";
  const VAULT = "If an `AGENTS.md` file exists at the root of the Obsidian vault, the";

  it("does not report the vault root sentence", () => {
    const files = listOf({ [FILE]: `# p\n${VAULT}\nagent follows it.\n` });

    assert.deepEqual(tokensOf(check(files), FILE), []);
  });

  it("still reports another AGENTS.md mention in the same file", () => {
    const files = listOf({ [FILE]: `# p\n${VAULT}\nRead \`AGENTS.md\` first.\n` });

    const result = check(files);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [[3, "AGENTS.md"]],
    );
  });

  it("yields no AGENTS.md finding for the real file of this checkout", () => {
    const real = path.join(REPO, FILE);
    const files: ShippedFile[] = [{ path: FILE, abs: real, mode: 0o644 }];

    const result = check(files);

    assert.deepEqual(
      tokensOf(result, FILE).filter((t) => t === "AGENTS.md"),
      [],
    );
  });
});

// ------------------------------------------------------------------------- the real manifest

describe("self-contained check: the real manifest list", () => {
  const files = resolveManifest(REPO, testManifestRecords());
  // The built copies under dist/ exist only after `build-components`; a checkout without them cannot
  // match their entries (the release build runs on a built tree and does).
  const built = fs.existsSync(path.join(REPO, "dist", "library"));
  const interim = built
    ? INTERIM_EXEMPTIONS
    : INTERIM_EXEMPTIONS.filter((e) => !e.file.startsWith("dist/"));

  it("yields no finding and no stale exemption", () => {
    const result = findSelfContainedViolations(files, interim);

    assert.deepEqual(formatReport(result), []);
  });

  it("needs each interim exemption: without the list, every entry matches a real finding", () => {
    const bare = findSelfContainedViolations(files, []);

    for (const e of interim) {
      assert.ok(
        bare.findings.some((f) => f.path === e.file && f.token === e.token),
        `interim entry is stale against the real manifest: ${e.file} ${e.token} (${e.ticket})`,
      );
    }
  });

  it("keeps the system-context store at its five files", () => {
    const dir = "artifacts/core/system-context";
    const tracked = spawnSync("git", ["ls-tree", "--name-only", "HEAD", `${dir}/`], {
      cwd: REPO,
      encoding: "utf8",
    });
    assert.equal(tracked.status, 0, tracked.stderr);
    const atHead = tracked.stdout
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => path.posix.basename(l))
      .sort();

    const onDisk = fs.readdirSync(path.join(REPO, dir)).sort();

    assert.equal(atHead.length, 5, "spec 0270 delta-01 records five store files");
    assert.deepEqual(onDisk, atHead);
  });
});

// ------------------------------------------------------------------------------ build integration

describe("framework release build runs the self-contained check (spec 0310 R20)", () => {
  let fx: Fixture;
  let manifestFile = "";
  beforeEach(() => {
    fx = new Fixture();
    manifestFile = path.join(fx.root, "manifest.txt");
  });
  afterEach(() => fx.dispose());

  /** The js-yaml package beside the fixture, as `npm ci` leaves it: the build stages it. */
  function vendorYaml(): void {
    const src = path.join(REPO, "node_modules", "js-yaml");
    const dst = path.join(fx.work, "node_modules", "js-yaml");
    fs.mkdirSync(path.join(dst, "dist"), { recursive: true });
    const pkg = fs.readFileSync(path.join(src, "package.json"), "utf8");
    fs.writeFileSync(path.join(dst, "package.json"), pkg);
    fs.copyFileSync(path.join(src, "LICENSE"), path.join(dst, "LICENSE"));
    fs.copyFileSync(path.join(src, "dist", "js-yaml.mjs"), path.join(dst, "dist", "js-yaml.mjs"));
    const version = (JSON.parse(pkg) as { version: string }).version;
    const lock = { packages: { "node_modules/js-yaml": { version } } };
    fs.writeFileSync(path.join(fx.work, "package-lock.json"), JSON.stringify(lock));
  }

  function build(entries: string[]) {
    fs.writeFileSync(manifestFile, `${entries.join("\n")}\n`);
    const out: string[] = [];
    const err: string[] = [];
    const outDir = path.join(fx.root, "out");
    const code = main(
      [
        "--kind",
        "prerelease",
        "--tag",
        "crewrig-v1.0.0-next.1",
        "--out",
        outDir,
        "--root",
        fx.work,
        "--repository",
        "o/r",
        "--workflow-path",
        ".github/workflows/w.yml",
        "--manifest",
        manifestFile,
      ],
      { out: (l) => out.push(l), err: (l) => err.push(l) },
      {},
    );
    return { code, out, err, outDir };
  }

  function assertNothingWritten(outDir: string): void {
    for (const name of ["notes.md", "sha256.txt", "crewrig-1.0.0-next.1.tgz"]) {
      assert.equal(fs.existsSync(path.join(outDir, name)), false, `${name} must not exist`);
    }
  }

  /**
   * The real files of every interim exemption (and the skill markers above them), copied from this
   * checkout into the fixture, so each entry still matches its token there. `stale` blanks one entry's
   * file, which makes that entry stale. Returns the archive paths seeded.
   */
  function seedInterim(stale?: Exemption): string[] {
    const files: Record<string, string> = {};
    for (const e of INTERIM_EXEMPTIONS) {
      const real = path.join(REPO, e.file);
      if (!fs.existsSync(real)) continue; // an unbuilt dist/ copy is not in this checkout either
      files[e.file] = stale?.file === e.file ? "# clean\n" : fs.readFileSync(real, "utf8");
      let dir = path.posix.dirname(e.file);
      while (dir !== "." && dir !== "") {
        for (const marker of ["SKILL.md", "AGENT.md"]) {
          const rel = `${dir}/${marker}`;
          if (fs.existsSync(path.join(REPO, rel)) && files[rel] === undefined)
            files[rel] = fs.readFileSync(path.join(REPO, rel), "utf8");
        }
        // a skill's own scripts/ siblings ship with it, so the reference to them stays resolvable
        const scriptsDir = path.join(REPO, dir, "scripts");
        if (fs.existsSync(scriptsDir) && fs.statSync(scriptsDir).isDirectory()) {
          for (const name of fs.readdirSync(scriptsDir)) {
            const rel = `${dir}/scripts/${name}`;
            const abs = path.join(REPO, rel);
            if (fs.statSync(abs).isFile() && files[rel] === undefined)
              files[rel] = fs.readFileSync(abs, "utf8");
          }
        }
        dir = path.posix.dirname(dir);
      }
    }
    fx.commit(files);
    return Object.keys(files);
  }

  const CLEAN_SKILL = {
    "artifacts/library/skills/ok/SKILL.md": "# ok\nRun `scripts/run.ts` now.\n",
    "artifacts/library/skills/ok/scripts/run.ts": "export {};\n",
  };

  function seedClean(): string[] {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    return [...Object.keys(CLEAN_SKILL), ...seedInterim()];
  }

  it("builds a list with no finding and no stale exemption", () => {
    const entries = seedClean();

    const res = build(entries);

    assert.equal(res.code, 0, res.err.join("\n"));
    for (const name of ["notes.md", "sha256.txt", "crewrig-1.0.0-next.1.tgz"])
      assert.ok(fs.existsSync(path.join(res.outDir, name)), name);
  });

  it("fails with every finding listed and writes no archive, notes or digest", () => {
    const entries = seedClean();
    const tree: Record<string, string> = {};
    for (const c of FINDING_CLASSES) tree[c.file] = c.content;
    tree["artifacts/library/skills/ok/scripts/imp.ts"] = 'import x from "../../shared/h.ts";\n';
    tree["artifacts/library/skills/ok/references/v.md"] =
      "Open `~/.crewrig/versions/<version>/scripts/nowhere.ts`.\n";
    tree["artifacts/library/skills/ok/references/p.md"] =
      "Run `scripts/setup-<cli>-interactive.ts`.\n";
    fx.commit(tree);

    const res = build([...entries, ...Object.keys(tree)]);

    assert.notEqual(res.code, 0);
    assertNothingWritten(res.outDir);
    const err = res.err.join("\n");
    for (const c of FINDING_CLASSES)
      assert.ok(err.includes(`${c.file}:2: ${c.token} (`), `${c.name}: ${err}`);
    assert.match(err, /ok\/scripts\/imp\.ts:1: .*\.\.\/\.\.\/shared\/h\.ts/);
    assert.match(err, /ok\/references\/v\.md:1: .*nowhere\.ts/);
    assert.match(err, /ok\/references\/p\.md:1: .*scripts\/setup-/);
  });

  it("fails on a stale exemption, with its message, and writes no archive", () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    const target = INTERIM_EXEMPTIONS.find((e) => fs.existsSync(path.join(REPO, e.file)));
    assert.ok(target, "an interim entry whose file exists in this checkout");
    const seeded = seedInterim(target);

    const res = build([...Object.keys(CLEAN_SKILL), ...seeded]);

    assert.notEqual(res.code, 0);
    assertNothingWritten(res.outDir);
    assert.ok(
      res.err
        .join("\n")
        .includes(
          `stale exemption: ${target.file} ${target.token} (owner ${target.ticket}): remove the entry`,
        ),
      res.err.join("\n"),
    );
  });

  it("takes only the interim entries of the files a --manifest lists: unlisted ones are not stale", () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    // none of the interim entries' files is listed, so none of them can be reported stale
    assert.ok(INTERIM_EXEMPTIONS.length > 0);

    const res = build(Object.keys(CLEAN_SKILL));

    assert.equal(res.code, 0, res.err.join("\n"));
    assert.doesNotMatch(res.err.join("\n"), /stale exemption/);
  });

  it("still reports stale an interim entry whose file the --manifest lists with the token absent", () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    const target = INTERIM_EXEMPTIONS.find((e) => fs.existsSync(path.join(REPO, e.file)));
    assert.ok(target, "an interim entry whose file exists in this checkout");
    fx.commit({ [target.file]: "# clean\n" });

    const res = build([...Object.keys(CLEAN_SKILL), target.file]);

    assert.notEqual(res.code, 0);
    assert.ok(
      res.err.join("\n").includes(`stale exemption: ${target.file} ${target.token} (`),
      res.err.join("\n"),
    );
  });

  it("fails an absent manifest entry at the R3 message with no line from the check", () => {
    const entries = seedClean();
    const flagged = "artifacts/library/skills/ok/references/bad.md";
    fx.commit({ [flagged]: "See `docs/guide.md`.\n" });

    const absent = build([...entries, flagged, "artifacts/library/skills/ok/references/none.md"]);

    assert.equal(absent.code, 1);
    const err = absent.err.join("\n");
    assert.match(
      err,
      /manifest entry 'artifacts\/library\/skills\/ok\/references\/none\.md' is absent from the build output/,
    );
    assert.ok(!err.includes(flagged), "the check printed nothing");
    assert.ok(!err.includes("stale exemption"));
    assert.ok(!absent.out.join("\n").includes(flagged));
    assert.equal(fs.existsSync(absent.outDir), false);

    const present = build([...entries, flagged]);

    assert.notEqual(present.code, 0);
    const presentErr = present.err.join("\n");
    assert.ok(presentErr.includes(`${flagged}:1: docs/guide.md (`), presentErr);
    assert.doesNotMatch(presentErr, /is absent from the build output/);
    assertNothingWritten(present.outDir);
  });
});
