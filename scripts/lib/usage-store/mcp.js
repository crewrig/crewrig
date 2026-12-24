// mcp.js — a dependency-free MemPalace MCP HTTP client over node:http (spec
// 0207 PLAN v3 step 6). The only module in this tree that imports network
// primitives, and the only module mirror.js imports for daemon access.
//
// `endpoint()` and `tokenPath()` (and its no-mkdir twin `tokenPathNoCreate()`,
// which hooks/mempalace-transcript.ts reads, spec 0247 R13-R14) port retired scripts/lib/common.sh's own
// MCP_DAEMON_HOST_DEFAULT/MCP_DAEMON_PORT_DEFAULT (l. 757, l. 763) and
// mcp_token_path() (l. 1695-1711) — verified byte-identical against
// `bash -c '. retired scripts/lib/common.sh; mcp_token_path'` under a fixed HOME
// (see scripts/tests/usage-mirror-*.test.ts, step 10 entry criteria).
// The mkdir under tokenPath()'s "does not yet exist" branch is the one
// intentional departure the retired common.sh's own function also made: a side effect
// on an otherwise pure path computation, kept for parity, and unobservable —
// it changes no returned string, only whether an ancestor directory exists.
//
// `call(tool, args)` posts exactly ONE bearer-authenticated JSON-RPC
// `tools/call` object — no `initialize`, no session header, no SSE — the
// shape `_mcp_daemon_probe_accepts` (retired common.sh l. 948-999) contracts for.
// It NEVER throws, not even from its response handler: every outcome
// resolves to one of three not-ok kinds, or to `{ok:true, result}` where
// `result` is the tool's PARSED payload, decoded by decodeToolResult() from
// `result.content[].text` (MemPalace 3.12.0 fills that text with
// `json.dumps(result)`, `mempalace/mcp_server/protocol.py` `_tool_call_response`):
//   - `transport` — the daemon is not reachable as a JSON-RPC peer: a
//     missing token, an endpoint that cannot be dialled (including a
//     malformed MEMPALACE_MCP_PORT), a connection refusal, a timeout, a
//     non-2xx status or a body that is not JSON. mirror.js stamps
//     unreachable.stamp and stops; prune.js refuses. A timeout also carries
//     `timedOut: true`: a busy daemon, which mirror.js backs off for 2 minutes
//     at write time, where the other transport failures keep the longer delay.
//   - `tool-error` — this one call failed: a JSON-RPC `error` answer whose
//     `code` is in `PER_CALL_JSONRPC_ERROR_CODES` (below), a payload with
//     `success: false` (every handled per-call failure of both mutating
//     tools carries it), or a delete answered as a dry run. mirror.js logs
//     it and moves on to the next record; prune.js refuses.
//   - `tool-unavailable` — the daemon answered but the tool cannot serve
//     ANY call right now: a payload with no `success` key (`_no_palace()`
//     and backend errors), `isError: true`, a malformed or empty envelope,
//     an exception while handling the response, or a JSON-RPC `error`
//     answer whose `code` is NOT in `PER_CALL_JSONRPC_ERROR_CODES`. mirror.js
//     stops its pass after that one call WITHOUT stamping (the daemon is
//     reachable); prune.js refuses.
//
// `PER_CALL_JSONRPC_ERROR_CODES` is a CLOSED allow-list: `-32000` (the
// generic per-call tool exception) and `-32602` (invalid params) are the
// only codes classified `tool-error`. Every other code — including the
// three preflight refusals MemPalace 3.12.0 answers BEFORE it ever reaches
// tool logic (`-32001` peer holds the writer lease, `-32002` SQLite
// integrity failure, `-32003` read-only palace) — defaults to
// `tool-unavailable`, and so does any future or otherwise unrecognized
// code. These three refusals are palace-wide conditions, not a single
// record's failure: every later call in the same pass would fail the same
// way, so classifying them as `tool-error` (continue to the next record)
// would re-open the O(N²) cost #1240 exists to close, walking the entire
// backlog one failing call at a time instead of stopping after the first.
// Defaulting an unrecognized code to `tool-unavailable` is the
// conservative choice for the same reason: worst case it wastes one
// pass-stop on a code that turns out to be per-call, whereas
// misclassifying a palace-wide refusal as `tool-error` reopens exactly
// that cost.
//
// MemPalace 3.12.0 sets `isError` only on the refusals that answer every
// call until the config or the palace is fixed (a model error, or "Backend open
// failed": `mempalace/mcp_server/protocol.py` `_tool_result_is_error`). Those are
// palace-wide conditions, which `tool-unavailable` already covers, so treating
// `isError` as `tool-unavailable` (decodeToolResult(), below) remains correct and
// needs no code change. Per-call failures such as "Drawer not found" do not set it.
//
// The two mutating wrappers require a positive acknowledgment
// (requireSuccess(): `success: true`), and deleteBySource() also rejects an
// explicit `dry_run: true`, because the server's default is a dry run
// (`mempalace/mcp_server/tools_write.py`, `tool_delete_by_source`). The write path never calls this module —
// journal.js's write() only checks tokenPath() for existence (R4).

