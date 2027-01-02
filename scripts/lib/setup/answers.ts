// answers.ts — the pre-answers of one setup run (spec 0256 requirement 13). `createAnswers`
// validates every `--answer` against the closed inventory before any file is modified: an unknown
// id, an id given twice with different values and a value that is not one of the question's options
// are usage errors (one `Error:` line, `UsageError`, status 2). A known id the run never asks stays
// unused, and the caller prints `unusedWarning` once after the run. A retired id (prompt-ids.ts,
// `RETIRED_PROMPT_IDS`) is checked against its own options and is always unused.

import type { Io } from "../extension/types.ts";
import type { Cli, OfferedExtensions } from "./context.ts";
import type { ParsedSetupArgv } from "./argv.ts";
import { UsageError } from "./exit.ts";
import {
  EXTENSIONS_ID,
  RETIRED_PROMPT_IDS,
  extensionConsentName,
  isPromptId,
  rowOf,
} from "./prompt-ids.ts";

export interface Answers {
  /** The pre-answer of `id` (the option's own spelling; a catalogue value verbatim), marking it consumed. */
  take(id: string): string | undefined;
  /** The ids accepted but never taken, in command-line order. */
  unused(): readonly string[];
}

function fail(io: Io, message: string): never {
  io.err(`Error: ${message}`);
  throw new UsageError(message);
}

/** The option's own spelling of `value`, or a usage error naming the options of `id`. */
function optionOf(io: Io, id: string, value: string, options: readonly string[]): string {
  const lower = value.toLowerCase();
  const option = options.find((o) => o.toLowerCase() === lower);
  if (option === undefined) {
    fail(io, `--answer ${id}=${value}: '${value}' is not one of: ${options.join(", ")}`);
  }
  return option;
}

/** The canonical value: the option's own spelling for an option question, any string for a catalogue one. */
function canonical(io: Io, id: string, value: string): string {
  // A retired id is in no row, so `rowOf` is never asked for it.
  const retired = RETIRED_PROMPT_IDS.get(id);
  if (retired !== undefined) return optionOf(io, id, value, retired);
  const row = rowOf(id);
  if (row.catalogue !== undefined) return value;
  return optionOf(io, id, value, row.options);
}

/** The names offered, for a message: the list, or `none`. */
function offeredText(names: readonly string[]): string {
  return names.length === 0 ? "none" : names.join(", ");
}

/**
 * The canonical value of an organization extension answer (spec 0335 R3, R5): `extensions` holds `none` or a comma-separated list of
 * offered names, and `extension-consent.<name>` holds `yes` or `no`. A name that is not offered is a usage error that lists the offer.
 */
function extensionValue(io: Io, id: string, value: string, offered: OfferedExtensions): string {
  const names = offered.names;
  const isOffered = (name: string): boolean => names === "unjudged" || names.includes(name);
  const listed = names === "unjudged" ? "unknown (the lock cannot be read)" : offeredText(names);
  if (id === EXTENSIONS_ID) {
    const parts = value.split(",").map((part) => part.trim());
    if (parts.length === 1 && parts[0] === "none") return "none";
    const chosen: string[] = [];
    for (const part of parts) {
      if (part === "" || part === "none") {
        fail(io, `--answer ${id}=${value}: expected names or none, separated by commas`);
      }
      if (!isOffered(part)) {
        fail(
          io,
          `--answer ${id}=${value}: '${part}' is not offered here; offered extensions: ${listed}`,
        );
      }
      if (!chosen.includes(part)) chosen.push(part);
    }
    return chosen.join(",");
  }
  const name = extensionConsentName(id) ?? "";
  if (!isOffered(name)) {
    fail(io, `--answer ${id}: '${name}' is not offered here; offered extensions: ${listed}`);
  }
  const lower = value.toLowerCase();
  if (lower !== "yes" && lower !== "no") {
    fail(io, `--answer ${id}=${value}: '${value}' is not one of: no, yes`);
  }
  return lower;
}

/** Whether `id` is an organization extension answer (spec 0335 R3, R5). */
function isExtensionAnswer(id: string): boolean {
  return id === EXTENSIONS_ID || extensionConsentName(id) !== undefined;
}

// `cli` is part of the signature (spec 0256 requirement 13): a known id the setup does not ask is
// accepted and ignored, which falls out of `unused()` without any per-CLI filtering here.
// `offered` is given by an organization run only (spec 0335 R3): the two extension ids are then checked against the offer, and are unknown otherwise.
export function createAnswers(
  parsed: ParsedSetupArgv,
  _cli: Cli,
  io: Io,
  offered?: OfferedExtensions,
): Answers {
  const values = new Map<string, string>();
  for (const { id, value } of parsed.answers) {
    const extension = offered !== undefined && isExtensionAnswer(id);
    if (!extension && !isPromptId(id) && !RETIRED_PROMPT_IDS.has(id)) {
      fail(io, `--answer: unknown question id '${id}'`);
    }
    const checked = extension ? extensionValue(io, id, value, offered) : canonical(io, id, value);
    const previous = values.get(id);
    if (previous !== undefined && previous !== checked) {
      fail(io, `--answer ${id} given twice with different values: '${previous}' and '${checked}'`);
    }
    values.set(id, checked);
  }
  const taken = new Set<string>();
  return {
    take(id) {
      const value = values.get(id);
      if (value !== undefined) taken.add(id);
      return value;
    },
    unused() {
      return [...values.keys()].filter((id) => !taken.has(id));
    },
  };
}

/** The one warning printed on standard error after the run, or `undefined` when nothing is unused. */
export function unusedWarning(ids: readonly string[]): string | undefined {
  if (ids.length === 0) return undefined;
  return `Warning: --answer given for a question that was not asked: ${ids.join(", ")}`;
}
