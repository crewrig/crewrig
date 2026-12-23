// org-hook-merge.ts — the document of a hook file with the current entries of the organization hooks (spec 0324 R9, R17),
// and the order of its events. Pure over parsed JSON, like org-hook-entries.ts, which finds and takes out entries: it
// reads and writes no file and prints nothing. No entry of an operator or of the framework is changed; an event of the
// file can move within `hooks`, so that a run that follows with the same answers changes no byte.

import type { JsonObject } from "../hook-config.ts";
import { isRecord, mapEntries, runnerEntries, withoutEntries } from "./org-hook-entries.ts";
import type { HookTarget } from "./org-hook-entries.ts";

/** A hook to write into a hook file: which one, and the entry that `wiringOf` gives for it. */
export interface WiredHook {
  readonly name: string;
  readonly key: string;
  readonly entry: JsonObject;
}

/** Why an entry cannot be added to `doc` without replacing something of someone else's; `undefined` when it can. */
export function shapeProblem(target: HookTarget, doc: JsonObject): string | undefined {
  const hooks = doc["hooks"];
  if (target.shape === "named" || hooks === undefined || hooks === null) return undefined;
  if (!isRecord(hooks)) return '"hooks" is not an object';
  const wrong = target.events.find((event) => !Array.isArray(hooks[event] ?? []));
  return wrong === undefined ? undefined : `"hooks.${wrong}" is not an array`;
}

/** Whether `list` holds groups of handlers and nothing but handlers that `framework` takes. */
function onlyFramework(list: unknown, framework: (handler: unknown) => boolean): boolean {
  if (!Array.isArray(list) || list.length === 0) return false;
  return list.every((group: unknown) => {
    const handlers = isRecord(group) ? group["hooks"] : undefined;
    return Array.isArray(handlers) && handlers.length > 0 && handlers.every(framework);
  });
}

/** `doc` with the events of `hooks` sorted by `rank`; events of the same rank keep their order, and no list changes. */
function sortedEvents(doc: JsonObject, rank: (event: string, list: unknown) => number): JsonObject {
  const hooks = doc["hooks"];
  if (!isRecord(hooks)) return doc;
  const ranked = Object.entries(hooks).map((entry) => ({ entry, rank: rank(...entry) }));
  const sorted = Object.fromEntries(ranked.sort((a, b) => a.rank - b.rank).map((e) => e.entry));
  return mapEntries(doc, (key, value) => [key === "hooks" ? sorted : value]);
}

/** Where `event` goes when it holds an organization entry: after every other, in the order of `target.events`. */
function lastRank(target: HookTarget, doc: JsonObject): (event: string) => number | undefined {
  const held = new Set(runnerEntries(target, doc).map((entry) => entry.event));
  return (event) => {
    const at = target.events.indexOf(event);
    return at >= 0 && held.has(event) ? 4 + at : undefined;
  };
}

/**
 * `doc`, from which an organization entry was removed, with its events in the order the next run leaves them, so that this
 * run is not followed by one that changes bytes. Session recording takes its own handlers out and appends them again: an
 * event it empties comes back after the others, in the order of its manifests, whose first event is that of `pre-tool`
 * and whose last that of `session-end`. So an event left with handlers that `framework` takes, and no other, goes there.
 * When there is none, the order stays. An event that holds an operator's entry and none of ours keeps its place.
 */
export function restoredOrder(
  target: HookTarget,
  doc: JsonObject,
  framework: (handler: unknown) => boolean,
): JsonObject {
  const hooks = doc["hooks"];
  if (target.shape !== "grouped" || !isRecord(hooks)) return doc;
  if (!Object.values(hooks).some((list) => onlyFramework(list, framework))) return doc;
  const last = lastRank(target, doc);
  return sortedEvents(doc, (event, list) => {
    if (!onlyFramework(list, framework)) return last(event) ?? 0;
    const at = target.events.indexOf(event);
    return at < 0 ? 2 : 1 + 2 * at;
  });
}

/** Each entry of `added` appended to its event of `hooks`. */
function appended(hooks: JsonObject, added: readonly WiredHook[]): JsonObject {
  const events = new Map(Object.entries(hooks));
  for (const { entry } of added) {
    for (const [event, list] of Object.entries(entry["hooks"] as JsonObject)) {
      const held = events.get(event);
      const before: readonly unknown[] = Array.isArray(held) ? held : [];
      events.set(event, before.concat(list));
    }
  }
  return Object.fromEntries(events);
}

/**
 * `doc` with exactly one entry for each hook of `wired`: every entry the hook has, on any event, is taken out, and the
 * current one is appended after the operator's and the framework's (R17). The events that hold one go last: when session
 * recording rewrites the file, such an event keeps its place while those it empties come back at the end, so in any other
 * order a second run would change bytes. On Antigravity CLI the reserved name says which hook a named hook is, so its
 * arrays are replaced whatever they hold; another key an operator set there stays.
 */
export function withEntries(
  target: HookTarget,
  doc: JsonObject,
  wired: readonly WiredHook[],
): JsonObject {
  const named = target.shape === "named";
  const cleared = withoutEntries(
    target,
    doc,
    (held) =>
      held.ours &&
      wired.some((hook) => hook.name === held.name && (named || hook.key === held.key)),
  );
  if (named) {
    const hooks = new Map(Object.entries(cleared));
    for (const { entry } of wired) {
      for (const [id, events] of Object.entries(entry)) {
        const held = hooks.get(id);
        hooks.delete(id);
        hooks.set(id, { ...(isRecord(held) ? held : {}), ...(events as JsonObject) });
      }
    }
    return Object.fromEntries(hooks);
  }
  const hooks = appended(isRecord(cleared["hooks"]) ? cleared["hooks"] : {}, wired);
  const next = { ...doc, hooks };
  const last = lastRank(target, next);
  return sortedEvents(next, (event) => last(event) ?? 0);
}
