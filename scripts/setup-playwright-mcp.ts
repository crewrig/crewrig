// setup-playwright-mcp.ts — CLI entry of `task setup:playwright-mcp` (spec 0245).
//
// The logic lives in scripts/lib/playwright-mcp.ts (model:
// scripts/lib/playwright-mcp-shape.ts). Run it from the checkout you keep:
// every registration points at that checkout's scripts/tls-exec.ts.
//
//   node scripts/lib/node-floor-guard.js && \
//     node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/setup-playwright-mcp.ts
//   task setup:playwright-mcp

import { repoRootFrom } from "./lib/paths.ts";
import { main, runCli } from "./lib/playwright-mcp.ts";

process.exitCode = await main(process.argv.slice(2), {
  run: runCli,
  env: process.env,
  now: () => new Date(),
  repoRoot: repoRootFrom(import.meta.url),
  out: (line) => process.stdout.write(`${line}\n`),
  err: (line) => process.stderr.write(`${line}\n`),
});