'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MCP_DAEMON_HOST_DEFAULT = '127.0.0.1';
const MCP_DAEMON_PORT_DEFAULT = '41893';
const CALL_TIMEOUT_MS = 2000;

// The closed per-call allow-list — see the header comment above. Every
// other JSON-RPC error code, including the three preflight refusals
// (-32001/-32002/-32003), defaults to `tool-unavailable`.
const PER_CALL_JSONRPC_ERROR_CODES = new Set([-32000, -32602]);

function endpoint() {
  return {
    host: process.env.MEMPALACE_MCP_HOST || MCP_DAEMON_HOST_DEFAULT,
    port: process.env.MEMPALACE_MCP_PORT || MCP_DAEMON_PORT_DEFAULT,
  };
}

// resolveTokenPath(createParent) — the one definition of the palace key both
// exports share (spec 0247 R14, decision Q3). With `createParent` false no
// directory is created: the hook's token lookup must leave the filesystem as
// it found it, and the parent then resolves as it already does when it cannot
// be resolved (taken as given, joined with the palace's last component).
function resolveTokenPath(createParent) {
  const palacePath = process.env.MEMPALACE_PALACE_PATH || path.join(os.homedir(), '.mempalace', 'palace');
  let isDir = false;
  try {
    isDir = fs.statSync(palacePath).isDirectory();
  } catch (err) {
    isDir = false;
  }

  let resolved;
  if (isDir) {
    resolved = fs.realpathSync(palacePath);
  } else {
    const parent = path.dirname(palacePath);
    if (createParent) {
      try {
        fs.mkdirSync(parent, { recursive: true });
      } catch (err) {
        // best-effort, mirrors the retired common.sh's `mkdir -p ... || true`
      }
    }
    let parentResolved;
    try {
      parentResolved = fs.realpathSync(parent);
    } catch (err) {
      parentResolved = parent;
    }
    resolved = path.join(parentResolved, path.basename(palacePath));
  }

  const key = crypto.createHash('sha256').update(resolved).digest('hex').slice(0, 24);
  return path.join(os.homedir(), '.mempalace', 'server', key, 'token');
}

function tokenPath() {
  return resolveTokenPath(true);
}

// tokenPathNoCreate() — tokenPath() without its mkdir side effect (spec 0247
// R14): the same string whenever the palace's parent exists.
function tokenPathNoCreate() {
  return resolveTokenPath(false);
}

function readToken() {
  const raw = fs.readFileSync(tokenPath(), 'utf8');
  const trimmed = raw.replace(/\s+/g, '');
  if (!trimmed) {
    throw new Error('token file is whitespace-only');
  }
  return trimmed;
}

