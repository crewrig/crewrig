// setup-home-link-config-callsites.test.ts — a static tripwire over the configuration writers of the setup (issue
// #2347). Every scripts/lib/setup/*.ts module, and scripts/lib/playwright-mcp.ts, that imports writeJsonConfig,
// writeJsonConfigSecure, backupFile or mergeJsonEntry must import the home-link guard and call one of its checks, or be
// allowlisted below with the reason it writes without one. A writer added later without the guard fails here, not on a
// user's machine. The behaviour of each guarded writer is in setup-home-link-config*.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const SETUP = path.join(REPO, "scripts", "lib", "setup");
const WRITERS = ["writeJsonConfig", "writeJsonConfigSecure", "backupFile", "mergeJsonEntry"];
const GUARD_FILE = "home-link-guard.ts";
const GUARD_CHECKS = ["skipLinkedConfig", "skipLinkedDir"];

/**
 * The modules that import a writer and are not guarded, each with the reason. A reason that stops being true (the
 * module no longer imports a writer) fails the stale-entry test, so the list stays exact.
 */
const ALLOW: Readonly<Record<string, string>> = {
  "json-secure.ts":
    "defines writeJsonConfigSecure and the backup it makes; the sites that call it are the guarded ones",
  "install-record-remove.ts":
    'removes a recorded entry through guardedPath, which refuses any linked segment ("unsafe"); pinned by setup-home-link-config.test.ts',
  "org-hook-file.ts":
    'writes a hook file only after reading it through guardedPath ("unsafe" under a link); pinned by crewrig-install-record-hook-neighbours.test.ts and crewrig-setup-org-hooks-step.test.ts',
  "mcp-claude-step.ts":
    "restores ~/.claude.json, a file directly in HOME, which the guard never covers (issue #2347, rule 4)",
  "mcp-json-writers.ts":
    "backs up and writes the Copilot and Antigravity configurations for steps that check the link first; the importers are checked by their own test",
};

interface Module {
  readonly name: string;
  readonly source: string;
}

interface Import {
  readonly names: readonly string[];
  readonly from: string;
}

/** The named imports of a module, several lines allowed: `import { a, type b as c } from "x"` gives a and b. */
function importsOf(source: string): Import[] {
  return [...source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*"([^"]+)"/g)].map((m) => ({
    names: (m[1] ?? "")
      .split(",")
      .map((part) =>
        (
          part
            .trim()
            .replace(/^type\s+/, "")
            .split(/\s+as\s+/)[0] ?? ""
        ).trim(),
      )
      .filter((name) => name !== ""),
    from: m[2] ?? "",
  }));
}

/** The writers a module imports, and whether it imports the guard and calls one of its checks. */
function audit(source: string): { writers: string[]; guarded: boolean } {
  const imports = importsOf(source);
  const writers = imports.flatMap((i) => i.names.filter((n) => WRITERS.includes(n)));
  const guard = imports.find((i) => i.from.endsWith(GUARD_FILE));
  const guarded =
    guard !== undefined &&
    guard.names.some((n) => GUARD_CHECKS.includes(n)) &&
    GUARD_CHECKS.some((c) => source.includes(`${c}(`));
  return { writers: [...new Set(writers)], guarded };
}

/** The modules that import a writer, are neither guarded nor allowlisted, as one line each. */
function violations(modules: readonly Module[]): string[] {
  return modules.flatMap((m) => {
    const { writers, guarded } = audit(m.source);
    if (writers.length === 0 || guarded || Object.hasOwn(ALLOW, m.name)) return [];
    return [`${m.name} imports ${writers.join(", ")} without the home-link guard`];
  });
}

function setupModules(): Module[] {
  const files = fs
    .readdirSync(SETUP)
    .filter((f) => f.endsWith(".ts"))
    .sort();
  const modules = files.map((name) => ({
    name,
    source: fs.readFileSync(path.join(SETUP, name), "utf8"),
  }));
  const playwright = path.join(REPO, "scripts", "lib", "playwright-mcp.ts");
  return [
    ...modules,
    { name: "lib/playwright-mcp.ts", source: fs.readFileSync(playwright, "utf8") },
  ];
}

describe("the configuration writers of the setup are guarded (issue #2347)", () => {
  it("every setup module that imports a writer or a backup is guarded, or allowlisted with a reason", () => {
    assert.deepEqual(violations(setupModules()), []);
  });

  it("the scan sees the real writers: gemini-settings.ts imports writeJsonConfigSecure and is guarded", () => {
    const gemini = setupModules().find((m) => m.name === "gemini-settings.ts");
    assert.ok(gemini !== undefined);
    const { writers, guarded } = audit(gemini.source);
    assert.ok(writers.includes("writeJsonConfigSecure"), writers.join(", "));
    assert.equal(guarded, true);
  });

  it("every allowlisted module still imports a writer, and carries a reason (no stale entry)", () => {
    const modules = new Map(setupModules().map((m) => [m.name, m.source]));
    const stale = Object.keys(ALLOW).filter((name) => {
      const source = modules.get(name);
      return source === undefined || audit(source).writers.length === 0;
    });
    assert.deepEqual(stale, []);
    for (const [name, reason] of Object.entries(ALLOW))
      assert.ok(reason.trim().length > 0, `${name} has a reason`);
  });

  it("the importers of mcp-json-writers.ts, which the allowlist leaves unguarded, are guarded", () => {
    const importers = setupModules().filter((m) =>
      importsOf(m.source).some((i) => i.from.endsWith("mcp-json-writers.ts")),
    );
    assert.ok(importers.length > 0, "a step imports mcp-json-writers.ts");
    for (const m of importers) assert.equal(audit(m.source).guarded, true, `${m.name} is guarded`);
  });

  it("self-test: the scan flags an unguarded writer, and accepts the same writer once guarded and called", () => {
    const bare = 'import { backupFile } from "./backup.ts";\nexport const f = backupFile;\n';
    const guarded =
      'import { backupFile } from "./backup.ts";\nimport { skipLinkedConfig } from "./home-link-guard.ts";\n' +
      "export const f = (c: { home: string; io: never }, p: string) => (skipLinkedConfig(c, p) ? 0 : backupFile(c, p));\n";
    const unchecked =
      'import { backupFile } from "./backup.ts";\nimport { skipLinkedConfig } from "./home-link-guard.ts";\nexport const f = backupFile;\n';
    assert.deepEqual(violations([{ name: "probe.ts", source: bare }]), [
      "probe.ts imports backupFile without the home-link guard",
    ]);
    assert.deepEqual(violations([{ name: "probe.ts", source: guarded }]), []);
    assert.deepEqual(violations([{ name: "probe.ts", source: unchecked }]), [
      "probe.ts imports backupFile without the home-link guard",
    ]);
  });
});
