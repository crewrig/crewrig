// model.ts — the model that answered a `claude` run (spec 0290 R31 as amended, #2614).
//
// The runner asks for the MODEL_ALIAS (`sonnet`). The id that answers is the `message.model` of the
// assistant events of the stream-json output, read back from the run. A Sonnet family check applies
// only when the alias was requested: an id must match `claude-sonnet-<digit>` (a provider prefix such
// as `us.anthropic.` is allowed), anything else is refused. A synthetic message (`<synthetic>`), a
// missing or non-string id is no answer. Ids are recorded sorted and distinct, joined with `, `.
//
// Usage: eventModel(event), joinModels(ids), answerRefusal(requested, ids), executorRefusal(...).
// Exit codes: not applicable (library). Finding-line format: not applicable.

import { MODEL_ALIAS } from "./settings.ts";

/** The id of a message the CLI makes without a model call: it answers nothing. */
const SYNTHETIC = "<synthetic>";
const SONNET = /claude-sonnet-\d/;

/** The id that a mock run names for the alias: a placeholder Sonnet id (version 0), so the family check passes. */
export const MOCK_MODEL_ID = "claude-sonnet-0-mock";

/** The model id of one parsed stream event: an assistant event's `message.model`, or undefined. */
export function eventModel(ev: unknown): string | undefined {
  if (typeof ev !== "object" || ev === null) return undefined;
  const e = ev as { type?: unknown; message?: { model?: unknown } | null };
  if (e.type !== "assistant") return undefined;
  const m = e.message?.model;
  return typeof m === "string" && m !== "" && m !== SYNTHETIC ? m : undefined;
}

/** The distinct ids, sorted. */
export const distinctModels = (ids: Iterable<string>): string[] => [...new Set(ids)].sort();

/** The distinct ids, sorted and joined with `, ` (the empty string when there is none). */
export const joinModels = (ids: Iterable<string>): string => distinctModels(ids).join(", ");

/** The id a mock run names for `requested`: the alias resolves to a Sonnet id, an explicit model to itself. */
export const mockAnswerModel = (requested: string): string =>
  requested === MODEL_ALIAS ? MOCK_MODEL_ID : requested;

/** A Sonnet family id: `claude-sonnet-<digit>` anywhere in it. */
export const sonnetFamily = (id: string): boolean => SONNET.test(id);

/**
 * The refusal when the alias was requested and an id that answered is outside the Sonnet family;
 * undefined otherwise. An explicit model is not checked: the caller asked for that model.
 */
export function familyRefusal(requested: string, ids: readonly string[]): string | undefined {
  if (requested !== MODEL_ALIAS) return undefined;
  const outside = distinctModels(ids).filter((id) => !sonnetFamily(id));
  return outside.length === 0
    ? undefined
    : `the model that answered (${outside.join(", ")}) is outside the Sonnet family that the requested alias ${requested} stands for`;
}

/** The refusal of a judge answer or of a completed run's answer: an id is required, then the family check. */
export function answerRefusal(requested: string, ids: readonly string[]): string | undefined {
  if (ids.length === 0) return "no model id answered (the assistant events name no model)";
  return familyRefusal(requested, ids);
}

/**
 * The refusal of one executor run: a run that completed must name a model; a run stopped by a limit
 * before its first assistant message is not refused by itself (the skill is, when no id is seen at all).
 */
export function executorRefusal(
  requested: string,
  ids: readonly string[],
  completed: boolean,
): string | undefined {
  if (ids.length === 0 && !completed) return undefined;
  return answerRefusal(requested, ids);
}
