// mcp-status.ts — the status report of the shared MemPalace MCP HTTP daemon
// (spec 0252 requirements 15 and 16; spec 0113 R10, R16; PLAN v3 D1 row
// mcp-status). Ports scripts/status-mcp-server.sh with its sections, messages
// and exit status kept: endpoint, /healthz, the unauthenticated /mcp probe that
// must answer 401, the listener owner, the timed palace call (spec 0252 R15),
// the launcher drift (plus, on Windows, the `task:` line) and the assistant
// registrations. Exit 0 only when every section passes. The authentication
// probe carries no token and no authorization header; the palace call carries
// the token, only to a loopback host and only after the owner check.
//
// The state line depends on the palace call, which runs after the owner
// section, so the lines are collected first and printed in report order.

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { launcherPath, parseLauncher } from "../mempalace-registration.ts";
import { backendKindFor } from "./backend.ts";
import { bakedString, CALL_LIMIT_MS, judgeToken, palaceCall, tokenSource } from "./call-probe.ts";
import type { CallOutcome, ChromaEndpoint } from "./call-probe.ts";
import { recordForm } from "./launcher-record.ts";
import { ownerCheck } from "./owner-check.ts";
import { probe } from "./probe.ts";
import { serviceNames } from "./names.ts";
import {
  assistantSection,
  chromaDefinitionSection,
  launcherSection,
  taskSection,
} from "./status-report.ts";
import { lookupSupervisorPid } from "./supervisor-pid.ts";
import { commandForm } from "../runtime-command.ts";

export interface McpStatusOptions {
  env: NodeJS.ProcessEnv;
  /** Defaults to the user's home directory. */
  home?: string;
  repoRoot: string;
  platform: NodeJS.Platform;
  io: { out: (line: string) => void; err?: (line: string) => void };
  /** The limit of the timed palace call, in milliseconds (spec 0252 R15: 10 s). Tests shorten it. */
  callLimitMs?: number;
}

const OCTET = "(0|[1-9][0-9]{0,2})";
const QUAD = new RegExp(`^127\\.${OCTET}\\.${OCTET}\\.${OCTET}$`);

/** The shell's `_status_loopback_host`: the host to probe, or null when it is not loopback. */
export function loopbackProbeHost(host: string): string | null {
  if (host === "localhost" || host === "[::1]") return host;
  if (host === "::1") return "[::1]";
  const m = QUAD.exec(host);
  if (m === null) return null;
  return [m[1], m[2], m[3]].every((o) => Number(o) <= 255) ? host : null;
}

function nonEmpty(value: string | undefined, fallback: string): string {
  return value !== undefined && value !== "" ? value : fallback;
}

