// consent.ts — the consent to the hooks of organization extensions (spec 0334 R11; the trust statement of spec 0324 R13). Before any write, the
// flow prints each hook an extension would install for a selected assistant, with its event and the command it launches, and asks, one
// question per extension, with no as the default. `--allow-hooks` gives the answer without a question. A run with no terminal and no
// `--allow-hooks` stops with a usage error that names the option. A refused extension is left out entirely; the others go on.

import type { ExtensionCli } from "../../runtime/families.ts";

/** One hook of an extension that an assistant would receive: its native event and the command with the root token resolved. */
export interface HookLine {
  readonly cli: ExtensionCli;
  readonly event: string;
  readonly command: string;
}

/** The trust statement that every hook prompt carries (spec 0324 R13, applied to an organization extension). */
export const HOOK_STATEMENT =
  "An organization hook is arbitrary code that runs with your privileges on every matching tool call or session end. " +
  "Organization code is verified by nothing in the framework: only the review practice of the organization repository checks it.";

/** The lines that name one hook: the extension, the assistant, the event and the command it launches. */
export function hookLinesOf(name: string, hooks: readonly HookLine[]): string[] {
  return hooks.map(
    (hook) => `  ${name}: ${hook.cli} hook on ${hook.event} launches: ${hook.command}`,
  );
}

export type ConsentOutcome =
  | { readonly ok: true; readonly consented: ReadonlySet<string> }
  | { readonly ok: false; readonly usage: true; readonly message: string };

/** The answer of one question: true for yes. The default on an empty line is no. */
export function isYes(answer: string): boolean {
  return /^(y|yes)$/i.test(answer.trim());
}

/**
 * The consent of the run (spec 0334 R11). `pending` holds, per extension that would install a hook, the lines of its hooks. `ask` asks one
 * question and resolves to the answer; it is not called when `allowHooks` is set. With no terminal and no `allowHooks`, the run is a usage
 * error and nothing is asked. `print` receives every line before its question.
 */
export async function askHookConsent(input: {
  readonly pending: ReadonlyMap<string, readonly HookLine[]>;
  readonly allowHooks: boolean;
  readonly interactive: boolean;
  readonly print: (line: string) => void;
  readonly ask: (question: string) => Promise<string>;
}): Promise<ConsentOutcome> {
  if (input.pending.size === 0) return { ok: true, consented: new Set() };
  // The hooks are printed first, whether --allow-hooks answers yes or a run with no terminal stops (spec 0334 R11).
  if (input.allowHooks || !input.interactive) {
    input.print(HOOK_STATEMENT);
    for (const [name, hooks] of input.pending) {
      for (const line of hookLinesOf(name, hooks)) input.print(line);
    }
    if (input.allowHooks) return { ok: true, consented: new Set(input.pending.keys()) };
    return {
      ok: false,
      usage: true,
      message:
        "the organization extensions hold hooks, and no terminal answers for them: run again with --allow-hooks to consent, or in a terminal",
    };
  }
  input.print(HOOK_STATEMENT);
  const consented = new Set<string>();
  for (const [name, hooks] of input.pending) {
    for (const line of hookLinesOf(name, hooks)) input.print(line);
    const answer = await input.ask(`Install the hooks of ${name}? [y/N] `);
    if (isYes(answer)) consented.add(name);
    else input.print(`${name}: hooks refused; this extension is not installed.`);
  }
  return { ok: true, consented };
}
