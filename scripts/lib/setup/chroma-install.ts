// chroma-install.ts — `install_chroma_daemon` and `install_daemon_supervisor` of retired scripts/lib/common.sh
// in TypeScript (spec 0256 requirement 25, as amended, deviation (n)). The dispatcher prints
// the shell's header, creates the MemPalace home, then installs the supervisor unit of the platform:
// a launchd LaunchAgent on macOS, a systemd user unit on Linux, and on win32 the scheduled task of
// `chroma-install-win.ts`, called before anything is printed because it prints its own header and
// creates the home (no `unsupported OS` line there). A failure returns `{ ok: false }` after the
// install's own `ERROR:` lines; the caller exits 1 and no later step runs.
//
// The service managers are spawned through the `Spawner` seam, never directly: the executable is the
// one `service/exec.ts` `executableFor` names (so `CREWRIG_TEST_SERVICE_BIN_DIR` stubs apply) and the
// platform honours `CREWRIG_TEST_SERVICE_PLATFORM`. The verb pairs are the shell's (`launchctl load -w`,
// `systemctl --user enable --now`). The health check polls the heartbeat of `status-chroma-server`
// (`statusChroma` of service/chroma-state.ts) for 15 seconds in 0.3 second steps, on an injectable clock.
//
// Linux without a user service manager (a container, WSL without systemd): before the unit is enabled,
// `systemctl --user show-environment` classifies the machine — `systemctl` absent (spawner status 127),
// user manager unavailable (no user bus, PID 1 not systemd) or ready. In the first two cases the install
// says which one it is and falls back to the supported detached start (`startChroma`, what
// `node scripts/start-chroma-server.ts` runs: idempotent, not supervised, gone after a reboot) instead of
// aborting the whole setup. A manager that is ready but refuses `enable --now` stays a hard failure (a
// real error a silent unsupervised start would mask), now with systemctl's own message and the manual
// start command. A fallback that does not bring the daemon up also stops the install, with that command.

import { existsSync, statSync } from "node:fs";
import { mkdirSync } from "node:fs";
import path from "node:path";

import type { ChromaInstallArgs, ChromaInstallCtx, ChromaInstallResult } from "./chroma-types.ts";
import { materialiseChromaUnit } from "./chroma-unit.ts";
import type { Spawner } from "./context.ts";
import { statusChroma } from "../service/chroma-state.ts";
import { startChroma } from "../service/chroma-launch.ts";
import type { StartOptions } from "../service/chroma-launch.ts";
import { executableFor, servicePlatform } from "../service/exec.ts";
import { HEALTH_DEADLINE_MS, HEALTH_STEP_MS, ensureMempalaceHome } from "../service/install.ts";
import { plistPathFor } from "../service/launchd.ts";
import {
  definitionProgramAt,
  heldProgram,
  loadedDefinitionIsStale,
  reloadedLine,
  retryBootstrap,
} from "../service/launchd-program.ts";
import { CHROMA_LABEL_DEFAULT, CHROMA_UNIT_DEFAULT, serviceNames } from "../service/names.ts";
import { unitPathFor } from "../service/systemd.ts";

