// preview.ts — the `build` preview of the organization hooks (spec 0324 R8). For each valid hook of both tiers,
// `<outDir>/dist/<tier>/hooks/<name>/` holds the hook's files and its wiring file (crewrig-wiring.json, or wiringFileName's
// `_`-prefixed name when the hook takes it): the digest of R15, the event, and
// for each CLI the entry its own file takes for that event, with the install location left as <install-dir>, or the
// one line that names a gap (R10) or a refusal. The bytes depend only on the sources, the version root and the platform,
// so two runs on unchanged sources write the same files.

import fs from "node:fs";
import path from "node:path";

import { physicalPath } from "../hook-command.ts";
import { pathDigest } from "../setup/tree-digest.ts";
import { inspectHooks } from "./manifest.ts";
import { CLIS } from "./verdict.ts";
import { INSTALL_DIR, wiringOf } from "./wiring.ts";

/** The file of the preview that holds the wiring, beside the hook's own files. */
export const WIRING_FILE = "crewrig-wiring.json";
/** The runner of the version root that every organization hook entry runs (spec 0324 R9). */
const RUNNER = path.join("hooks", "org-hook-runner.cjs");

export interface PreviewRequest {
  readonly orgDir: string;
  /** The directory the tiers compile into: each hook lands under `<outDir>/dist/<tier>/hooks/<name>/`. */
  readonly outDir: string;
  readonly versionRoot: string;
  readonly platform: NodeJS.Platform;
}

/**
 * The name of the wiring file beside a hook's own files: crewrig-wiring.json, with `_` prefixed until no top-level file of
 * the hook takes it, so that the hook's file is never hidden (spec 0324 R8). Names are compared without case, so the choice
 * is the same on a case-sensitive file system and on one that is not.
 */
export function wiringFileName(hookDir: string): string {
  const taken = new Set(fs.readdirSync(hookDir).map((name) => name.toLowerCase()));
  let name = WIRING_FILE;
  while (taken.has(name.toLowerCase())) name = `_${name}`;
  return name;
}

/**
 * Write the preview of every valid hook, and return the lines that name each gap or refusal, in hook order and CLI order.
 * The preflight has already refused every defective hook, so only valid ones are read here.
 */
export function writeHookPreview(request: PreviewRequest): string[] {
  const lines: string[] = [];
  const hooks = inspectHooks(request.orgDir).hooks;
  // An organization without a hook never reads the runner: an older version root may not ship it (spec 0324 R1).
  if (hooks.length === 0) return lines;
  const runner = physicalPath(path.join(request.versionRoot, RUNNER));
  for (const hook of hooks) {
    const { name, tier, dir, manifest } = hook;
    const digest = pathDigest(dir)?.sha256;
    if (digest === undefined) throw new Error(`${hook.rel}: cannot be read`);
    const dest = path.join(request.outDir, "dist", tier, "hooks", name);
    const wiringFile = wiringFileName(dir);
    fs.cpSync(dir, dest, { recursive: true, dereference: false });
    const facts = {
      tier,
      name,
      event: manifest.event,
      onError: manifest.onError,
      digest,
      timeout: manifest.timeout,
    };
    const wiring: Record<string, unknown> = {};
    for (const cli of CLIS) {
      const outcome = wiringOf(facts, cli, runner, request.platform, INSTALL_DIR);
      if (outcome.kind === "entry") {
        wiring[cli] = { entry: outcome.entry };
      } else {
        wiring[cli] = { [outcome.kind]: outcome.line };
        lines.push(outcome.line);
      }
    }
    fs.writeFileSync(
      path.join(dest, wiringFile),
      `${JSON.stringify({ event: manifest.event, digest, wiring }, null, 2)}\n`,
    );
  }
  return lines;
}
