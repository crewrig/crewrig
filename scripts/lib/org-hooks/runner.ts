// runner.ts — the runner of an organization hook (spec 0324 R9, R12, R15): the one place that reads a CLI's native
// payload and builds the neutral input (R6), applies the `tools` filter, rechecks the digest of the installed copy,
// runs the script with its timeout, applies `on-error` and renders the verdict in the form of the CLI.
//
// Loaded by hooks/org-hook-runner.cjs once the Node.js floor check has passed. The shim calls run(args) with the command
// line `<cli> <event> <dir> <digest> <on-error>`. Order of trust: the command line and the payload are read first; the
// digest of the copy is checked before hook.json, the only file that names the script, is read; on-error comes from the
// command line alone, because the digest check covers hook.json.
//
// Diagnostics name the hook and the cause. They never carry the standard input, a tool argument or the command.
// A malformed command line is answered from its own words, never by a guess: see parseCommandLine.

import fs from "node:fs";
import path from "node:path";

import { pathDigest } from "../setup/tree-digest.ts";
import { isDirectory, isPlainTree } from "./copy.ts";
import {
  INPUT_LIMIT,
  NEUTRAL_LIMIT,
  NESTING_LIMIT,
  TOOL_LIMIT,
  nestingDepth,
  readInput,
  record,
  toNeutral,
  type Input,
} from "./payload.ts";
import { runScript } from "./run-script.ts";
import { VERDICTS, isCli, showReason, type Cli, type NeutralEvent } from "./verdict.ts";

const HOOK_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const SCRIPT = /^[^/\\]+\.(mjs|cjs)$/;
const NOT_A_VERDICT = "its output is not a verdict";

/** Where a failure is reported: the CLI whose form applies, the event, the hook's name and its on-error. */
interface Context {
  readonly cli: Cli | undefined;
  readonly event: NeutralEvent;
  readonly name: string;
  readonly deny: boolean;
}

interface Ready {
  readonly ok: true;
  readonly ctx: Context;
  readonly cli: Cli;
  readonly dir: string;
  readonly digest: string;
}

type Parsed = Ready | { readonly ok: false; readonly ctx: Context; readonly cause: string };

/**
 * What the script decided: an allow, a deny with its reason, an error under R12 with its cause (answered by on-error),
 * or a refusal the runner makes whatever on-error says (a call it cannot hand to the script, R12).
 */
type Outcome =
  | { readonly kind: "allow" }
  | { readonly kind: "deny"; readonly reason: string }
  | { readonly kind: "error"; readonly cause: string }
  | { readonly kind: "refuse"; readonly cause: string };

interface Manifest {
  readonly script: string;
  readonly tools: "any" | "shell";
  readonly timeout: number;
}

/** The name of a hook: the last segment of its directory when that is a valid hook name, `unknown` otherwise. */
function hookName(dir: string): string {
  const parts = dir.split(/[\\/]/).filter((part) => part !== "");
  const last = parts[parts.length - 1] ?? "";
  return HOOK_NAME.test(last) ? last : "unknown";
}

/**
 * Read the command line. Anything outside the four CLIs, the two events, an absolute directory, a SHA-256 digest and
 * the two on-error words is malformed. A malformed line runs nothing and reads no hook file; it is answered with the
 * CLI's allow, or its deny when the last argument is exactly `deny` (the default of spec 0324 R12 stays fail-open), and
 * an unknown CLI, which has no answer form, gets no standard output.
 */
export function parseCommandLine(args: readonly string[]): Parsed {
  const [cliArg = "", eventArg = "", dir = "", digest = "", onError = ""] = args;
  const event: NeutralEvent = eventArg === "session-end" ? "session-end" : "pre-tool";
  const cli = isCli(cliArg) ? cliArg : undefined;
  const ctx: Context = {
    cli,
    event,
    name: hookName(dir),
    deny: args.length === 5 && onError === "deny",
  };
  const bad = (cause: string): Parsed => ({ ok: false, ctx, cause });
  if (args.length !== 5) return bad("the command line has the wrong number of arguments");
  if (cli === undefined) return bad("the CLI is not one of the four CLIs");
  if (eventArg !== "pre-tool" && eventArg !== "session-end") return bad("the event is unknown");
  if (!path.isAbsolute(dir)) return bad("the copy is not at an absolute path");
  if (!DIGEST.test(digest)) return bad("the digest is not a SHA-256 hex digest");
  if (onError !== "allow" && onError !== "deny") return bad("on-error is neither allow nor deny");
  return { ok: true, ctx, cli, dir, digest };
}

