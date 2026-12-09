// shell-resolve-compare.ts — outcome comparison and the documented-difference table of the
// conformance suites (split from shell-resolve-harness.ts; re-exported there).

import type { Outcome, ResolveCase } from "./shell-resolve-harness.ts";

/** Differences between two outcomes, one `field: shell=... twin=...` line each; empty when equal. */
export function diffOutcomes(shell: Outcome, twin: Outcome): string[] {
  const keys = Object.keys(shell) as (keyof Outcome)[];
  const rows = keys.map((k) => [k, JSON.stringify(shell[k]), JSON.stringify(twin[k])] as const);
  return rows.filter(([, a, b]) => a !== b).map(([k, a, b]) => `${k}: shell=${a} twin=${b}`);
}

/** A listed, deliberate difference between a twin and the shell (R33 or a plan finding). */
export interface Documented {
  readonly id: string;
  /** The clause that allows it: stated in the suite, asserted nowhere else. */
  readonly clause: string;
  /** Case keys, `<builder name>#<profile index>`: every case of the builder if no `#`. */
  readonly keys: readonly string[];
  /** Null when the difference is exactly the documented one, else what is wrong. */
  readonly verify: (shell: Outcome, twin: Outcome) => string | null;
}

/** The differing fields of a case, for a `verify`. */
export const differing = (shell: Outcome, twin: Outcome): string[] =>
  diffOutcomes(shell, twin).map((line) => line.split(":")[0] ?? "");

const BASH_INTEGER = /^\S*model-resolve\.sh: line \d+: \[: \S*: integer(?: expression)? expected$/;
/** Plan finding S3: bash's own `[` diagnostic is not reproduced; nothing else differs. */
export function bashIntegerOnly(shell: Outcome, twin: Outcome): string | null {
  if (differing(shell, twin).join() !== "stderr")
    return `differs in ${differing(shell, twin)}, not stderr only`;
  const ours = shell.stderr.filter((l) => !BASH_INTEGER.test(l));
  if (shell.stderr.length === ours.length)
    return "the shell printed no bash diagnostic: the difference vanished";
  return JSON.stringify(ours) === JSON.stringify(twin.stderr)
    ? null
    : `the remaining lines differ: ${ours}`;
}

const MODEL_SENTENCE = /Run this agent on the \S+ model\.\s*/;
/**
 * Spec 0291 R2 (one carrier at a time): under a directed guard the twin carries the model on the
 * frontmatter alone, while the frozen shell also writes the guidance sentence. Only `prose`
 * differs, and the twin's prose is the shell's minus that sentence.
 */
export function oneCarrierOnly(shell: Outcome, twin: Outcome): string | null {
  if (differing(shell, twin).join() !== "prose")
    return `differs in ${differing(shell, twin)}, not prose only`;
  if (!MODEL_SENTENCE.test(shell.prose))
    return "the shell wrote no model sentence: the difference vanished";
  const expected = shell.prose.replace(MODEL_SENTENCE, "").trim();
  return expected === twin.prose ? null : `twin prose is "${twin.prose}", not "${expected}"`;
}

const REASONING_SENTENCE = /Give its work \S+ reasoning effort\.\s*/;
/**
 * Spec 0291 delta-02 R34 (reasoning item): under a directed guard with an in-domain rung the twin
 * carries reasoning on the frontmatter `effort:` alone, while the frozen shell writes both the
 * model and the reasoning sentences. Only `prose` differs, and the twin's prose is empty.
 */
export function oneCarrierBoth(shell: Outcome, twin: Outcome): string | null {
  if (differing(shell, twin).join() !== "prose")
    return `differs in ${differing(shell, twin)}, not prose only`;
  if (!MODEL_SENTENCE.test(shell.prose) || !REASONING_SENTENCE.test(shell.prose))
    return "the shell did not write both sentences: the difference vanished";
  const rest = shell.prose.replace(MODEL_SENTENCE, "").replace(REASONING_SENTENCE, "").trim();
  if (rest !== "") return `the shell prose holds more than the two sentences: "${rest}"`;
  return twin.prose === "" ? null : `twin prose is "${twin.prose}", not ""`;
}

/** The first row of `table` that lists the case with this label, if any. */
export function documentedRow(label: string, table: readonly Documented[]): Documented | undefined {
  return table.find((r) =>
    r.keys.some((k) => `${label}/`.includes(k.includes("#") ? `/${k}/` : `/${k}#`)),
  );
}

/** One case's problems against a table of documented differences; an unlisted difference is one. */
export function checkCase(
  c: ResolveCase,
  shell: Outcome,
  twin: Outcome,
  table: readonly Documented[],
): string[] {
  const row = documentedRow(c.label, table);
  if (row === undefined) {
    const lines = diffOutcomes(shell, twin);
    return lines.length === 0 ? [] : [`${c.label}\n    ${lines.join("\n    ")}`];
  }
  const problem = row.verify(shell, twin);
  return problem === null
    ? []
    : [`${c.label}: documented difference "${row.id}" is not as listed: ${problem}`];
}
