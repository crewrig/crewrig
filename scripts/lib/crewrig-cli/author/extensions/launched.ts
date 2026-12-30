// launched.ts — the launched commands of an organization extension (spec 0332 R11): the `command` and `args` of each MCP server
// of `mcpServers` and of each language server of `claude.lsp`, and the `command` of each hook. A launched command is `node`
// followed by one file of the extension written beneath `${extensionRoot}`; a server reached by a URL launches nothing; any
// other command is an error. The file is named, never run (R9).

import type { Manifest } from "../../../extension/manifest.ts";
import type { JsonValue } from "../../../extension/types.ts";
import type { Finding } from "../output.ts";
import { MANIFEST_NAME } from "./model.ts";

/** The token that a launched command writes for the extension's own directory. */
export const EXTENSION_ROOT = "${extensionRoot}";

/** A launched file: its path within the extension directory, `/` separators, and where the manifest names it. */
export interface Launch {
  readonly rel: string;
  readonly where: string;
}

export interface LaunchScan {
  readonly launches: readonly Launch[];
  readonly findings: readonly Finding[];
}

/** The message of an error about a launched command of extension `name`. */
function refusal(name: string, where: string, reason: string): Finding {
  return {
    severity: "error",
    file: `extensions/org/${name}/${MANIFEST_NAME}`,
    rule: "launched-command",
    message: `${where}: ${reason}`,
  };
}

/**
 * A path within the extension that a launched command names: beneath the extension, with its `.` segments read as the same
 * directory (`./dist/index.js` names `dist/index.js`), and no empty or `..` segment, so it stays inside the extension.
 */
function launchedPath(text: string): string | undefined {
  if (!text.startsWith(`${EXTENSION_ROOT}/`)) return undefined;
  const parts = text.slice(EXTENSION_ROOT.length + 1).split("/");
  const segments = parts.filter((part) => part !== ".");
  const rel = segments.join("/");
  if (rel === "" || text.includes("\\") || segments.some((part) => part === "" || part === "..")) {
    return undefined;
  }
  return rel;
}

/** Whether a launched path lies in a node_modules directory, which an artifact never holds (spec 0332 R10). */
function inModules(rel: string): boolean {
  return rel.split("/").includes("node_modules");
}

/**
 * The `node` command of a server or a language server: `command` is `node`, `args[0]` names one file beneath
 * `${extensionRoot}`, and the arguments after it are any. Returns the file, or the reason it is refused.
 */
function nodeCommand(
  command: JsonValue,
  args: JsonValue | undefined,
): { rel: string } | { reason: string } {
  if (command !== "node") {
    return {
      reason: `launches ${typeof command === "string" ? `"${command}"` : "a command that is not a string"}; a launched command starts with node and a file of the extension`,
    };
  }
  const first = Array.isArray(args) ? args[0] : undefined;
  if (typeof first !== "string") {
    return { reason: "names no file: node is followed by the file beneath ${extensionRoot}" };
  }
  const rel = launchedPath(first);
  if (rel === undefined) {
    return { reason: `names ${first}, which is not a file beneath \${extensionRoot}` };
  }
  if (inModules(rel)) {
    return {
      reason: `names ${rel}, which lies in node_modules; a dependency is bundled, not launched`,
    };
  }
  return { rel };
}

