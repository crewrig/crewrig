// declared.ts — the MCP servers and the language servers that an organization extension declares, with the command each one launches or the
// address it reaches (spec 0334 R11). The consent prints them and the record keeps them. They are read from the manifest as it is written: the
// root token stays as the author wrote it, and nothing is resolved for an assistant here.

import { valueAt } from "../../../extension/manifest.ts";
import type { Manifest } from "../../../extension/manifest.ts";
import type { JsonValue } from "../../../extension/types.ts";
import type { RecordedServer } from "./record.ts";

const textOf = (value: JsonValue | undefined): string => (typeof value === "string" ? value : "");

/** The command and its arguments joined in one line, or the address of a server that has no command. */
function launchOf(entry: Map<string, JsonValue>): string {
  const command = textOf(entry.get("command"));
  if (command === "") return textOf(entry.get("url"));
  const args = entry.get("args");
  const words = Array.isArray(args)
    ? args.filter((arg): arg is string => typeof arg === "string")
    : [];
  return [command, ...words].join(" ");
}

/** The environment a server declares for its launch, each value as text; undefined when it declares none (spec 0334 R11). */
function envOf(entry: Map<string, JsonValue>): Record<string, string> | undefined {
  const env = entry.get("env");
  if (!(env instanceof Map) || env.size === 0) return undefined;
  return Object.fromEntries(
    [...env].map(([key, value]) => [
      key,
      typeof value === "string" ? value : JSON.stringify(value),
    ]),
  );
}

function serversOf(kind: RecordedServer["kind"], block: JsonValue | undefined): RecordedServer[] {
  if (!(block instanceof Map)) return [];
  return [...block].map(([name, entry]) => {
    const fields = entry instanceof Map ? entry : new Map<string, JsonValue>();
    const env = envOf(fields);
    return {
      kind,
      name,
      launch: launchOf(fields),
      ...(env === undefined ? {} : { env }),
    };
  });
}

/** The MCP servers, then the language servers of Claude Code, in the order the manifest gives them. */
export function declaredServers(manifest: Manifest): RecordedServer[] {
  return [
    ...serversOf("mcp", valueAt(manifest, "mcpServers")),
    ...serversOf("lsp", valueAt(manifest, "claude", "lsp")),
  ];
}
