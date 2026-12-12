// self-contained.ts — the self-contained check of a shipped component (spec 0318 R3 and R5; spec 0310
// delta-03 R20). Release tooling: it is not an organization surface and is not in the manifest (spec 0310
// delta-03 R19). It reads only the files of the list it is given, by their `abs`: each file is lstat-ed,
// opened without following a link, and read up to a size cap. It needs no network and no environment.

import fs from "node:fs";
import path from "node:path";

import { escapeControl } from "../escape-control.ts";
import type { ShippedFile } from "./manifest.ts";

/** One CrewRig repository path (or unreadable file) found in the shipped set. */
export interface Finding {
  /** Archive path of the file. */
  path: string;
  /** 1-based line number; 0 for rule `unreadable`, where no line is read. */
  line: number;
  token: string;
  rule: string;
}

/**
 * A finding the build accepts for now: the exact (file, token) pair, owned by a ticket, with the number of
 * occurrences the owner reviewed. A second occurrence of the token in the file fails the build (a count
 * mismatch), so an exemption never hides a later addition.
 */
export interface Exemption {
  /** Archive path, exact. */
  file: string;
  /** The token exactly as the check reports it. */
  token: string;
  /** Owner ticket, `#<digits>`. */
  ticket: string;
  note: string;
  /** The expected number of occurrences of the token in the file: a positive integer. */
  count: number;
}

/** An exemption whose token occurs in the file a number of times other than its `count`. */
export interface CountMismatch {
  file: string;
  token: string;
  ticket: string;
  expected: number;
  actual: number;
}

export interface CheckResult {
  findings: Finding[];
  /** Exemptions that match no token of the scan; they fail the build until the owner removes them. */
  staleExemptions: Exemption[];
  /** Exemptions whose token occurs a count of times other than `count`; they fail the build. */
  countMismatches: CountMismatch[];
}

/**
 * A checkout form that spec 0319 R2 and R11 name beside its launcher form. A token that matches `token`
 * stands in the same sentence or list item as text that matches `launcher`, it is not a finding.
 */
