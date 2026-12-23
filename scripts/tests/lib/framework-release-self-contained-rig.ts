// Shared fixtures and helpers of the self-contained check tests (spec 0318 R3 and R5, spec 0310
// R20). Real files in per-test temporary directories, no mock. Importing this module
// registers the per-test temporary directory hooks of the importing test file.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach } from "node:test";

import type { ShippedFile } from "../../lib/framework-release/manifest.ts";
import {
  type Bundle,
  type CheckResult,
  type Exemption,
  findSelfContainedViolations,
} from "../../lib/framework-release/self-contained.ts";

export const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
export const SELF_CONTAINED = path.join(
  REPO,
  "scripts",
  "lib",
  "framework-release",
  "self-contained.ts",
);
export const WIN = process.platform === "win32";
export const MAX_BYTES = 2 * 1024 * 1024;
/** Any C0, DEL, C1 control or bidirectional formatting character. */
export const RAW_DANGEROUS = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;

// ------------------------------------------------------------------------------------------ helpers

export let tmp = "";
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-selfc-"));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

let counter = 0;
/** Real files beneath the temp dir, one per archive path; `abs` is never the archive path. */
export function listOf(entries: Record<string, string | Buffer>): ShippedFile[] {
  return Object.entries(entries).map(([archive, content]) => {
    counter += 1;
    const abs = path.join(tmp, "src", String(counter), "content");
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
    return { path: archive, abs, mode: 0o644 };
  });
}

export const DEMO = "artifacts/library/skills/demo";
/** A skill that holds scripts/ and references/, so bundled paths resolve. */
export function demoSkill(extra: Record<string, string> = {}): ShippedFile[] {
  return listOf({
    [`${DEMO}/SKILL.md`]: "# demo\n",
    [`${DEMO}/scripts/run.ts`]: "export {};\n",
    [`${DEMO}/references/r.md`]: "reference\n",
    ...extra,
  });
}

export function check(
  files: ShippedFile[],
  exemptions: readonly Exemption[] = [],
  bundles: readonly Bundle[] = [],
  extra: readonly string[] = [],
): CheckResult {
  return findSelfContainedViolations(files, exemptions, bundles, extra);
}

export function tokensOf(result: CheckResult, archivePath: string): string[] {
  return result.findings.filter((f) => f.path === archivePath).map((f) => f.token);
}

export function ex(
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
export const ROOT_TASKFILE = ["Task", "file.yml"].join("");

export const FINDING_CLASSES: {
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
