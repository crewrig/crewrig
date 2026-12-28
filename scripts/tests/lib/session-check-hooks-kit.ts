// session-check-hooks-kit.ts — the helpers of the session-check writer suites (session-check-hooks*.test.ts): the
// scratch HOME, the entry the plan's template recognises, and the registered hook of each CLI. Shared by the writer
// groups and the coexistence group; the bodies are unchanged from session-check-hooks.test.ts.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  type Cli,
  CLIS,
  REPO,
  WRITER_TS,
  assertNoCliInvoked,
  hookCommand,
  makeSandbox,
  run,
  shq,
  writeFileDeep,
  type Sandbox,
} from "./session-check-harness.ts";
import {
  ANTIGRAVITY_SESSION_CHECK,
  SESSION_CHECK_CHANNELS,
} from "../../lib/mempalace-registration.ts";

export type Obj = Record<string, unknown>;

export const HOOK_NAME = "crewrig-mempalace-session-check";
export const CHECK_MARK = "/session-check/mempalace-session-check.ts";

/** Whether `register <cli>` must write an entry on a supported platform. */
export function registrable(cli: Cli): boolean {
  if (cli === "antigravity") return ANTIGRAVITY_SESSION_CHECK.registered;
  const ch = SESSION_CHECK_CHANNELS[cli];
  return ch.user !== null || ch.model !== null;
}

export function hookFile(sb: Sandbox, cli: Cli): string {
  switch (cli) {
    case "claude":
      return path.join(sb.home, ".claude", "settings.json");
    case "gemini":
      return path.join(sb.home, ".gemini", "settings.json");
    case "copilot":
      return path.join(sb.home, ".copilot", "hooks", `${HOOK_NAME}.json`);
    case "antigravity":
      return path.join(sb.home, ".gemini", "config", "hooks.json");
  }
}

export function installedCheck(sb: Sandbox): string {
  return path.join(sb.home, ".crewrig", "hooks", "session-check", "mempalace-session-check.ts");
}

/** The exact command the writer must register (plan v4 *Contracts*). */
export function expectedCommand(sb: Sandbox, cli: Cli): string {
  return hookCommand(installedCheck(sb), cli, process.execPath);
}

export const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const mentionsCheck = (h: unknown): boolean =>
  isObj(h) && typeof h.command === "string" && h.command.includes(CHECK_MARK);

/** Every handler of a hook document, flattened over grouped and flat shapes. */
export function handlers(cli: Cli, doc: Obj): Obj[] {
  const out: Obj[] = [];
  const events: Obj[] =
    cli === "antigravity" ? Object.values(doc).filter(isObj) : isObj(doc.hooks) ? [doc.hooks] : [];
  for (const ev of events) {
    for (const list of Object.values(ev)) {
      if (!Array.isArray(list)) continue;
      for (const el of list) {
        if (isObj(el) && Array.isArray(el.hooks)) out.push(...el.hooks.filter(isObj));
        else if (isObj(el)) out.push(el);
      }
    }
  }
  return out;
}

export const checkHandlers = (cli: Cli, doc: Obj): Obj[] =>
  handlers(cli, doc).filter(mentionsCheck);

/** The document with the check's handlers removed and emptied containers pruned. */
export function withoutCheck(cli: Cli, doc: Obj): Obj {
  if (cli === "antigravity") {
    const { [HOOK_NAME]: _ours, ...rest } = doc;
    return rest;
  }
  if (!isObj(doc.hooks)) return doc;
  const hooks: Obj = {};
  for (const [ev, list] of Object.entries(doc.hooks)) {
    if (!Array.isArray(list)) {
      hooks[ev] = list;
      continue;
    }
    const kept: unknown[] = [];
    for (const el of list) {
      if (isObj(el) && Array.isArray(el.hooks)) {
        const hs = el.hooks.filter((h) => !mentionsCheck(h));
        if (hs.length > 0 || el.hooks.length === 0) kept.push({ ...el, hooks: hs });
      } else if (!mentionsCheck(el)) kept.push(el);
    }
    if (kept.length > 0 || list.length === 0) hooks[ev] = kept;
  }
  // A `hooks` map the removal emptied goes too: the writer may have created it.
  if (Object.keys(hooks).length === 0 && Object.keys(doc.hooks).length > 0) {
    const { hooks: _emptied, ...rest } = doc;
    return rest;
  }
  return { ...doc, hooks };
}

export function readJson(file: string): Obj {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Obj;
}

export function backups(file: string): string[] {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) return [];
  const re = new RegExp(
    `^${path.basename(file).replace(/\./g, "\\.")}\\.bak\\.\\d{8}-\\d{6}(\\.\\d{2})?$`,
  );
  return fs
    .readdirSync(dir)
    .filter((n) => re.test(n))
    .map((n) => path.join(dir, n));
}

export const mode = (file: string): number => fs.statSync(file).mode & 0o777;

export async function writer(
  sb: Sandbox,
  action: "register" | "unregister",
  cli: Cli,
  platform?: string,
) {
  const args = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", WRITER_TS, action, cli];
  if (platform !== undefined) args.push("--platform", platform);
  return run(process.execPath, args, { env: sb.env(), cwd: sb.root });
}

/** Operator content each hook file starts with: other hooks on the same event, other events, other keys. */
export function operatorDoc(cli: Cli): Obj {
  const op = (c: string): Obj => ({ type: "command", command: c });
  switch (cli) {
    case "claude":
      return {
        model: "opus",
        env: { FOO: "1" },
        hooks: {
          SessionStart: [{ matcher: "startup", hooks: [op("echo operator-start")] }],
          Stop: [{ matcher: "", hooks: [op("echo operator-stop")] }],
        },
      };
    case "gemini":
      return {
        mcpServers: { other: { command: "other-server" } },
        hooks: { SessionStart: [{ hooks: [{ name: "operator", ...op("echo operator-start") }] }] },
      };
    case "copilot":
      return {
        version: 1,
        hooks: { sessionStart: [op("echo operator-start")], sessionEnd: [op("echo bye")] },
      };
    case "antigravity":
      return { "operator-hook": { PreInvocation: [op("echo operator")] } };
  }
}

/** An operator's own handlers that merely resemble the check: never ours (R11 content identity). */
export function lookAlikes(sb: Sandbox, cli: Cli): Obj[] {
  const other: Cli = cli === "claude" ? "gemini" : "claude";
  return [
    { type: "command", command: `node /opt/tools${CHECK_MARK} ${cli}` },
    { type: "command", command: `${expectedCommand(sb, cli)} # operator copy` },
    { type: "command", command: expectedCommand(sb, other) },
  ];
}

export function withLookAlikes(sb: Sandbox, cli: Cli, doc: Obj): Obj {
  const extra = lookAlikes(sb, cli);
  const copy = structuredClone(doc);
  if (cli === "antigravity") return { ...copy, "operator-lookalike": { PreInvocation: extra } };
  const hooks = copy.hooks as Obj;
  if (cli === "copilot") hooks.sessionStart = [...(hooks.sessionStart as unknown[]), ...extra];
  else (hooks.SessionStart as unknown[]).push({ hooks: extra });
  return copy;
}

export const REGISTRABLE = CLIS.filter(registrable);
