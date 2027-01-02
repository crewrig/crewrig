// install.ts — the install of the `extension` family (spec 0321 R1 to R7, R12, R13; spec 0334 R3 to R11). The names are resolved first: core and
// library names from the running version, locked names from the organization directory (R3 to R5). Nothing is written until every
// extension the run names is fetched, verified and checked, its records and same-name routes too, and built for each assistant (R10).
// Then the organization extensions are consented to (R11), and each assistant receives its core extensions, then its consented organization extensions. One
// failure stops the run with the failure named; a run that would write for an assistant checks its record before it writes (R8).

import fs from "node:fs";

import { ASSISTANTS, presentOn } from "./assistants.ts";
import { ioOf } from "./context.ts";
import { homeOf } from "../../install/ctx.ts";
import { loadVendoredYaml } from "../compile.ts";
import type { ExtensionCli } from "../runtime/families.ts";
import type { ExtensionRequest, ExtensionRun } from "./index.ts";
import { placeCoreFor, type CoreScope } from "./install-core.ts";
import { makeStaging } from "./org/fetch.ts";
import { stagingRootOf } from "./org/paths.ts";
import { readOrg } from "./org/source.ts";
import { installWithOrg, quoted, resolveLocked, type OrgPart } from "./install-org.ts";
import { pickExtensions } from "./trees.ts";
import type { Extension, Trees } from "./trees.ts";

type InstallRequest = Extract<ExtensionRequest, { readonly subcommand: "install" }>;

/** The core and library names a run without an organization directory can install. */
const available = (trees: Trees): string => {
  const names = [...new Set(trees.extensions.map((extension) => extension.name))];
  return names.length > 0 ? names.join(", ") : "none";
};

/** Remove a directory that is empty; a directory that holds anything stays. */
function removeIfEmpty(dir: string): void {
  try {
    fs.rmdirSync(dir);
  } catch {
    // Not empty, or already gone: either way nothing is removed.
  }
}

/** Install the requested extensions for the assistants present; 0 on success, 1 on a failed check or placement, 2 on a consent that needs a terminal. */
export async function installFlow(
  request: InstallRequest,
  trees: Trees,
  run: ExtensionRun,
): Promise<0 | 1 | 2> {
  const coreNames = new Set(trees.extensions.map((extension) => extension.name));
  const all = request.names.includes("all");
  const outside = request.names.filter((name) => name !== "all" && !coreNames.has(name));

  // A core or library name is read against the lock too, for the clash of R4; a run that names only those succeeds whatever the files say (R5).
  const coreNamed = request.names.some((name) => coreNames.has(name));
  let org: OrgPart | undefined;
  if (all || outside.length > 0 || coreNamed) {
    const reading = readOrg(run.orgDir, "extension install");
    if (!reading.configured) {
      if (outside.length > 0) {
        run.io.err(
          `Error: no extension named ${quoted(outside)} is held by the core or library tiers, and ${run.orgDir} is not an organization directory (no crewrig.config.toml); available extensions: ${available(trees)}.`,
        );
        return 1;
      }
    } else if (reading.faults.length > 0 || reading.source === undefined) {
      if (all || outside.length > 0) {
        for (const line of reading.faults) run.io.err(`Error: ${line}`);
        return 1;
      }
    } else {
      const resolved = resolveLocked(reading.source, request.names, coreNames, trees, all);
      if (!resolved.ok) {
        run.io.err(`Error: ${resolved.message}`);
        return 1;
      }
      // Core or library names that the lock does not hold keep the core path, as before the clash check (R4).
      if (all || outside.length > 0 || resolved.selected.length > 0) {
        org = { source: reading.source, selected: resolved.selected };
      }
    }
  }

  const picked = pickExtensions(
    trees,
    all ? ["all"] : request.names.filter((name) => coreNames.has(name)),
  );
  if (!picked.ok) {
    run.io.err(picked.message);
    return 1;
  }
  const problems = picked.picked.flatMap((extension) => extension.problems);
  if (problems.length > 0) {
    for (const line of problems) run.io.err(line);
    return 1;
  }
  const selected = org?.selected ?? [];
  if (picked.picked.length === 0 && selected.length === 0) {
    run.io.out("No extension to install: the core and library tiers hold none.");
    return 0;
  }

  const home = homeOf(run.env, process.platform);
  const requested = ASSISTANTS.filter(
    (cli) => request.clis.length === 0 || request.clis.includes(cli),
  );
  const present = requested.filter((cli) => presentOn(cli, run.env, home));
  if (present.length === 0) {
    for (const cli of requested) run.io.out(`[SKIPPED] ${cli}: not present on this machine`);
    run.io.out("No assistant is present on this machine: nothing was installed.");
    return 0;
  }

  let yaml: unknown;
  try {
    yaml = await loadVendoredYaml(run.versionRoot);
  } catch {
    run.io.err(
      "Error: the YAML library of this framework version is missing (dist/vendor/js-yaml).",
    );
    return 1;
  }
  const scope: CoreScope = { run, trees, home, yaml };
  if (org === undefined) return placeCoreOnly(requested, present, picked.picked, scope);

  for (const cli of requested) {
    if (!present.includes(cli)) run.io.out(`[SKIPPED] ${cli}: not present on this machine`);
  }
  const staging = makeStaging(home);
  try {
    return await installWithOrg(request, {
      org,
      picked: picked.picked,
      present,
      scope,
      home,
      staging,
      yaml,
    });
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
    removeIfEmpty(stagingRootOf(home));
  }
}

/** A run with no organization part: the core and library extensions, placed as before for each assistant, in the report order. */
async function placeCoreOnly(
  requested: readonly ExtensionCli[],
  present: readonly ExtensionCli[],
  extensions: readonly Extension[],
  scope: CoreScope,
): Promise<0 | 1> {
  for (const cli of requested) {
    if (!present.includes(cli)) {
      scope.run.io.out(`[SKIPPED] ${cli}: not present on this machine`);
      continue;
    }
    const failed = await placeCoreFor(cli, extensions, scope);
    if (failed !== undefined) {
      scope.run.io.err(`[FAILED] ${cli}: ${failed}`);
      return 1;
    }
    scope.run.io.out(
      `[INSTALLED] ${cli}: ${extensions.map((extension) => extension.name).join(", ")}`,
    );
  }
  return 0;
}
