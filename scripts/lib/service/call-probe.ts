// call-probe.ts — the timed palace call of `mempalace:status` (spec 0252 requirement 15; plan v2
// step 2). One authenticated `tools/call` of the read-only tool `mempalace_get_drawer` with the fixed
// identifier `crewrig-status-probe`, through the bounded probe(): 10 s from connect to the last byte.
// The tool takes the palace's request lock and reads SQLite and ChromaDB; it writes nothing.
//
// A palace nothing was ever written to answers "Backend open failed". Only that error, together with
// a loopback ChromaDB collection count of `0`, is `empty`; every other palace error is `failed`.
//
// The token is looked up in the launcher's order and judged by the launcher's own `readToken` on an
// explicit path, so no directory is created. It never appears in an outcome, and it is sent only to a
// loopback host (probe.ts refuses it elsewhere).
//
// NOT a bundle file: nothing bundled imports it, so editing it does not change the launcher's source hash.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readToken } from "./launcher/launcher-token.ts";
import { isLoopbackHost, probe } from "./probe.ts";

export const CALL_LIMIT_MS = 10_000;
export const PROBE_DRAWER_ID = "crewrig-status-probe";
export const EXPECTED_ANSWER = `Drawer not found: ${PROBE_DRAWER_ID}`;
export const BACKEND_OPEN_FAILED = "Backend open failed";
export const CALL_BODY = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: { name: "mempalace_get_drawer", arguments: { drawer_id: PROBE_DRAWER_ID } },
});

const COUNT_LIMIT_MS = 2000;
const COUNT_PATH = "/api/v2/tenants/default_tenant/databases/default_database/collections_count";
/** `const NAME: string = "value";` in the installed launcher program (launcher/mcp-daemon-launcher.ts). */
const BAKED_STRING = /(?:^|\n)const ([A-Z_]+): string = ("(?:[^"\\\n]|\\.)*");/g;

export interface ChromaEndpoint {
  readonly host: string;
  readonly port: string;
}

/** Where the token came from: the file, and the shell variable that selected it, if one did. */
export interface TokenSource {
  readonly file: string;
  readonly variable: "MEMPALACE_MCP_TOKEN_FILE" | "MEMPALACE_PALACE_PATH" | null;
}

export type CallOutcome =
  | { readonly kind: "answered"; readonly ms: number }
  | { readonly kind: "empty"; readonly ms: number }
  | { readonly kind: "timeout" }
  | { readonly kind: "refused"; readonly status: number; readonly source: TokenSource }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "not-run"; readonly reason: string };

export interface PalaceCallOptions {
  /** The listener's base URL, `http://<host>:<port>`, the host bracketed when it is IPv6. */
  readonly base: string;
  readonly token: string;
  readonly source: TokenSource;
  readonly chroma?: ChromaEndpoint;
  /** The limit from connect to the last byte, in milliseconds. Defaults to CALL_LIMIT_MS. */
  readonly limitMs?: number;
}

type Judged =
  | { readonly ok: true; readonly token: string }
  | { readonly ok: false; readonly reason: string };