/** Where a health probe writes the diagnostics of `status-chroma-server` (a sink during the poll). */
export interface HealthSink {
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** Does the daemon answer? Writes its status line to `sink`. */
export type HealthProbe = (sink: HealthSink) => Promise<boolean>;

/** Machine seams, injected by tests. */
export interface ChromaInstallSeams {
  readonly health?: HealthProbe;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** The detached start used when no systemd user manager exists; `startChroma` when absent. */
  readonly startDetached?: (options: StartOptions) => Promise<number>;
  /** The Windows installer; loaded from `chroma-install-win.ts` when absent. */
  readonly installWin?: (
    args: ChromaInstallArgs,
  ) => ChromaInstallResult | Promise<ChromaInstallResult>;
}

const NULL_SINK: HealthSink = { out: () => {}, err: () => {} };
const realSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const UNAME: Readonly<Record<string, string>> = {
  freebsd: "FreeBSD",
  openbsd: "OpenBSD",
  netbsd: "NetBSD",
  sunos: "SunOS",
  aix: "AIX",
};

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The platform the install branches on: the seam of `exec.ts` when set (POSIX only), else the context's. */
export function installPlatform(ctx: Pick<ChromaInstallCtx, "env" | "platform">): NodeJS.Platform {
  if (ctx.platform === "win32") return "win32";
  const seam = ctx.env["CREWRIG_TEST_SERVICE_PLATFORM"];
  return seam === undefined || seam === "" ? ctx.platform : servicePlatform(ctx.env);
}

function defaultHealth(ctx: ChromaInstallCtx): HealthProbe {
  return async (sink) => (await statusChroma({ env: ctx.env, io: sink, home: ctx.home })) === 0;
}

/** The shell's `status-chroma-server` poll: `deadline` and `step` in milliseconds. */
async function waitHealthy(
  health: HealthProbe,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  const deadline = now() + HEALTH_DEADLINE_MS;
  while (now() < deadline) {
    if (await health(NULL_SINK)) return true;
    await sleep(HEALTH_STEP_MS);
  }
  return false;
}

interface Unit {
  readonly template: string;
  readonly target: string;
}

async function loadWin(): Promise<NonNullable<ChromaInstallSeams["installWin"]>> {
  const mod = await import("./chroma-install-win.ts");
  return mod.installChromaDaemonWin;
}

function launchdLoaded(spawn: Spawner, exe: string, label: string): boolean {
  return spawn([exe, "list"]).stdout.includes(label);
}

function loadLaunchd(args: ChromaInstallArgs, exe: string, target: string): boolean {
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

/** What `systemctl --user show-environment` says about the user service manager. */
type UserManager =
  | { readonly kind: "ready" }
  | { readonly kind: "absent" }
  | { readonly kind: "unavailable"; readonly detail: string };

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .find((line) => line.trim() !== "")
      ?.trim() ?? ""
  );
}

/** Status 127 is the spawner's "cannot run it"; any other failure is a manager that does not answer. */
function probeUserManager(spawn: Spawner, exe: string): UserManager {
  const res = spawn([exe, "--user", "show-environment"]);
  if (res.status === 0) return { kind: "ready" };
  if (res.status === 127) return { kind: "absent" };
  return { kind: "unavailable", detail: firstLine(res.stderr) };
}

/** The manual start command of the detached fallback (what the diagnostics print). */
function manualStart(ctx: ChromaInstallCtx): string {
  return `node ${path.join(ctx.repoDir, "scripts", "start-chroma-server.ts")}`;
}

/** The plain diagnostic for a machine without a usable user service manager. */
function reportNoUserManager(
  ctx: ChromaInstallCtx,
  manager: Exclude<UserManager, { kind: "ready" }>,
): void {
  if (manager.kind === "absent") {
    ctx.io.out("  WARNING: systemctl not found — this machine has no systemd service manager.");
  } else {
    const why = manager.detail === "" ? "" : ` (${manager.detail})`;
    ctx.io.out(
      `  WARNING: the systemd user manager is not reachable${why} — no user bus or PID 1 is not systemd.`,
    );
  }
  ctx.io.out("           This is typical of a container or of WSL without systemd.");
  ctx.io.out("  Skipping the supervised service; starting the daemon detached instead.");
  ctx.io.out("  It is not supervised and will not restart after a reboot or a logout.");
}

/** `daemon-reload` then `enable --now`; a failure prints systemctl's own message and the manual way out. */
function enableSystemd(args: ChromaInstallArgs, exe: string): boolean {
  const { ctx, spawn } = args;
  for (const verb of [["daemon-reload"], ["enable", "--now", CHROMA_UNIT_DEFAULT]]) {
    const res = spawn([exe, "--user", ...verb]);
    if (res.status === 0) continue;
    const detail = firstLine(res.stderr);
    if (detail !== "") ctx.io.out(`  systemctl: ${detail}`);
    ctx.io.out(`  To run the daemon without the service: ${manualStart(ctx)}`);
    ctx.io.out("  ERROR: systemctl --user enable --now failed.");
    return false;
  }
  ctx.io.out(`  Enabled and started: ${CHROMA_UNIT_DEFAULT}.service`);
  return true;
}

/** How the supervisor ended: registered, absent (detached start needed) or failed. */
type UnitOutcome = "supervised" | "unsupervised" | "failed";

