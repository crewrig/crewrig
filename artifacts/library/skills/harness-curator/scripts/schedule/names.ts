// names.ts — the names of the scheduled harness-curator job (spec 0258 requirement 15).
//
// The job is a calendar-triggered job, not a supervised daemon: its record carries the
// discriminator "curator". The label is `io.crewrig.harness-curator`, so a plist written by an
// earlier installation is replaced in place.

import { windowsTaskPath } from "./definitions.ts";

export const CURATOR_LABEL = "io.crewrig.harness-curator";
export const CURATOR_UNIT = CURATOR_LABEL;

export interface ScheduleNames {
  readonly kind: "curator";
  /** launchd label. */
  readonly label: string;
  /** systemd unit name, also the Windows task leaf. */
  readonly unit: string;
  /** `\CrewRig\<unit>`. */
  readonly taskPath: string;
}

/**
 * The names of the curator job. `leaf` is a seam for throwaway names in tests (it replaces the
 * label, the unit and the Windows task leaf); the entry never passes it. A leaf outside
 * `[A-Za-z0-9._-]` is refused.
 */
export function curatorNames(leaf?: string): ScheduleNames {
  const name = leaf ?? CURATOR_UNIT;
  return {
    kind: "curator",
    label: leaf ?? CURATOR_LABEL,
    unit: name,
    taskPath: windowsTaskPath(name),
  };
}