type Answer =
  | { readonly ok: true; readonly error: string; readonly details: string | undefined }
  | { readonly ok: false; readonly reason: string };

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function realOrGiven(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

/** The palace-keyed token path of launcher-token.ts `derivedTokenPath`, without its `mkdir`. */
function keyedTokenPath(palace: string, home: string): string {
  const resolved = isDirectory(palace)
    ? realOrGiven(palace)
    : path.join(realOrGiven(path.dirname(palace)), path.basename(palace));
  const key = createHash("sha256").update(resolved).digest("hex").slice(0, 24);
  return path.join(home, ".mempalace", "server", key, "token");
}

/** The token file the launcher reads: MEMPALACE_MCP_TOKEN_FILE, the palace baked in it, MEMPALACE_PALACE_PATH, then the default palace. */
export function tokenSource(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  bakedPalace: string | undefined,
): TokenSource {
  const explicit = env["MEMPALACE_MCP_TOKEN_FILE"];
  if (explicit !== undefined && explicit !== "") {
    return { file: explicit, variable: "MEMPALACE_MCP_TOKEN_FILE" };
  }
  if (bakedPalace !== undefined && bakedPalace !== "") {
    return { file: keyedTokenPath(bakedPalace, home), variable: null };
  }
  const fromEnv = env["MEMPALACE_PALACE_PATH"];
  if (fromEnv !== undefined && fromEnv !== "") {
    return { file: keyedTokenPath(fromEnv, home), variable: "MEMPALACE_PALACE_PATH" };
  }
  return { file: keyedTokenPath(path.join(home, ".mempalace", "palace"), home), variable: null };
}

/** The first line of `text`, control characters blanked, cut to 160 characters, the secret (if any) redacted. */
export function oneLine(text: string, secret = ""): string {
  let line = (text.split(/\r?\n/)[0] ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (secret !== "") line = line.split(secret).join("[redacted]");
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

/** The token the launcher would read from `source`, judged by its own `readToken` on that explicit file. */
export function judgeToken(source: TokenSource, home: string): Judged {
  const judged = readToken({ MEMPALACE_MCP_TOKEN_FILE: source.file }, home);
  if (judged.ok) return judged;
  const why = (judged.message.split("\n")[0] ?? "").trim();
  const selected =
    source.variable === null ? "" : ` (${source.variable} selected it: check that first)`;
  return { ok: false, reason: `${why}${selected}` };
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The palace error of a `tools/call` answer, or the reason the answer is not one. */
export function palaceAnswer(body: string): Answer {
  const unreadable = { ok: false as const, reason: "unreadable answer" };
  let doc: Record<string, unknown> | null;
  try {
    doc = record(JSON.parse(body));
  } catch {
    return unreadable;
  }
  if (doc === null) return unreadable;
  if (doc["error"] !== undefined) {
    const message = record(doc["error"])?.["message"];
    const text = typeof message === "string" ? message : "unknown";
    return { ok: false, reason: `JSON-RPC error: ${text}` };
  }
  const content = record(doc["result"])?.["content"];
  const first = record(Array.isArray(content) ? content[0] : undefined);
  const wrapped = first?.["text"];
  if (typeof wrapped !== "string") return unreadable;
  let payload: Record<string, unknown> | null;
  try {
    payload = record(JSON.parse(wrapped));
  } catch {
    return unreadable;
  }
  const error = payload?.["error"];
  if (typeof error !== "string") {
    return { ok: false, reason: "unexpected answer: no error text" };
  }
  const details = payload?.["details"];
  return {
    ok: true,
    error,
    details: typeof details === "string" ? details : undefined,
  };
}

/** True when ChromaDB, on a loopback endpoint, counts no collection: a palace nothing was written to. */
export async function palaceIsEmpty(chroma: ChromaEndpoint | undefined): Promise<boolean> {
  if (chroma === undefined || !isLoopbackHost(chroma.host)) return false;
  const host =
    chroma.host.includes(":") && !chroma.host.startsWith("[") ? `[${chroma.host}]` : chroma.host;
  const res = await probe({
    url: `http://${host}:${chroma.port}${COUNT_PATH}`,
    timeoutMs: COUNT_LIMIT_MS,
    maxBodyBytes: 64,
  });
  return "status" in res && res.status === 200 && res.body.trim() === "0";
}

/** One timed `tools/call` of the status probe. Never throws. */
export async function palaceCall(o: PalaceCallOptions): Promise<CallOutcome> {
  const started = Date.now();
  const res = await probe({
    url: `${o.base}/mcp`,
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
    body: CALL_BODY,
    timeoutMs: o.limitMs ?? CALL_LIMIT_MS,
    maxBodyBytes: 64 * 1024,
  });
  const ms = Date.now() - started;
  if ("error" in res) {
    if (res.error.startsWith("timeout after")) return { kind: "timeout" };
    return { kind: "failed", reason: oneLine(res.error, o.token) };
  }
  if (res.status === 401 || res.status === 403) {
    return { kind: "refused", status: res.status, source: o.source };
  }
  if (res.status !== 200) return { kind: "failed", reason: `HTTP ${res.status}` };
  const answer = palaceAnswer(res.body);
  if (!answer.ok) return { kind: "failed", reason: oneLine(answer.reason, o.token) };
  if (answer.error === EXPECTED_ANSWER) return { kind: "answered", ms };
  if (answer.error === BACKEND_OPEN_FAILED && (await palaceIsEmpty(o.chroma))) {
    return { kind: "empty", ms };
  }
  const details = answer.details === undefined ? "" : `: ${answer.details}`;
  return { kind: "failed", reason: oneLine(`palace error: ${answer.error}${details}`, o.token) };
}

/** The value of `const NAME: string = "...";` in the text of the installed launcher program, or undefined. */
export function bakedString(text: string, name: string): string | undefined {
  for (const m of text.matchAll(BAKED_STRING)) {
    if (m[1] !== name || m[2] === undefined) continue;
    try {
      const value: unknown = JSON.parse(m[2]);
      return typeof value === "string" ? value : undefined;
    } catch {
      return undefined;
    }
  }
  return undefined;
}
