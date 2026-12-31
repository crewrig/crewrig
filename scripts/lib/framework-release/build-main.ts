// build-main.ts — command line of scripts/framework-release-build.ts (spec 0310 R3, R4, R11).

import fs from "node:fs";
import path from "node:path";

import { writeFrameworkArchive } from "./archive.ts";
import { writeComponentIndex } from "./component-index.ts";
import { parseFlags, required, UsageError } from "./cli.ts";
import type { Io } from "./cli.ts";
import { EXTENSIONS_DIR, stageExtensions } from "./extensions.ts";
import { MANIFEST_FILE, parseManifestEntries, resolveManifest } from "./manifest.ts";
import { REFERENCE_PATH } from "../format-reference/generate.ts";
import { findSelfContainedViolations, formatReport, INTERIM_EXEMPTIONS } from "./self-contained.ts";
import { stageVendored } from "./vendor.ts";
import { releaseNotes } from "./notes.ts";
import { RELEASE_BRANCH } from "./guard-main.ts";
import { assetName, parseTag } from "./version.ts";

const OPTIONS = {
  kind: { type: "string" },
  tag: { type: "string" },
  out: { type: "string" },
  root: { type: "string" },
  repository: { type: "string" },
  "workflow-path": { type: "string" },
  manifest: { type: "string" },
} as const;

export async function main(
  argv: readonly string[],
  io: Io,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  try {
    const flags = parseFlags(argv, OPTIONS);
    const kind = required(flags, "kind");
    if (kind !== "stable" && kind !== "prerelease") {
      throw new UsageError("--kind must be prerelease or stable");
    }
    const tag = required(flags, "tag");
    const parsed = parseTag(tag, kind);
    if (parsed === undefined) throw new Error(`'${tag}' is not a ${kind} framework tag`);
    const root = path.resolve(typeof flags["root"] === "string" ? flags["root"] : process.cwd());
    const out = path.resolve(required(flags, "out"));
    const repository =
      typeof flags["repository"] === "string" ? flags["repository"] : env["GITHUB_REPOSITORY"];
    if (repository === undefined || repository === "")
      throw new UsageError("--repository or GITHUB_REPOSITORY is required");
    const manifest = typeof flags["manifest"] === "string" ? flags["manifest"] : MANIFEST_FILE;

    // js-yaml for `build` and `setup` (spec 0315 step 6), and acorn for the organization extensions (spec 0332 R11):
    // staged before the manifest is resolved.
    stageVendored(root);
    // The extension trees of `core` and `library`, bundled at release (spec 0321 R8, R12): staged before the manifest too.
    const bundles = await stageExtensions(root, path.join(root, EXTENSIONS_DIR));
    // The component index of this release (spec 0331 R6, R7): written before the manifest is resolved, which lists it.
    await writeComponentIndex(root, parsed.version);
    // Resolve first: nothing is written when an entry is absent.
    const files = resolveManifest(root, parseManifestEntries(fs.readFileSync(manifest, "utf8")));
    // The self-contained check (spec 0318 R5, spec 0310 R20) runs before any output is written. It takes the
    // bundles that the staging reports, so their first-party inputs are checked. A manifest given with --manifest (a
    // fixture or another set of files) takes only the interim entries of the files it lists, so no entry is judged
    // stale against a file that the build does not hold.
    const listed = new Set(files.map((file) => file.path));
    const exemptions =
      typeof flags["manifest"] === "string"
        ? INTERIM_EXEMPTIONS.filter((entry) => listed.has(entry.file))
        : INTERIM_EXEMPTIONS;
    // The generated organization format reference is read too, as an explicit extra path: it lies beneath dist/reference/,
    // outside the shipped set of R3 (spec 0320 R5).
    const report = formatReport(
      findSelfContainedViolations(files, exemptions, bundles, [REFERENCE_PATH]),
    );
    if (report.length > 0) {
      for (const line of report) io.err(line);
      io.err("Error: the self-contained check (spec 0318 R5) failed; no archive was written");
      return 1;
    }
    fs.mkdirSync(out, { recursive: true });
    const asset = assetName(parsed.version);
    const sha256 = writeFrameworkArchive(files, path.join(out, asset));
    fs.writeFileSync(
      path.join(out, "notes.md"),
      releaseNotes({
        kind,
        tag,
        asset,
        sha256,
        workflowPath: required(flags, "workflow-path"),
        repository,
        releaseBranch: RELEASE_BRANCH,
      }),
    );
    // The publish job re-checks the archive it downloads against this file and the build job output.
    fs.writeFileSync(path.join(out, "sha256.txt"), `${sha256}\n`);
    io.out(`files=${files.length}`);
    io.out(`asset=${asset}`);
    io.out(`sha256=${sha256}`);
    const ghOut = env["GITHUB_OUTPUT"];
    if (ghOut !== undefined && ghOut !== "")
      fs.appendFileSync(ghOut, `asset=${asset}\nsha256=${sha256}\n`);
    return 0;
  } catch (error) {
    io.err(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return error instanceof UsageError ? 2 : 1;
  }
}
