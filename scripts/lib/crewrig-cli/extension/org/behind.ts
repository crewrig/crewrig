// behind.ts — the other assistants that `update` names as behind (spec 0335 R11): each copy that an assistant other than the one updated holds
// from the publication place of the declarations, at a version or digest that the lock no longer names for that assistant. An extension the
// lock no longer holds at all is not behind, and a lock entry that no longer supports the assistant names nothing for it. The check reads
// the records and the organization directory only: it writes nothing, contacts no network and changes no exit status.

import { EXTENSION_CLIS, type ExtensionCli } from "../../runtime/families.ts";
import { samePlace } from "../setup/plan.ts";
import { readRecord } from "./record.ts";
import { lockedNamed, readOrg, supportedBy } from "./source.ts";

export interface BehindInput {
  readonly orgDir: string;
  /** The assistant `update` has just set up; the others are named. */
  readonly cli: ExtensionCli;
  readonly home: string;
}

/** The lines `update` prints after its launcher ended (spec 0335 R11). Empty when the organization cannot be read: setup names its faults. */
export function behindLines(input: BehindInput): string[] {
  const reading = readOrg(input.orgDir, "update");
  if (!reading.configured || reading.source === undefined) return [];
  const source = reading.source;
  const lines: string[] = [];
  for (const other of EXTENSION_CLIS) {
    if (other === input.cli) continue;
    const record = readRecord(input.home, other);
    if (!record.ok) {
      lines.push(`crewrig update: ${record.message}`);
      continue;
    }
    for (const [name, copy] of Object.entries(record.value?.extensions ?? {})) {
      if (!samePlace(copy, source.place)) continue;
      const entry = lockedNamed(source, name);
      if (entry === undefined) continue;
      const own = source.local.find((extension) => extension.name === name)?.assistants;
      if (!supportedBy(own, source.declared).includes(other)) continue;
      if (copy.version === entry.version && copy.artifactSha256 === entry.sha256) continue;
      lines.push(
        `crewrig update: ${name} is at ${copy.version} for ${other}, and the lock names ${entry.version}; update it with: node crewrig update --cli ${other}`,
      );
    }
  }
  return lines;
}
