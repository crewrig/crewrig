// step.ts — the organization extensions step of `setup` (spec 0335 R1 to R10): the checklist, the consent to each extension that would be
// placed, the removal of the unticked copies and the placement of the others. The step runs after the install record (flow.ts), so a Ctrl-C
// at one of its questions leaves the record of every earlier step complete; every question comes before the first write of an extension,
// and each extension fails on its own (R8). A Ctrl-C settles the waiting question and ends the run with status 1, with nothing installed or
// removed for the extensions; no SIGINT listener exists at any other point (spec 0334 R11).

import type { StepEnv, StepFn } from "../../../setup/descriptor.ts";
import { SetupExit } from "../../../setup/exit.ts";
import { EXTENSIONS_ID, extensionConsentId } from "../../../setup/prompt-ids.ts";
import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { escapeLine } from "../../runtime/writer.ts";
import { copyStateOf } from "../org/current.ts";
import { CONSENT_STATEMENT, declaredLines, type HookLine } from "../org/consent.ts";
import { declaredServers } from "../org/declared.ts";
import { placeFor } from "../org/placement.ts";
import {
  forgeClientOf,
  prepareOrg,
  removalHint,
  type PreparedExtension,
  type Prepared,
} from "../org/prepare.ts";
import { removeCopy } from "../org/remove.ts";
import type { AssistantRecord, RecordedCopy } from "../org/record.ts";
import type { OrgSource } from "../org/source.ts";
import { placeText, planOf, upToDate, type Offered } from "./plan.ts";

/** What the step reads before the run, and the checks it repeats on the way (spec 0335 R1, R8). */
export interface ExtensionsStepInput {
  readonly cli: ExtensionCli;
  /** The organization reading, when it has no fault. */
  readonly source: OrgSource | undefined;
  /** Faults that refuse every change of the run, each naming its file (spec 0335 R8); the step names them and fails. */
  readonly faults: readonly string[];
  /** The record of `cli`, read before the run. */
  readonly record: AssistantRecord | undefined;
  /** The core and library extension names of this version (spec 0334 R4). */
  readonly coreNames: ReadonlySet<string>;
  /** Whether the assistant is on this machine, read before the run creates its folders (spec 0335 F2). */
  readonly present: boolean;
  readonly yaml: unknown;
}

const CLI_LABEL: Readonly<Record<ExtensionCli, string>> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  copilot: "Copilot CLI",
  antigravity: "Antigravity CLI",
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The answer to one question, with whether Ctrl-C settled it: the listener exists only while the question waits (spec 0334 R11), so no other
 * point swallows the signal.
 */
async function interruptible<T>(
  ask: (signal: AbortSignal) => Promise<T>,
): Promise<{ readonly value: T; readonly interrupted: boolean }> {
  const controller = new AbortController();
  const onSignal = (): void => controller.abort();
  process.on("SIGINT", onSignal);
  try {
    const value = await ask(controller.signal);
    return { value, interrupted: controller.signal.aborted };
  } finally {
    process.off("SIGINT", onSignal);
  }
}

function checklistLine(index: number, item: Offered, ticked: boolean): string {
  const notes: string[] = [];
  if (item.forced) notes.push("forced");
  if (item.installed !== undefined) notes.push(`installed ${item.installed.version}`);
  if (item.foreign !== undefined)
    notes.push("installed from another publication place: refused if ticked");
  if (item.clash) notes.push("held by a core or library extension: refused if ticked");
  const tail = notes.length > 0 ? ` (${notes.join("; ")})` : "";
  return `  ${index}) [${ticked ? "x" : " "}] ${escapeLine(item.locked.name)} ${escapeLine(item.locked.version)}${tail}`;
}

/** The hooks and servers of a prepared copy, as the consent prints them (spec 0334 R11). */
function declaredOf(prepared: PreparedExtension): readonly string[] {
  const hooks: HookLine[] = prepared.builds.flatMap((build) =>
    build.hooks.map((hook) => ({ cli: build.cli, event: hook.event, command: hook.command })),
  );
  return declaredLines(
    prepared.locked.name,
    prepared.locked.version,
    hooks,
    declaredServers(prepared.verified.manifest),
  );
}

