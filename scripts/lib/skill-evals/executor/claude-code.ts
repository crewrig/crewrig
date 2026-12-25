// executor/claude-code.ts — the headless Claude Code executor (spec 0290 R9, R26, R27, R30, R33).
//
// One run = one `claude -p --output-format stream-json` child in its own process group, with the
// contributor's real HOME, isolated by ISOLATION_FLAGS (`--setting-sources project`,
// `--strict-mcp-config`, `--no-session-persistence`; never `--bare`). The skill, when any, is
// already installed at project scope in `<workspace>/.claude/skills/<name>/` by the caller. The
// workspace is the working directory, stdin is ignored and the environment is the allowlist of
// claude-child.ts (R42) plus at most ONE credential variable (none in session mode). The credential is never put on argv, in a file or in the
// transcript (it is scrubbed). Limits: the turn limit is counted from the stream (assistant
// events) and the child is killed on the first turn past it; the wall clock kills the process
// group (SIGTERM, then SIGKILL); the per-run budget is `--max-budget-usd`. A limit hit returns
// `limit` and is not a failure. Unix only (process groups).
//
// Binary: `claude`, or the path in SKILL_EVALS_CLAUDE_BIN (a test seam, not a documented knob).
// Usage: new ClaudeCodeExecutor().run(request). Exit codes: not applicable (library).
// Finding-line format: not applicable.

import { spawn } from "node:child_process";

import { childEnv, ISOLATION_FLAGS } from "../claude-child.ts";
import { distinctModels, eventModel } from "../model.ts";
import { EXECUTOR_TOOLS } from "../settings.ts";
import type { ExecOutcome, ExecRequest, Executor, LimitName, TokenUsage } from "./types.ts";

const GRACE_MS = 5000;

function scrub(text: string, secret: string | undefined): string {
  return secret === undefined || secret === "" ? text : text.replaceAll(secret, "[redacted]");
}

export function buildArgs(req: ExecRequest): string[] {
  const tools = req.tools ?? EXECUTOR_TOOLS;
  return [
    "-p",
    req.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    req.model,
    ...(req.effort === undefined ? [] : ["--effort", req.effort]),
    "--tools",
    tools.join(","),
    "--permission-mode",
    "dontAsk",
    "--allowedTools",
    tools.join(" "),
    "--max-turns",
    String(req.limits.turns),
    "--max-budget-usd",
    String(req.limits.usd),
    ...ISOLATION_FLAGS,
  ];
}

export function buildEnv(req: ExecRequest): NodeJS.ProcessEnv {
  return childEnv(req.baseEnv, req.credential);
}

interface StreamEvent {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  total_cost_usd?: number;
  usage?: TokenUsage;
  num_turns?: number;
  message?: { id?: string; content?: unknown };
  result?: unknown;
}

function renderEvent(ev: StreamEvent): string {
  if (ev.type === "assistant" || ev.type === "user") {
    const content = ev.message?.content;
    const parts = Array.isArray(content) ? (content as Record<string, unknown>[]) : [];
    const lines: string[] = [];
    for (const p of parts) {
      if (p["type"] === "text")
        lines.push(`${ev.type === "assistant" ? "Assistant" : "User"}: ${String(p["text"])}`);
      else if (p["type"] === "tool_use")
        lines.push(`Tool call ${String(p["name"])}: ${JSON.stringify(p["input"])}`);
      else if (p["type"] === "tool_result")
        lines.push(
          `Tool result: ${typeof p["content"] === "string" ? p["content"] : JSON.stringify(p["content"])}`,
        );
    }
    if (typeof content === "string")
      lines.push(`${ev.type === "assistant" ? "Assistant" : "User"}: ${content}`);
    return lines.join("\n");
  }
  if (ev.type === "result")
    return `Result (${String(ev.subtype)}): ${typeof ev.result === "string" ? ev.result : ""}`;
  return "";
}

