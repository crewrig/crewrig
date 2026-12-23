// org-hook-consent.ts — the text of the question `overlay.hooks` (spec 0324 R13, R16): what a person reads before they
// let the hooks of their organization run on their machine. Pure: it takes the facts of each hook and returns the header.
// The name, tier and event of a hook are checked by its manifest; the description is free text of the organization, so
// its control and bidirectional characters are replaced before it is shown.

import { showReason, type NeutralEvent } from "../org-hooks/verdict.ts";

/** The question itself, the first line of the header. */
export const HOOKS_QUESTION = "Install and run the hooks of your organization? (opt-in)";

/** What the statement of R13 has to say, before any hook is named. */
const STATEMENT: readonly string[] = [
  "  A hook is arbitrary code. It runs with your privileges, on every matching tool call or at every session end.",
  "  CrewRig's own content is pinned by SHA-256 and the launcher refuses a mismatch. CrewRig verifies nothing of the",
  "  organization's content: only the review of the organization's repository does, which CrewRig cannot enforce.",
  "  The digest of a hook shows that what runs is what was installed, not that it is safe.",
  "  `no` also removes the hooks that an earlier run installed for this CLI.",
];

/** One hook as the question lists it. */
export interface ShownHook {
  readonly name: string;
  readonly tier: string;
  readonly event: NeutralEvent;
  readonly description: string;
  /** The SHA-256 digest of its files; its first 12 digits are shown. */
  readonly digest: string;
  /** What changed since the install record, or that this CLI has no event for the hook. */
  readonly mark: "new" | "changed" | "unchanged" | "not wired on this CLI";
}

/** The header of the question for `hooks`: the question, the statement of R13, then one line for each hook. */
export function hooksHeader(hooks: readonly ShownHook[]): string {
  const lines = hooks.map(
    ({ name, tier, event, description, digest, mark }) =>
      `  - ${name} (${tier} tier, ${event}, digest ${digest.slice(0, 12)}) [${mark}]: ${showReason(description)}`,
  );
  return [HOOKS_QUESTION, ...STATEMENT, ...lines].join("\n");
}
