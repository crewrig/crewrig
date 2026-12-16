// production-ports.ts — the loopback ports of the production MCP daemon, which no test stand-in may
// take. Shared by the MCP daemon rig (mcp-daemon-rig.ts) and the setup golden heartbeat
// (setup-golden-common.ts), so neither harness keeps its own copy. API: PROD_PORTS.

/**
 * 41893 is the MCP daemon default (scripts/lib/usage-store/mcp.js); 8021 is the port that default
 * moved from (docs/cli-matrix.md). A port drawn from the OS that equals one of them is refused.
 */
export const PROD_PORTS: readonly string[] = ["8021", "41893"];
