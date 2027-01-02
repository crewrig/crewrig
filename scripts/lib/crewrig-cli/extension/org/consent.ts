// consent.ts — the consent to an organization extension (spec 0334 R11). Every optional organization extension that a run would install asks,
// on each run, with no as the default: installing it runs its publisher's code. The question is preceded by what the extension declares (its
// hooks with their commands, its MCP and language servers with their launch commands), which is not exhaustive. The consent informs; it does
// not sandbox. `--allow-code` gives the answer without a question. A run with no terminal and no `--allow-code` prints what each extension
// declares and stops with a usage error that names the option. A refused extension is left out entirely; the others go on. An extension
// whose consent the caller gives (a forced one) is printed the same way and not asked.

import type { ExtensionCli } from "../../runtime/families.ts";
import { escapeLine } from "../../runtime/writer.ts";
import type { RecordedServer } from "./record.ts";

/** One hook of an extension that an assistant would receive: its native event and the command with the root token resolved. */
export interface HookLine {
  readonly cli: ExtensionCli;
  readonly event: string;
  readonly command: string;
}

/** The statement of every consent of a run: the code runs with the user's privileges, and the consent is not a sandbox (spec 0334 R11). */
export const CONSENT_STATEMENT =
  "Installing an organization extension runs its publisher's code with your privileges. This consent informs you; it does not sandbox that code. " +
  "The barrier is the review of the organization repository and of its lock: nothing in the framework verifies organization code.";

/**
 * The lines that say what one extension declares: its hooks per assistant, then its servers, with the list stated as not exhaustive. Every
 * printed value is escaped (spec 0334 R11), so that a control or bidirectional character in it cannot start a line of its own.
 */
export function declaredLines(
  name: string,
  version: string,
  hooks: readonly HookLine[],
  servers: readonly RecordedServer[],
): string[] {
  const lines = [
    `${escapeLine(name)} ${escapeLine(version)} declares, and the list is not exhaustive (its skills, agents, commands and settings may run commands too):`,
  ];
  if (hooks.length === 0 && servers.length === 0) lines.push("  no hook and no server");
  for (const hook of hooks) {
    lines.push(
      `  ${escapeLine(hook.cli)} hook on ${escapeLine(hook.event)}: ${escapeLine(hook.command)}`,
    );
  }
  for (const server of servers) {
    const kind = server.kind === "mcp" ? "MCP server" : "language server";
    const env = server.env === undefined ? "" : `; env ${JSON.stringify(server.env)}`;
    lines.push(
      `  ${kind} ${escapeLine(server.name)}: ${escapeLine(server.launch)}${escapeLine(env)}`,
    );
  }
  return lines;
}

export type ConsentOutcome =
  | { readonly ok: true; readonly consented: ReadonlySet<string> }
  | { readonly ok: false; readonly usage: true; readonly message: string }
  | { readonly ok: false; readonly interrupted: true; readonly message: string };

/** The message of an interrupt at the consent: Ctrl-C is not an answer, so the run stops (spec 0334 R11, review i2-F1). */
export const INTERRUPTED_AT_CONSENT =
  "the run was interrupted at the consent question; nothing was installed";

/** The answer of one question: true for yes. The default on an empty line is no. */
export function isYes(answer: string): boolean {
  return /^(y|yes)$/i.test(answer.trim());
}

/**
 * The consent of the run (spec 0334 R11). `pending` holds, for each organization extension that would be installed, the lines that state what
 * it declares. An extension named in `implied` is printed and not asked: the caller gave its consent. `allowCode` gives every other answer
 * without a question. With no terminal and no `allowCode`, every extension is printed and the run is a usage error; nothing is asked.
 */
export async function askConsent(input: {
  readonly pending: ReadonlyMap<string, readonly string[]>;
  readonly implied: ReadonlySet<string>;
  readonly allowCode: boolean;
  readonly interactive: boolean;
  readonly print: (line: string) => void;
  readonly ask: (question: string) => Promise<string>;
  /** Whether the run was interrupted (Ctrl-C): an interrupt stops the consent, where a "no" only refuses one extension. */
  readonly interrupted?: () => boolean;
}): Promise<ConsentOutcome> {
  const consented = new Set<string>();
  const stopped = (): boolean => input.interrupted?.() === true;
  const interruptedOutcome: ConsentOutcome = {
    ok: false,
    interrupted: true,
    message: INTERRUPTED_AT_CONSENT,
  };
  if (input.pending.size === 0) return { ok: true, consented };
  if (stopped()) return interruptedOutcome;
  input.print(CONSENT_STATEMENT);
  const mustAsk = [...input.pending.keys()].some((name) => !input.implied.has(name));
  if (mustAsk && !input.allowCode && !input.interactive) {
    for (const lines of input.pending.values()) for (const line of lines) input.print(line);
    return {
      ok: false,
      usage: true,
      message:
        "the organization extensions need consent, and no terminal answers for them: run again with --allow-code to consent, or in a terminal",
    };
  }
  for (const [name, lines] of input.pending) {
    if (stopped()) return interruptedOutcome;
    for (const line of lines) input.print(line);
    if (input.implied.has(name) || input.allowCode) {
      consented.add(name);
      continue;
    }
    const answer = await input.ask(`Install ${escapeLine(name)}? [y/N] `);
    if (stopped()) return interruptedOutcome;
    if (isYes(answer)) consented.add(name);
    else
      input.print(
        `${escapeLine(name)}: refused; it is not installed and nothing is changed for it.`,
      );
  }
  return { ok: true, consented };
}