export interface CheckoutForm {
  readonly token: RegExp;
  readonly launcher: RegExp;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkoutForm(checkout: string, launcher: string): CheckoutForm {
  return {
    token: new RegExp(`^${escapeRegExp(checkout)}$`),
    launcher: new RegExp(`node crewrig ${escapeRegExp(launcher)}(?![A-Za-z0-9_:-])`),
  };
}

const IMPORT_CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;

/**
 * The pairing patterns of spec 0319 R2 (the task targets of its table) and R11 (`node scripts/usage-task.ts`).
 * The patterns are taken from spec 0319 at commit 296ca92b (PR #2301); WP14 (#2236) realigns this constant
 * if 0319 changes. A target matches as a whole: the token is compared with `^...$`, so `task usage:dashboard`
 * does not match `task usage:dashboard:serve`.
 */
export const CHECKOUT_FORMS: readonly CheckoutForm[] = [
  checkoutForm("task mempalace:doctor", "mempalace doctor"),
  checkoutForm("task mempalace:status", "mempalace status"),
  checkoutForm("task mempalace:switch-http", "mempalace switch-http"),
  checkoutForm("task mempalace:rotate-token", "mempalace rotate-token"),
  checkoutForm("task mempalace:repair", "mempalace repair"),
  checkoutForm("task mempalace:stop", "mempalace stop"),
  checkoutForm("task mempalace:uninstall-daemon", "mempalace uninstall-daemon"),
  ...IMPORT_CLIS.map((cli) => checkoutForm(`task import-${cli}-history`, `history import ${cli}`)),
  checkoutForm("task prune-transcripts", "history prune"),
  checkoutForm("task usage:query", "usage query"),
  checkoutForm("task usage:price", "usage price"),
  checkoutForm("task usage:task", "usage task"),
  checkoutForm("scripts/usage-task.ts", "usage task"),
  checkoutForm("task usage:attribute", "usage attribute"),
  checkoutForm("task usage:prune", "usage prune"),
  checkoutForm("task usage:inventory", "usage inventory"),
  checkoutForm("task usage:mirror", "usage mirror"),
  checkoutForm("task usage:drain", "usage drain"),
  checkoutForm("task usage:dashboard", "usage dashboard"),
  checkoutForm("task usage:dashboard:serve", "usage dashboard serve"),
  checkoutForm("task usage:dashboard:report", "usage dashboard report"),
  checkoutForm("task usage:backfill", "usage backfill"),
  checkoutForm("task setup:playwright-mcp", "machine playwright-mcp"),
  checkoutForm("task doctor-shell", "machine doctor-shell"),
];

/**
 * Exemptions of the build, each for one exact (archive path, token) pair. Every entry names the owner
 * ticket whose diff removes it, in the same diff that gives the instruction its launcher form; the check
 * fails on a stale entry, so a removal cannot be forgotten. No glob is allowed.
 */
export const INTERIM_EXEMPTIONS: readonly Exemption[] = [
  {
    file: "artifacts/core/rules/60-memory.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "Session Start floor guard (spec 0208 R3, rewritten with the usage declaration by spec 0319 R11): WP14 (#2236) removes this entry in the diff that gives the Session Start instruction its launcher form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/core/rules/60-memory.md",
    token: "scripts/usage-task.ts",
    ticket: "#2236",
    note: "Spec 0319 R2 and R11 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/core/rules/60-memory.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/core/rules/60-tools.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/core/system-context/long-running-task-convention.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "Session Start floor guard (spec 0208 R3, rewritten with the usage declaration by spec 0319 R11): WP14 (#2236) removes this entry in the diff that gives the Session Start instruction its launcher form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/core/system-context/long-running-task-convention.md",
    token: "scripts/usage-task.ts",
    ticket: "#2236",
    note: "Spec 0319 R2 and R11 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/library/skills/harness-curator/SKILL.md",
    token: "task harness-curate",
    ticket: "#2155",
    note: "Feedback-routing form (spec 0319 R11, row feedback-routing): WP9 (#2155) removes this entry in the diff that gives the curator its launcher form or drops the form.",
    count: 1,
  },
  {
    file: "artifacts/library/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/exec.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "artifacts/library/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "artifacts/library/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-names.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "artifacts/library/skills/harness-curator/scripts/schedule-curator.ts",
    token: "scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 3,
  },
  {
    file: "artifacts/library/skills/harness-report/references/operating-mode.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/harness-curator/SKILL.md",
    token: "task harness-curate",
    ticket: "#2155",
    note: "Feedback-routing form (spec 0319 R11, row feedback-routing): WP9 (#2155) removes this entry in the diff that gives the curator its launcher form or drops the form.",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/exec.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-names.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/harness-curator/scripts/schedule-curator.ts",
    token: "scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 3,
  },
  {
    file: "dist/library/.agents/skills/harness-report/references/operating-mode.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/harness-curator/SKILL.md",
    token: "task harness-curate",
    ticket: "#2155",
    note: "Feedback-routing form (spec 0319 R11, row feedback-routing): WP9 (#2155) removes this entry in the diff that gives the curator its launcher form or drops the form.",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/exec.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-names.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/harness-curator/scripts/schedule-curator.ts",
    token: "scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 3,
  },
  {
    file: "dist/library/.claude/skills/harness-report/references/operating-mode.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/harness-curator/SKILL.md",
    token: "task harness-curate",
    ticket: "#2155",
    note: "Feedback-routing form (spec 0319 R11, row feedback-routing): WP9 (#2155) removes this entry in the diff that gives the curator its launcher form or drops the form.",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/exec.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-names.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/harness-curator/scripts/schedule-curator.ts",
    token: "scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 3,
  },
  {
    file: "dist/library/.gemini/skills/harness-report/references/operating-mode.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/harness-curator/SKILL.md",
    token: "task harness-curate",
    ticket: "#2155",
    note: "Feedback-routing form (spec 0319 R11, row feedback-routing): WP9 (#2155) removes this entry in the diff that gives the curator its launcher form or drops the form.",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/exec.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/harness-curator/scripts/schedule-curator.ts",
    token: "../../../../../scripts/lib/service/schedule-names.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/harness-curator/scripts/schedule-curator.ts",
    token: "scripts/lib/service/schedule-backend.ts",
    ticket: "#2155",
    note: "schedule-curator needs a CrewRig checkout (spec 0318 open question, approved 2026-12-11): WP9 (#2155) removes this entry when the script runs from an installed skill.",
    count: 3,
  },
  {
    file: "dist/library/.github/skills/harness-report/references/operating-mode.md",
    token: "task mempalace:status",
    ticket: "#2236",
    note: "Spec 0319 R2 checkout form, paired with its launcher form by WP14 (#2236), which removes this entry in the same diff that gives the instruction that form (R4 (c)).",
    count: 1,
  },
  {
    file: "artifacts/library/skills/user-validate/SKILL.md",
    token: "scripts/setup-<cli>-interactive.ts",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the setup script named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "artifacts/library/skills/user-validate/SKILL.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the Node.js floor guard named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/user-validate/SKILL.md",
    token: "scripts/setup-<cli>-interactive.ts",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the setup script named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.agents/skills/user-validate/SKILL.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the Node.js floor guard named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/user-validate/SKILL.md",
    token: "scripts/setup-<cli>-interactive.ts",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the setup script named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.claude/skills/user-validate/SKILL.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the Node.js floor guard named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/user-validate/SKILL.md",
    token: "scripts/setup-<cli>-interactive.ts",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the setup script named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.gemini/skills/user-validate/SKILL.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the Node.js floor guard named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/user-validate/SKILL.md",
    token: "scripts/setup-<cli>-interactive.ts",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the setup script named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
  {
    file: "dist/library/.github/skills/user-validate/SKILL.md",
    token: "scripts/lib/node-floor-guard.js",
    ticket: "#2236",
    note: "user-validate step 1 names the checkout form of the Node.js floor guard named in the repository-only note; the reference stays shipped until WP14 (#2236), which gives the setup and floor-guard instructions their launcher form (R4 (c)), rewrites it and removes this entry (spec 0318 R4 asks for its removal now; owner decision, 2026-12-12, no paid evals re-measure of user-validate in WP13).",
    count: 1,
  },
];

const TICKET = /^#\d+$/;

/**
 * Throws on a malformed list: an entry with an empty field, a non-ticket owner, a count that is not a
 * positive integer, a glob or a duplicate.
 */
function assertWellFormed(list: readonly Exemption[], label: string): void {
  const seen = new Set<string>();
  for (const entry of list) {
    const fields = [entry.file, entry.token, entry.ticket, entry.note];
    if (fields.some((field) => typeof field !== "string" || field.trim() === "")) {
      throw new Error(`${label}: an entry has an empty field (${entry.file || "no file"})`);
    }
    if (!TICKET.test(entry.ticket)) {
      throw new Error(`${label}: '${entry.ticket}' is not a ticket (#<digits>) for ${entry.file}`);
    }
    if (!Number.isInteger(entry.count) || entry.count < 1) {
      throw new Error(
        `${label}: count ${String(entry.count)} is not a positive integer for ${entry.file} ${entry.token}`,
      );
    }
    if (entry.file.includes("*") || entry.token.includes("*")) {
      throw new Error(`${label}: a glob is not allowed in ${entry.file} ${entry.token}`);
    }
    const key = keyOf(entry.file, entry.token);
    if (seen.has(key)) throw new Error(`${label}: ${entry.file} ${entry.token} is listed twice`);
    seen.add(key);
  }
}

assertWellFormed(INTERIM_EXEMPTIONS, "INTERIM_EXEMPTIONS");

/** Size cap of a read file: a larger file is reported unreadable, never read whole. */
const MAX_BYTES = 2 * 1024 * 1024;

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".json",
  ".toml",
  ".yml",
  ".yaml",
  ".txt",
  ".ts",
  ".js",
  ".py",
  ".sh",
]);
const SCRIPT_EXTENSIONS = new Set([".ts", ".js", ".py", ".sh"]);
const SHIPPED_DIRS = [
  "artifacts/library/",
  "dist/library/",
  "artifacts/core/rules/",
  "artifacts/core/system-context/",
  "artifacts/core/claude-profiles/",
  "artifacts/core/fragments/",
  "artifacts/core/shared/references/",
];
const INIT_SKILL = /^\.(?:claude|gemini|github|agents)\/skills\/init-[^/]+\//;
const INIT_COMMAND = /^\.gemini\/commands\/init-[^/]+\.toml$/;
/** Directories of a component that hold data and tests, never read as instructions (spec 0318 R3). */
const EXCLUDED_DIRS = new Set(["evals", "tests", "assets"]);
/** The organization directory's `artifacts/org/` is not a CrewRig repository path (spec 0318 R3). */
const ORG_ARTIFACTS = "artifacts/org";

const SEG = String.raw`(?:[A-Za-z0-9_.+@-]|<[A-Za-z0-9_.-]*>|\{[A-Za-z0-9_.,-]*\}|\*)+`;
const PATH = String.raw`${SEG}(?:/${SEG})*`;
const FIRST_SEGMENTS = ["docs", "specs", "scripts", "taskfiles", "extensions", "ci", "artifacts"];
const FIRST = FIRST_SEGMENTS.join("|");
/**
 * A CrewRig repository path: its first segment, then an optional path with placeholders (spec 0318 R3).
 * Leading `./` and `../` segments are part of the match: a dot run starts after a non-path character, or
 * after a `/` that does not follow `.` or `~` (so `$DIR/../../scripts/x.ts` matches, and a run is not
 * re-entered at each of its own `/`).
 */
const REPO_PATH = new RegExp(
  String.raw`(?:(?<![A-Za-z0-9_.~/+@-])(?:\.{1,2}/)*|(?<=[^~.]/)(?:\.{1,2}/)+)(?:${FIRST})/(?:${PATH})?`,
  "g",
);
/** One string literal of any of the three quotes, its body matched by `body`; a body never spans a line break. */
const QUOTED = (body: string): string =>
  String.raw`(?:"(?:${body})"|'(?:${body})'|\x60(?:${body})\x60)`;
/** A separator of a run: a comma (an argument list, an array) or a slash (a pathlib chain), line breaks included. */
const RUN_SEP = String.raw`\s*[,/]\s*`;
const DOT_LITERAL = QUOTED(String.raw`\.{1,2}`);
const FIRST_LITERAL = QUOTED(FIRST);
const PLAIN_LITERAL = QUOTED(String.raw`[A-Za-z0-9_.+@-][A-Za-z0-9_.+@/-]{0,254}`);
/**
 * A run of separated string literals that builds a CrewRig path (spec 0318 R3), whatever surrounds it: up to 8
 * leading `"."` or `".."` literals, a first-segment literal, then 1 to 16 plain-segment literals, a plain literal
 * may hold slashes (`"lib/x.ts"`). It matches `path.join(path.dirname(f), "..", "scripts", "lib")`,
 * `os.path.join(d, "..", "scripts")`, `path.join(root, "scripts", "lib/x.ts")` and
 * `Path(f).parents[3] / "scripts" / "lib"`; a single literal, or a first segment with no plain segment after
 * it, is no run. Linear on any input: every repetition is bounded, so a start reads at most 25 literals.
 */
const SEGMENT_RUN = new RegExp(
  String.raw`(?:${DOT_LITERAL}${RUN_SEP}){0,8}${FIRST_LITERAL}(?:${RUN_SEP}${PLAIN_LITERAL}){1,16}`,
  "g",
);
/**
 * A template literal whose path follows an interpolation, `` `${root}/docs/x.md` ``: group 1 is the path after
 * the `}` (`docs/x.md`). A segment holding an interpolation is no segment, so `` `${root}/scripts/${n}.ts` `` is
 * no run. Bounded like SEGMENT_RUN: the interpolation is at most 64 characters, and the path at most 16 segments.
 */
const TEMPLATE_RUN = new RegExp(
  String.raw`\x60\$\{[^}\n\x60]{0,64}\}/((?:${FIRST})(?:/[A-Za-z0-9_.+@-]{1,255}){1,16})\x60`,
  "g",
);
/** One literal of a run, its value in the group of its quote. */
const RUN_LITERAL = /"([^"\n]*)"|'([^'\n]*)'|\x60([^\x60\n]*)\x60/g;
/** The phrase that makes an `AGENTS.md` token the vault's own file, not a CrewRig path (spec 0318 R3). */
const VAULT_ROOT_AGENTS = /`AGENTS\.md`(?= file exists at the root of the Obsidian vault\b)/g;
/** A path of the version cache: `~/.crewrig/versions/<version>/<path>`. */
const VERSION_CACHE = new RegExp(
  String.raw`~/\.crewrig/versions/(?:<[^<>/\s]*>|[^\s/\x60'"()<>]+)/(${PATH})`,
  "g",
);
const REPO_FILE =
  /(?<![A-Za-z0-9_.-])(AGENTS\.md|AGENTS\.org\.md|Taskfile\.yml)(?![A-Za-z0-9_-]|\.[A-Za-z0-9])/g;
