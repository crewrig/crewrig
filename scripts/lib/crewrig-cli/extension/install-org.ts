// install-org.ts — the organization part of `extension install` (spec 0334 R4, R10, R11): the names resolved to their lock entries, and the run
// with organization extensions, from the preparation to the placement of each assistant. install.ts keeps the order of the flow; this module
// holds the steps that only an organization run takes.

import readline from "node:readline";

import { ioOf } from "./context.ts";
import { askConsent, declaredLines, type HookLine } from "./org/consent.ts";
import { declaredServers } from "./org/declared.ts";
import {
  INTERRUPTED_PREPARING,
  interruptedBefore,
  startInterrupt,
  type Interrupt,
} from "./org/interrupt.ts";
import { placeFor } from "./org/placement.ts";
import { prepareOrg, type Prepared } from "./org/prepare.ts";
import type { LockedExtension, OrgSource } from "./org/source.ts";
import { lockedNamed } from "./org/source.ts";
import { placeCoreFor, type CoreScope } from "./install-core.ts";
import type { ExtensionCli } from "../runtime/families.ts";
import type { ExtensionRequest } from "./index.ts";
import type { Extension, Trees } from "./trees.ts";

type InstallRequest = Extract<ExtensionRequest, { readonly subcommand: "install" }>;

/** The organization part of a run: its source and the locked extensions the names select. */
export interface OrgPart {
  readonly source: OrgSource;
  readonly selected: readonly LockedExtension[];
}

export const quoted = (names: readonly string[]): string =>
  names.map((name) => `'${name}'`).join(", ");

/** The organization names of a run, each resolved to its lock entry; a refusal names the name, the clash or the names available. */
export function resolveLocked(
  source: OrgSource,
  names: readonly string[],
  coreNames: ReadonlySet<string>,
  trees: Trees,
  all: boolean,
):
  | { readonly ok: true; readonly selected: readonly LockedExtension[] }
  | { readonly ok: false; readonly message: string } {
  const unknown: string[] = [];
  const chosen: LockedExtension[] = [];
  if (all) chosen.push(...source.locked);
  else {
    for (const name of names) {
      const entry = lockedNamed(source, name);
      if (entry !== undefined) chosen.push(entry);
      else if (!coreNames.has(name)) unknown.push(name);
    }
  }
  if (unknown.length > 0) {
    const available = [
      ...new Set([
        ...trees.extensions.map((extension) => extension.name),
        ...source.locked.map((entry) => entry.name),
      ]),
    ];
    return {
      ok: false,
      message: `no extension named ${quoted(unknown)} is published here; available extensions: ${available.length > 0 ? available.join(", ") : "none"}.`,
    };
  }
  const clash = chosen.find((entry) => coreNames.has(entry.name));
  if (clash !== undefined) {
    return {
      ok: false,
      message: `'${clash.name}' is held by a core or library extension of this version and by the organization lock; the clash is refused (spec 0334 R4).`,
    };
  }
  return { ok: true, selected: chosen };
}

interface OrgRun {
  readonly org: OrgPart;
  readonly picked: readonly Extension[];
  readonly present: readonly ExtensionCli[];
  readonly scope: CoreScope;
  readonly home: string;
  readonly staging: string;
  readonly yaml: unknown;
}

/** The whole run with organization extensions: prepare, consent, then place for each assistant (spec 0334 R10, R11). */
export async function installWithOrg(request: InstallRequest, run: OrgRun): Promise<0 | 1 | 2> {
  // The interrupt is the run's own: a Ctrl-C at any prompt or step stops the run before its next write (review i2-F1).
  const interrupt = startInterrupt();
  try {
    return await installSteps(request, run, interrupt);
  } finally {
    interrupt.stop();
  }
}

