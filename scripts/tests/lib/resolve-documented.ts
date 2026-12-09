// resolve-documented.ts — the documented differences of the model-resolve suites (spec 0250 R21,
// R33). One table for every comparison: the conformance suite, the mutation control and the
// reconcile of the stored outcomes, so a deliberate difference is one row that every path reads.
// The organisation suite keeps its own table: its rows concern standard error and merged documents.

import {
  bashIntegerOnly,
  oneCarrierBoth,
  oneCarrierOnly,
  type Documented,
} from "./shell-resolve-compare.ts";

export const RESOLVE_DOCUMENTED: readonly Documented[] = [
  {
    id: "bash-integer-diagnostic",
    clause:
      "PLAN S3 (spec 0250 R33 'no other byte differs' read as not covering bash's own " +
      "diagnostics): a non-numeric `rank` or an overflowing `context` makes `[ -lt ]`/`[ -ge ]` " +
      "print `integer expected`; the twin selects the same offering and prints nothing",
    keys: ["x_rank_nonnumeric#0", "x_context#2"],
    verify: bashIntegerOnly,
  },
  {
    id: "r2-one-carrier",
    clause:
      "spec 0291 R2 (supersedes the word 'additionally' of spec 0197 R31): under a directed " +
      "guard the twin carries the model on the frontmatter alone, the frozen shell also writes " +
      "'Run this agent on the <model> model.' into the guidance prose",
    keys: ["M3_mut#0"],
    verify: oneCarrierOnly,
  },
  {
    id: "r2-reasoning-one-carrier",
    clause:
      "spec 0291 delta-02 R34, reasoning item (supersedes the word 'additionally' of spec 0197 " +
      "R31 for reasoning): under a directed guard the twin carries the reasoning on the " +
      "frontmatter `effort:` alone, the frozen shell also writes 'Give its work <rung> " +
      "reasoning effort.' into the guidance prose",
    keys: ["M7_directed#0"],
    verify: oneCarrierBoth,
  },
];
