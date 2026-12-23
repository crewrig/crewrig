// org-hook-entries.ts — the entries of the organization hooks in the hook file of each CLI (spec 0324 R9, R17): which
// file and which shape a CLI has, and the walk that finds the entries that run the organization-hook runner and gives
// the document without some of them; org-hook-merge.ts adds entries. Pure over parsed JSON: it reads and writes no file and prints nothing. An entry is
// recognized by the runner's name in its command and, on Antigravity CLI, by the reserved `crewrig-org-` prefix of its
// named hook; everything else in the document is an operator's or the framework's, and comes back as it was.
//
// A document is rebuilt with `Object.fromEntries` and never by assignment, so a key such as `__proto__` stays a key.

import { parseHookCopyPath, type HookCopy } from "../org-hooks/key.ts";
import type { Cli } from "../org-hooks/verdict.ts";
import { NAMED_HOOK_PREFIX, parseRunnerCommand, RUNNER_FILE } from "../org-hooks/wiring.ts";
import type { JsonObject } from "../hook-config.ts";
import { antigravityDescriptor } from "./cli-antigravity.ts";
import { claudeDescriptor } from "./cli-claude.ts";
import { geminiDescriptor } from "./cli-gemini.ts";

/**
 * How a hook file holds an entry: `grouped`, `hooks.<event>` is an array of groups of handlers (Claude Code, Gemini CLI);
 * `flat`, `hooks.<event>` is an array of handlers (Copilot CLI); `named`, each top-level key is a named hook that maps an
 * event to its array (Antigravity CLI).
 */
export type HookShape = "grouped" | "flat" | "named";

/** Where one CLI loads the organization hooks from, relative to HOME. */
export interface HookTarget {
  readonly cli: Cli;
  readonly file: string;
  readonly shape: HookShape;
  /**
   * The native events of spec 0324 R4, `pre-tool` first. Written out here rather than read from the verdict table: an
   * event that becomes a gap leaves that table, and a record written before must stay readable.
   */
  readonly events: readonly string[];
}

/** The Copilot CLI file is setup's own: that CLI loads every file of its hooks directory (R9). */
export const HOOK_TARGETS: Readonly<Record<Cli, HookTarget>> = {
  claude: {
    cli: "claude",
    file: claudeDescriptor.hooks.file,
    shape: "grouped",
    events: ["PreToolUse", "SessionEnd"],
  },
  gemini: {
    cli: "gemini",
    file: geminiDescriptor.hooks.file,
    shape: "grouped",
    events: ["BeforeTool", "SessionEnd"],
  },
  copilot: {
    cli: "copilot",
    file: ".copilot/hooks/crewrig-org-hooks.json",
    shape: "flat",
    events: ["preToolUse", "sessionEnd"],
  },
  antigravity: {
    cli: "antigravity",
    file: antigravityDescriptor.hooks.file,
    shape: "named",
    events: ["PreToolUse"],
  },
};

/** One entry of a hook file that is an organization hook's, or that runs the runner. */
export interface RunnerEntry {
  /** The native event it is on. */
  readonly event: string;
  /**
   * Whether setup may own it (R17): it runs the runner and, on Antigravity CLI, its named hook has the reserved prefix. An
   * operator's named hook that runs the runner is only ever named, even when it is a copy of ours.
   */
  readonly ours: boolean;
  /**
   * The hook it belongs to: from the copy its command names, or from its reserved name on Antigravity CLI. `undefined`
   * when its command is not one setup writes: such an entry is only ever named, or matched by its recorded digest.
   */
  readonly name: string | undefined;
  /** The key of the organization in the copy its command names; `undefined` when the command is not one setup writes. */
  readonly key: string | undefined;
  /**
   * What its digest covers (plan of issue #2116, step 13.2): the handler with its group's own keys, the handler alone on
   * Copilot CLI, or the array of the event on Antigravity CLI; never a neighbour, nor its position.
   */
  readonly value: unknown;
}

export const isRecord = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const runsRunner = (value: unknown): boolean => (JSON.stringify(value) ?? "").includes(RUNNER_FILE);

/** The hook whose copy the command of `handler` runs, when setup writes that command for `cli`. */
function copyOf(cli: Cli, handler: unknown): HookCopy | undefined {
  const command = isRecord(handler) ? handler["command"] : undefined;
  const parsed = typeof command === "string" ? parseRunnerCommand(command) : undefined;
  if (parsed === undefined || parsed.args[0]?.text !== cli) return undefined;
  const copy = parseHookCopyPath(parsed.args[2]?.text ?? "");
  return copy?.cli === cli ? copy : undefined;
}

