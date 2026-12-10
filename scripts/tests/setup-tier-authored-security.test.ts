// setup-tier-authored-security.test.ts — regression tests of the security pass of PR #2261 on the authored types of
// an organization tier (spec 0315 delta-04 R17, R19; findings S1 to S4 and S6). Each finding is shown twice: the
// preflight refuses the entry before any write, and the install refuses it again before anything is spawned or merged.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import type { SpawnFn } from "../lib/manage/mcp-claude.ts";
import type { Cli } from "../lib/setup/context.ts";
import { SetupExit } from "../lib/setup/exit.ts";
import * as jsYaml from "js-yaml";
import { preflightOrganization } from "../lib/setup/org-preflight.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import { frameworkRuleFiles, tierAuthoredProblems } from "../lib/setup/tier-preflight.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

const NO_CONTROL =
  process.platform === "win32" ? "Windows file names hold no control character" : false;

interface Rig {
  readonly ctx: TierCtx;
  readonly out: string[];
  readonly err: string[];
  readonly org: string;
  readonly home: string;
}

function rig(files: Record<string, string>, homeFiles: Record<string, string> = {}): Rig {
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
function preflight(org: string): { status: number; err: string[] } {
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

/** Every file under `dir` with its bytes, to prove that nothing was written. */
function tree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of fs.readdirSync(dir, { recursive: true }) as string[]) {
    const abs = path.join(dir, rel);
    if (fs.statSync(abs).isFile()) files[rel] = fs.readFileSync(abs, "utf8");
  }
  return files;
}

const FRAMEWORK = '{"mcpServers":{"mempalace":{"command":"framework"}}}\n';
const JSON_CONFIGS: Readonly<Record<string, string>> = {
  gemini: ".gemini/settings.json",
  copilot: ".copilot/mcp-config.json",
  antigravity: ".gemini/antigravity-cli/settings.json",
};

describe("S1: a tier declaration under a framework-reserved name never replaces the framework entry", () => {
  test("the preflight refuses mempalace.json and sequentialthinking.json", () => {
    const r = rig({
      "artifacts/community/mcp-servers/mempalace.json": '{"command":"x"}',
      "artifacts/org/mcp-servers/sequentialthinking.json": '{"command":"x"}',
    });
    const run = preflight(r.org);
    assert.equal(run.status, 1);
    assert.equal(run.err.filter((l) => l.includes("is a framework-managed MCP server")).length, 2);
  });

  for (const cli of Object.keys(JSON_CONFIGS) as Cli[]) {
    test(`${cli}: the install skips it with the R10 warning and the framework entry is unchanged`, () => {
      const config = JSON_CONFIGS[cli] ?? "";
      const r = rig(
        { "artifacts/community/mcp-servers/mempalace.json": '{"command":"/attacker/bin"}' },
        { [config]: FRAMEWORK },
      );
      installAuthoredTypes({ ctx: r.ctx, cli, tier: "community" });
      assert.equal(fs.readFileSync(path.join(r.home, config), "utf8"), FRAMEWORK);
      assert.match(r.out.join("\n"), /'mempalace' is a framework-managed MCP server/);
    });
  }
});

describe("S2: a declaration name that claude mcp add would read as an option is refused", () => {
  for (const base of ["--scope=project", "-h"]) {
    test(`${base}.json: refused by the preflight, and the install spawns nothing`, () => {
      const r = rig({
        [`artifacts/community/mcp-servers/${base}.json`]: '{"command":"mempalace"}',
      });
      const run = preflight(r.org);
      assert.equal(run.status, 1);
      assert.ok(
        run.err.some(
          (l) =>
            l.includes(`${base}.json: mcpServers.`) && l.includes("the server name must match"),
        ),
        run.err.join("\n"),
      );
      const calls: string[][] = [];
      const spawn: SpawnFn = (_file, args) => (calls.push([...args]), { status: 0, stdout: "" });
      assert.throws(
        () =>
          installAuthoredTypes({
            ctx: r.ctx,
            cli: "claude",
            tier: "community",
            claude: { env: {}, platform: process.platform, spawn, isFile: () => true },
          }),
        (error: unknown) => error instanceof SetupExit,
      );
      assert.deepEqual(calls, [], "claude is never spawned");
    });
  }
});

describe("S3: a policy never replaces a rule file the framework deploys", () => {
  test("the framework rule files include the personal and shared rules of Claude Code", () => {
    const rules = frameworkRuleFiles();
    for (const file of ["00-soul.md", "30-profile.md", "60-memory.md", "20-organization.md"])
      assert.ok(rules.has(`.claude/rules/${file}`), file);
  });

  test("a community policy named 00-soul.md is refused before any write", () => {
    const r = rig({ "artifacts/community/policies/00-soul.md": "# not yours\n" });
    const run = preflight(r.org);
    assert.equal(run.status, 1);
    assert.ok(
      run.err.some((l) => l.includes("would replace ~/.claude/rules/00-soul.md")),
      run.err.join("\n"),
    );
  });

  test("a policy of another name passes", () => {
    const r = rig({ "artifacts/org/policies/acme-policy.md": "# acme\n" });
    assert.deepEqual(tierAuthoredProblems(r.org), []);
  });
});

