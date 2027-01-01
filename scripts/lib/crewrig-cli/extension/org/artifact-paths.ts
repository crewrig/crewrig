// artifact-paths.ts — the values of an artifact that the builders join into a path (spec 0334 R7, R11). The archive already refuses an entry
// whose path escapes the extension or holds a backslash, so the artifact's own names are contained. What remains are the values that the
// manifest and the command files name, and each of them is refused here, before any build or write, when it would leave the extension or,
// for a command's name, would not be one segment: the location of skills, agents and commands (read and written by the builders), the
// context source (read), claude.bin (copied), and the name of each command (written as a folder or a file name).

import fs from "node:fs";
import path from "node:path";

import { contextSource, subjectLocation, textOr, valueAt } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import { createRenderCommand } from "../../../render-command.ts";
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

/**
 * The names of the commands: each `commands/*.md` names itself in its front matter, and a command without a name takes its file name
 * (the name of the plugin builders). A name that is not one segment is a fault, named with its file.
 */
function commandNameFaults(dir: string, location: string, yaml: unknown): string[] {
  const folder = path.join(dir, ...location.split("/").filter((part) => part !== ""));
  if (!isDirectory(folder)) return [];
  const render = createRenderCommand(createYamlText(toYamlLib(yaml)));
  const faults: string[] = [];
  for (const file of fs.readdirSync(folder).sort()) {
    const source = path.join(folder, file);
    if (!file.endsWith(".md") || !fs.statSync(source).isFile()) continue;
    let name: string;
    try {
      name = render.yamlField(source, "name");
    } catch {
      faults.push(`command ${file} has a front matter that cannot be read`);
      continue;
    }
    if (name === "" || name === "null") name = file.slice(0, -".md".length);
    if (!SAFE_SEGMENT.test(name)) {
      faults.push(
        `command ${file} names itself ${JSON.stringify(name)}, which is not one path segment`,
      );
    }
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
    faults.push(...commandNameFaults(dir, commands.replace(/\/+$/, ""), yaml));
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
