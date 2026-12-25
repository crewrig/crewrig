// production-ports.ts — the loopback ports of the production MCP daemon, which no test stand-in may
// take. Shared by the MCP daemon rig (mcp-daemon-rig.ts) and the setup golden heartbeat
// (setup-golden-common.ts), so neither harness keeps its own copy, and the default daemon ports that
// runtime-rig refuses and launcher-rig's closedPort never draws. API: PROD_PORTS, DEFAULT_DAEMON_PORTS,
// PORT_DRAWS, drawPortOutside, drawPortOutsideSync: the redraw loop of an OS port draw. This module has
// no import, so any suite can take the loop without pulling in launcher-rig.

/**
 * 41893 is the MCP daemon default (scripts/lib/usage-store/mcp.js); 8021 is the port that default
 * moved from (docs/cli-matrix.md). A port drawn from the OS that equals one of them is refused.
 */
export const PROD_PORTS: readonly string[] = ["8021", "41893"];

/**
 * The ports of the account's own daemon and Chroma: a usage run must never dial them (runtime-rig
 * refuses them), and a closed-port draw must never land on one (launcher-rig `closedPort`).
 */
export const DEFAULT_DAEMON_PORTS: readonly string[] = ["41893", "8001", "8021"];

/** Draws a redraw spends on refused ports before it gives up. */
export const PORT_DRAWS = 50;

/**
 * The first OS-assigned port that `refused` does not name. `draw` is the test seam for the OS draw.
 * It is drawn again while it names a refused port, at most PORT_DRAWS times, then the call throws.
 */
export async function drawPortOutside(
  draw: () => Promise<number>,
  refused: readonly string[],
): Promise<number> {
  for (let n = 1; n <= PORT_DRAWS; n++) {
    const port = await draw();
    if (!refused.includes(String(port))) return port;
  }
  throw noPortOutside(refused);
}

/** `drawPortOutside` for a caller that cannot await (doctor-machine's child environment). */
export function drawPortOutsideSync(draw: () => number, refused: readonly string[]): number {
  for (let n = 1; n <= PORT_DRAWS; n++) {
    const port = draw();
    if (!refused.includes(String(port))) return port;
  }
  throw noPortOutside(refused);
}

function noPortOutside(refused: readonly string[]): Error {
  return new Error(`no OS-assigned port outside ${refused.join(", ")} in ${PORT_DRAWS} draws`);
}
