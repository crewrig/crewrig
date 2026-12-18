// chroma-launchd.ts — the launchd registration of the ChromaDB agent for `installChromaDaemon` (issue #2382).
// A loaded agent is kept when launchd holds the program its rewritten plist names, and reloaded (`bootout`
// then `bootstrap`) when it holds another one, so a removed Node.js does not outlive the install. The
// service manager is spawned through the `Spawner` seam of the install.

import { existsSync } from "node:fs";

import type { ChromaInstallArgs } from "./chroma-types.ts";
import type { Spawner } from "./context.ts";
import {
  definitionProgramAt,
  heldProgram,
  loadedDefinitionIsStale,
  reloadedLine,
  retryBootstrap,
} from "../service/launchd-program.ts";
import { CHROMA_LABEL_DEFAULT } from "../service/names.ts";

function launchdLoaded(spawn: Spawner, exe: string, label: string): boolean {
  return spawn([exe, "list"]).stdout.includes(label);
}

export function loadLaunchd(args: ChromaInstallArgs, exe: string, target: string): boolean {
  const { ctx, spawn } = args;
  if (launchdLoaded(spawn, exe, CHROMA_LABEL_DEFAULT)) return refreshLaunchd(args, exe, target);
  if (spawn([exe, "load", "-w", target]).status !== 0) {
    ctx.io.out("  ERROR: launchctl load failed.");
    return false;
  }
  ctx.io.out(`  Loaded launchd agent: ${CHROMA_LABEL_DEFAULT}`);
  return true;
}

/**
 * A loaded agent is reloaded only when launchd holds another program than the rewritten definition names
 * (issue #2382): `bootout` then `bootstrap` of the plist; an identical one is kept, with no restart.
 */
function refreshLaunchd(args: ChromaInstallArgs, exe: string, target: string): boolean {
  const { ctx, spawn } = args;
  const uid = process.getuid?.() ?? 0;
  const held = heldProgram(spawn([exe, "print", `gui/${uid}/${CHROMA_LABEL_DEFAULT}`]).stdout);
  const definition = definitionProgramAt(target);
  if (!loadedDefinitionIsStale(definition, held, existsSync)) {
    ctx.io.out("  launchd agent already loaded — skipping load.");
    return true;
  }
  spawn([exe, "bootout", `gui/${uid}/${CHROMA_LABEL_DEFAULT}`]);
  if (!retryBootstrap(() => spawn([exe, "bootstrap", `gui/${uid}`, target]).status === 0)) {
    ctx.io.out("  ERROR: launchctl bootstrap failed.");
    return false;
  }
  ctx.io.out(reloadedLine(CHROMA_LABEL_DEFAULT, held, definition));
  return true;
}
