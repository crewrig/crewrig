// backend.ts — the calendar-trigger backend contract and its platform selection (spec 0258
// requirement 15).
//
// One interface, three implementations (launchd.ts, systemd.ts, schtasks.ts), each exporting
// `createScheduleBackend()`. The backends are additive: they never start the job at install.
// The module of a platform is loaded lazily, so a platform never loads another's code.

import { UnsupportedOsError, backendKindFor } from "./definitions.ts";
import type { BackendKind } from "./definitions.ts";
import { servicePlatform } from "./manager.ts";
import type { ScheduleNames } from "./names.ts";
import type { ScheduleSpec } from "./spec.ts";

/** The outcome of an operation that changes the registration or the process. */
export type Outcome =
  | { readonly ok: true; readonly detail?: string }
  | { readonly ok: false; readonly reason: string };

export type ProbeResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly capability: string; readonly detail: string };

/** What an uninstall did: `absent` when there was nothing, else the file or task removed. */
export type UninstallOutcome = Outcome & {
  readonly removedPath?: string;
  readonly absent?: boolean;
};

/** One rendered definition: where it goes (a path, or the task path) and its text. */
export interface RenderedFile {
  readonly label: string;
  readonly text: string;
}

export interface ScheduleBackend {
  readonly kind: BackendKind;
  /** Can this machine register a calendar job at all? */
  probe(): ProbeResult;
  /** The definitions an install would write, without writing or spawning anything. */
  render(names: ScheduleNames, spec: ScheduleSpec): readonly RenderedFile[];
  /** Register the job (replace-on-reinstall is `uninstall` then `install`, by the caller). Never starts it. */
  install(names: ScheduleNames, spec: ScheduleSpec): Outcome;
  uninstall(names: ScheduleNames): UninstallOutcome;
}

/** Loads the implementation module of a backend; a seam for tests. */
export type ScheduleBackendLoader = (kind: BackendKind) => Promise<unknown>;

/** One literal import per platform: only the module of the chosen one is loaded. */
const loadModule: ScheduleBackendLoader = (kind) => {
  if (kind === "launchd") return import("./launchd.ts");
  return kind === "systemd" ? import("./systemd.ts") : import("./schtasks.ts");
};

function isScheduleBackend(value: unknown): value is ScheduleBackend {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["kind"] === "string" &&
    ["probe", "render", "install", "uninstall"].every((name) => typeof record[name] === "function")
  );
}

/**
 * The calendar backend of `platform` (default: `servicePlatform()`). Throws `UnsupportedOsError`
 * on any other platform and `Error` when the module does not export a conforming
 * `createScheduleBackend`.
 */
export async function selectScheduleBackend(
  platform: string = servicePlatform(),
  load: ScheduleBackendLoader = loadModule,
): Promise<ScheduleBackend> {
  const kind = backendKindFor(platform);
  if (kind === null) throw new UnsupportedOsError(platform);
  const mod = await load(kind);
  const factory =
    typeof mod === "object" && mod !== null
      ? (mod as Record<string, unknown>)["createScheduleBackend"]
      : null;
  if (typeof factory !== "function") {
    throw new Error(`schedule backend ${kind}: no createScheduleBackend export`);
  }
  const backend: unknown = Reflect.apply(factory, undefined, []);
  if (!isScheduleBackend(backend) || backend.kind !== kind) {
    throw new Error(
      `schedule backend ${kind}: createScheduleBackend did not return a ${kind} backend`,
    );
  }
  return backend;
}
