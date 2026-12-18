// switch-chroma.ts — the ChromaDB step of the switch transaction (issue #2382, proposal 2). A supervised
// ChromaDB (a LaunchAgent on macOS, a systemd user unit on Linux) is regenerated and reloaded through the
// setup's installer, `installChromaDaemon`, so its interpreter follows the running Node.js. The step runs
// before the MCP daemon: the MCP launcher waits on ChromaDB. A machine without a supervised unit is left
// alone; start-chroma-server.ts runs ChromaDB unsupervised and is not touched here.

import { existsSync } from "node:fs";
import { detectMempalacePython } from "../mempalace-python.ts";
import { installChromaDaemon } from "../setup/chroma-install.ts";
import type { ChromaInstallResult } from "../setup/chroma-types.ts";
import { createSpawner } from "../setup/spawner.ts";
import { plistPathFor } from "./launchd.ts";
import { serviceNames } from "./names.ts";
import { unitPathFor } from "./systemd.ts";

export interface ChromaSwitch {
  readonly repoDir: string;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  readonly io: { readonly out: (line: string) => void; readonly err: (line: string) => void };
  /** Test seam; the default runs `installChromaDaemon` on the context of this switch. */
  readonly installChroma?: () => Promise<ChromaInstallResult>;
}

/** The supervisor definition of ChromaDB on this platform; undefined where none is supervised here. */
function supervisorDefinition(
  o: Pick<ChromaSwitch, "env" | "home" | "platform">,
): string | undefined {
  const names = serviceNames("chroma", o.env);
  if (o.platform === "darwin") return plistPathFor(names, o.home);
  if (o.platform === "linux") return unitPathFor(names, o.home);
  return undefined;
}

/**
 * Regenerate and reload the supervised ChromaDB when one is installed. True when none is installed or the
 * daemon is serving. False after the message: the caller stops before any assistant is switched (R5).
 */
export async function switchChroma(o: ChromaSwitch): Promise<boolean> {
  const definition = supervisorDefinition(o);
  if (definition === undefined || !existsSync(definition)) return true;
  const install = o.installChroma ?? (() => installOnContext(o));
  if ((await install()).ok) return true;
  o.io.out("");
  o.io.out("ERROR: the ChromaDB daemon is not serving — no assistant has been switched.");
  o.io.out("       The MCP daemon waits on ChromaDB: switching the assistants to it now");
  o.io.out(
    "       would leave every session waiting (R5: fail visibly, never fall back silently).",
  );
  return false;
}

/** The setup's installer on the context and spawner of this switch. */
function installOnContext(o: ChromaSwitch): Promise<ChromaInstallResult> {
  return installChromaDaemon({
    ctx: {
      io: { out: o.io.out, err: o.io.err, errRaw: (text) => o.io.err(text) },
      env: o.env,
      platform: o.platform,
      home: o.home,
      repoDir: o.repoDir,
    },
    spawn: createSpawner({ env: o.env, platform: o.platform, repoDir: o.repoDir }),
    python: o.env["MEMPALACE_PYTHON"] || detectMempalacePython(o.env),
  });
}
