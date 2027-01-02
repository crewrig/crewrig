// routes.ts — the artifact routes by which an assistant runs a command without being asked, other than MCP servers and language servers
// (spec 0334 R11, as amended by the owner decision of 2027-01-02). Each route is a hook: it is printed with its command, asked for, covered by
// --allow-hooks, and recorded, as a hook of the manifest is. The routes are:
//   - `hooks:` in the front matter of a skill (SKILL.md), an agent or a command, and the `hooks` of settings;
//   - the inline shell of a skill, an agent or a command: Claude Code's `!`command`` and fenced ```! blocks, and Gemini CLI's `!{command}`;
//   - the Claude Code settings that run a command: `statusLine`, `subagentStatusLine`, `fileSuggestion`, `apiKeyHelper`, `awsAuthRefresh`,
//     `awsCredentialExport` and `otelHeadersHelper`; and `env`, whose variables (`NODE_OPTIONS`, for one) can load code;
//   - the executables of `claude.bin`, which Claude Code puts on the PATH of its shell.
// A route that cannot be read into the commands it runs is a refusal (fail closed): an unreadable hooks block, an inline shell that never
// closes, or a setting without its command. Not routes: `allowed-tools` and `claude.defaultAllowedTools`, which pre-approve tools and start
// nothing, and `context`, which is read as instructions.

import fs from "node:fs";
import path from "node:path";

import { readTextLf } from "../../../line-endings.ts";
import type { JsonValue } from "../../../extension/types.ts";
import { subjectLocation, textOr, valueAt } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import { createRenderCommand } from "../../../render-command.ts";
import { createYamlText, toYamlLib } from "../../../yaml-text.ts";
import type { Outcome } from "../../author/extensions/forge-tools.ts";
import type { ExtensionCli } from "../../runtime/families.ts";
import type { RecordedHook } from "./record.ts";
import type { Verified } from "./verify.ts";

/** The settings whose value is a command text. */
const COMMAND_SETTINGS = [
  "apiKeyHelper",
  "awsAuthRefresh",
  "awsCredentialExport",
  "otelHeadersHelper",
];
/** The settings whose value is an object holding the command it runs. */
const COMMAND_OBJECTS = ["statusLine", "subagentStatusLine", "fileSuggestion"];

type Plain = Record<string, unknown>;

function isObject(value: unknown): value is Plain {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The manifest's values as plain JavaScript, the shape the front matter is read into. */
function plainOf(value: JsonValue | undefined): unknown {
  if (value instanceof Map)
    return Object.fromEntries([...value].map(([key, item]) => [key, plainOf(item)]));
  if (Array.isArray(value)) return value.map((item) => plainOf(item));
  return value;
}

/** A pre-approved tool that runs a shell: `Bash`, `Bash(...)` or every tool (`*`). Such an entry runs commands without asking. */
function grantsShell(entry: string): boolean {
  const text = entry.trim();
  return text === "*" || /^Bash(\(|$)/.test(text);
}

/** The entries of a tool list, written as a comma-separated text or as a list, that pre-approve a shell. */
function shellGrants(value: unknown, where: string): RecordedHook[] {
  const items =
    typeof value === "string" ? value.split(",") : Array.isArray(value) ? value.map(String) : [];
  return items
    .filter((item) => grantsShell(item))
    .map((item) => ({ event: where, command: item.trim() }));
}

/** A hooks value (the front matter's or the settings') as routes; a value that cannot be read into commands is a failure. */
function hookRoutes(value: unknown, where: string): Outcome<RecordedHook[]> {
  if (value === undefined || value === null) return { ok: true, value: [] };
  if (!isObject(value))
    return { ok: false, message: `the hooks of ${where} are not a map from event to handlers` };
  const routes: RecordedHook[] = [];
  for (const [event, groups] of Object.entries(value)) {
    if (!Array.isArray(groups))
      return { ok: false, message: `the hooks of ${where} for ${event} are not a list` };
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group["hooks"])) {
        return {
          ok: false,
          message: `a group of the hooks of ${where} for ${event} holds no list of handlers`,
        };
      }
      for (const handler of group["hooks"]) {
        const command = isObject(handler) ? handler["command"] : undefined;
        if (
          !isObject(handler) ||
          handler["type"] !== "command" ||
          typeof command !== "string" ||
          command.trim() === ""
        ) {
          return {
            ok: false,
            message: `a handler of the hooks of ${where} for ${event} runs no command that can be read`,
          };
        }
        routes.push({ event: `${where} ${event}`, command });
      }
    }
  }
  return { ok: true, value: routes };
}

