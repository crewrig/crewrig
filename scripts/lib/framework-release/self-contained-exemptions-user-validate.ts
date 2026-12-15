// self-contained-exemptions-user-validate.ts — entries 37 to 46 of the interim exemptions (spec 0318 R3 and R5),
// all owned by #2236: the user-validate skill, its two sources under artifacts/library and its compiled copies
// under the four dist/library trees (two entries each). They are the last entries of the list.

import type { Exemption } from "./self-contained-types.ts";

export const USER_VALIDATE_EXEMPTIONS: readonly Exemption[] = [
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