function readRegular(file: string): string | null {
  try {
    return statSync(file).isFile() ? readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

function bracket(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/** The last 20 lines of the log, each indented by two spaces (`tail -n 20 | sed 's/^/  /'`). */
function logTail(log: string): string[] {
  const lines = readFileSync(log, "utf8").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.slice(-20).map((l) => `  ${l}`);
}

/** The launcher program text the baked constants are read from: the installed program, else the launcher itself. */
function programTextOf(launcherText: string | null): string {
  if (launcherText === null) return "";
  const form = recordForm(launcherText);
  if (form.form !== "typescript") return launcherText;
  return readRegular(form.program) ?? "";
}

/** The reason the palace call is not made, or null when it is due (spec 0252 R15). */
export function notRunReason(i: {
  listening: boolean;
  enforced: boolean;
  usurped: boolean;
  noneRunning: boolean;
}): string | null {
  if (!i.listening) return "no listener answers /healthz";
  if (!i.enforced) return "authentication is not enforced";
  if (i.usurped) return "the listener is not the supervised daemon";
  if (i.noneRunning) return "no supervised process runs";
  return null;
}

/** The `state:` text the palace call gives: HEALTHY only when a palace read was answered. */
function stateOf(listening: boolean, call: CallOutcome): string {
  if (!listening) return "NOT SERVING";
  if (call.kind === "answered" || call.kind === "empty") return "HEALTHY";
  if (call.kind === "not-run") return "LISTENING";
  return "*** LISTENING, NOT ANSWERING CALLS ***";
}

/** The `calls:` line and its continuation lines (spec 0252 R15, the table of the timed palace call). */
function callLines(call: CallOutcome, limitMs: number): string[] {
  const head = "  calls:    ";
  const pad = "            ";
  const seconds = limitMs / 1000;
  if (call.kind === "answered") {
    return [`${head}ANSWERED in ${call.ms} ms (one palace read, limit ${seconds} s)`];
  }
  if (call.kind === "empty") {
    return [`${head}ANSWERED in ${call.ms} ms (the palace holds nothing yet)`];
  }
  if (call.kind === "timeout") {
    return [
      `${head}*** NO ANSWER within ${seconds} s ***`,
      `${pad}Palace calls wait behind the palace's request lock: a write holds it, and a`,
      `${pad}waiting write goes before a waiting read. A write that timed out may still land.`,
      `${pad}See "Calls time out while the daemon listens" in docs/runbooks/mempalace-mcp-server.md.`,
    ];
  }
  if (call.kind === "refused") {
    const lines = [
      `${head}*** TOKEN REFUSED ***`,
      `${pad}The listener refused the token read from ${call.source.file}.`,
    ];
    const rotate = commandForm("task mempalace:rotate-token");
    if (call.source.variable !== null) {
      lines.push(`${pad}Check ${call.source.variable} first: it selected that file in this shell.`);
      lines.push(`${pad}Only then rotate the token: ${rotate}`);
    } else {
      lines.push(`${pad}Rotate the token: ${rotate}`);
    }
    return lines;
  }
  if (call.kind === "failed") return [`${head}*** FAILED *** ${call.reason}`];
  return [`${head}NOT TESTED (${call.reason})`];
}

/** Print the report; resolves to the exit status. */
export async function statusMcp(o: McpStatusOptions): Promise<number> {
  const { env, io } = o;
  const home = o.home ?? homedir();
  const launcher = launcherPath(env, home);
  const launcherText = readRegular(launcher);
  const installed = launcherText === null ? null : parseLauncher(launcherText);
  let host: string;
  let port: string;
  if (installed !== null) {
    host = loopbackProbeHost(installed.host) ?? nonEmpty(env["MEMPALACE_MCP_HOST"], "127.0.0.1");
    port = String(installed.port);
  } else {
    host = nonEmpty(env["MEMPALACE_MCP_HOST"], "127.0.0.1");
    port = nonEmpty(env["MEMPALACE_MCP_PORT"], "41893");
  }
  const installedEndpoint = installed?.url ?? "";
  const log = path.join(home, ".mempalace", "mcp-server.log");
  const base = `http://${bracket(host)}:${port}`;
  const limitMs = o.callLimitMs ?? CALL_LIMIT_MS;
  let rc = 0;

  // 1. Liveness
  const health = await probe({ url: `${base}/healthz`, timeoutMs: 3000, maxBodyBytes: 4096 });
  const listening = "status" in health && health.status < 400;
  if (!listening) rc = 1;

  // 2. Authentication actually enforced: no token, no authorization header.
  let enforced = false;
  let authLines: string[] = [];
  if (listening) {
    const res = await probe({
      url: `${base}/mcp`,
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      timeoutMs: 3000,
      maxBodyBytes: 4096,
    });
    const code = "status" in res ? String(res.status) : "000";
    if (code === "401") {
      enforced = true;
      authLines = ["  auth:     ENFORCED (unauthenticated /mcp refused)"];
    } else {
      authLines = [
        `  auth:     *** NOT ENFORCED *** (unauthenticated /mcp returned ${code}, expected 401)`,
        "            The daemon is serving without a bearer token. Every client",
        "            reaches it unauthenticated. Re-run setup to provision one.",
      ];
      rc = 1;
    }
  }

  // 3. Listener owner (spec 0158), then the timed palace call (spec 0252 R15)
  const names = serviceNames("mcp", env);
  const kind = backendKindFor(o.platform);
  const supervisor = { noneRunning: false };
  let ownerLines: string[] = [];
  let usurped = false;
  if (listening && enforced) {
    const verdict = ownerCheck({
      host,
      port: Number(port),
      platform: o.platform,
      env,
      lookupExpected: () => {
        if (kind === null) return null;
        const sup = lookupSupervisorPid(kind, names, env);
        if (sup.state === "none") supervisor.noneRunning = true;
        return sup.state === "pid" ? sup.pid : null;
      },
    });
    ownerLines = verdict.lines;
    usurped = verdict.kind === "USURPED";
    if (verdict.exitCode !== 0) rc = 1;
  }

  const programText = programTextOf(launcherText);
  const bakedPalace = bakedString(programText, "CONFIGURED_PALACE_PATH");
  const chromaHost = bakedString(programText, "CHROMA_HOST");
  const chromaPort = bakedString(programText, "CHROMA_PORT");
  const chroma: ChromaEndpoint | undefined =
    chromaHost !== undefined && chromaPort !== undefined && chromaHost !== "" && chromaPort !== ""
      ? { host: chromaHost, port: chromaPort }
      : undefined;
  const skip = notRunReason({
    listening,
    enforced,
    usurped,
    noneRunning: supervisor.noneRunning,
  });
  let call: CallOutcome;
  if (skip !== null) {
    call = { kind: "not-run", reason: skip };
  } else {
    const source = tokenSource(env, home, bakedPalace);
    const judged = judgeToken(source, home);
    call = judged.ok
      ? await palaceCall({ base, token: judged.token, source, chroma, limitMs })
      : { kind: "not-run", reason: `no usable token: ${judged.reason}` };
  }
  if (call.kind !== "answered" && call.kind !== "empty") rc = 1;

  io.out("MemPalace MCP HTTP daemon");
  io.out(`  endpoint: http://${host}:${port}/mcp`);
  io.out(`  state:    ${stateOf(listening, call)}`);
  if (!listening) {
    if (existsSync(log)) {
      io.out("");
      io.out(`  --- last 20 lines of ${log} ---`);
      for (const line of logTail(log)) io.out(line);
      io.out("  --- end of log ---");
    } else {
      io.out(`  (no log at ${log})`);
    }
  }
  for (const line of authLines) io.out(line);
  for (const line of ownerLines) io.out(line);
  for (const line of callLines(call, limitMs)) io.out(line);

  // 4. Launcher drift, then the Windows task line
  const drift = launcherSection({
    env,
    home,
    repoRoot: o.repoRoot,
    platform: o.platform,
    names,
    launcher,
    write: io.out,
  });
  if (drift !== 0) rc = 1;
  if (chromaDefinitionSection({ env, home, platform: o.platform, write: io.out }) !== 0) rc = 1;
  if (o.platform === "win32" && taskSection({ names, write: io.out }) !== 0) rc = 1;

  // 5. Per-assistant arrangement (R16). The verdict needs a listening, authenticated daemon that
  // is not usurped, whatever the drift and the palace call say (spec 0252 R15).
  const serving = listening && enforced && !usurped;
  if (assistantSection(serving, installedEndpoint, env, home, io.out) !== 0) rc = 1;
  return rc;
}