// decodeToolResult(parsed) — the pure MCP envelope decoder, applied to a
// JSON-RPC response that carries no `error`. Returns `{ok:true, result}`
// with the parsed payload, or a `tool-unavailable` result (see header).
function decodeToolResult(parsed) {
  const result = parsed && parsed.result;
  if (!result || typeof result !== 'object') {
    return { ok: false, kind: 'tool-unavailable', message: 'malformed tool result' };
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const textItem = content.find((item) => item && item.type === 'text' && typeof item.text === 'string');
  if (result.isError === true) {
    return {
      ok: false,
      kind: 'tool-unavailable',
      message: textItem ? textItem.text.slice(0, 200) : 'tool result has isError set',
    };
  }
  if (!textItem) {
    return { ok: false, kind: 'tool-unavailable', message: 'tool result has no text content' };
  }
  let payload;
  try {
    payload = JSON.parse(textItem.text);
  } catch (err) {
    return { ok: false, kind: 'tool-unavailable', message: 'tool result text is not JSON' };
  }
  return { ok: true, result: payload };
}

function call(tool, args) {
  return new Promise((resolve) => {
    let token;
    try {
      token = readToken();
    } catch (err) {
      resolve({ ok: false, kind: 'transport', message: 'no readable token file' });
      return;
    }

    const { host, port } = endpoint();
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: args },
    });

    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    // http.request() validates its options synchronously (a malformed
    // MEMPALACE_MCP_PORT throws ERR_SOCKET_BAD_PORT): an endpoint that
    // cannot be dialled is `transport`, never a rejection.
    try {
      const req = http.request(
        {
          host,
          port,
          path: '/mcp',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            Authorization: `Bearer ${token}`,
          },
          timeout: CALL_TIMEOUT_MS,
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('error', (err) => settle({ ok: false, kind: 'transport', message: err.message }));
          res.on('end', () => {
            try {
              if (res.statusCode < 200 || res.statusCode >= 300) {
                settle({ ok: false, kind: 'transport', message: `HTTP ${res.statusCode}` });
                return;
              }
              let parsed;
              try {
                parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              } catch (err) {
                settle({ ok: false, kind: 'transport', message: 'unparseable response body' });
                return;
              }
              if (parsed && parsed.error) {
                const kind = PER_CALL_JSONRPC_ERROR_CODES.has(parsed.error.code) ? 'tool-error' : 'tool-unavailable';
                settle({ ok: false, kind, message: parsed.error.message || 'tool error' });
                return;
              }
              settle(decodeToolResult(parsed));
            } catch (err) {
              // An exception here would otherwise be an uncaught listener
              // exception that kills a catch-up holding mirror.lock.
              settle({ ok: false, kind: 'tool-unavailable', message: `response handling failed: ${err.message}` });
            }
          });
        }
      );

      req.on('timeout', () => {
        req.destroy();
        settle({ ok: false, kind: 'transport', timedOut: true, message: 'timeout' });
      });
      req.on('error', (err) => {
        settle({ ok: false, kind: 'transport', message: err.message });
      });

      req.write(body);
      req.end();
    } catch (err) {
      settle({ ok: false, kind: 'transport', message: err.message });
    }
  });
}

function failureMessage(payload) {
  if (!payload || typeof payload !== 'object' || !payload.error) {
    return 'tool did not report success';
  }
  const detail = payload.details || payload.hint; // the specific details outrank the generic hint
  return detail ? `${payload.error} (${detail})` : `${payload.error}`;
}

// requireSuccess(res) — total: only `success: true` acknowledges the call.
// `success: false` is MemPalace's per-record failure (`tool-error`);
// anything else — no `success` key, a non-boolean one, a payload that is
// not an object — means the tool cannot serve any call (`tool-unavailable`).
function requireSuccess(res) {
  if (!res.ok) return res;
  const payload = res.result;
  if (payload && typeof payload === 'object' && payload.success === true) return res;
  const kind = payload && typeof payload === 'object' && payload.success === false ? 'tool-error' : 'tool-unavailable';
  return { ok: false, kind, message: failureMessage(payload) };
}

// rejectDryRun(res) — an acknowledged delete that reports `dry_run: true`
// deleted nothing (the server's default: `tool_delete_by_source`, `dry_run=True`).
function rejectDryRun(res) {
  if (res.ok && res.result.dry_run === true) {
    return { ok: false, kind: 'tool-error', message: 'MemPalace answered a dry run; nothing was deleted' };
  }
  return res;
}

function addDrawer(args) {
  return call('mempalace_add_drawer', args).then(requireSuccess);
}

function deleteBySource(args) {
  return call('mempalace_delete_by_source', args).then(requireSuccess).then(rejectDryRun);
}

