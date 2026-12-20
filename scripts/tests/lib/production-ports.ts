// production-ports.ts — the loopback ports of the production MCP daemon, which no test stand-in may
// take. Shared by the MCP daemon rig (mcp-daemon-rig.ts) and the setup golden heartbeat
// (setup-golden-common.ts), so neither harness keeps its own copy, and the default daemon ports that
// runtime-rig refuses and launcher-rig's closedPort never draws. API: PROD_PORTS, DEFAULT_DAEMON_PORTS.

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
