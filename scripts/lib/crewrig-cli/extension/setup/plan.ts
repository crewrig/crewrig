// plan.ts — the pure decisions of the organization extensions step of `setup` (spec 0335 R1 to R10): which extensions are offered for the
// selected assistant, which copies are installed from the publication place, the lines of the copies the step leaves alone, the checklist's
// defaults, and what each extension needs once the checklist is answered. It reads nothing and writes nothing: step.ts performs the decisions.

import type { PublicationPlace } from "../../author/extensions/declarations.ts";
import type { CopyState } from "../org/current.ts";
import { copyIn, type AssistantRecord, type RecordedCopy } from "../org/record.ts";
import { supportedBy, type LockedExtension, type OrgSource } from "../org/source.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { escapeLine } from "../../runtime/writer.ts";

/** One offered extension: the lock's entry, what the assistant holds for it from this place, and what is refused for it. */
export interface Offered {
  readonly locked: LockedExtension;
  readonly forced: boolean;
  /** The name is held by a core or library extension of this version too (spec 0334 R4): placing it is refused. */
  readonly clash: boolean;
  /** The copy recorded for this name from the publication place of the declarations, if any. */
  readonly installed: RecordedCopy | undefined;
  /** The copy recorded for this name from another publication place, if any: placing it is refused (spec 0335 R10). */
  readonly foreign: RecordedCopy | undefined;
}

export interface Plan {
  readonly offered: readonly Offered[];
  /** The lines printed before the checklist: the copies left alone (R10) and the forced names that are not offered (R4). */
  readonly lines: readonly string[];
}

/** The place as the text the run prints: `forge host/repository`, each value escaped (the record it comes from is not validated). */
export function placeText(place: {
  readonly forge: string;
  readonly host: string;
  readonly repository: string;
}): string {
  return `${escapeLine(place.forge)} ${escapeLine(place.host)}/${escapeLine(place.repository)}`;
}

/** Whether a recorded copy comes from `place` (the same forge, host and repository). */
export function samePlace(copy: RecordedCopy, place: PublicationPlace | undefined): boolean {
  return (
    place !== undefined &&
    copy.publication.forge === place.forge &&
    copy.publication.host === place.host &&
    copy.publication.repository === place.repository
  );
}

/**
 * Whether the copy a record holds is the locked one, intact and still registered where the assistant can be asked (spec 0335 R6): the
 * version and digest match, its files match the record, the copy can be checked, and the assistant does not list it as disabled.
 */
export function upToDate(copy: RecordedCopy, locked: LockedExtension, state: CopyState): boolean {
  if (copy.version !== locked.version || copy.artifactSha256 !== locked.sha256) return false;
  if (!copy.checkable || !state.present || state.files === undefined) return false;
  if (state.registered === false) return false;
  const now = Object.entries(state.files);
  const recorded = Object.entries(copy.files);
  return now.length === recorded.length && now.every(([rel, digest]) => copy.files[rel] === digest);
}

/** The checklist and the lines of `cli` for the run: the offered extensions, and what is left alone. */
export function planOf(input: {
  readonly cli: ExtensionCli;
  readonly source: OrgSource;
  readonly record: AssistantRecord | undefined;
  readonly coreNames: ReadonlySet<string>;
}): Plan {
  const { cli, source, record, coreNames } = input;
  const place = source.place;
  const lines: string[] = [];
  const forced = new Set(source.forced);
  const locks = new Map(source.locked.map((entry) => [entry.name, entry] as const));
  const supports = (name: string): boolean => {
    const entry = locks.get(name);
    if (entry === undefined) return false;
    const own = source.local.find((extension) => extension.name === name)?.assistants;
    return supportedBy(own, source.declared).includes(cli);
  };

  const offered: Offered[] = [];
  for (const locked of source.locked) {
    if (!supports(locked.name)) continue;
    const copy = copyIn(record, locked.name);
    const fromHere = copy !== undefined && samePlace(copy, place);
    offered.push({
      locked,
      forced: forced.has(locked.name),
      clash: coreNames.has(locked.name),
      installed: fromHere ? copy : undefined,
      foreign: copy !== undefined && !fromHere ? copy : undefined,
    });
  }

  // A copy the step does not offer is left as it is, and the line says which of the three reasons applies (spec 0335 R10).
  for (const [name, copy] of Object.entries(record?.extensions ?? {})) {
    if (offered.some((item) => item.locked.name === name)) continue;
    const reason = !locks.has(name)
      ? "the lock no longer holds it"
      : !supports(name)
        ? `the lock no longer supports ${cli}`
        : `it was published from ${placeText(copy.publication)}, not from ${place === undefined ? "no place" : placeText(place)}`;
    lines.push(
      `${escapeLine(name)}: the ${cli} copy is left as it is, since ${reason}; nothing is removed or changed for it.`,
    );
  }
  for (const name of source.forced) {
    if (offered.some((item) => item.locked.name === name)) continue;
    const why = locks.has(name)
      ? `not supported by ${cli}`
      : "not published here (not in the lock)";
    lines.push(`${escapeLine(name)}: forced, but ${why}; it is not installed.`);
  }
  return { offered, lines };
}