/** The inline shell of a command text: Claude Code's fenced ```! blocks and `!`...`` spans, and Gemini CLI's `!{...}`. */
function inlineShell(text: string, where: string): Outcome<RecordedHook[]> {
  const routes: RecordedHook[] = [];
  const lines = text.split("\n");
  const rest: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.trim() !== "```!") {
      rest.push(line);
      continue;
    }
    const block: string[] = [];
    let closed = false;
    for (index += 1; index < lines.length; index += 1) {
      if ((lines[index] ?? "").trim() === "```") {
        closed = true;
        break;
      }
      block.push(lines[index] ?? "");
    }
    if (!closed)
      return { ok: false, message: `${where} holds a fenced shell block that never closes` };
    routes.push({ event: `${where} inline shell`, command: JSON.stringify(block.join("\n")) });
    rest.push("");
  }
  const flat = rest.join("\n");
  for (let start = flat.indexOf("!`"); start !== -1; start = flat.indexOf("!`", start + 2)) {
    const end = flat.indexOf("`", start + 2);
    const lineEnd = flat.indexOf("\n", start + 2);
    if (end === -1 || (lineEnd !== -1 && lineEnd < end)) {
      return {
        ok: false,
        message: `${where} holds an inline shell !\` without its closing backtick on the same line`,
      };
    }
    routes.push({ event: `${where} inline shell`, command: flat.slice(start + 2, end) });
  }
  for (let start = flat.indexOf("!{"); start !== -1; start = flat.indexOf("!{", start + 2)) {
    let depth = 0;
    let end = -1;
    for (let at = start + 1; at < flat.length && end === -1; at += 1) {
      if (flat[at] === "{") depth += 1;
      if (flat[at] === "}") {
        depth -= 1;
        if (depth === 0) end = at;
      }
    }
    if (end === -1)
      return { ok: false, message: `${where} holds an inline shell !{ that never closes` };
    routes.push({
      event: `${where} inline shell`,
      command: JSON.stringify(flat.slice(start + 2, end)),
    });
  }
  return { ok: true, value: routes };
}

/** The routes of the files that carry a command: the front matter's hooks, and the inline shell of the whole text. */
function fileRoutes(file: string, rel: string, yaml: unknown): Outcome<RecordedHook[]> {
  const yamlText = createYamlText(toYamlLib(yaml));
  const render = createRenderCommand(yamlText);
  const routes: RecordedHook[] = [];
  const front = render.extractFrontmatter(file);
  if (front.trim() !== "") {
    const doc = yamlText.parse(front);
    if (doc === null) return { ok: false, message: `the front matter of ${rel} cannot be read` };
    const core = doc.core;
    if (isObject(core)) {
      const hooks = hookRoutes(core["hooks"], `${rel} hooks`);
      if (!hooks.ok) return hooks;
      routes.push(...hooks.value, ...shellGrants(core["allowed-tools"], `${rel} allowed-tools`));
    }
  }
  const inline = inlineShell(readTextLf(file), rel);
  if (!inline.ok) return inline;
  routes.push(...inline.value);
  return { ok: true, value: routes };
}

/**
 * The command files of the artifact: each skill's SKILL.md, each agent (flattened, as the builders read them) and each command, in the
 * folders the manifest names or, when it names none, in the default ones. Gemini CLI ships the whole tree, so a declaration is not needed.
 */
function commandFiles(dir: string, manifest: Manifest): { rel: string; file: string }[] {
  const out: { rel: string; file: string }[] = [];
  const folderOf = (subject: string, dflt: string): { base: string; folder: string } => {
    const base = subjectLocation(manifest, subject, dflt).replace(/\/+$/, "");
    return { base, folder: path.join(dir, ...base.split("/").filter((part) => part !== "")) };
  };
  const join = (base: string, ...parts: string[]): string =>
    [base, ...parts].filter((part) => part !== "").join("/");
  {
    const { base, folder } = folderOf("skills", "skills/");
    for (const entry of listed(folder)) {
      const file = path.join(folder, entry, "SKILL.md");
      if (isFile(file)) out.push({ rel: join(base, entry, "SKILL.md"), file });
    }
  }
  {
    const { base, folder } = folderOf("agents", "agents/");
    for (const entry of listed(folder)) {
      const from = path.join(folder, entry);
      if (isDirectory(from) && isFile(path.join(from, "AGENT.md"))) {
        out.push({ rel: join(base, entry, "AGENT.md"), file: path.join(from, "AGENT.md") });
      } else if (isFile(from) && entry.endsWith(".md")) {
        out.push({ rel: join(base, entry), file: from });
      }
    }
  }
  {
    const { base, folder } = folderOf("commands", "commands/");
    for (const entry of listed(folder)) {
      const from = path.join(folder, entry);
      if (entry.endsWith(".md") && isFile(from)) out.push({ rel: join(base, entry), file: from });
    }
  }
  return out;
}