/** A character that a command may not hold at all: a backslash, a line break, and what cmd or a shell expands or escapes. */
const UNSAFE_ANYWHERE = /[\\\r\n%^`]/;
/** The characters that end a command or redirect it, read unquoted by every shell and, inside single quotes, by cmd. */
const OPERATORS = ";&|<>()";

/**
 * The words of a hook command, quotes removed. A hook runs under a shell or under cmd, which read a backslash, a single quote and
 * a percent sign differently, so a command with any of them is refused (spec 0332 R11, review i1-F3). An operator is refused
 * unquoted and inside single quotes (cmd does not quote with single quotes); inside double quotes every shell quotes it alike.
 * Returns the words, or the reason the command is refused.
 */
function shellWords(command: string): string[] | string {
  const bad = UNSAFE_ANYWHERE.exec(command)?.[0];
  if (bad !== undefined)
    return `the character ${JSON.stringify(bad)}, which the shells and cmd read differently`;
  if (command.includes("$(")) return "a command substitution";
  const words: string[] = [];
  let word: string | undefined;
  let index = 0;
  while (index < command.length) {
    const char = command.charAt(index);
    if (char === " " || char === "\t") {
      if (word !== undefined) words.push(word);
      word = undefined;
      index += 1;
    } else if (char === "'") {
      const end = command.indexOf("'", index + 1);
      if (end < 0) return "an unterminated quote";
      const inner = command.slice(index + 1, end);
      const unsafe = [...inner].find((c) => OPERATORS.includes(c) || c === '"');
      if (unsafe !== undefined) {
        return `the character ${JSON.stringify(unsafe)} inside single quotes, which cmd does not read as quoted`;
      }
      word = (word ?? "") + inner;
      index = end + 1;
    } else if (char === '"') {
      const end = command.indexOf('"', index + 1);
      if (end < 0) return "an unterminated quote";
      word = (word ?? "") + command.slice(index + 1, end);
      index = end + 1;
    } else if (OPERATORS.includes(char)) {
      return `the shell operator ${JSON.stringify(char)}`;
    } else {
      word = (word ?? "") + char;
      index += 1;
    }
  }
  if (word !== undefined) words.push(word);
  return words;
}

/** A hook command: `node` followed by one file beneath `${extensionRoot}`, then any words without a shell operator. */
function hookCommand(command: string): { rel: string } | { reason: string } {
  const words = shellWords(command);
  if (typeof words === "string") {
    return {
      reason: `contains ${words}; a hook runs node and one file, with no chaining, pipe or redirection`,
    };
  }
  const [program, file] = words;
  if (program !== "node") {
    return {
      reason: `runs ${program === undefined ? "nothing" : `"${program}"`}; a hook starts with node`,
    };
  }
  if (file === undefined) {
    return { reason: "names no file: node is followed by the file beneath ${extensionRoot}" };
  }
  return nodeCommand("node", [file]);
}

function isObject(value: JsonValue | undefined): value is Manifest {
  return value instanceof Map;
}

/** The launches of the MCP servers of `mcpServers`, then of the language servers of `claude.lsp`, then of the hooks. */
export function launchesOf(name: string, manifest: Manifest): LaunchScan {
  const launches: Launch[] = [];
  const findings: Finding[] = [];
  const note = (where: string, result: { rel: string } | { reason: string }): void => {
    if ("rel" in result) launches.push({ rel: result.rel, where });
    else findings.push(refusal(name, where, result.reason));
  };

  const servers = manifest.get("mcpServers");
  if (isObject(servers)) {
    for (const [server, value] of servers) {
      if (!isObject(value) || value.get("url") !== undefined) continue;
      const where = `mcpServers.${server}`;
      if (value.get("command") === undefined) continue;
      note(where, nodeCommand(value.get("command") ?? null, value.get("args")));
    }
  }

  const lsp = isObject(manifest.get("claude"))
    ? (manifest.get("claude") as Manifest).get("lsp")
    : undefined;
  if (isObject(lsp)) {
    for (const [server, value] of lsp) {
      if (!isObject(value) || value.get("command") === undefined) continue;
      note(`claude.lsp.${server}`, nodeCommand(value.get("command") ?? null, value.get("args")));
    }
  }

  const hooks = manifest.get("hooks");
  if (Array.isArray(hooks)) {
    hooks.forEach((hook, index) => {
      if (!isObject(hook) || typeof hook.get("command") !== "string") return;
      const id = typeof hook.get("id") === "string" ? `hooks.${hook.get("id")}` : `hooks[${index}]`;
      note(id, hookCommand(hook.get("command") as string));
    });
  }
  return { launches, findings };
}