/** Run one hook for one CLI call. Never throws: every failure is an error under R12, reported by `failed`. */
export async function run(args: readonly string[]): Promise<void> {
  const parsed = parseCommandLine(args);
  const input = await readInput(parsed.ctx.event === "session-end" ? INPUT_LIMIT : TOOL_LIMIT);
  if (!parsed.ok) {
    failed(parsed.ctx, `malformed command line: ${parsed.cause}`);
    return;
  }
  let outcome: Outcome;
  try {
    outcome = await execute(parsed, input);
  } catch {
    outcome = { kind: "error", cause: "the runner failed internally" };
  }
  report(parsed.ctx, outcome);
}

async function execute(line: Ready, input: Input): Promise<Outcome> {
  if (input.unreadable) return error("the standard input cannot be read");
  if (input.overflow) {
    // Above TOOL_LIMIT the tool is unknown: the call is refused whatever on-error says (spec 0324 R12).
    const limit = line.ctx.event === "session-end" ? INPUT_LIMIT : TOOL_LIMIT;
    return tooLarge(line, `the standard input exceeds ${limit} bytes`);
  }
  const neutral = toNeutral(line.cli, line.ctx.event, input.text);
  if (!neutral.ok) return error(neutral.cause);
  // A link can read a file outside the copy, and the digest covers only what the copy holds: a copy with a link, or with
  // anything but regular files and directories, is an error under R12 (spec 0324 R12, S8).
  if (!isPlainTree(line.dir)) {
    return error("the installed copy holds a link or a non-regular entry, which is not allowed");
  }

  // The digest of the copy is checked before hook.json is read: that file is trusted only once it matches.
  const digest = pathDigest(line.dir);
  if (digest === undefined || digest.type !== "dir" || digest.sha256 !== line.digest) {
    return error("the installed copy does not match its digest");
  }
  const read = readManifest(line.dir);
  if (!read.ok) return error(read.cause);
  const manifest = read.manifest;

  // The tools filter comes first (spec 0324 R12): a call of a tool it excludes is allowed without a run, whatever its size.
  if (line.ctx.event === "pre-tool" && manifest.tools === "shell" && !neutral.shell) {
    return { kind: "allow" };
  }
  // A kept call over INPUT_LIMIT is refused whatever on-error says, before its nesting is measured (spec 0324 R12).
  if (input.bytes > INPUT_LIMIT)
    return tooLarge(line, `the standard input exceeds ${INPUT_LIMIT} bytes`);
  // A call nested more than NESTING_LIMIT levels is refused whatever on-error says (spec 0324 R12).
  if (nestingDepth(neutral.nativeInput) > NESTING_LIMIT) {
    return tooLarge(line, "the call is nested too deeply to be handed to the script");
  }
  // The working directory of the CLI, or the runner's own when that one no longer exists (spec 0324 R5).
  const cwd = isDirectory(neutral.cwd) ? neutral.cwd : runnerCwd();
  if (cwd === undefined) return error("the working directory is not available");
  const shaped = cwd === neutral.cwd ? neutral.input : { ...neutral.input, cwd };
  // A call that cannot be written as JSON is refused too, whatever the reason (spec 0324 R12).
  const text = encode(shaped);
  if (text === undefined) {
    return tooLarge(line, "the call cannot be written as JSON to be handed to the script");
  }
  if (Buffer.byteLength(text) > NEUTRAL_LIMIT) {
    return tooLarge(line, "the call is too large to be handed to the script");
  }
  const ran = await runScript(path.join(line.dir, manifest.script), cwd, text, manifest.timeout);
  if (!ran.ok) return error(ran.cause);
  // A session-end script changes nothing whatever it writes (spec 0324 R5); its output is not read.
  if (line.ctx.event === "session-end") return { kind: "allow" };
  return parseVerdict(ran.stdout);
}

