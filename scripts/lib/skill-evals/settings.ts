// settings.ts — every declared, documented setting of the skill eval runner (spec 0290 R19-R23,
// R27-R31). One constant per line so that flipping or recalibrating a value is a one-line change.
// Documented in docs/skill-evals.md; the caps and the regression tolerance are provisional until
// the pr-logbook pilot (issue #1852) calibrates them from measured costs.
//
// Usage: import { REGRESSION_BLOCKING, ... } from "./settings.ts".
// Exit codes: not applicable (library). Finding-line format: not applicable.

/** #1963: a skill regresses when its eval score is lower than the base's by MORE than one case. */
export const REGRESSION_BLOCKING = true;
/** R21: when true, a changed skill without evals/ makes the run or the check exit non-zero. */
export const MISSING_EVALS_BLOCKING = false;
/** #1963: the advisory score bar, printed in the report; falling below it never fails a skill. */
export const PASS_THRESHOLD = 0.8;
/** #1973: a skill whose result is `fail` (it did not load in every eval) is a warning naming the evals to rework, not a blocker. */
export const FAIL_BLOCKING = false;
/** R47: the `--effort` level of the executor, the probe and the judge call. */
export const EFFORT = "medium";

/** R23 (per skill): executor runs (one per eval, one per probe) allowed per invocation. */
export const MAX_EXECUTOR_RUNS = 20;
/** R23 (per skill): the judge's `max_calls` for the invocation. */
export const JUDGE_MAX_CALLS = 20;
/** R28: worst-case executor cost (planned runs x per-run budget) allowed across all skills. */
export const MAX_INVOCATION_USD = 100;
/** R29: executor runs in flight at once. */
export const EXECUTOR_CONCURRENCY = 4;

/** R27: assistant turns allowed per executor run. */
export const PER_RUN_TURNS = 25;
/** R27: wall-clock seconds allowed per executor run. */
export const PER_RUN_SECONDS = 300;
/** R27: US dollars allowed per executor run. */
export const PER_RUN_USD = 1;

/**
 * #2614: the model the runner asks for, by alias, on the executor and the judge. The id that answers is
 * read back from the run and recorded (model.ts); a Sonnet family check applies to it.
 */
export const MODEL_ALIAS = "sonnet";
/** R31: the executor's model, the alias (rationale: docs/adr/0023-skill-eval-executor.md). */
export const EXECUTOR_MODEL = MODEL_ALIAS;
/** The judge's model for the runner's effective configuration (tests/e2e/defaults.toml keeps its own pin). */
export const JUDGE_MODEL = MODEL_ALIAS;
/** Judge `max_tokens` for an evidence call (the library default of 256 cannot hold an excerpt). */
export const JUDGE_MAX_TOKENS = 512;
/** R23: share of the one-call-per-eval judge estimate added for retries. */
export const JUDGE_RETRY_ALLOWANCE = 0.25;

/** R49 rule 3: minimum letters and digits of the longest verbatim run of the evidence. */
export const EVIDENCE_WINDOW_CHARS = 40;

/** R49 rule 3: minimum share of the evidence's letters and digits that the longest verbatim run covers. */
export const EVIDENCE_WINDOW_SHARE = 0.3;

/** Written to evals/results.json (R36). */
export const RUNNER_VERSION = "3.1.1";

/** Tools the executor may use: the main security boundary, kept in one place. */
export const EXECUTOR_TOOLS = ["Bash", "Read", "Write", "Edit", "Skill"] as const;

/** Credential variables (R33), in order of preference. */
export const TOKEN_VAR = "CLAUDE_CODE_OAUTH_TOKEN";
export const API_KEY_VAR = "ANTHROPIC_API_KEY";

/** Default output directory of the entry point (git-ignored). */
export const DEFAULT_OUT_DIR = ".skill-evals";
