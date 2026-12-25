// call-probe-stand.ts — the loopback stand-ins of the timed palace call tests (spec 0252 requirement 15): a
// server that answers each request with a reply the test chooses and records what it received, the palace
// answer of MemPalace's `tools/call`, the ChromaDB collection count, and a port nothing listens on.

import http, { type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { DEFAULT_DAEMON_PORTS, drawPortOutside } from "./production-ports.ts";

export interface Reply {
  readonly status: number;
  readonly text: string;
}

export interface Seen {
  readonly method: string;
  readonly path: string;
  readonly auth: string | undefined;
  readonly body: string;
}

export type Responder = (seen: Seen) => Reply | null;

export interface Server {
  readonly port: number;
  readonly seen: Seen[];
  close(): Promise<void>;
}

export const COUNT_PATH =
  "/api/v2/tenants/default_tenant/databases/default_database/collections_count";

/** A loopback server answering each request with `respond`; `null` never answers. */
export function serve(respond: Responder): Promise<Server> {
  const seen: Seen[] = [];
  const srv: HttpServer = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const got: Seen = {
        method: req.method ?? "",
        path: req.url ?? "",
        auth: req.headers["authorization"],
        body: Buffer.concat(chunks).toString("utf8"),
      };
      seen.push(got);
      const reply = respond(got);
      if (reply === null) return;
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.text);
    });
  });
  return new Promise((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as AddressInfo;
      resolve({
        port,
        seen,
        close: () =>
          new Promise<void>((done) => {
            srv.closeAllConnections();
            srv.close(() => done());
          }),
      });
    });
  });
}

/** A palace answer: the JSON-RPC result whose text is `{"error": ...}` (and `details`, when given). */
export function rpc(error: string, details?: string): Reply {
  const payload = details === undefined ? { error } : { error, details };
  const result = { content: [{ type: "text", text: JSON.stringify(payload) }] };
  return { status: 200, text: JSON.stringify({ jsonrpc: "2.0", id: 1, result }) };
}

/** A ChromaDB responder: `reply` on the collection count, 404 elsewhere. */
export function countOf(reply: Reply): Responder {
  return (seen) => (seen.path === COUNT_PATH ? reply : { status: 404, text: "" });
}

/**
 * A loopback port that nothing listens on: a connection to it is refused. Never a default daemon port,
 * which the account's own daemon may answer (production-ports.ts `DEFAULT_DAEMON_PORTS`).
 */
export function closedPort(): Promise<number> {
  return drawPortOutside(releasedPort, DEFAULT_DAEMON_PORTS);
}

async function releasedPort(): Promise<number> {
  const srv = http.createServer();
  const port = await new Promise<number>((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => resolve((srv.address() as AddressInfo).port));
  });
  await new Promise<void>((done) => srv.close(() => done()));
  return port;
}
