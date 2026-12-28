// pre-push-replay-rows.ts — the rows of the replay of the build.yml failure classes (spec 0279 R17a): one minimal
// violation per failure class, the capability that must select and fail on it, and the marker of its finding. The
// copy, the controls and the run of each row are pre-push-replay.ts, which defineReplay("a") and defineReplay("b")
// drive from ci-pre-push-replay.test.ts and ci-pre-push-replay-b.test.ts.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readReferenceText, writeReferenceDir } from "./ci-reference-fixtures.ts";
import { writeRel } from "./governance-git-fixture.ts";
export interface Row {
  /** Failure class, as analysed on #1761. */
  readonly name: string;
  /** Fast-tier capability id that must be selected and must fail. */
  readonly id: string;
  /** Class-specific marker from the failing tool's own output. */
  readonly marker: RegExp;
  /** Minimal violation, written into the copy. */
  readonly mutate: (copy: string) => void;
  readonly todo?: string;
}

/**
 * A row detects only when the checker's own finding is in the output. A missing tool (markdownlint,
 * oxfmt, oxlint, tsc, js-yaml) also exits non-zero, so it must never count: exit 127 and the
 * not-found messages fail the row outright, whatever the marker says.
 */
const MISSING_TOOL =
  /executable file not found|command not found|is not installed|ERR_MODULE_NOT_FOUND/;
export function assertDetected(row: Row, status: number | null, out: string): void {
  assert.notEqual(
    status,
    127,
    `ci:${row.id} exited 127, a missing tool is not a detection:\n${out}`,
  );
  assert.doesNotMatch(out, MISSING_TOOL, `ci:${row.id} ran with a missing tool:\n${out}`);
  assert.notEqual(status, 0, `expected ci:${row.id} to fail:\n${out}`);
  assert.match(out, row.marker, `class marker ${row.marker} missing:\n${out}`);
}

export const append = (copy: string, rel: string, text: string): void => {
  const file = path.join(copy, rel);
  fs.writeFileSync(file, `${fs.readFileSync(file, "utf8")}${text}`);
};

const SPEC_SOURCE = "specs/0279-pre-push-guard.md";
const PARITY_COMMAND = "      - task ci:check-agents-size";

export const ROWS: readonly Row[] = [
  {
    name: "spec lint violation other than the draft status",
    id: "lint-specs",
    marker: /\[FAIL\] specs\/9998-replay-fixture\.md/,
    mutate: (copy) => {
      const text = fs.readFileSync(path.join(copy, SPEC_SOURCE), "utf8");
      const broken = text
        .replace(/^id: "0279"$/m, 'id: "9998"')
        .replace(/^slug: .*$/m, "slug: replay-fixture")
        .replace(/^complexity: .*\n/m, "");
      writeRel(copy, "specs/9998-replay-fixture.md", broken);
    },
  },
  {
    name: "Markdown lint rule violation",
    id: "lint-markdown",
    marker: /docs\/replay-lint\.md:\d+(?::\d+)? error MD\d{3}\//,
    mutate: (copy) =>
      writeRel(copy, "docs/replay-lint.md", "#Heading without a space\n\n\n\ntext\n"),
  },
  {
    // The `markdown-links` capability only runs the link suite's self-tests; the repository-wide
    // link check of CI (check-markdown-links.ts) runs in `repository-scan`, which is what blocks.
    name: "broken relative Markdown link",
    id: "repository-scan",
    marker: /FAIL: docs\/replay-links\.md:3: .*does-not-exist-replay\.md.*does not exist/,
    mutate: (copy) =>
      writeRel(
        copy,
        "docs/replay-links.md",
        "# Links\n\nSee [nothing](./does-not-exist-replay.md).\n",
      ),
  },
  {
    // check-test-wiring guards `scripts/tests/test-*.sh` scripts (spec 0076): a script named in no
    // CI surface and in no exemption is an orphan. The allowlist entry keeps `ratchet` quiet.
    name: "test not wired in CI",
    id: "test-wiring",
    marker: /FAILED: .*run in no CI workflow[\s\S]*- scripts\/tests\/test-replay-unwired\.sh/,
    mutate: (copy) => {
      writeRel(copy, "scripts/tests/test-replay-unwired.sh", "#!/usr/bin/env bash\nexit 0\n");
      append(copy, "ci/shell-allowlist.txt", "scripts/tests/test-replay-unwired.sh\n");
    },
  },
  {
    // Arm 1 of the parity harness: the command list of a capability in ci/capabilities/ no
    // longer matches the business steps of its build.yml job (the job runs `task ci:<id>`, spec 0283).
    name: "CI parity drift between build.yml and the capability file",
    id: "check-ci-parity",
    marker:
      /DRIFT: capability 'check-agents-size' \(github-actions\): job 'checks' step 'check-agents-size' does not run 'task ci:check-agents-size' as its one business step/,
    mutate: (copy) => {
      const text = readReferenceText(copy);
      assert.ok(
        text.includes(`${PARITY_COMMAND}\n`),
        "the capability command to drift was not found",
      );
      writeReferenceDir(
        copy,
        text.replace(`${PARITY_COMMAND}\n`, `${PARITY_COMMAND} --replay-drift\n`),
      );
    },
  },
  {
    // Hand-edit of a compiled output: `build-components.ts --target all --check` sees the drift.
    name: "built output drift under artifacts/",
    id: "component-drift",
    marker: /DRIFT: .*\.claude\/skills\/developer\/SKILL\.md differs from source/,
    mutate: (copy) => append(copy, ".claude/skills/developer/SKILL.md", "\nreplay drift line\n"),
  },
  {
    name: "unowned tracked file",
    id: "path-ownership",
    marker: /path-ownership: unowned: replay-unowned\/file\.txt: /,
    mutate: (copy) => writeRel(copy, "replay-unowned/file.txt", "no capability owns this\n"),
  },
  {
    name: "TypeScript format and typing",
    id: "lint-typescript",
    marker:
      /typecheck: TS2322: scripts\/replay-bad\.ts:1: |lint-typescript: format: scripts\/replay-bad\.ts: /,
    mutate: (copy) =>
      writeRel(
        copy,
        "scripts/replay-bad.ts",
        'const   x:number   =   "not a number" ;\nexport {x}\n',
      ),
  },
  {
    name: "skill source modified without a version bump",
    id: "check-skill-versions",
    marker: /FAIL artifacts\/core\/skills\/tester\/SKILL\.md .* not bumped/,
    mutate: (copy) => append(copy, "artifacts/core/skills/tester/SKILL.md", "\nreplay change\n"),
  },
];

/** The rows of each half. Every row of ROWS sits in exactly one half; the guard test of each half checks it. */
export type Half = "a" | "b";
const HALF_IDS: Readonly<Record<Half, readonly string[]>> = {
  a: ["lint-typescript"],
  b: [
    "lint-specs",
    "lint-markdown",
    "repository-scan",
    "test-wiring",
    "check-ci-parity",
    "component-drift",
    "path-ownership",
    "check-skill-versions",
  ],
};
export const rowsOf = (half: Half): readonly Row[] =>
  ROWS.filter((row) => HALF_IDS[half].includes(row.id));
