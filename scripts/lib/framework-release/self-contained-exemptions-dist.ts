// self-contained-exemptions-dist.ts — the last entries of the interim exemptions (spec 0318 R3 and R5): the
// compiled copies of the harness-curator schedule-curator script (owner #2155)
// under the four dist/library trees, one per CLI: .agents, .claude, .gemini and .github. dist/ is the git-ignored
// output of build-components, so these entries can only match in a built checkout.

import type { Exemption } from "./self-contained-types.ts";

export const DIST_EXEMPTIONS: readonly Exemption[] = [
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
];
