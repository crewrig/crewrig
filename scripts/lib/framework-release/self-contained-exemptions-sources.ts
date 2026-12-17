// self-contained-exemptions-sources.ts — the first entries of the interim exemptions (spec 0318 R3 and R5): the
// sources under artifacts/ that the check names. Owner #2155: the harness-curator skill. Each entry names the owner
// ticket whose diff removes it. The order of the list is kept: self-contained-exemptions.ts concatenates the two
// modules in order.

import type { Exemption } from "./self-contained-types.ts";

export const SOURCE_EXEMPTIONS: readonly Exemption[] = [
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
];