/** Template check, unit materialisation and registration of the supervisor of one POSIX platform. */
function installUnit(args: ChromaInstallArgs, platform: "darwin" | "linux"): UnitOutcome {
  const { ctx } = args;
  const names = serviceNames("chroma", ctx.env);
  const unit: Unit =
    platform === "darwin"
      ? {
          template: path.join(ctx.repoDir, "config", "launchd", `${names.label}.plist`),
          target: plistPathFor(names, ctx.home),
        }
      : {
          template: path.join(ctx.repoDir, "config", "systemd", `${names.unit}.service`),
          target: unitPathFor(names, ctx.home),
        };
  if (!isFile(unit.template)) {
    ctx.io.out(`  ERROR: ${unit.template} missing — daemon supervisor unit not shipped.`);
    return "failed";
  }
  mkdirSync(path.dirname(unit.target), { recursive: true });
  const made = materialiseChromaUnit({
    ctx: { ...ctx, platform },
    template: unit.template,
    target: unit.target,
    python: args.python,
  });
  if (!made.ok) return "failed";
  ctx.io.out(`  Installed: ${unit.target}`);
  if (platform === "darwin") {
    const exe = executableFor("launchctl", platform, ctx.env);
    return loadLaunchd(args, exe, unit.target) ? "supervised" : "failed";
  }
  const exe = executableFor("systemctl", platform, ctx.env);
  // No systemctl at an absolute location is the absent manager, so a ready manager always has a program.
  const manager: UserManager =
    exe === undefined ? { kind: "absent" } : probeUserManager(args.spawn, exe);
  if (manager.kind !== "ready") {
    reportNoUserManager(ctx, manager);
    return "unsupervised";
  }
  return exe !== undefined && enableSystemd(args, exe) ? "supervised" : "failed";
}

/** The supported fallback: the detached start of `start-chroma-server`, on the interpreter of this run. */
async function startUnsupervised(
  args: ChromaInstallArgs,
  seams: ChromaInstallSeams,
): Promise<boolean> {
  const { ctx, python } = args;
  const env =
    python === undefined || python === "" ? ctx.env : { ...ctx.env, MEMPALACE_PYTHON: python };
  const status = await (seams.startDetached ?? startChroma)({
    env,
    repoRoot: ctx.repoDir,
    platform: ctx.platform,
    home: ctx.home,
    io: { out: (line) => ctx.io.out(line), err: (line) => ctx.io.err(line) },
  });
  if (status === 0) return true;
  ctx.io.out("  ERROR: the detached start of the daemon failed.");
  ctx.io.out(`         Start it yourself, then re-run setup: ${manualStart(ctx)}`);
  return false;
}

export async function installChromaDaemon(
  args: ChromaInstallArgs,
  seams: ChromaInstallSeams = {},
): Promise<ChromaInstallResult> {
  const { ctx } = args;
  const platform = installPlatform(ctx);
  // The Windows installer prints the header and creates the MemPalace home itself.
  if (platform === "win32") return await (seams.installWin ?? (await loadWin()))(args);
  ctx.io.out("");
  ctx.io.out("Installing shared ChromaDB HTTP daemon supervisor (issue #98)...");
  const home = ensureMempalaceHome(ctx.home, ctx.env);
  if (!home.ok) {
    for (const line of home.reason.split("\n")) ctx.io.err(line);
    return { ok: false };
  }
  if (platform !== "darwin" && platform !== "linux") {
    ctx.io.out(
      `  ERROR: unsupported OS '${UNAME[platform] ?? platform}' — install the daemon manually.`,
    );
    return { ok: false };
  }
  const unit = installUnit(args, platform);
  if (unit === "failed") return { ok: false };
  if (unit === "unsupervised" && !(await startUnsupervised(args, seams))) return { ok: false };

  // Health check — confirm the daemon answers before any MCP entry is written.
  const health = seams.health ?? defaultHealth(ctx);
  if (await waitHealthy(health, seams.now ?? Date.now, seams.sleep ?? realSleep)) {
    return { ok: true };
  }
  await health({
    out: (line) => ctx.io.out(line),
    err: (line) => ctx.io.err(line),
  });
  ctx.io.out(`  ERROR: daemon '${CHROMA_LABEL_DEFAULT}' did not become healthy.`);
  ctx.io.out(
    `         Inspect logs at ${path.join(ctx.home, ".mempalace", "chroma-server.log")} and retry.`,
  );
  return { ok: false };
}
