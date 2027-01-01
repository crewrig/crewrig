// gemini-render.ts — the Gemini CLI render of `build-extension` (spec 0254 R14, R17).
// Twin of `render_gemini` (scripts/build-extension.ts:214-337): the verbatim copy with the
// generated-class and release debris removed, `gemini-extension.json`, the context, the
// `.toml` commands and the hook file. Returns 0, or 1 when any file failed.

import fs from "node:fs";
import path from "node:path";

import { readTextLf } from "../line-endings.ts";
import { declaredCommands, declaredSkills } from "./context-declared.ts";
import { renderContext } from "./context-render.ts";
import { readGeneratedClass } from "./descriptors.ts";
import type { GapChannel } from "./gap-record.ts";
import { renderHookFile } from "./hooks-emit.ts";
import { hookGaps } from "./hooks-resolve.ts";
import { jqText, obj, writeJsonText } from "./json-write.ts";
import { plainFile } from "./launched-delivery.ts";
import { mcpNative } from "./mcp-delivery.ts";
import {
  extensionFields,
  provenanceWarnings,
  stampText,
  stampTree,
  writeSidecar,
} from "./provenance-stamp.ts";
import type { ProvenanceFields } from "../provenance-marker.ts";
import { extBuildDir, extVersion, subjectLocation, subjectPresent, textOr } from "./manifest.ts";
import { contextSource, valueAt } from "./manifest.ts";
import { copyTree, emptyDir, removeGenerated } from "./tree-copy.ts";
import { TARGETS } from "./types.ts";
import type { ExtCtx, JsonValue, Target } from "./types.ts";

/** `jq length > 0` on a value: a non-empty array, object or string. */
function nonEmpty(value: JsonValue | undefined): boolean {
  if (Array.isArray(value) || typeof value === "string") return value.length > 0;
  return value instanceof Map && value.size > 0;
}

/**
 * `ext_hooks_render` then `ext_hooks_gaps`: the target's hook file under `outDir` (nothing when
 * no hook maps), the warnings on stderr and the records on the gap channel.
 */
export function emitHooks(
  ctx: ExtCtx,
  target: Target,
  manifest: Map<string, JsonValue>,
  outDir: string,
  gaps: GapChannel,
): void {
  const hookFile = renderHookFile(target, manifest, ctx.table, ctx.platform);
  if (hookFile !== null) {
    const file = path.join(outDir, hookFile.file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, writeJsonText(hookFile.value));
  }
  const found = hookGaps(target, manifest, ctx.table);
  for (const line of found.warnings) ctx.io.err(line);
  for (const gap of found.gaps) gaps.record(gap);
}

/** The context file, rendered in memory and written only on success; false when it failed. */
function renderGeminiContext(
  ctx: ExtCtx,
  extDir: string,
  manifest: Map<string, JsonValue>,
  name: string,
  buildDir: string,
  contextFileName: string,
  fields: ProvenanceFields | null,
): boolean {
  const source = contextSource(manifest);
  const row = ctx.table.gemini;
  const result = renderContext({
    source: readTextLf(`${extDir}/${source}`),
    sourceName: `${extDir}/${source}`,
    target: "gemini",
    knownTargets: TARGETS,
    displayName: row.displayName,
    commandRef: row.commandRef,
    skillRef: row.skillRef,
    extName: jqText(manifest.get("name")),
    declaredCommands: declaredCommands(manifest, extDir, ctx.renderCommand),
    declaredSkills: declaredSkills(manifest, extDir),
  });
  if (!result.ok) {
    for (const line of result.diagnostics) ctx.io.err(line);
    return false;
  }
  for (const line of result.warnings) ctx.io.err(line);
  fs.mkdirSync(path.dirname(`${buildDir}/${contextFileName}`), { recursive: true });
  fs.writeFileSync(`${buildDir}/${contextFileName}`, stampText(result.text, fields, "html"));
  ctx.io.out(`  Rendered: build/extensions/${name}/${contextFileName}`);
  return true;
}