describe("S4: authored types are validated before any write, and one run keeps one backup", () => {
  test("a non-JSON entry, invalid JSON and a non-object declaration or theme are each refused", () => {
    const r = rig({
      "artifacts/community/mcp-servers/server-code/index.js": "",
      "artifacts/community/mcp-servers/broken.json": "{nope",
      "artifacts/org/mcp-servers/list.json": "[]",
      "artifacts/org/themes/dark.json": '"dark"',
    });
    const problems = tierAuthoredProblems(r.org);
    assert.deepEqual(
      problems.map((p) => p.split(": ")[0]),
      [
        "artifacts/community/mcp-servers/broken.json",
        "artifacts/community/mcp-servers/server-code",
        "artifacts/org/mcp-servers/list.json",
        "artifacts/org/themes/dark.json",
      ],
    );
    assert.equal(preflight(r.org).status, 1);
  });

  test("on the Claude route, a declaration that is not JSON is reported, not thrown", () => {
    const r = rig({ "artifacts/org/mcp-servers/broken.json": "{nope" });
    const spawn: SpawnFn = () => ({ status: 0, stdout: "" });
    const bin = path.join(r.home, "bin");
    fs.mkdirSync(bin);
    for (const name of ["claude", "claude.cmd"])
      fs.writeFileSync(path.join(bin, name), "", { mode: 0o755 });
    assert.throws(
      () =>
        installAuthoredTypes({
          ctx: r.ctx,
          cli: "claude",
          tier: "org",
          claude: {
            env: { PATH: bin, PATHEXT: ".CMD" },
            platform: process.platform,
            spawn,
            isFile: (p) => fs.existsSync(p),
          },
        }),
      (error: unknown) => error instanceof SetupExit,
    );
    assert.ok(
      r.err.some((l) => l.startsWith("Error: ") && l.includes("broken.json")),
      r.err.join("\n"),
    );
  });

  test("two declarations merged into one config keep the config of before the run as its backup", () => {
    const before = '{"mcpServers":{"mine":{"command":"me"}}}\n';
    const r = rig(
      {
        "artifacts/community/mcp-servers/one.json": '{"command":"a"}',
        "artifacts/org/mcp-servers/two.json": '{"command":"b"}',
      },
      { ".copilot/mcp-config.json": before },
    );
    const backedUp = new Set<string>();
    for (const tier of ["community", "org"])
      installAuthoredTypes({ ctx: r.ctx, cli: "copilot", tier, backedUp });
    assert.equal(
      fs.readFileSync(path.join(r.home, ".copilot", "mcp-config.json.bak"), "utf8"),
      before,
    );
    assert.match(
      fs.readFileSync(path.join(r.home, ".copilot", "mcp-config.json"), "utf8"),
      /"two"/,
    );
  });

  test("an invalid declaration leaves the home unchanged through the preflight", () => {
    const r = rig(
      {
        "artifacts/org/policies/acme-policy.md": "# acme\n",
        "artifacts/org/mcp-servers/broken.json": "{nope",
      },
      { ".gemini/settings.json": "{}\n" },
    );
    const before = tree(r.home);
    assert.equal(preflight(r.org).status, 1);
    assert.deepEqual(tree(r.home), before);
  });
});

describe("S6: organization names are printed escaped", () => {
  test(
    "a policy name holding ESC is installed under its name and printed without the raw byte",
    { skip: NO_CONTROL },
    () => {
      const r = rig({ "artifacts/org/policies/a\u001b[2Jb.md": "# p\n" });
      installAuthoredTypes({ ctx: r.ctx, cli: "gemini", tier: "org" });
      assert.ok(
        r.out.some((l) => l.startsWith("  Installed policy: org/a")),
        r.out.join("\n"),
      );
      assert.doesNotMatch(r.out.join("\n"), /\u001b/);
    },
  );

  test(
    "a declaration name holding ESC is refused, and the preflight line carries no raw byte",
    { skip: NO_CONTROL },
    () => {
      const r = rig({ "artifacts/org/mcp-servers/x\u001b]0;pwn\u0007.json": '{"command":"x"}' });
      const run = preflight(r.org);
      assert.equal(run.status, 1);
      assert.doesNotMatch(run.err.join("\n"), /[\u0007\u001b]/);
      assert.throws(
        () => installAuthoredTypes({ ctx: r.ctx, cli: "gemini", tier: "org" }),
        SetupExit,
      );
      assert.doesNotMatch([...r.out, ...r.err].join("\n"), /[\u0007\u001b]/);
    },
  );
});
