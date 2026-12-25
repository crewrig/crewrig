// skill-evals-model-stub.ts — a stub `claude` that speaks stream-json for the executor and the judge
// (#2614). The judge is told apart from the executor by `--disable-slash-commands`, which only the
// judge passes. Every stream line is a real top-level event; the stub never prints an answer as
// plain text. A call is recorded in `<bin>.calls.jsonl` (see `readCalls`). No model call.
//
// Usage: const bin = writeModelStub(dir, { judgeModels: ["claude-sonnet-5-5"] }); the runner gets
// `SKILL_EVALS_CLAUDE_BIN=bin`.

import fs from "node:fs";
import path from "node:path";

import { writeStubClaude } from "./skill-evals-fixtures.ts";
import type { AuthStub } from "./skill-evals-fixtures.ts";

export interface ModelStubOptions {
  /** Model ids of the assistant events of every executor run, one event each; "" = no model field. */
  readonly executorModels?: readonly string[];
  /** Total cost of an executor run; null = the result event carries none. */
  readonly executorCost?: number | null;
  /** Model ids of the assistant events of every judge call; "" = no model field. */
  readonly judgeModels?: readonly string[];
  /** Total cost of a judge attempt; null = the result event carries none. */
  readonly judgeCost?: number | null;
  /** The judge's result text; default: one PASS line per expectation quoting the fox phrase. */
  readonly judgeText?: string;
  /** Judge attempts (0-based) that answer with an `is_error` result instead of a text. */
  readonly judgeErrorAttempts?: readonly number[];
  /** Add the stub's credential variables to the judge's result text (a leak attempt). */
  readonly echoEnvInJudge?: boolean;
  /** Add the stub's credential variables to the executor's result text (a leak attempt). */
  readonly echoEnvInExecutor?: boolean;
  /** The executor's result subtype (default success); limits are subtypes such as error_max_budget_usd. */
  readonly executorSubtype?: string;
  /** Omit the executor's assistant events (a run stopped before its first message). */
  readonly executorSilent?: boolean;
  readonly auth?: AuthStub;
}

/** The JSON of one stream-json assistant event. */
export const assistantEvent = (model: string | undefined, text: string, id = "m1") => ({
  type: "assistant",
  message: {
    id,
    ...(model === undefined || model === "" ? {} : { model }),
    content: [{ type: "text", text }],
  },
});

/** The JSON of one stream-json result event. */
export const resultEvent = (result: string, extra: Record<string, unknown> = {}) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  total_cost_usd: 0.1,
  usage: { input_tokens: 10, output_tokens: 5 },
  num_turns: 1,
  result,
  ...extra,
});

const EXECUTOR_TEXT = "the quick brown fox";

/** The stub's source: the judge branch answers stream-json, the executor branch writes answer.md. */
function body(opts: ModelStubOptions): string {
  return `
const __judge = __argv.includes("--disable-slash-commands");
let __input = "";
process.stdin.on("data", (d) => (__input += d));
process.stdin.on("end", () => {
  const __o = ${JSON.stringify(opts)};
  const __emit = (ev) => process.stdout.write(JSON.stringify(ev) + "\\n");
  const __cred = process.env.CLAUDE_CODE_OAUTH_TOKEN || process.env.ANTHROPIC_API_KEY || "";
  __log({ kind: __judge ? "judge" : "executor", argv: __argv, env: process.env, cwd: process.cwd(), input: __input });
  if (__judge) {
    const __cf = __filename + ".judgecount";
    const __n = __fs.existsSync(__cf) ? Number(__fs.readFileSync(__cf, "utf8")) : 0;
    __fs.writeFileSync(__cf, String(__n + 1));
    const __models = __o.judgeModels ?? ["claude-sonnet-5-5"];
    __models.forEach((m, i) => __emit({ type: "assistant", message: { id: "j" + __n + "-" + i, ...(m === "" ? {} : { model: m }), content: [{ type: "text", text: "1 VERDICT=FAIL EVIDENCE=\\"assistant prose is never a verdict\\"" }] } }));
    if ((__o.judgeErrorAttempts || []).includes(__n)) {
      __emit({ type: "result", subtype: "error_during_execution", is_error: true, result: "try again", total_cost_usd: __o.judgeCost === null ? undefined : __o.judgeCost });
      return;
    }
    const __block = /EXPECTATIONS:\\n([\\s\\S]*?)\\n\\nTRANSCRIPT:/.exec(__input);
    const __count = __block ? __block[1].split("\\n").filter((l) => /^\\d+\\. /.test(l)).length : 1;
    let __text = __o.judgeText !== undefined ? __o.judgeText : Array.from({ length: __count }, (_, i) => (i + 1) + ' VERDICT=PASS EVIDENCE="${EXECUTOR_TEXT}"').join("\\n");
    if (__o.echoEnvInJudge) __text += "\\nleak " + __cred;
    __emit({ type: "result", subtype: "success", is_error: false, result: __text, num_turns: 1, ...(__o.judgeCost === null ? {} : { total_cost_usd: __o.judgeCost === undefined ? 0.03 : __o.judgeCost }) });
  } else {
    __fs.writeFileSync("answer.md", "x");
    if (!__o.executorSilent) (__o.executorModels ?? ["claude-sonnet-5-5"]).forEach((m, i) => __emit({ type: "assistant", message: { id: "e" + i, ...(m === "" ? {} : { model: m }), content: [{ type: "text", text: "${EXECUTOR_TEXT}" }] } }));
    const __sub = __o.executorSubtype ?? "success";
    const __err = __sub !== "success";
    const __text = __o.echoEnvInExecutor ? "leak " + __cred : "done";
    __emit({ type: "result", subtype: __sub, is_error: __err, total_cost_usd: __o.executorCost === null ? undefined : (__o.executorCost ?? 0.1), usage: { input_tokens: 1, output_tokens: 1 }, num_turns: 1, result: __text });
  }
});`;
}

/** A stub `claude` answering the executor and the judge in stream-json (the login probe as `auth`). */
export function writeModelStub(dir: string, opts: ModelStubOptions = {}): string {
  return writeStubClaude(dir, body(opts), "claude-model-stub.js", opts.auth ?? { loggedIn: true });
}

/** A stub's recorded argv of the judge or of the executor, the last one first if asked. */
export function argvOf(bin: string, kind: "judge" | "executor"): string[][] {
  const file = `${bin}.calls.jsonl`;
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as { kind: string; argv: string[] })
    .filter((c) => c.kind === kind)
    .map((c) => c.argv);
}

/** The value of an option of an argv (`--model` and the like), or undefined. */
export const optionOf = (argv: readonly string[], flag: string): string | undefined =>
  argv[argv.indexOf(flag) + 1];

/** Every file under a directory, relative, for the secret sweeps. */
export function filesUnder(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else out.push(abs);
    }
  };
  walk(dir);
  return out;
}