/** `<location>/*.md` to `<location>/<name>.toml`; a source without a name is skipped with a warning. */
function renderCommands(
  ctx: ExtCtx,
  extDir: string,
  manifest: Map<string, JsonValue>,
  name: string,
  buildDir: string,
  fields: ProvenanceFields | null,
): number {
  if (!subjectPresent(manifest, "commands")) return 0;
  const loc = subjectLocation(manifest, "commands", "commands/").replace(/\/$/, "");
  const dir = `${extDir}/${loc}`;
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return 0;
  let rc = 0;
  const sources = fs
    .readdirSync(dir)
    .filter((f) => !f.startsWith(".") && f.endsWith(".md"))
    .sort();
  for (const file of sources) {
    const source = `${dir}/${file}`;
    if (!fs.statSync(source).isFile()) continue;
    const cmdName = ctx.renderCommand.yamlField(source, "name");
    if (cmdName === "" || cmdName === "null") {
      ctx.io.err(`Warning: ${source} missing 'name' field, skipping`);
      continue;
    }
    let rendered: string;
    try {
      rendered = ctx.renderCommand.renderCommandGemini(source);
    } catch (error) {
      ctx.io.err(error instanceof Error ? error.message : String(error));
      rc = 1;
      continue;
    }
    fs.mkdirSync(`${buildDir}/${loc}`, { recursive: true });
    const toml = `${rendered.replace(/\n+$/, "")}\n`;
    fs.writeFileSync(`${buildDir}/${loc}/${cmdName}.toml`, stampText(toml, fields, "hash"));
    ctx.io.out(`  Rendered: build/extensions/${name}/${loc}/${cmdName}.toml`);
  }
  return rc;
}

/**
 * Spec 0334 R1: with a delivery, a launched file must be a plain file (no link, directory or backslash path) both in the
 * extension and in the build, so one the copy lost (the generated-class removal, a skipped folder) fails the build, and
 * so does one a link leads out of. Nothing is checked when the entry carries no delivery.
 */
function launchedFilesPresent(ctx: ExtCtx, extDir: string, buildDir: string): boolean {
  const delivery = ctx.delivery;
  if (delivery === undefined) return true;
  let present = true;
  for (const rel of delivery.files) {
    if (plainFile(extDir, rel) && plainFile(buildDir, rel)) continue;
    ctx.io.err(
      `Error: launched file ${rel} is missing from the Gemini build in ${buildDir}, or is not a plain file (a directory, a link or a backslash)`,
    );
    present = false;
  }
  return present;
}

/** Render the complete installable Gemini tree into `build/extensions/<name>/`. */
export function renderGemini(
  ctx: ExtCtx,
  extDir: string,
  manifest: Map<string, JsonValue>,
  name: string,
  gaps: GapChannel,
): number {
  const buildDir = extBuildDir(ctx.buildRoot ?? ctx.repoDir, name);
  provenanceWarnings(ctx, extDir, manifest, "gemini");
  const fields = extensionFields(extDir, manifest);
  emptyDir(buildDir, ctx.repoDir);
  // Spec 0257 R33: never a host-installed package; `dist/` is the declared build output and stays.
  copyTree(extDir, buildDir, ["node_modules"]);
  removeGenerated(buildDir, readGeneratedClass(ctx.libDir));
  fs.rmSync(`${buildDir}/.releaserc.json`, { force: true });
  const place = (subject: string, dflt: string): string =>
    `${buildDir}/${subjectLocation(manifest, subject, dflt).replace(/\/+$/, "")}`;
  stampTree(fields, place("skills", "skills/"), place("agents", "agents/"));

  let rc = 0;
  if (!launchedFilesPresent(ctx, extDir, buildDir)) rc = 1;
  const hasContext = contextSource(manifest) !== "";
  const contextFileName = hasContext
    ? ctx.table.gemini.contextOutput.split("{ext}").join(name).split("{name}").join("")
    : "";
  const mcpServers = mcpNative("gemini", manifest, ctx.table);
  const themes = valueAt(manifest, "gemini", "themes");

  const pairs: Array<readonly [string, JsonValue]> = [
    ["name", name],
    ["version", extVersion(manifest)],
    ["description", textOr(manifest.get("description"), "")],
  ];
  if (contextFileName !== "") pairs.push(["contextFileName", contextFileName]);
  if (mcpServers.size > 0) pairs.push(["mcpServers", mcpServers]);
  if (themes !== undefined && nonEmpty(themes)) pairs.push(["themes", themes]);
  fs.writeFileSync(`${buildDir}/gemini-extension.json`, writeJsonText(obj(pairs)));
  ctx.io.out(`  Rendered: build/extensions/${name}/gemini-extension.json`);

  if (hasContext && fs.existsSync(`${extDir}/${contextSource(manifest)}`)) {
    if (!renderGeminiContext(ctx, extDir, manifest, name, buildDir, contextFileName, fields))
      rc = 1;
  }
  if (renderCommands(ctx, extDir, manifest, name, buildDir, fields) !== 0) rc = 1;
  emitHooks(ctx, "gemini", manifest, buildDir, gaps);
  writeSidecar(buildDir, fields);
  return rc;
}