/** The step of `setup` for one assistant: the runner the flow registers under `org-extensions`. */
export function orgExtensionsStep(input: ExtensionsStepInput): StepFn {
  return (env) => runExtensions(input, env);
}

async function runExtensions(input: ExtensionsStepInput, env: StepEnv): Promise<void> {
  const { cli, source, record, coreNames, present, yaml } = input;
  const { ctx, state, session } = env;
  const io = ctx.io;
  const fail = (message: string): void => {
    state.extensionFailures.push(`crewrig setup: ${message}`);
  };
  const interrupted = (): never => {
    io.err(
      "Setup interrupted at the organization extensions; nothing was installed or removed for them.",
    );
    throw new SetupExit(1, "Setup interrupted at the organization extensions");
  };

  if (input.faults.length > 0) {
    for (const fault of input.faults)
      fail(`${fault}; no organization extension is installed or removed`);
    return;
  }
  if (source === undefined || ctx.org === undefined) return;
  const orgDir = ctx.org.dir;
  const home = ctx.home;
  const platform = ctx.platform;
  const label = CLI_LABEL[cli];

  if (!present) {
    io.out(
      `crewrig setup: ${label} is not present on this machine; no organization extension is installed or removed.`,
    );
    return;
  }
  const plan = planOf({ cli, source, record, coreNames });
  for (const line of plan.lines) io.out(line);
  if (plan.offered.length === 0) return;

  // The checklist: one list, the forced and installed copies ticked (spec 0335 R2). The answer is a set, or the list kept as shown.
  const defaults = plan.offered.filter((item) => item.forced || item.installed !== undefined);
  const keep = defaults.map((item) => item.locked.name);
  io.out(`Organization extensions for ${label}:`);
  plan.offered.forEach((item, index) =>
    io.out(checklistLine(index + 1, item, keep.includes(item.locked.name))),
  );
  const answer = await interruptible((signal) =>
    session.chooseSet({
      id: EXTENSIONS_ID,
      header:
        "Keep ticked: numbers or names, separated by commas; none for no optional extension; an empty line keeps the list as shown:",
      items: plan.offered.map((item) => item.locked.name),
      keep,
      signal,
    }),
  );
  if (answer.interrupted || answer.value.kind === "interrupted") interrupted();
  let chosen: readonly string[] = keep;
  if (answer.value.kind === "set") chosen = answer.value.names;
  else if (env.deps.stdin.isTTY !== true) {
    io.out(
      `extensions: no answer on a run without a terminal; the list is kept as shown. Give --answer extensions=<names> or --answer extensions=none to choose.`,
    );
  }
  const ticked = new Set(
    plan.offered
      .filter((item) => item.forced || chosen.includes(item.locked.name))
      .map((item) => item.locked.name),
  );

  // The checks of each ticked extension, its consent and its download, one extension at a time (spec 0335 R4, R5, R8).
  const place = source.place;
  const client = place === undefined ? undefined : forgeClientOf(place, ctx.env);
  const placements: {
    readonly name: string;
    readonly version: string;
    readonly publication: PublicationPlace;
    readonly prepared: Prepared;
  }[] = [];
  const removals: { readonly name: string; readonly copy: RecordedCopy }[] = [];
  let stated = false;
  for (const item of plan.offered) {
    const name = item.locked.name;
    try {
      if (!ticked.has(name)) {
        if (item.installed !== undefined) removals.push({ name, copy: item.installed });
        continue;
      }
      if (item.foreign !== undefined) {
        const here = place === undefined ? "no publication place" : placeText(place);
        const reason = `${name} is recorded for ${placeText(item.foreign.publication)}, not for ${here}; remove that copy first`;
        fail(`${reason}${removalHint(record, name, home, cli)}; nothing was written`);
        continue;
      }
      if (item.clash) {
        fail(
          `${name}: held by a core or library extension of this version and by the organization lock; the clash is refused (spec 0334 R4)`,
        );
        continue;
      }
      if (item.installed !== undefined) {
        const held = copyStateOf({ cli, home, name, env: ctx.env, platform, cwd: orgDir });
        if (upToDate(item.installed, item.locked, held)) {
          io.out(
            `${name}: up to date at ${escapeLine(item.locked.version)}; nothing is downloaded or changed.`,
          );
          continue;
        }
      }
      if (place === undefined || client === undefined) {
        fail(`${name}: the publication place is not known; nothing was placed`);
        continue;
      }
      const prepared = await prepareOrg({
        source,
        selected: [item.locked],
        clis: [cli],
        home,
        env: ctx.env,
        platform,
        io,
        yaml,
        versionRoot: ctx.repoDir,
        staging: ctx.org.staging,
        cwd: orgDir,
        client,
      });
      if (!prepared.ok) {
        fail(`${name}: ${prepared.message}`);
        continue;
      }
      const only = prepared.value.extensions[0];
      if (only !== undefined) {
        // Said once per run, before the first declarations, forced copies included (spec 0334 R11).
        if (!stated) io.out(CONSENT_STATEMENT);
        stated = true;
        for (const line of declaredOf(only)) io.out(line);
      }
      if (!item.forced) {
        const asked = await interruptible((signal) =>
          session.choose({
            id: extensionConsentId(name),
            header: `Install ${escapeLine(name)} ${escapeLine(item.locked.version)} for ${label}?`,
            options: ["no", "yes"],
            cancel: "decline",
            endReturns: true,
            signal,
          }),
        );
        if (asked.interrupted) interrupted();
        if (asked.value === undefined) {
          fail(
            `${name}: no answer; the ${label} copy stays as it was. Give --answer ${extensionConsentId(name)}=yes or =no`,
          );
          continue;
        }
        if (asked.value !== "yes") {
          io.out(`${escapeLine(name)}: refused; the ${label} copy stays as it was.`);
          continue;
        }
      }
      placements.push({
        name,
        version: item.locked.version,
        publication: place,
        prepared: prepared.value,
      });
    } catch (error) {
      if (error instanceof SetupExit) throw error;
      fail(`${name}: ${errorText(error)}`);
    }
  }

  // Removals come after every question (spec 0335 R5), then the placements, each extension on its own (spec 0335 R8).
  for (const { name, copy } of removals) {
    try {
      const outcome = removeCopy({
        cli,
        home,
        env: ctx.env,
        platform,
        io,
        cwd: orgDir,
        name,
        copy,
        say: (line) => io.out(line),
      });
      if (!outcome.ok) {
        fail(`${name}: ${outcome.message}`);
      } else {
        io.out(
          outcome.value.disabled
            ? `[DISABLED] ${cli}: ${name} (GitHub Copilot CLI keeps it listed as disabled; its files are deleted)`
            : outcome.value.gone
              ? `[REMOVED] ${cli}: ${name} (its folder was already gone; dropped from the record)`
              : `[REMOVED] ${cli}: ${name}`,
        );
      }
    } catch (error) {
      fail(`${name}: ${errorText(error)}`);
    }
  }
  for (const placement of placements) {
    try {
      const outcome = placeFor({
        prepared: placement.prepared,
        consented: new Set([placement.name]),
        cli,
        home,
        env: ctx.env,
        platform,
        io,
        publication: placement.publication,
        say: (line) => io.out(line),
        cwd: orgDir,
      });
      if (outcome.ok)
        io.out(
          `[INSTALLED] ${cli}: ${escapeLine(placement.name)} ${escapeLine(placement.version)}`,
        );
      else fail(`${placement.name}: ${outcome.message}`);
    } catch (error) {
      fail(`${placement.name}: ${errorText(error)}`);
    }
  }
}