type Drop = (entry: RunnerEntry) => boolean;

/** `object` with each entry's value replaced by those `each` gives: none drops the key. */
export const mapEntries = (
  object: JsonObject,
  each: (key: string, value: unknown) => readonly unknown[],
): JsonObject =>
  Object.fromEntries(
    Object.entries(object).flatMap(([k, v]) => each(k, v).map((kept) => [k, kept])),
  );

/** `list` without what `keep` empties: a list that was empty before stays, one that this call empties goes. */
const keepList = (list: readonly unknown[], kept: readonly unknown[]): readonly unknown[] =>
  kept.length === 0 && list.length > 0 ? [] : [kept];

/** The groups or handlers of one event without the entries `drop` picks. */
function withoutHandlers(
  target: HookTarget,
  event: string,
  list: unknown[],
  drop: Drop,
): unknown[] {
  const drops = (handler: unknown, value: unknown): boolean => {
    if (!runsRunner(handler)) return false;
    const copy = copyOf(target.cli, handler);
    return drop({ event, ours: true, name: copy?.name, key: copy?.key, value });
  };
  if (target.shape === "flat") return list.filter((handler) => !drops(handler, handler));
  return list.flatMap((group): readonly unknown[] => {
    const handlers = isRecord(group) ? group["hooks"] : undefined;
    if (!isRecord(group) || !Array.isArray(handlers)) return [group];
    const withHandlers = (hooks: unknown[]): JsonObject =>
      mapEntries(group, (key, value) => [key === "hooks" ? hooks : value]);
    const kept = handlers.filter((handler: unknown) => !drops(handler, withHandlers([handler])));
    if (kept.length === handlers.length) return [group];
    return kept.length === 0 ? [] : [withHandlers(kept)];
  });
}

/** The named hooks of Antigravity CLI without the events `drop` picks. */
function withoutNamed(target: HookTarget, doc: JsonObject, drop: Drop): JsonObject {
  return mapEntries(doc, (id, named) => {
    if (!isRecord(named)) return [named];
    const reserved = id.startsWith(NAMED_HOOK_PREFIX);
    const kept = mapEntries(named, (event, list) => {
      if (!Array.isArray(list) || (!reserved && !runsRunner(list))) return [list];
      // The copy that the first handler of the array runs; a reserved name is ours whatever the array holds.
      const first: unknown = list[0];
      const handlers = isRecord(first) ? first["hooks"] : undefined;
      const copy = Array.isArray(handlers) ? copyOf(target.cli, handlers[0]) : undefined;
      const name = reserved ? id.slice(NAMED_HOOK_PREFIX.length) : undefined;
      const key = reserved && copy?.name === name ? copy?.key : undefined;
      return drop({ event, ours: reserved, name, key, value: list }) ? [] : [list];
    });
    const emptied = Object.keys(kept).length === 0 && Object.keys(named).length > 0;
    return emptied ? [] : [kept];
  });
}

/**
 * `doc` without the entries that `drop` picks. A group, an event, a named hook and, in the grouped shape, `hooks` go only
 * when this empties them. `drop` sees every entry that runs the runner, or that a reserved name marks, and no other.
 */
export function withoutEntries(target: HookTarget, doc: JsonObject, drop: Drop): JsonObject {
  if (target.shape === "named") return withoutNamed(target, doc, drop);
  const hooks = doc["hooks"];
  if (!isRecord(hooks)) return doc;
  const kept = mapEntries(hooks, (event, list) =>
    Array.isArray(list) ? keepList(list, withoutHandlers(target, event, list, drop)) : [list],
  );
  const emptied = Object.keys(kept).length === 0 && Object.keys(hooks).length > 0;
  return mapEntries(doc, (key, value) => {
    if (key !== "hooks") return [value];
    return emptied && target.shape === "grouped" ? [] : [kept];
  });
}

/** Every entry of `doc` that runs the runner or that a reserved name marks, in document order. */
export function runnerEntries(target: HookTarget, doc: JsonObject): RunnerEntry[] {
  const found: RunnerEntry[] = [];
  withoutEntries(target, doc, (entry) => {
    found.push(entry);
    return false;
  });
  return found;
}