async function installSteps(
  request: InstallRequest,
  run: OrgRun,
  interrupt: Interrupt,
): Promise<0 | 1 | 2> {
  const { org, scope } = run;
  const io = ioOf(scope.run);
  const prepared = await prepareOrg({
    source: org.source,
    selected: org.selected,
    clis: run.present,
    home: run.home,
    env: scope.run.env,
    platform: process.platform,
    io,
    yaml: scope.yaml,
    versionRoot: scope.run.versionRoot,
    staging: run.staging,
    stopped: () => interrupt.raised(),
  });
  if (!prepared.ok) {
    scope.run.io.err(`Error: ${interrupt.raised() ? INTERRUPTED_PREPARING : prepared.message}`);
    return 1;
  }
  for (const item of prepared.value.extensions)
    for (const line of item.skipped) scope.run.io.out(line);

  const consent = await consentTo(request, prepared.value, scope, interrupt);
  if (!consent.ok) return consent.status;
  const place = org.source.place;
  if (place === undefined && org.selected.length > 0) {
    scope.run.io.err(
      "Error: the publication place of the declarations is not known; nothing was placed.",
    );
    return 1;
  }
  for (const cli of run.present) {
    // Nothing is written for an assistant once the run is interrupted; the copies already placed are listed above (R10).
    if (interrupt.raised()) {
      scope.run.io.err(`Error: ${interruptedBefore(cli)}.`);
      return 1;
    }
    const failed = await placeCoreFor(cli, run.picked, scope);
    if (failed !== undefined) {
      scope.run.io.err(`[FAILED] ${cli}: ${failed}`);
      return 1;
    }
    const placed =
      place === undefined
        ? { ok: true as const, placed: [] }
        : placeFor({
            prepared: prepared.value,
            consented: consent.consented,
            cli,
            home: run.home,
            env: scope.run.env,
            platform: process.platform,
            io,
            publication: place,
            say: (line) => scope.run.io.out(line),
            stopped: () => interrupt.raised(),
          });
    // The copies that completed are reported even when a later one fails, so that the caller knows what is installed (spec 0334 R10).
    const names = [...run.picked.map((extension) => extension.name), ...placed.placed];
    if (names.length > 0) scope.run.io.out(`[INSTALLED] ${cli}: ${names.join(", ")}`);
    if (!placed.ok) {
      scope.run.io.err(`[FAILED] ${cli}: ${placed.message}`);
      return 1;
    }
  }
  return 0;
}

/**
 * The answer to one question: the line typed, or "" when the input closes before it (spec 0334 R11). An interrupt closes the
 * interface too, so the question ends and the caller sees the interrupt; the question is not left open.
 */
function answerOf(rl: readline.Interface, question: string, interrupt: Interrupt): Promise<string> {
  return new Promise<string>((resolve) => {
    const onClose = (): void => resolve("");
    rl.once("close", onClose);
    const unsubscribe = interrupt.onRaise(() => rl.close());
    rl.question(question, (answer) => {
      rl.off("close", onClose);
      unsubscribe();
      resolve(answer);
    });
  });
}

/**
 * The consent of the run (spec 0334 R11): every organization extension that would be placed for an assistant asks, with what it declares
 * printed first. The extensions that may be placed, or the usage error of a run with no terminal and no `--allow-code`.
 */
async function consentTo(
  request: InstallRequest,
  prepared: Prepared,
  scope: CoreScope,
  interrupt: Interrupt,
): Promise<
  | { readonly ok: true; readonly consented: ReadonlySet<string> }
  | { readonly ok: false; readonly status: 1 | 2 }
> {
  const pending = new Map<string, readonly string[]>();
  for (const item of prepared.extensions) {
    if (item.builds.length === 0) continue;
    const hooks: HookLine[] = item.builds.flatMap((build) =>
      build.hooks.map((hook) => ({ cli: build.cli, event: hook.event, command: hook.command })),
    );
    const { name, version } = item.locked;
    pending.set(name, declaredLines(name, version, hooks, declaredServers(item.verified.manifest)));
  }
  const interactive = process.stdin.isTTY === true;
  const rl =
    pending.size > 0 && !request.allowCode && interactive
      ? readline.createInterface({ input: process.stdin, output: process.stderr })
      : undefined;
  // The end of the input (Ctrl-D, or a closed pipe) is an answer of no, for this question and every later one (spec 0334 R11).
  let ended = false;
  rl?.on("close", () => {
    ended = true;
  });
  // Ctrl-C at the question is an interrupt of the run, not an answer of no: readline would otherwise re-raise it (review i2-F1).
  rl?.on("SIGINT", () => interrupt.raise());
  try {
    const answer = await askConsent({
      pending,
      // No caller gives consent in this run: a forced extension (spec B of #2665) names its consent here instead.
      implied: new Set<string>(),
      allowCode: request.allowCode,
      interactive,
      print: (line) => scope.run.io.out(line),
      interrupted: () => interrupt.raised(),
      ask: (question) =>
        rl === undefined || ended || interrupt.raised()
          ? Promise.resolve("")
          : answerOf(rl, question, interrupt),
    });
    if (!answer.ok) {
      scope.run.io.err(`Error: ${answer.message}`);
      return { ok: false, status: "interrupted" in answer ? 1 : 2 };
    }
    return { ok: true, consented: answer.consented };
  } finally {
    rl?.close();
  }
}