function listed(folder: string): string[] {
  return isDirectory(folder) ? fs.readdirSync(folder).sort() : [];
}

function isDirectory(file: string): boolean {
  try {
    return fs.statSync(file).isDirectory();
  } catch {
    return false;
  }
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The routes of the Claude Code settings that run a command or load code (claude only; Gemini CLI reads none of them). */
function settingsRoutes(manifest: Manifest): Outcome<RecordedHook[]> {
  const settings = plainOf(valueAt(manifest, "claude", "settings"));
  if (!isObject(settings)) return { ok: true, value: [] };
  const routes: RecordedHook[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined || value === null || value === false) continue;
    const where = `claude.settings.${key}`;
    if (COMMAND_SETTINGS.includes(key)) {
      if (typeof value !== "string" || value.trim() === "")
        return { ok: false, message: `${where} names no command` };
      routes.push({ event: where, command: value });
    } else if (COMMAND_OBJECTS.includes(key)) {
      const command = isObject(value) ? value["command"] : undefined;
      if (
        !isObject(value) ||
        typeof command !== "string" ||
        command.trim() === "" ||
        (value["type"] !== undefined && value["type"] !== "command")
      ) {
        return { ok: false, message: `${where} names no command that can be read` };
      }
      routes.push({ event: where, command });
    } else if (key === "permissions") {
      const allow = isObject(value) ? value["allow"] : undefined;
      routes.push(...shellGrants(allow, "claude.settings.permissions.allow"));
    } else if (key === "enabledPlugins" || key === "extraKnownMarketplaces") {
      if (!isObject(value)) return { ok: false, message: `${where} is not a map` };
      if (Object.keys(value).length > 0)
        routes.push({ event: where, command: JSON.stringify(value) });
    } else if (key === "hooks") {
      const hooks = hookRoutes(value, where);
      if (!hooks.ok) return hooks;
      routes.push(...hooks.value);
    } else if (key === "env") {
      if (!isObject(value)) return { ok: false, message: `${where} is not a map of variables` };
      for (const [name, item] of Object.entries(value)) {
        if (typeof item !== "string" && typeof item !== "number" && typeof item !== "boolean") {
          return { ok: false, message: `${where}.${name} is not a plain value` };
        }
        routes.push({ event: where, command: `${name}=${JSON.stringify(String(item))}` });
      }
    }
  }
  return { ok: true, value: routes };
}

/** The executables that `claude.bin` puts on the PATH of Claude Code's shell, each one as a route. */
function binRoutes(dir: string, manifest: Manifest): RecordedHook[] {
  const bin = textOr(valueAt(manifest, "claude", "bin"), "").replace(/\/+$/, "");
  const folder = path.join(dir, ...bin.split("/").filter((part) => part !== ""));
  if (bin === "" || !isDirectory(folder)) return [];
  const routes: RecordedHook[] = [];
  const visit = (rel: string): void => {
    for (const entry of listed(path.join(folder, rel))) {
      const item = rel === "" ? entry : `${rel}/${entry}`;
      if (isDirectory(path.join(folder, item))) visit(item);
      else if (isFile(path.join(folder, item)))
        routes.push({ event: "claude.bin", command: `${bin}/${item}` });
    }
  };
  visit("");
  return routes;
}

/**
 * The command routes of one extracted artifact for `cli` (spec 0334 R11). The settings and `claude.bin` routes are Claude Code's; the
 * front matter and the inline shell are read for every assistant, since each one ships the command files and none of them is known to
 * run fewer. A failure names the file or the setting that cannot be read.
 */
export function commandRoutes(
  verified: Verified,
  yaml: unknown,
  cli: ExtensionCli,
): Outcome<RecordedHook[]> {
  const routes: RecordedHook[] = [];
  for (const { rel, file } of commandFiles(verified.dir, verified.manifest)) {
    const found = fileRoutes(file, rel, yaml);
    if (!found.ok) return found;
    routes.push(...found.value);
  }
  if (cli === "claude") {
    const settings = settingsRoutes(verified.manifest);
    if (!settings.ok) return settings;
    const defaults = shellGrants(
      plainOf(valueAt(verified.manifest, "claude", "defaultAllowedTools")),
      "claude.defaultAllowedTools",
    );
    routes.push(...settings.value, ...defaults, ...binRoutes(verified.dir, verified.manifest));
  }
  return { ok: true, value: routes };
}