const ADR = /(?<![A-Za-z0-9_])ADR-\d{4}(?!\d)/g;
const TASK = /(?<![A-Za-z0-9_./-])task[ \t]+([a-z][a-z0-9]*(?:[:-][a-z0-9]+)*)(?![A-Za-z0-9_])/g;
const CODE_SPAN = /`([^`]+)`/g;
const FENCE = /^\s*(?:```|~~~)/;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
const HEADING = /^\s*#/;
/**
 * The import and require specifiers of a TypeScript or JavaScript file (spec 0318 R3). The gap between
 * `import` and `from` is bounded at 512 characters: an unbounded lazy gap is quadratic on a file of
 * repeated `import` words. A specifier may be a string, a double-quoted or a template literal.
 */
const JS_SPECIFIERS = [
  /\b(?:import|export)\b[^'"\x60;]{0,512}?\bfrom\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\bimport\s*\(\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\brequire\s*\(\s*(['"\x60])([^'"\x60\n]+)\1/g,
  /\bimport\s*(['"\x60])([^'"\x60\n]+)\1/g,
];
const PY_SPECIFIER = /^[ \t]*from[ \t]+(\.+)([A-Za-z0-9_.]*)[ \t]+import\b/gm;
const SH_SPECIFIER = /(?:^|[\s;&|(])(?:source|\.)[ \t]+(\.{1,2}\/[^\s;&|"'`)]+)/gm;
/** Bidirectional controls and other format characters, which reorder or hide a printed line. */
const INVISIBLE = /[\p{Cf}\u2028\u2029]/gu;

function keyOf(file: string, token: string): string {
  return JSON.stringify([file, token]);
}

/** The path without its leading `./` and `../` segments: the first-segment test applies to what is left. */
function stripDots(token: string): string {
  return token.replace(/^(?:\.{1,2}\/)+/, "");
}

/**
 * The token of one run of SEGMENT_RUN: its literal values joined by `/`, leading dot literals included, e.g.
 * `"..", "scripts", "lib"` gives `../scripts/lib`. The path rule classifies it without those dots (stripDots).
 */
function runToken(run: string): string {
  return [...run.matchAll(RUN_LITERAL)]
    .map((match) => match[1] ?? match[2] ?? match[3] ?? "")
    .join("/");
}

function byteCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** Path, then line. A sort that is stable keeps the order of appearance within one line. */
function compareFindings(a: Finding, b: Finding): number {
  return byteCompare(a.path, b.path) || a.line - b.line;
}

/** The directories that hold a component: an archive directory with SKILL.md or AGENT.md among the list. */
function componentRoots(archive: readonly string[]): Set<string> {
  const roots = new Set<string>();
  for (const file of archive) {
    const base = path.posix.basename(file);
    if (base !== "SKILL.md" && base !== "AGENT.md") continue;
    const dir = path.posix.dirname(file);
    if (dir !== ".") roots.add(dir);
  }
  return roots;
}

/** The nearest ancestor component directory of an archive path, or undefined outside every component. */
function rootOf(file: string, roots: ReadonlySet<string>): string | undefined {
  for (
    let dir = path.posix.dirname(file);
    dir !== "." && dir !== "";
    dir = path.posix.dirname(dir)
  ) {
    if (roots.has(dir)) return dir;
  }
  return undefined;
}

function isShipped(file: string, root: string | undefined): boolean {
  if (!TEXT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) return false;
  const inSet =
    SHIPPED_DIRS.some((dir) => file.startsWith(dir)) ||
    INIT_SKILL.test(file) ||
    INIT_COMMAND.test(file);
  if (!inSet) return false;
  if (root !== undefined) {
    const inside = file
      .slice(root.length + 1)
      .split("/")
      .slice(0, -1);
    if (inside.some((segment) => EXCLUDED_DIRS.has(segment))) return false;
  }
  return true;
}

type Read =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

/** Reads a shipped file: lstat first, no link followed, a regular file of at most MAX_BYTES, read bounded. */
function readShipped(abs: string): Read {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return { ok: false, reason: "cannot be stat'ed" };
  }
  if (stat.isSymbolicLink()) return { ok: false, reason: "a symbolic link" };
  if (!stat.isFile()) return { ok: false, reason: "not a regular file" };
  if (stat.size > MAX_BYTES) return { ok: false, reason: `larger than ${MAX_BYTES} bytes` };
  let fd: number;
  try {
    fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  } catch {
    return { ok: false, reason: "cannot be opened" };
  }
  try {
    const opened = fs.fstatSync(fd);
    if (!opened.isFile()) return { ok: false, reason: "not a regular file" };
    const cap = Math.min(opened.size, MAX_BYTES);
    const buffer = Buffer.alloc(cap + 1);
    let total = 0;
    while (total <= cap) {
      const count = fs.readSync(fd, buffer, total, cap + 1 - total, null);
      if (count === 0) break;
      total += count;
    }
    if (total > cap) return { ok: false, reason: `larger than ${cap} bytes` };
    return { ok: true, text: buffer.subarray(0, total).toString("utf8") };
  } catch {
    return { ok: false, reason: "cannot be read" };
  } finally {
    fs.closeSync(fd);
  }
}

interface Context {
  readonly archive: ReadonlySet<string>;
  readonly list: readonly string[];
}

interface Hit {
  readonly line: number;
  /** Offset of the token in its line; hits of one line keep their order of appearance. */
  readonly column: number;
  readonly token: string;
  readonly rule: string;
}

interface Scope {
  readonly key: string;
  readonly text: string;
}

/** Whether a token stands with its launcher form in the same sentence or list item (spec 0319 R11 (a)). */
function isPaired(token: string, scope: Scope): boolean {
  return CHECKOUT_FORMS.some((form) => form.token.test(token) && form.launcher.test(scope.text));
}

/** The sentence ranges of a line, split after `.`, `!`, `?` or `;` followed by a space or the line end. */
function sentenceRanges(line: string): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  let start = 0;
  for (const match of line.matchAll(/[.!?;](?=\s|$)/g)) {
    const end = (match.index ?? 0) + 1;
    ranges.push([start, end]);
    start = end;
  }
  ranges.push([start, line.length]);
  return ranges;
}

function codeRanges(line: string): Array<readonly [number, number]> {
  return [...line.matchAll(CODE_SPAN)].map((match) => {
    const start = (match.index ?? 0) + 1;
    return [start, start + (match[1]?.length ?? 0)] as const;
  });
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") starts.push(index + 1);
  }
  return starts;
}

/** The 0-based column of a character offset within its line. */
function columnOf(starts: readonly number[], index: number): number {
  return index - (starts[lineOf(starts, index) - 1] ?? 0);
}

/**
 * Whether an offset lies in one of the ranges. The ranges are sorted by start and do not overlap, as the matches
 * of one `matchAll` are, so the only candidate is the last range that starts at or before the offset: a binary
 * search, not a scan, so a line of many matches stays n log n.
 */
function within(ranges: ReadonlyArray<readonly [number, number]>, at: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if ((ranges[mid]?.[0] ?? Infinity) <= at) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found !== -1 && at < (ranges[found]?.[1] ?? 0);
}

/** The 1-based line holding a character offset. */
function lineOf(starts: readonly number[], index: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if ((starts[mid] ?? 0) <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** Whether a relative path of the skill root resolves to a file or a directory of the archive list. */
function resolvesIn(root: string, token: string, ctx: Context): boolean {
  const rel = token.replace(/\/+$/, "");
  const placeholder = /[<{*]/.exec(rel);
  if (placeholder !== null) {
    const prefix = `${root}/${rel.slice(0, placeholder.index)}`;
    return ctx.list.some((file) => file.startsWith(prefix));
  }
  return (
    ctx.archive.has(`${root}/${rel}`) || ctx.list.some((file) => file.startsWith(`${root}/${rel}/`))
  );
}

/** The import and require specifiers of a script that leave its skill root (spec 0318 R3). */
function leavingSpecifiers(file: string, text: string, root: string | undefined): Hit[] {
  const ext = path.posix.extname(file).toLowerCase();
  const base = root ?? path.posix.dirname(file);
  const starts = lineStarts(text);
  const hits: Hit[] = [];
  const inside = (rel: string): boolean =>
    base === "."
      ? rel !== ".." && !rel.startsWith("../")
      : rel === base || rel.startsWith(`${base}/`);
  const escapes = (spec: string): boolean =>
    !inside(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  if (ext === ".py") {
    const depth = path.posix.relative(base, path.posix.dirname(file));
    const dirs = depth === "" || depth === "." ? 0 : depth.split("/").length;
    for (const match of text.matchAll(PY_SPECIFIER)) {
      const dots = match[1] ?? "";
      if (dots.length - 1 <= dirs) continue;
      const at = match.index ?? 0;
      const line = lineOf(starts, at);
      hits.push({
        line,
        column: columnOf(starts, at),
        token: `${dots}${match[2] ?? ""}`,
        rule: "import",
      });
    }
    return hits;
  }
  if (ext === ".sh") {
    for (const match of text.matchAll(SH_SPECIFIER)) {
      const spec = match[1] ?? "";
      if (!escapes(spec)) continue;
      const index = (match.index ?? 0) + match[0].lastIndexOf(spec);
      hits.push({
        line: lineOf(starts, index),
        column: columnOf(starts, index),
        token: spec,
        rule: "import",
      });
    }
    return hits;
  }
  if (!SCRIPT_EXTENSIONS.has(ext)) return hits;
  for (const pattern of JS_SPECIFIERS) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[2] ?? "";
      if (!(spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")))
        continue;
      if (!escapes(spec)) continue;
      const index = (match.index ?? 0) + match[0].lastIndexOf(spec);
      hits.push({
        line: lineOf(starts, index),
        column: columnOf(starts, index),
        token: spec,
        rule: "import",
      });
    }
  }
  return hits;
}

/** The findings of one shipped text file, before exemptions (spec 0318 R3). */
function scanText(file: string, text: string, root: string | undefined, ctx: Context): Hit[] {
  const lines = text.split("\n");
  const fenced: boolean[] = [];
  let open = false;
  for (const line of lines) {
    if (FENCE.test(line)) {
      fenced.push(true);
      open = !open;
    } else {
      fenced.push(open);
    }
  }
  // A list item runs from its marker to the next blank line, item, table row, heading or fence.
  const group = new Array<string | undefined>(lines.length);
  const groupText = new Map<string, string>();
  for (let start = 0; start < lines.length; start += 1) {
    const line = lines[start] ?? "";
    if (fenced[start] || TABLE_ROW.test(line) || !LIST_ITEM.test(line)) continue;
    let end = start + 1;
    while (
      end < lines.length &&
      !fenced[end] &&
      (lines[end] ?? "").trim() !== "" &&
      !LIST_ITEM.test(lines[end] ?? "") &&
      !TABLE_ROW.test(lines[end] ?? "") &&
      !HEADING.test(lines[end] ?? "")
    ) {
      end += 1;
    }
    const key = `item:${start}`;
    groupText.set(key, lines.slice(start, end).join("\n"));
    for (let index = start; index < end; index += 1) group[index] = key;
  }
  const scopeAt = (index: number, offset: number): Scope => {
    const line = lines[index] ?? "";
    if (fenced[index]) return { key: `L${index}`, text: line };
    const key = group[index];
    if (key !== undefined) return { key, text: groupText.get(key) ?? line };
    if (TABLE_ROW.test(line)) return { key: `L${index}`, text: line };
    const ranges = sentenceRanges(line);
    const found = ranges.findIndex(([, end]) => offset < end);
    const range = ranges[found === -1 ? ranges.length - 1 : found] ?? [0, line.length];
    return { key: `L${index}:${found}`, text: line.slice(range[0], range[1]) };
  };
  const hits: Hit[] = [];
  const starts = lineStarts(text);
  /**
   * One CrewRig path at a line and column, after its leading `./` and `../` segments are stripped: the
   * organization artifacts, the bundled scripts/ resolution and the launcher pairing are not findings.
   */
  const flagPath = (token: string, index: number, at: number): void => {
    const head = stripDots(token);
    const bare = head.replace(/\/+$/, "");
    if (bare === ORG_ARTIFACTS || bare.startsWith(`${ORG_ARTIFACTS}/`)) return;
    const bundled = bare.split("/")[0] === "scripts";
    if (bundled && root !== undefined && resolvesIn(root, bare, ctx)) return;
    // The scope is read only for a path a checkout form names: a long line of many paths is not re-read per path.
    if (CHECKOUT_FORMS.some((form) => form.token.test(head)) && isPaired(head, scopeAt(index, at)))
      return;
    hits.push({ line: index + 1, column: at, token, rule: "repo-path" });
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const line1 = index + 1;
    const spans: Array<readonly [number, number]> = [];
    for (const match of line.matchAll(REPO_PATH)) {
      const at = match.index ?? 0;
      spans.push([at, at + (match[0] ?? "").length]);
      flagPath((match[0] ?? "").replace(/\.+$/, ""), index, at);
    }
    const vault: Array<readonly [number, number]> = [];
    for (const match of line.matchAll(VAULT_ROOT_AGENTS)) {
      const at = match.index ?? 0;
      vault.push([at + 1, at + 1 + "AGENTS.md".length]);
    }
    for (const match of line.matchAll(VERSION_CACHE)) {
      const token = (match[0] ?? "").replace(/\.+$/, "");
      const relative = (match[1] ?? "").replace(/\.+$/, "");
      const exists =
        ctx.archive.has(relative) || ctx.list.some((file) => file.startsWith(`${relative}/`));
      if (!exists)
        hits.push({ line: line1, column: match.index ?? 0, token, rule: "version-cache" });
    }
    for (const match of line.matchAll(REPO_FILE)) {
      const at = match.index ?? 0;
      if (within(spans, at) || within(vault, at)) continue;
      hits.push({ line: line1, column: at, token: match[1] ?? "", rule: "repo-file" });
    }
    for (const match of line.matchAll(ADR)) {
      hits.push({ line: line1, column: match.index ?? 0, token: match[0] ?? "", rule: "adr" });
    }
    const taskRanges: Array<readonly [number, number]> = fenced[index]
      ? [[0, line.length]]
      : codeRanges(line);
    for (const [start, end] of taskRanges) {
      for (const match of line.slice(start, end).matchAll(TASK)) {
        const at = start + (match.index ?? 0);
        const token = `task ${match[1] ?? ""}`;
        if (isPaired(token, scopeAt(index, at))) continue;
        hits.push({ line: line1, column: at, token, rule: "task" });
      }
    }
  }
  if (SCRIPT_EXTENSIONS.has(path.posix.extname(file).toLowerCase())) {
    for (const run of text.matchAll(SEGMENT_RUN)) {
      const at = run.index ?? 0;
      flagPath(runToken(run[0]), lineOf(starts, at) - 1, columnOf(starts, at));
    }
    for (const template of text.matchAll(TEMPLATE_RUN)) {
      const at = template.index ?? 0;
      flagPath(template[1] ?? "", lineOf(starts, at) - 1, columnOf(starts, at));
    }
    for (const hit of leavingSpecifiers(file, text, root)) hits.push(hit);
  }
  return hits;
}

/** Reads the file and yields its hits, or one `unreadable` finding that no exemption can hide. */
function scanFile(
  file: ShippedFile,
  root: string | undefined,
  ctx: Context,
): Array<Finding & { readonly column: number }> {
  const read = readShipped(file.abs);
  if (!read.ok)
    return [{ path: file.path, line: 0, column: 0, token: read.reason, rule: "unreadable" }];
  return scanText(file.path, read.text, root, ctx).map((hit) => ({ path: file.path, ...hit }));
}

/**
 * The self-contained check of spec 0318 R5 on the resolved shipped files. It selects the shipped set by
 * archive path, reads each selected file from its `abs`, and returns the findings that no exemption
 * hides, and the exemptions that match no token. Nothing is read outside `files`.
 */
export function findSelfContainedViolations(
  files: readonly ShippedFile[],
  exemptions: readonly Exemption[] = INTERIM_EXEMPTIONS,
): CheckResult {
  assertWellFormed(exemptions, "exemptions");
  const list = files.map((file) => file.path);
  const ctx: Context = { archive: new Set(list), list };
  const roots = componentRoots(list);
  const raw: Array<Finding & { readonly column: number }> = [];
  for (const file of files) {
    const root = rootOf(file.path, roots);
    if (!isShipped(file.path, root)) continue;
    for (const finding of scanFile(file, root, ctx)) raw.push(finding);
  }
  // One occurrence is one (line, column, token): a token matched by two rules at one place is one hit,
  // the first rule of the scan (the path rule before the import rule) is kept.
  const unique = new Map<string, Finding & { readonly column: number }>();
  for (const finding of raw) {
    const key = JSON.stringify([finding.path, finding.line, finding.column, finding.token]);
    if (!unique.has(key)) unique.set(key, finding);
  }
  const hits = [...unique.values()];
  const occurrences = new Map<string, number>();
  for (const hit of hits) {
    if (hit.rule === "unreadable") continue;
    const key = keyOf(hit.path, hit.token);
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }
  const exempt = new Set(exemptions.map((entry) => keyOf(entry.file, entry.token)));
  const findings = hits
    .filter((hit) => hit.rule === "unreadable" || !exempt.has(keyOf(hit.path, hit.token)))
    .sort((a, b) => compareFindings(a, b) || a.column - b.column || byteCompare(a.token, b.token))
    .map(({ column: _column, ...finding }) => finding);
  const staleExemptions = exemptions
    .filter((entry) => !occurrences.has(keyOf(entry.file, entry.token)))
    .sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  const countMismatches: CountMismatch[] = [];
  for (const entry of exemptions) {
    const actual = occurrences.get(keyOf(entry.file, entry.token));
    if (actual === undefined || actual === entry.count) continue;
    countMismatches.push({
      file: entry.file,
      token: entry.token,
      ticket: entry.ticket,
      expected: entry.count,
      actual,
    });
  }
  countMismatches.sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token));
  return { findings, staleExemptions: [...staleExemptions], countMismatches };
}

/**
 * Printable form of a value read from the archive: escapeControl (C0, DEL, C1 as `\xNN`), then every
 * format character and the line and paragraph separators as `\uNNNN` (spec 0315 delta-09 R44). escapeControl
 * itself is unchanged, since its other callers keep their output.
 */
function show(text: string): string {
  return escapeControl(text).replace(INVISIBLE, (char) => {
    const code = char.codePointAt(0) ?? 0;
    return code > 0xffff ? `\\u{${code.toString(16)}}` : `\\u${code.toString(16).padStart(4, "0")}`;
  });
}

/**
 * One line per finding, `<path>:<line>: <token> (<rule>)`, sorted by path then line in byte order, then
 * one line per stale exemption, `stale exemption: <file> <token> (owner <ticket>): remove the entry`, then
 * one line per count mismatch, `count mismatch: <file> <token> (owner <ticket>): expected <n>, found <m>`.
 */
export function formatReport(result: CheckResult): string[] {
  const findings = [...result.findings]
    .sort(compareFindings)
    .map(
      (finding) =>
        `${show(finding.path)}:${finding.line}: ${show(finding.token)} (${show(finding.rule)})`,
    );
  const stale = [...result.staleExemptions]
    .sort((a, b) => byteCompare(a.file, b.file) || byteCompare(a.token, b.token))
    .map(
      (entry) =>
        `stale exemption: ${show(entry.file)} ${show(entry.token)} (owner ${show(entry.ticket)}): remove the entry`,
    );
  const counts = [...result.countMismatches].map(
    (entry) =>
      `count mismatch: ${show(entry.file)} ${show(entry.token)} (owner ${show(entry.ticket)}): expected ${entry.expected}, found ${entry.actual}: review the new occurrences, then fix the count`,
  );
  return [...findings, ...stale, ...counts];
}
