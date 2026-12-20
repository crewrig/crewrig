// check-integration-inertness.ts — the R39 inertness check of spec 0288 for an integration
// of `release/1822-distribution` into `main` (issue #2360).
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-integration-inertness.ts
//          [--base <rev>] [--head <rev>] [--label <text>] [--report-file <path>]
//          [--only-integration <release-ref>]
// Defaults: head `HEAD`, base `HEAD^1` (the PR merge ref before the merge, the merge commit
// after it). `--only-integration` skips (exit 0) unless the head is a merge commit whose
// second parent is an ancestor of the named ref, so the post-merge run on `main` ignores
// every push that is not an integration. `--report-file` writes the #1822 comment body.
// `CREWRIG_REPO_DIR` overrides the repository (default: the parent of scripts/).
// `CREWRIG_CI_BUDGET_SCRIPT` overrides the budget program behind the report's "CI cost" section
// (default: scripts/ci-budget-check.ts). A missing or failing program reads `not available (<reason>)`.
// The section is informative: it never changes the verdict or the exit code.
//
// Exit: 0 pass (or skipped), 1 open finding or problem, 2 usage or git error.
// Finding lines (stdout): `  FINDING <path> [<surfaces>] — <reason>`.

import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateInertness, renderReport } from "./lib/governance/integration-inertness.ts";
import {
  readCiCost,
  renderCiCostSection,
  resolveBudgetScript,
} from "./lib/governance/inertness-ci-cost.ts";
import { runGit } from "./lib/governance/git-run.ts";
import { fail, fatal, ok } from "./lib/governance/report.ts";

const repoDir =
  process.env.CREWRIG_REPO_DIR !== undefined && process.env.CREWRIG_REPO_DIR !== ""
    ? process.env.CREWRIG_REPO_DIR
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
function opt(name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
for (const a of args) {
  if (
    a.startsWith("--") &&
    !["--base", "--head", "--label", "--report-file", "--only-integration"].includes(a)
  ) {
    fatal(`Error: unknown option ${a}`);
    process.exit(2);
  }
}
const head = opt("--head") ?? "HEAD";
const base = opt("--base") ?? `${head}^1`;

const only = opt("--only-integration");
if (only !== undefined) {
  const p2 = runGit(["rev-parse", "--verify", "--quiet", `${head}^2`], { cwd: repoDir });
  const anc =
    p2.status === 0 &&
    runGit(["merge-base", "--is-ancestor", p2.stdout.toString().trim(), only], { cwd: repoDir })
      .status === 0;
  if (!anc) {
    ok(`SKIP: ${head} is not an integration of ${only}`);
    process.exit(0);
  }
}

const sha = runGit(["rev-parse", "--short", head], { cwd: repoDir }).stdout.toString().trim();
const label = opt("--label") ?? `integration ${sha}`;
const result = evaluateInertness({ repoDir, base, head });
if (result.problems.some((p) => p.startsWith("git diff"))) {
  fatal(`Error: ${result.problems[0]}`);
  process.exit(2);
}
const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const baseShort = runGit(["rev-parse", "--short", base], { cwd: repoDir }).stdout.toString().trim();
// The section is informative: an unforeseen failure while reading it reads `not available`, and
// neither the verdict, the exit code nor the report is lost.
let costSection: string;
try {
  costSection = renderCiCostSection(
    readCiCost({
      repoDir,
      base,
      head,
      budgetScript: path.resolve(resolveBudgetScript(scriptsDir, process.env)),
    }),
    { baseShort, headShort: sha },
  );
} catch (e) {
  costSection = renderCiCostSection(
    { available: false, reason: e instanceof Error ? e.message : String(e) },
    { baseShort, headShort: sha },
  );
}
for (const f of result.findings)
  fail(`  FINDING ${f.path} [${f.surfaces.join(",")}] — ${f.reason}`);
for (const p of result.problems) fail(`  PROBLEM ${p}`);
for (const line of costSection.split("\n")) ok(line);
const report = renderReport(result, label, [costSection]);
const reportFile = opt("--report-file");
if (reportFile !== undefined) writeFileSync(reportFile, `${report}\n`);
if (result.findings.length === 0 && result.problems.length === 0) {
  ok(
    `OK: ${label} adds nothing a fork-mode adopter runs (${result.changed} paths, ${result.accepted.length} accepted)`,
  );
} else {
  process.exitCode = 1;
}
