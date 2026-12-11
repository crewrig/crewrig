// mempalace.ts — the `mempalace` family (spec 0319 R2, row mempalace-operations). The parent side starts a subcommand's
// worker through child.ts. The worker side calls the module that the task-form entry of the same subcommand calls
// (scripts/doctor-mempalace.ts and the others, which the archive does not ship), with the version root as the
// repository root (R3). Nothing here reads or prints the token: the service modules own the owner-only token file (R7).

import { homedir } from "node:os";
import path from "node:path";
import { runChild } from "./child.ts";
import type { SubcommandSpec } from "./families.ts";
import type { Writer } from "./writer.ts";

export interface WorkerIo {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

export interface MempalaceChild {
  readonly env: NodeJS.ProcessEnv;
  readonly stdout: Writer;
  readonly stderr: Writer;
}

/** Parent side: run one subcommand in its worker and resolve to the launcher code of the step (R3, R4). */
export function runMempalaceChild(
  sub: SubcommandSpec,
  args: readonly string[],
  child: MempalaceChild,
): Promise<0 | 1 | 2> {
  return runChild({
    step: `mempalace ${sub.name}`,
    argv: ["mempalace", sub.name, ...args],
    env: child.env,
    stdin: sub.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
  });
}

export interface MempalaceRun {
  /** The root of the running version, as the worker derives it from its own location. */
  readonly versionRoot: string;
  readonly env: NodeJS.ProcessEnv;
  readonly io: WorkerIo;
}

/** Worker side: run the module of one subcommand and resolve to its code. */
export async function runMempalaceModule(
  subcommand: string,
  args: readonly string[],
  run: MempalaceRun,
): Promise<number> {
  const { env, io, versionRoot } = run;
  const { servicePlatform } = await import("../../service/exec.ts");
  const platform = servicePlatform(env);
  switch (subcommand) {
    case "doctor": {
      const { doctorMempalace } = await import("../../service/doctor-run.ts");
      return doctorMempalace({
        env,
        scriptDir: path.join(versionRoot, "scripts"),
        platform,
        io: { out: io.out },
      });
    }
    case "status": {
      const { statusMcp } = await import("../../service/mcp-status.ts");
      return statusMcp({ env, repoRoot: versionRoot, platform, io });
    }
    case "switch-http":
    case "rotate-token": {
      const { runSwitch } = await import("../../service/switch-transaction.ts");
      return runSwitch({
        rotate: subcommand === "rotate-token",
        repoDir: versionRoot,
        env,
        home: homedir(),
        platform,
        io,
      });
    }
    case "repair": {
      const { runRepair } = await import("../../service/repair.ts");
      return runRepair({ argv: args, env, home: homedir(), io });
    }
    case "stop": {
      const { stopMcp } = await import("../../service/mcp-lifecycle.ts");
      return stopMcp({ env, platform, io });
    }
    case "uninstall-daemon": {
      const { uninstallMcp } = await import("../../service/mcp-lifecycle.ts");
      return uninstallMcp({ env, platform, io });
    }
    default:
      io.err("crewrig mempalace: the subcommand has no module.");
      return 2;
  }
}
