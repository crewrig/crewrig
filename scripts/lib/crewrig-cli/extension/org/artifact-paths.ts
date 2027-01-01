// artifact-paths.ts — the values of an artifact that the builders join into a path (spec 0334 R7, R11). The archive already refuses an entry
// whose path escapes the extension or holds a backslash, so the artifact's own names are contained. What remains are the values that the
// manifest and the command files name, and each of them is refused here, before any build or write, when it would leave the extension or,
// for a command's name, would not be one segment: the location of skills, agents and commands (read and written by the builders), the
// context source (read), claude.bin (copied), and the name of each command (written as a folder or a file name), whose description,
// provenance and body must be plain text that cannot add a key (the command renderers insert them raw).

import fs from "node:fs";
import path from "node:path";

import { contextSource, subjectLocation, textOr, valueAt } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import { createRenderCommand, type RenderCommand } from "../../../render-command.ts";
import { createYamlText, toYamlLib } from "../../../yaml-text.ts";

/** One path segment that a builder writes as a name: a letter or a digit first, then letters, digits, dots, dashes and underscores. */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * A path inside the extension: the root (the empty text) or `/`-separated segments, none of them empty, `.` or `..`, with no backslash,
 * colon, control character or leading slash. A trailing slash is allowed.
 */
export function insidePath(value: string): boolean {
  if (value === "") return true;
  if (value.startsWith("/") || value.includes("\\") || value.includes(":")) return false;
  if ([...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
    return false;
  return value
    .replace(/\/+$/, "")
    .split("/")
    .every((part) => part !== "" && part !== "." && part !== "..");
}

function isDirectory(file: string): boolean {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/** Plain text: a builder inserts it between double quotes or in a TOML basic string, so no quote, backslash or control character. */
function plainText(value: string): boolean {
  if (value.includes('"') || value.includes("\\")) return false;
  return ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);
}

/** The provenance line of a Gemini command: three quoted values, each of them plain text (spec 0334 R11). */
const PROVENANCE =
  /^# crewrig-provenance: version="([^"]*)" canonical="([^"]*)" feedback="([^"]*)"$/;

/**
 * The faults of each command file: its name is one segment, and its description, its provenance and its body, which the builders insert
 * raw into a quoted value, a comment or a TOML multi-line string, are plain text that cannot add a key (spec 0334 R11). A command without a
 * name takes its file name (the name of the plugin builders).
 */
function commandFaults(folder: string, file: string, render: RenderCommand): string[] {
  const source = path.join(folder, file);
  const faults: string[] = [];
  let name: string;
  let description: string;
  try {
    name = render.yamlField(source, "name");
    description = render.yamlField(source, "description");
  } catch {
    return [`command ${file} has a front matter that cannot be read`];
  }
  if (name === "" || name === "null") name = file.slice(0, -".md".length);
  if (!SAFE_SEGMENT.test(name)) {
    faults.push(
      `command ${file} names itself ${JSON.stringify(name)}, which is not one path segment`,
    );
  }
  if (!plainText(description)) {
    faults.push(
      `command ${file} has a description that is not plain text: a quote, a backslash or a control character would add to the generated front matter`,
    );
  }
  const comment = render.renderCommandTomlProvenanceComment(render.extractFrontmatter(source));
  if (comment !== "") {
    const fields = PROVENANCE.exec(comment);
    if (fields === null || !fields.slice(1).every((value) => plainText(value ?? ""))) {
      faults.push(`command ${file} has a provenance that is not plain text`);
    }
  }
  if (render.extractBody(source).includes('"""')) {
    faults.push(
      `command ${file} has three double quotes in its body, which would end the Gemini prompt`,
    );
  }
  return faults;
}

/**
 * The faults of the commands of the artifact: each `commands/*.md` in the commands folder (see commandFaults).
 */
function commandsFaults(dir: string, location: string, yaml: unknown): string[] {
  const folder = path.join(dir, ...location.split("/").filter((part) => part !== ""));
  if (!isDirectory(folder)) return [];
  const render = createRenderCommand(createYamlText(toYamlLib(yaml)));
  const faults: string[] = [];
  for (const file of fs.readdirSync(folder).sort()) {
    const source = path.join(folder, file);
    if (!file.endsWith(".md") || !fs.statSync(source).isFile()) continue;
    faults.push(...commandFaults(folder, file, render));
  }
  return faults;
}

/**
 * The faults of the paths that the manifest and the command files of an extracted artifact make the builders join (spec 0334 R7, R11).
 * Nothing is written to decide them.
 */
export function pathFaults(dir: string, manifest: Manifest, yaml: unknown): string[] {
  const faults: string[] = [];
  const commands = subjectLocation(manifest, "commands", "commands/");
  for (const subject of ["skills", "agents"] as const) {
    const location = subjectLocation(manifest, subject, `${subject}/`);
    if (!insidePath(location)) {
      faults.push(
        `the location of ${subject}, ${JSON.stringify(location)}, is not a path inside the extension`,
      );
    }
  }
  if (!insidePath(commands)) {
    faults.push(
      `the location of commands, ${JSON.stringify(commands)}, is not a path inside the extension`,
    );
  } else {
    faults.push(...commandsFaults(dir, commands.replace(/\/+$/, ""), yaml));
  }
  const source = contextSource(manifest);
  if (!insidePath(source)) {
    faults.push(
      `the context source, ${JSON.stringify(source)}, is not a path inside the extension`,
    );
  }
  const bin = textOr(valueAt(manifest, "claude", "bin"), "");
  if (!insidePath(bin)) {
    faults.push(`claude.bin, ${JSON.stringify(bin)}, is not a path inside the extension`);
  }
  return faults;
}