export class ClaudeCodeExecutor implements Executor {
  run(req: ExecRequest): Promise<ExecOutcome> {
    const started = Date.now();
    const binary = req.baseEnv["SKILL_EVALS_CLAUDE_BIN"] || "claude";
    const secret = req.credential?.value;
    return new Promise((resolve) => {
      if (process.platform === "win32") {
        resolve({
          transcript: "",
          costUsd: null,
          usage: null,
          turns: 0,
          seconds: 0,
          skillsLoaded: [],
          models: [],
          failure: "the executor needs process groups and is not supported on Windows",
        });
        return;
      }
      let buffer = "";
      let transcript = `# Transcript (${req.label})\n\nPrompt: ${req.prompt}\n\n`;
      let turns = 0;
      const skillsLoaded: string[] = [];
      const seenMessages = new Set<string>();
      const models = new Set<string>();
      let result: StreamEvent | undefined;
      let limit: LimitName | undefined;
      let killedBy: "limit" | "abort" | undefined;
      let spawnError: string | undefined;
      let settled = false;

      const child = spawn(binary, buildArgs(req), {
        cwd: req.workspaceDir,
        env: buildEnv(req),
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      const killGroup = (sig: NodeJS.Signals) => {
        try {
          if (child.pid !== undefined) process.kill(-child.pid, sig);
        } catch {
          // already gone
        }
      };
      const stop = (why: "limit" | "abort") => {
        if (killedBy !== undefined) return;
        killedBy = why;
        killGroup("SIGTERM");
        setTimeout(() => killGroup("SIGKILL"), GRACE_MS).unref();
      };
      const timer = setTimeout(() => {
        limit = "wall-clock";
        stop("limit");
      }, req.limits.seconds * 1000);
      const onAbort = () => stop("abort");
      if (req.signal.aborted) onAbort();
      else req.signal.addEventListener("abort", onAbort, { once: true });

      const finish = (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        req.signal.removeEventListener("abort", onAbort);
        killGroup("SIGKILL"); // leave no orphan of the run's process group
        if (buffer.trim() !== "") handleLine(buffer);
        const seconds = (Date.now() - started) / 1000;
        const text = scrub(transcript, secret);
        const resultLimit: LimitName | undefined = result?.subtype?.includes("max_turns")
          ? "turns"
          : result?.subtype?.includes("max_budget")
            ? "budget"
            : undefined;
        const lim = limit ?? resultLimit;
        const cost = typeof result?.total_cost_usd === "number" ? result.total_cost_usd : null;
        const base = {
          transcript: text,
          costUsd: cost,
          usage: result?.usage ?? null,
          turns,
          seconds,
          skillsLoaded,
          models: distinctModels(models),
        };
        if (killedBy === "abort") return resolve({ ...base, aborted: true });
        if (spawnError !== undefined) return resolve({ ...base, failure: spawnError });
        if (lim !== undefined) return resolve({ ...base, limit: lim });
        if (result === undefined)
          return resolve({
            ...base,
            failure: `the executor ended without a result record (exit code ${code})`,
          });
        if (result.is_error === true)
          return resolve({
            ...base,
            failure: `the executor reported an error (${String(result.subtype)})`,
          });
        resolve(base);
      };

      const handleLine = (line: string) => {
        let ev: StreamEvent;
        try {
          ev = JSON.parse(line) as StreamEvent;
        } catch {
          return;
        }
        if (ev.type === "result") result = ev;
        const id = eventModel(ev);
        if (id !== undefined) models.add(id);
        if (ev.type === "assistant" && Array.isArray(ev.message?.content))
          for (const p of ev.message.content as Record<string, unknown>[]) {
            const input = p["input"] as { skill?: unknown } | null | undefined;
            if (
              p["type"] === "tool_use" &&
              p["name"] === "Skill" &&
              typeof input?.skill === "string"
            )
              skillsLoaded.push(input.skill);
          }
        const rendered = renderEvent(ev);
        if (rendered !== "") transcript += `${rendered}\n\n`;
        // A turn is one assistant MESSAGE: a message split over several stream events shares its
        // message.id and counts once. An event with no id counts on its own.
        const mid = ev.message?.id;
        if (ev.type === "assistant" && (mid === undefined || !seenMessages.has(mid))) {
          if (mid !== undefined) seenMessages.add(mid);
          turns++;
          if (turns > req.limits.turns && limit === undefined) {
            limit = "turns";
            stop("limit");
          }
        }
      };

      child.stdout.on("data", (d: Buffer) => {
        buffer += d.toString("utf8");
        let nl: number;
        while ((nl = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, nl);
          buffer = buffer.slice(nl + 1);
          if (line.trim() !== "") handleLine(line);
        }
      });
      child.stderr.on("data", () => undefined);
      child.on("error", (e: NodeJS.ErrnoException) => {
        spawnError =
          e.code === "ENOENT"
            ? `cannot start \`${binary}\`: not found on PATH (install Claude Code: https://docs.claude.com/en/docs/claude-code)`
            : `cannot start \`${binary}\`: ${e.message}`;
        finish(null);
      });
      child.on("close", (code) => finish(code));
    });
  }
}
