// payload.ts — the standard input of a hook call and the neutral input of spec 0324 R6 built from a CLI's native payload.
//
// The native fields per CLI are those the matrix records: Claude Code and Gemini CLI send `tool_name`, `tool_input`,
// `session_id` and `cwd`; Copilot CLI sends `toolName`, `toolArgs` (JSON text), `sessionId` and `cwd` (documented, not
// measured here); Antigravity CLI sends `toolCall` with `name` and `args`, and `cwd` with `workspacePaths` as common
// fields. A field a CLI does not send is absent from the neutral input, never invented. The working directory falls back
// to the runner's own, which is the CLI's working directory when the CLI sends none.
//
// Nothing here is echoed: the causes it returns name a shape, never a value of the payload.

import { callOf, shellToolOf, type Cli, type NeutralEvent } from "./verdict.ts";

/**
 * The most standard input of a call that the runner hands to a script: a larger `pre-tool` call of a tool the tools filter
 * keeps is refused, and a larger `session-end` payload is one error (spec 0324 R12).
 */
export const INPUT_LIMIT = 4 * 1024 * 1024;

/**
 * The most standard input the runner reads for a `pre-tool` call, so that it can tell the call's tool. A larger payload has
 * an unknown tool and is refused whatever on-error says (spec 0324 R12).
 */
export const TOOL_LIMIT = 16 * 1024 * 1024;

/**
 * The most neutral input the runner hands to a script (spec 0324 R6). A shell call carries its command twice, in its
 * own arguments and in `command`, so the neutral input is at most twice the largest call, plus the wrapper.
 */
export const NEUTRAL_LIMIT = 2 * INPUT_LIMIT + 64 * 1024;

/**
 * The most levels of nesting the native arguments of a call may have (spec 0324 R12). The arguments value itself counts
 * as level 1 when it is an object or an array, and each object or array inside it is one level deeper; a scalar has none.
 * A deeper call is refused whatever on-error says, and is not handed to the script.
 */
export const NESTING_LIMIT = 200;

/** The standard input as read: its text and byte count, or the fact that it was too large or could not be read. */
export interface Input {
  readonly text: string;
  /** The bytes read. Exact unless `overflow` is set, when the text is not kept past the limit. */
  readonly bytes: number;
  readonly overflow: boolean;
  readonly unreadable: boolean;
}

export type Neutral =
  | {
      readonly ok: true;
      readonly shell: boolean;
      readonly cwd: string;
      /** The native arguments of the call, measured for nesting (NESTING_LIMIT) only once the call passes the size limit. */
      readonly nativeInput: unknown;
      readonly input: Readonly<Record<string, unknown>>;
    }
  | { readonly ok: false; readonly cause: string };

/** The standard input, read up to `limit` bytes. A terminal is never read. */
export async function readInput(limit: number): Promise<Input> {
  if (process.stdin.isTTY) return { text: "", bytes: 0, overflow: false, unreadable: false };
  const chunks: Buffer[] = [];
  let bytes = 0;
  let overflow = false;
  try {
    for await (const chunk of process.stdin) {
      const buffer = chunk as Buffer;
      bytes += buffer.length;
      if (bytes > limit) overflow = true;
      else chunks.push(buffer);
    }
  } catch {
    return { text: "", bytes: 0, overflow: false, unreadable: true };
  }
  return { text: Buffer.concat(chunks).toString("utf8"), bytes, overflow, unreadable: false };
}

/** The neutral input of spec 0324 R6, from the native payload of one CLI. */
export function toNeutral(cli: Cli, event: NeutralEvent, text: string): Neutral {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, cause: "the standard input is not JSON" };
  }
  const payload = record(parsed);
  if (payload === undefined) return { ok: false, cause: "the standard input is not a JSON object" };
  const paths: unknown = payload.workspacePaths;
  const firstPath = Array.isArray(paths) ? (paths as unknown[])[0] : undefined;
  const cwd = str(payload.cwd) ?? str(firstPath) ?? runnerDirectory();

  if (event === "session-end") {
    const sessionId =
      cli === "antigravity"
        ? undefined
        : str(cli === "copilot" ? payload.sessionId : payload.session_id);
    const input = sessionId === undefined ? { event, cli, cwd } : { event, cli, cwd, sessionId };
    return { ok: true, shell: false, cwd, nativeInput: undefined, input };
  }

  const native = nativeTool(cli, payload);
  const name = str(native.name);
  if (name === undefined) return { ok: false, cause: "the payload names no tool" };
  const tool = shellToolOf(cli, name);
  const call: ReturnType<typeof callOf> =
    tool === undefined ? { kind: "other" } : callOf(tool, record(native.input) ?? {});
  if (call.kind === "other") {
    return {
      ok: true,
      shell: false,
      cwd,
      nativeInput: native.input,
      input: { event, cli, cwd, tool: { kind: "other", name, input: native.input } },
    };
  }
  if (typeof call.command !== "string") {
    return { ok: false, cause: "the shell command is not a string" };
  }
  return {
    ok: true,
    shell: true,
    cwd,
    nativeInput: native.input,
    input: {
      event,
      cli,
      cwd,
      tool: { kind: "shell", name, input: native.input, command: call.command },
    },
  };
}

/** The native tool name and arguments of a payload, per CLI. Copilot's arguments arrive as JSON text. */
function nativeTool(cli: Cli, payload: Record<string, unknown>): { name: unknown; input: unknown } {
  if (cli === "antigravity") {
    const call = record(payload.toolCall);
    return { name: call?.name, input: call?.args };
  }
  if (cli === "copilot") {
    const raw = payload.toolArgs;
    return { name: payload.toolName, input: typeof raw === "string" ? parseJsonOr(raw) : raw };
  }
  return { name: payload.tool_name, input: payload.tool_input };
}

function parseJsonOr(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** The value as a plain object, or `undefined` for anything else (an array, a scalar, `null`). */
export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The levels of nesting of a value: the value itself is level 1 when it is an object or an array, and each object or array
 * inside it is one level deeper; a scalar has no level. The walk keeps its own stack, so any depth is measured without
 * recursion.
 */
export function nestingDepth(value: unknown): number {
  let deepest = 0;
  const pending: { value: unknown; level: number }[] = [{ value, level: 1 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value: current, level } = next;
    if (typeof current !== "object" || current === null) continue;
    deepest = Math.max(deepest, level);
    for (const child of Object.values(current)) pending.push({ value: child, level: level + 1 });
  }
  return deepest;
}

/** The runner's working directory, or "" when it no longer exists: the runner then answers on-error (spec 0324 R5). */
function runnerDirectory(): string {
  try {
    return process.cwd();
  } catch {
    return "";
  }
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}