// --- Inventory wrappers (spec 0239, issue #1206) ----------------------------
// Four additional read/delete wrappers over call(), for
// scripts/lib/usage-store/inventory.js. Of these four, `deleteDrawer` DOES
// carry a verified success/error contract — see its own comment below — and
// is wired through requireSuccess() exactly like addDrawer()/deleteBySource()
// above. The remaining three (listWings/listDrawers/getDrawer) are read-only
// and documented no success/isError contract this file's header has verified
// against MemPalace's own server source, so they stay thin pass-throughs:
// call()'s own decodeToolResult() already resolves to `{ok:true,
// result:<parsed payload>}` for a well-formed JSON-RPC envelope, or to one of
// the three not-ok kinds documented at the top of this file for anything
// else. inventory.js is responsible for interpreting each of THEIR results'
// own shape defensively — this file stays a transport layer, never a
// domain-shape validator, for those three.
//
// The payload shapes below were confirmed EMPIRICALLY against the live,
// installed MemPalace daemon during DEV of issue #1206 (2026-09-27), not
// assumed from the tools' parameter schemas alone:
//   - mempalace_list_wings()          -> {wings: {<wingName>: <drawerCount>, ...}}
//     (an object keyed by wing name, NOT an array; the count is across every
//     room in that wing, not just usage-records).
//   - mempalace_list_drawers({...})   -> {drawers: [{drawer_id, wing, room,
//     content_preview, metadata: {filed_at, source_file, added_by, ...},
//     chunks, chunk_ids}], total, count, offset, limit}. content_preview is
//     truncated — never confirm a drawer from it (spec 0239 R2).
//   - mempalace_get_drawer(drawer_id) -> {drawer_id, content: "<JSON text>",
//     wing, room, metadata, chunks, chunk_ids} on success. Its ONLY failure
//     shape, confirmed by reading the installed MemPalace server source
//     (mempalace/mcp_server/tools_write.py, tool_get_drawer()), is a normal 200 JSON-RPC
//     envelope whose payload is `{"error": "Drawer not found: ..."}"}` (or any
//     other server-side exception message) — no `content` key, no `success`
//     key. `call()`'s envelope decoder resolves this to `{ok:true,
//     result:{error:...}}` (a well-formed envelope, just a content-less
//     payload), so inventory.js must check for a usable `content` string
//     itself before treating a getDrawer() result as confirmable (see
//     inventory.js's sweep()/confirmOneDrawer()).
//   - mempalace_delete_drawer(drawer_id) takes ONLY drawer_id — confirmed via
//     its live tool schema: no `dry_run` parameter exists, unlike
//     deleteBySource() above — and its description states the deletion is
//     irreversible. Its success/error contract WAS confirmed by reading the
//     installed MemPalace server source (mempalace/mcp_server/tools_write.py,
//     tool_delete_drawer()) rather than exercised live (an irreversible side
//     effect to avoid during verification): it returns the SAME
//     `{"success": true/false, ...}` convention addDrawer()/deleteBySource()
//     already rely on — e.g. `{"success": false, "error": "Drawer not found:
//     ..."}"}` on a normal 200 envelope for an already-deleted or unknown
//     drawer id. deleteDrawer() below is therefore wired through
//     requireSuccess(), so a `{success:false}` answer classifies as
//     `tool-error` (a confirmed per-call failure), never `{ok:true}`. The
//     dry-run-by-default behavior (spec 0239 R7) and the added wide-deletion
//     confirmation (R16) remain entirely inventory.js's responsibility, never
//     this module's or the server's — `mempalace_delete_drawer` has no
//     dry-run semantics of its own.
function listWings() {
  return call('mempalace_list_wings', {});
}

function listDrawers(args) {
  return call('mempalace_list_drawers', args || {});
}

function getDrawer(drawerId) {
  return call('mempalace_get_drawer', { drawer_id: drawerId });
}

function deleteDrawer(drawerId) {
  return call('mempalace_delete_drawer', { drawer_id: drawerId }).then(requireSuccess);
}

module.exports = {
  endpoint,
  tokenPath,
  tokenPathNoCreate,
  call,
  addDrawer,
  deleteBySource,
  listWings,
  listDrawers,
  getDrawer,
  deleteDrawer,
};
