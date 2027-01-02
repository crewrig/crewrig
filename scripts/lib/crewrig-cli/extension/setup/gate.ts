// gate.ts — what `setup` reads of the organization extensions before the run (spec 0335 R1, R3, R8, F2): the names the run offers for the
// selected assistant, whether the organization extensions step runs at all, and the faults that refuse its changes. Everything is read
// before the flow creates any folder, so the presence of the assistant is the machine as it was (F2). A run with nothing offered, nothing
// installed and nothing forced gets no step and behaves as it did before spec 0335.

import fs from "node:fs";
import path from "node:path";

import type { StepFn } from "../../../setup/descriptor.ts";
import type { Io, OfferedExtensions } from "../../../setup/context.ts";
import { DECLARATIONS_FILE, EXTENSIONS_DIR, LOCK_FILE } from "../../author/extensions/model.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import { presentOn } from "../assistants.ts";
import { readRecord, recordPathOf, type AssistantRecord } from "../org/record.ts";
import { readOrg } from "../org/source.ts";
import { readTrees } from "../trees.ts";
import { planOf } from "./plan.ts";
import { orgExtensionsStep } from "./step.ts";

/** What `setup` passes to the flow: the offer its answers are checked against, and the step when the run has work for it. */
export interface ExtensionsGate {
  readonly offered: OfferedExtensions;
  readonly step?: StepFn;
}

export interface GateInput {
  readonly orgDir: string;
  readonly cli: ExtensionCli;
  readonly env: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly versionRoot: string;
  readonly yaml: unknown;
  readonly io: Io;
}

export function extensionsGate(input: GateInput): ExtensionsGate {
  const { orgDir, cli, home, io } = input;
  const declared = fs.existsSync(path.join(orgDir, DECLARATIONS_FILE));
  const directory = fs.existsSync(path.join(orgDir, EXTENSIONS_DIR));
  const lockPresent = fs.existsSync(path.join(orgDir, LOCK_FILE));
  const recordFile = fs.existsSync(recordPathOf(home, cli));
  if (!declared && !directory && !lockPresent && !recordFile) return { offered: { names: [] } };

  const record = readRecord(home, cli);
  const reading = readOrg(orgDir, "setup");
  const faults: string[] = [];
  if (reading.configured) faults.push(...reading.faults);
  if (!record.ok) faults.push(record.message);
  const source = reading.configured ? reading.source : undefined;

  // With no lock and no record, a fault in the declarations gives one line and leaves the exit status as it is (spec 0335 R8).
  if (faults.length > 0 && !lockPresent && !recordFile) {
    io.out(
      `crewrig setup: the organization extensions are not set up: ${faults[0] ?? "a fault"}; none is installed or removed.`,
    );
    return { offered: { names: "unjudged" } };
  }
  if (faults.length > 0) {
    return {
      offered: { names: "unjudged" },
      step: orgExtensionsStep({
        cli,
        source: undefined,
        faults,
        record: undefined,
        coreNames: new Set(),
        present: true,
        yaml: input.yaml,
      }),
    };
  }
  if (source === undefined) return { offered: { names: "unjudged" } };

  const held: AssistantRecord | undefined = record.ok ? record.value : undefined;
  const recorded = Object.keys(held?.extensions ?? {}).length > 0;
  const trees = readTrees(input.versionRoot);
  const coreNames = trees.ok
    ? new Set(trees.trees.extensions.map((extension) => extension.name))
    : new Set<string>();
  const plan = planOf({ cli, source, record: held, coreNames });
  const names = plan.offered.map((item) => item.locked.name);
  if (names.length === 0 && !recorded && source.forced.length === 0) return { offered: { names } };

  const present = presentOn(cli, input.env, home);
  // A fault in the tiers of this version refuses the run's changes too: the clash check cannot be made without them (spec 0334 R4).
  const refusal = trees.ok ? [] : [trees.message];
  return {
    offered: { names },
    step: orgExtensionsStep({
      cli,
      source,
      faults: refusal,
      record: held,
      coreNames,
      present,
      yaml: input.yaml,
    }),
  };
}
