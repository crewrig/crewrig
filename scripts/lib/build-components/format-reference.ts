// format-reference.ts — publishes the organization format reference of a framework compile (spec
// 0320 R4; spec 0310 R16): `dist/reference/organization-format.md`, generated from
// artifacts/FORMAT.md by scripts/lib/format-reference/generate.ts.
//
// main.ts calls it for a normal framework compile only: not `--check`, not `--list-output-dirs`,
// not `--resolve`, and not a two-root organization run, which writes nothing here. The text is
// generated before anything is written, and the file is published by a rename from a sibling
// temporary file, so a reader never sees a part-written reference. A reference that already
// holds the generated text is left alone: no temporary file and no rename (issue 2589). A
// framework without artifacts/FORMAT.md writes nothing; the release manifest then fails on the
// missing entry.

import fs from "node:fs";
import path from "node:path";

import { generateFormatReference, REFERENCE_PATH } from "../format-reference/generate.ts";
import { FormatReferenceError } from "../format-reference/markers.ts";
import { findReferencePathViolations } from "../format-reference/self-contained.ts";
import { joinRoot } from "./args.ts";
import { escapeControl } from "./diagnostics.ts";
import { BuildFailure } from "./types.ts";
import type { BaseCtx } from "./types.ts";
import { sameBytes } from "./write.ts";

export { REFERENCE_PATH };

/**
 * Generate the reference from `frameworkArtifactsDir/FORMAT.md` and publish it under `repoDir`.
 * The generated text is checked against the self-containment rule (R5) before anything is written.
 *
 * @throws BuildFailure (status 1) naming the file and the line when the source is malformed, and
 *   naming each token and line when the generated reference holds a path R5 forbids.
 */
export function writeFormatReference(
  ctx: Pick<BaseCtx, "platform" | "repoDir" | "frameworkArtifactsDir">,
): void {
  const source = joinRoot(ctx.platform, ctx.frameworkArtifactsDir, "FORMAT.md");
  if (!fs.existsSync(source)) return;
  let text: string;
  try {
    text = generateFormatReference(fs.readFileSync(source, "utf8"), "artifacts/FORMAT.md");
  } catch (error) {
    if (error instanceof FormatReferenceError) {
      throw new BuildFailure(`Error: ${escapeControl(error.message)}`);
    }
    throw error;
  }
  const violations = findReferencePathViolations(text);
  if (violations.length > 0) {
    const lines = violations.map(
      (violation) =>
        `  line ${violation.line}: ${escapeControl(violation.token)} (${violation.rule})`,
    );
    throw new BuildFailure(
      [`Error: ${REFERENCE_PATH} names a path that spec 0320 R5 forbids:`, ...lines].join("\n"),
    );
  }
  const target = joinRoot(ctx.platform, ctx.repoDir, REFERENCE_PATH);
  if (sameBytes(target, Buffer.from(text, "utf8"))) return;
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, `.organization-format.${process.pid}.tmp`);
  try {
    fs.writeFileSync(temp, text);
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}
