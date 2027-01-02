// crewrig-extension-org-child.ts — one organization install in a process of its own, for the tests that send it a real signal
// (spec 0334 R11). It takes the run as JSON in its first argument, prints what the run prints, and exits with the run's status.
// Its environment is the rig's, so the stubs of the rig's PATH are the only tools it can reach.

import { runExtension } from "../../lib/crewrig-cli/extension/index.ts";

interface ChildRun {
  readonly versionRoot: string;
  readonly orgDir: string;
  readonly names: readonly string[];
  readonly clis: readonly ("gemini" | "claude" | "copilot" | "antigravity")[];
  readonly allowCode: boolean;
}

const run = JSON.parse(process.argv[2] ?? "{}") as ChildRun;
const status = await runExtension(
  { subcommand: "install", names: [...run.names], clis: [...run.clis], allowCode: run.allowCode },
  {
    versionRoot: run.versionRoot,
    orgDir: run.orgDir,
    env: process.env,
    io: {
      out: (line) => process.stdout.write(`${line}\n`),
      err: (line) => process.stderr.write(`${line}\n`),
    },
  },
);
process.exitCode = status;
