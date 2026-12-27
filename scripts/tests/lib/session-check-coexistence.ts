// session-check-coexistence.ts — the opt-in steps of the session-check coexistence cases (spec 0246 R11),
// shared by session-check-hooks-coexistence.test.ts and session-check-hooks-coexistence-b.test.ts. The
// steps drive the REAL usage-capture entry (scripts/usage-capture-optin.ts) in the sandbox of the case.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { type Cli, REPO, type Sandbox } from "./session-check-harness.ts";
import { hookFile } from "./session-check-hooks-kit.ts";

export function optinFile(sb: Sandbox, cli: Exclude<Cli, "antigravity">): string {
  if (cli === "copilot")
    return path.join(sb.home, ".copilot", "hooks", "copilot-transcript-hooks.json");
  return hookFile(sb, cli);
}

export const ANSWERS = [
  "sr-accept",
  "uc-yes",
  "uc-no",
  "uc-cancel",
  "uc-keep",
  "uc-remove",
] as const;
export type Answer = (typeof ANSWERS)[number];

/** One opt-in step as the setup runs it, through the usage-capture entry. */
export function optin(sb: Sandbox, cli: Exclude<Cli, "antigravity">, answer: Answer): void {
  const cfg = optinFile(sb, cli);
  const entry = path.join(REPO, "scripts", "usage-capture-optin.ts");
  const manifest = path.join(REPO, "hooks", `${cli}-transcript-hooks.json`);
  const node = (...args: string[]): string => {
    const r = spawnSync(
      process.execPath,
      ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", entry, ...args],
      { env: sb.env(), encoding: "utf8", cwd: sb.root },
    );
    assert.equal(r.status, 0, `${cli} ${answer} ${args[0]}: ${r.stdout}${r.stderr}`);
    return r.stdout.trim();
  };
  const apply = (ans: string): void => {
    node("apply", cli, cfg, REPO, node("state", cli, cfg), ans);
  };
  if (answer === "sr-accept") {
    fs.mkdirSync(path.dirname(cfg), { recursive: true });
    node("merge-session-recording-hooks", cli, cfg, manifest);
  } else if (answer === "uc-yes") apply("yes");
  else if (answer === "uc-no") apply("no");
  else if (answer === "uc-cancel") apply("");
  else if (answer === "uc-keep") {
    apply("yes");
    apply("keep");
  } else {
    apply("yes");
    apply("remove");
  }
}
