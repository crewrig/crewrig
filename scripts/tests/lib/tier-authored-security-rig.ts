// tier-authored-security-rig.ts — the temporary organization, home and tier context shared by the
// tier-authored security suites (setup-tier-authored-security.test.ts, setup-tier-authored-sequentialthinking.test.ts).
// Importing this module registers the teardown of the scratch directories.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach } from "node:test";

import * as jsYaml from "js-yaml";
import { preflightOrganization } from "../../lib/setup/org-preflight.ts";
import type { TierCtx } from "../../lib/setup/tier-install.ts";

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

export interface Rig {
  readonly ctx: TierCtx;
  readonly out: string[];
  readonly err: string[];
  readonly org: string;
  readonly home: string;
}

export function rig(files: Record<string, string>, homeFiles: Record<string, string> = {}): Rig {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tier-security-")));
  scratches.push(root);
  const org = path.join(root, "org");
  const home = path.join(root, "home");
  const write = (base: string, all: Record<string, string>): void => {
    for (const [rel, text] of Object.entries(all)) {
      fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
      fs.writeFileSync(path.join(base, rel), text);
    }
  };
  write(org, files);
  fs.mkdirSync(home, { recursive: true });
  write(home, homeFiles);
  const out: string[] = [];
  const err: string[] = [];
  const ctx: TierCtx = {
    io: { out: (l) => void out.push(l), err: (l) => void err.push(l), errRaw: () => undefined },
    env: {},
    platform: process.platform,
    link: false,
    repoDir: path.join(root, "version"),
    home,
    org: { dir: org, staging: path.join(root, "staging") },
  };
  return { ctx, out, err, org, home };
}

/** Run the preflight; its status and the lines it printed on standard error. */
export function preflight(org: string): { status: number; err: string[] } {
  const err: string[] = [];
  const io = {
    out: () => undefined,
    err: (l: string) => void err.push(l),
    errRaw: () => undefined,
  };
  return {
    status: preflightOrganization({
      orgDir: org,
      command: "setup",
      io,
      versionRoot: org,
      yaml: jsYaml,
    }),
    err,
  };
}

export const FRAMEWORK = '{"mcpServers":{"mempalace":{"command":"framework"}}}\n';
export const JSON_CONFIGS: Readonly<Record<string, string>> = {
  gemini: ".gemini/settings.json",
  copilot: ".copilot/mcp-config.json",
  antigravity: ".gemini/config/mcp_config.json",
};
