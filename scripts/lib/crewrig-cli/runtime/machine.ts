// machine.ts — the `machine` family (spec 0319 R2, rows playwright-mcp and doctor-shell). The parent side starts a
// subcommand's worker through child.ts. The worker side calls the modules that the task forms call (scripts/lib/playwright-mcp.ts
// and scripts/lib/doctor-shell.ts, which the archive ships; scripts/setup-playwright-mcp.ts and scripts/doctor-shell.ts
// are not shipped). The Playwright entry names the running version root (R5): its wrapper is `<version root>/scripts/tls-exec.ts`.

import { type FamilyChild, runChild, type WorkerRun } from "./child.ts";
import type { SubcommandSpec } from "./families.ts";

/** Parent side: run one subcommand in its worker and resolve to the launcher code of the step (R3, R4). */
export function runMachineChild(
  sub: SubcommandSpec,
  args: readonly string[],
  child: FamilyChild,
): Promise<0 | 1 | 2> {
  return runChild({
    step: `machine ${sub.name}`,
    argv: ["machine", sub.name, ...args],
    env: child.env,
    stdin: sub.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
  });
}

/** Worker side: run the module of one subcommand and resolve to its code. */
export async function runMachineModule(
  subcommand: string,
  args: readonly string[],
  run: WorkerRun,
): Promise<number> {
  const { env, io, versionRoot } = run;
  switch (subcommand) {
    case "playwright-mcp": {
      const { main, runCli } = await import("../../playwright-mcp.ts");
      return main([], {
        run: runCli,
        env,
        now: () => new Date(),
        repoRoot: versionRoot,
        out: io.out,
        err: io.err,
      });
    }
    case "doctor-shell": {
      const { doctorShell } = await import("../../doctor-shell.ts");
      return doctorShell({ argv: args, env, platform: process.platform, io });
    }
    default:
      io.err("crewrig machine: the subcommand has no module.");
      return 2;
  }
}
