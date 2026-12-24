// service-call-probe.test.ts — the timed palace call of `mempalace:status` (spec 0252 requirement 15; plan v2
// steps 2 and 5): the request, and the outcome of each answer of the palace and of ChromaDB. The token lookup and
// the drift texts are in service-call-token.test.ts, the report in service-call-report.test.ts; the entry-level
// cases (the regression, LOCKED OUT beside a stalled or usurping daemon) are in mcp-daemon-status.test.ts.

import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  BACKEND_OPEN_FAILED,
  CALL_BODY,
  EXPECTED_ANSWER,
  palaceCall,
  palaceIsEmpty,
} from "../lib/service/call-probe.ts";
import type { CallOutcome, ChromaEndpoint, TokenSource } from "../lib/service/call-probe.ts";
import {
  closedPort,
  countOf,
  type Reply,
  type Responder,
  rpc,
  type Seen,
  serve,
} from "./lib/call-probe-stand.ts";

const TOKEN = "crewrig-call-probe-bearer-0123456789abcdef";
const SOURCE: TokenSource = { file: "/unused/token", variable: null };

/** One status call against a palace stand-in; `chroma` is its count reply, "closed" for a refused port, undefined for none. */
async function callOnce(
  palace: Responder,
  chroma: Reply | "closed" | undefined,
  // Generous: only the hang test expects the limit to run out, and a loaded Windows runner must not time out an answer.
  limitMs = 5000,
): Promise<{ out: CallOutcome; seen: Seen[] }> {
  const p = await serve(palace);
  const c = chroma === undefined || chroma === "closed" ? null : await serve(countOf(chroma));
  let endpoint: ChromaEndpoint | undefined;
  if (chroma !== undefined) {
    const port = c?.port ?? (await closedPort());
    endpoint = { host: "127.0.0.1", port: String(port) };
  }
  try {
    const out = await palaceCall({
      base: `http://127.0.0.1:${p.port}`,
      token: TOKEN,
      source: SOURCE,
      chroma: endpoint,
      limitMs,
    });
    return { out, seen: p.seen };
  } finally {
    await p.close();
    await c?.close();
  }
}

/** The outcome as one string: the kind, then the reason where there is one. */
function kindOf(o: CallOutcome): string {
  if (o.kind === "failed") return `failed: ${o.reason}`;
  if (o.kind === "not-run") return `not-run: ${o.reason}`;
  if (o.kind === "refused") return `refused ${o.status}`;
  return o.kind;
}

describe("call-probe: the request and the answers", () => {
  test("the request is the fixed tools/call of mempalace_get_drawer, with the bearer in its header", async () => {
    const { out, seen } = await callOnce(() => rpc(EXPECTED_ANSWER), undefined);
    assert.equal(kindOf(out), "answered");
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.method, "POST");
    assert.equal(seen[0]?.path, "/mcp");
    assert.equal(seen[0]?.auth, `Bearer ${TOKEN}`);
    assert.equal(
      seen[0]?.body,
      '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"mempalace_get_drawer","arguments":{"drawer_id":"crewrig-status-probe"}}}',
    );
    assert.equal(CALL_BODY, seen[0]?.body);
  });

  test("the expected Drawer not found is answered", async () => {
    const { out } = await callOnce(() => rpc(EXPECTED_ANSWER), undefined);
    assert.equal(kindOf(out), "answered");
  });

  test("Backend open failed on a palace that ChromaDB counts at 0 is empty", async () => {
    const { out } = await callOnce(() => rpc(BACKEND_OPEN_FAILED, "no palace"), {
      status: 200,
      text: "0",
    });
    assert.equal(kindOf(out), "empty");
  });

  test("Backend open failed with a count of 1 is failed, not empty", async () => {
    const { out } = await callOnce(() => rpc(BACKEND_OPEN_FAILED), { status: 200, text: "1" });
    assert.match(kindOf(out), /^failed: palace error: Backend open failed/);
  });

  test("Backend open failed with an unreadable count is failed", async () => {
    const { out } = await callOnce(() => rpc(BACKEND_OPEN_FAILED), { status: 500, text: "boom" });
    assert.match(kindOf(out), /^failed: palace error: Backend open failed/);
  });

  test("Backend open failed with a ChromaDB that refuses is failed", async () => {
    const { out } = await callOnce(() => rpc(BACKEND_OPEN_FAILED), "closed");
    assert.match(kindOf(out), /^failed: palace error: Backend open failed/);
  });

  test("Backend open failed with no ChromaDB endpoint in the launcher is failed", async () => {
    const { out } = await callOnce(() => rpc(BACKEND_OPEN_FAILED), undefined);
    assert.match(kindOf(out), /^failed: palace error: Backend open failed/);
  });

  test("a model error on a palace whose count is 0 is failed, not empty (spec 0252 R15, plan v2-F1)", async () => {
    const { out } = await callOnce(() => rpc("Embedding model not found: no-such-model"), {
      status: 200,
      text: "0",
    });
    assert.match(kindOf(out), /^failed: palace error: Embedding model not found/);
  });

  test("no answer within the limit is a timeout", async () => {
    const { out } = await callOnce(() => null, undefined, 200);
    assert.equal(kindOf(out), "timeout");
  });

  test("401 and 403 are refused", async () => {
    for (const status of [401, 403]) {
      const { out } = await callOnce(() => ({ status, text: "{}" }), undefined);
      assert.equal(kindOf(out), `refused ${status}`);
    }
  });

  test("an unknown tool, a JSON-RPC error, an HTTP error and an unreadable answer are failed with a reason", async () => {
    const unknown = await callOnce(() => rpc("Unknown tool: mempalace_get_drawer"), undefined);
    assert.match(kindOf(unknown.out), /^failed: palace error: Unknown tool/);
    const jsonrpc = await callOnce(
      () => ({
        status: 200,
        text: '{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}',
      }),
      undefined,
    );
    assert.equal(kindOf(jsonrpc.out), "failed: JSON-RPC error: Method not found");
    const http500 = await callOnce(() => ({ status: 500, text: "" }), undefined);
    assert.equal(kindOf(http500.out), "failed: HTTP 500");
    const junk = await callOnce(() => ({ status: 200, text: "not json" }), undefined);
    assert.equal(kindOf(junk.out), "failed: unreadable answer");
  });

  test("a connection that is refused is failed with its reason", async () => {
    const port = await closedPort();
    const out = await palaceCall({
      base: `http://127.0.0.1:${port}`,
      token: TOKEN,
      source: SOURCE,
      limitMs: 5000,
    });
    assert.match(kindOf(out), /^failed: request failed: /);
  });

  test("the token never appears in a failure reason", async () => {
    const { out } = await callOnce(() => rpc(`leaked ${TOKEN} in the text`), undefined);
    assert.match(kindOf(out), /^failed: palace error: leaked \[redacted\] in the text$/);
  });

  test("a non-loopback ChromaDB endpoint is never asked, and its count is not 0", async () => {
    assert.equal(await palaceIsEmpty({ host: "192.0.2.1", port: "9" }), false);
  });
});