function error(cause: string): Outcome {
  return { kind: "error", cause };
}

/** A call the runner cannot hand over is refused on `pre-tool`, and is one error on `session-end` (spec 0324 R12). */
function tooLarge(line: Ready, cause: string): Outcome {
  return line.ctx.event === "pre-tool" ? { kind: "refuse", cause } : error(cause);
}

/** The JSON text of the neutral input, or `undefined` when it is nested too deeply to be written again. */
function encode(value: unknown): string | undefined {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** The runner's own working directory, when it still exists. */
function runnerCwd(): string | undefined {
  try {
    const dir = process.cwd();
    return isDirectory(dir) ? dir : undefined;
  } catch {
    return undefined;
  }
}

function report(ctx: Context, outcome: Outcome): void {
  if (outcome.kind === "error") {
    failed(ctx, outcome.cause);
    return;
  }
  if (outcome.kind === "refuse") {
    refuse(ctx, outcome.cause);
    return;
  }
  if (ctx.event === "session-end" || ctx.cli === undefined) return;
  const entry = VERDICTS[ctx.cli];
  write(outcome.kind === "deny" ? entry.deny(outcome.reason) : entry.allow);
}

/**
 * One error under R12: one diagnostic line, then the answer of on-error. A `session-end` error is one line and nothing
 * else; a CLI without an answer form gets the line alone.
 */
function failed(ctx: Context, cause: string): void {
  const message = `crewrig: org hook ${ctx.name}: ${cause}`;
  if (ctx.cli === undefined) {
    say(message);
    return;
  }
  if (ctx.event === "session-end") {
    say(`${message}; the session is unchanged`);
    return;
  }
  if (ctx.deny) {
    say(`${message}; the call is refused (on-error deny)`);
    write(VERDICTS[ctx.cli].deny(message));
    return;
  }
  say(`${message}; the call proceeds (on-error allow)`);
  write(VERDICTS[ctx.cli].allow);
}

/** A refusal whatever on-error says (spec 0324 R12): one diagnostic line, then the CLI's deny that names the cause. */
function refuse(ctx: Context, cause: string): void {
  const message = `crewrig: org hook ${ctx.name}: ${cause}`;
  say(`${message}; the call is refused`);
  if (ctx.cli !== undefined) write(VERDICTS[ctx.cli].deny(message));
}

function write(text: string): void {
  process.stdout.write(text);
}

function say(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** The standard output of a script: empty allows; `{"decision": "allow"}` allows; `{"decision": "deny", "reason"}` denies. */
function parseVerdict(stdout: string): Outcome {
  const text = stdout.trim();
  if (text === "") return { kind: "allow" };
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return error(NOT_A_VERDICT);
  }
  const obj = record(value);
  if (obj === undefined) return error(NOT_A_VERDICT);
  const keys = Object.keys(obj).sort().join(",");
  if (keys === "decision" && obj.decision === "allow") return { kind: "allow" };
  if (keys === "decision,reason" && obj.decision === "deny" && typeof obj.reason === "string") {
    return { kind: "deny", reason: showReason(obj.reason) };
  }
  return error(NOT_A_VERDICT);
}

/**
 * The manifest of the copy, read only after its digest matched. `script`, `tools` and `timeout` are the keys the
 * runner uses; `on-error` is not read here. Build (spec 0324 R7) refuses every other shape; this is the same rule.
 */
function readManifest(
  dir: string,
): { ok: true; manifest: Manifest } | { ok: false; cause: string } {
  let value: unknown;
  try {
    value = JSON.parse(fs.readFileSync(path.join(dir, "hook.json"), "utf8")) as unknown;
  } catch {
    return { ok: false, cause: "its hook.json cannot be read" };
  }
  const obj = record(value);
  const script: unknown = obj?.script;
  const tools: unknown = obj?.tools ?? "any";
  const timeout: unknown = obj?.timeout ?? 10;
  const invalid = { ok: false as const, cause: "its hook.json is not a valid manifest" };
  if (obj === undefined || typeof script !== "string" || !SCRIPT.test(script)) return invalid;
  if (tools !== "any" && tools !== "shell") return invalid;
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > 60) {
    return invalid;
  }
  return { ok: true, manifest: { script, tools, timeout } };
}
