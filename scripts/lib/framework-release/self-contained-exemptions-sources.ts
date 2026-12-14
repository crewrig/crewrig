// self-contained-exemptions-sources.ts — entries 1 to 12 of the interim exemptions (spec 0318 R3 and R5): the
// sources under artifacts/ that the check names. Owner #2236: the core rules and system-context files, and the
// harness-report reference; owner #2155: the harness-curator skill. Each entry names the owner ticket whose diff
// removes it. The order of the list is kept: self-contained-exemptions.ts concatenates the three modules in order.

import type { Exemption } from "./self-contained-types.ts";

export const SOURCE_EXEMPTIONS: readonly Exemption[] = [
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
];
