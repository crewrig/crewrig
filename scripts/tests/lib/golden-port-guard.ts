// golden-port-guard.ts — the loopback ports the setup golden never hands to a stand-in (issue #2321).
//
// A stand-in (the Chroma heartbeat, the MCP daemon) listens on an OS-assigned port, and the golden
// normalises that port to a placeholder in the after-tree only (setup-golden-run.ts). So a port whose
// decimal string is a standalone token of a file the sandbox holds flags that file as changed: 41893
// flagged the 7 files of the flaky run, and the copied tree holds 13 other such numbers.
// collidingPorts() is that set, read from a sandbox built by the golden's own copy routine
// (createSetupSandbox, once per process, so it cannot drift from what is copied) plus the production
// ports (on win32 the production ports alone: the sandbox needs the POSIX-only hermetic env).
// drawFreePort() redraws a stand-in whose port is in the set, a bounded number of times.
// API: collidingPorts() -> ReadonlySet<string>; tokensUnder(dirs) -> Set<string>;
//      drawFreePort(open, colliding?) -> T; PORT_DRAWS.

import fs from "node:fs";
import path from "node:path";

import { PROD_PORTS } from "./production-ports.ts";
import { createSetupSandbox } from "./setup-sandbox.ts";

/** Draws a stand-in may spend on colliding ports before `drawFreePort` gives up. */
export const PORT_DRAWS = 50;

/** The entries the golden snapshot never walks (setup-golden-tree.ts `IGNORED`). */
const IGNORED = new Set([".git", "node_modules"]);

/** A standalone decimal token bounded as `normalize` bounds a literal (setup-golden-tree.ts). */
const TOKEN = /(?<![0-9A-Za-z])[1-9][0-9]{0,4}(?![0-9A-Za-z])/g;

function addTokens(text: string, out: Set<string>): void {
  for (const m of text.matchAll(TOKEN)) if (Number(m[0]) <= 65535) out.add(m[0]);
}

function scanInto(dir: string, out: Set<string>): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) scanInto(full, out);
    else if (entry.isSymbolicLink()) addTokens(fs.readlinkSync(full), out);
    else {
      const bytes = fs.readFileSync(full);
      // A binary file takes no literal (normalize works on text only), so only text is scanned.
      if (!bytes.includes(0)) addTokens(bytes.toString("utf8"), out);
    }
  }
}

/** The decimal port tokens (1 to 65535) standalone in the text files under `dirs`, as the snapshot walks them. */
export function tokensUnder(dirs: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const dir of dirs) scanInto(dir, out);
  return out;
}

let memo: ReadonlySet<string> | undefined;

/** The standalone tokens of a fresh setup sandbox, built by the golden's own copy routine. */
function sandboxTokens(): Set<string> {
  const sb = createSetupSandbox();
  try {
    return tokensUnder([sb.repo, sb.home]);
  } finally {
    sb.dispose();
  }
}

/**
 * The ports a stand-in must not take: the production ports and, on POSIX, every standalone token of
 * the files a setup sandbox holds (built once per process, memoised). On win32 the sandbox is never
 * built: createHermeticEnv is POSIX-only, and the golden comparison runs on Linux only, so the
 * production ports are the whole set there. `platform` and `tokens` are seams for the unit test.
 */
export function collidingPorts(
  platform: NodeJS.Platform = process.platform,
  tokens: () => Set<string> = sandboxTokens,
): ReadonlySet<string> {
  if (platform === "win32") return new Set(PROD_PORTS);
  if (memo === undefined) memo = new Set([...PROD_PORTS, ...tokens()]);
  return memo;
}

/**
 * Draw OS-assigned stand-ins with `open` until one's port is not in `colliding`; each refused
 * stand-in is stopped before the next draw. Throws after PORT_DRAWS refusals.
 */
export async function drawFreePort<T extends { readonly port: number; stop(): void }>(
  open: () => Promise<T>,
  colliding: ReadonlySet<string> = collidingPorts(),
): Promise<T> {
  for (let draw = 1; draw <= PORT_DRAWS; draw++) {
    const drawn = await open();
    if (!colliding.has(String(drawn.port))) return drawn;
    drawn.stop();
  }
  throw new Error(
    `no OS-assigned port outside the ${colliding.size} colliding ports in ${PORT_DRAWS} draws`,
  );
}
