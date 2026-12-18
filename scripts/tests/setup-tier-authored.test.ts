// setup-tier-authored.test.ts — the authored types of an organization tier, unit level (spec 0315 delta-04 R19, R26).
//
// The routes are pinned against the manage descriptors of fork mode, so a destination read anywhere else fails here;
// the gap pairs are exactly those of the CLI matrix (row 12). The installs run on a scratch organization and home.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import { MANAGE_DESCRIPTORS } from "../lib/manage/descriptors.ts";
import type { CliDescriptor, TypeDescriptor } from "../lib/manage/types.ts";
import { CLIS } from "../lib/setup/context.ts";
import type { Cli } from "../lib/setup/context.ts";
import { SetupExit } from "../lib/setup/exit.ts";
import { authoredRoute } from "../lib/setup/tier-authored-route.ts";
import {
  AUTHORED_TYPES,
  installAuthoredTypes,
  tierDefinesComponent,
} from "../lib/setup/tier-authored.ts";
import { notBuiltLine, offersTier, overlayHeader } from "../lib/setup/tier-install.ts";
import type { TierCtx } from "../lib/setup/tier-install.ts";

const scratches: string[] = [];
afterEach(() => {
  for (const dir of scratches.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

interface Rig {
  readonly ctx: TierCtx;
  readonly out: string[];
  readonly err: string[];
  readonly org: string;
  readonly home: string;
}

function rig(withOrg = true, files: Record<string, string> = {}): Rig {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tier-authored-")));
  scratches.push(root);
  const org = path.join(root, "org");
  const home = path.join(root, "home");
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(org, rel)), { recursive: true });
    fs.writeFileSync(path.join(org, rel), text);
  }
  fs.mkdirSync(home, { recursive: true });
  const out: string[] = [];
  const err: string[] = [];
  const ctx: TierCtx = {
    io: { out: (l) => void out.push(l), err: (l) => void err.push(l), errRaw: () => undefined },
    env: {},
    platform: process.platform,
    link: false,
    repoDir: path.join(root, "version"),
    home,
    ...(withOrg ? { org: { dir: org, staging: path.join(root, "staging") } } : {}),
  };
  return { ctx, out, err, org, home };
}

const GAPS = ["claude/themes", "copilot/policies", "copilot/themes", "antigravity/themes"];

describe("R19, R26: the route of each pair of type and CLI comes from fork mode", () => {
  test("the gap pairs are exactly those the CLI matrix records", () => {
    const gaps = CLIS.flatMap((cli) =>
      ["agents", ...AUTHORED_TYPES]
        .filter((type) => authoredRoute(cli, type).kind === "gap")
        .map((type) => `${cli}/${type}`),
    );
    assert.deepEqual(gaps.sort(), [...GAPS].sort());
  });

  test("every placed or merged type uses the destination of its manage descriptor", () => {
    for (const cli of CLIS) {
      const descriptor: CliDescriptor | undefined = MANAGE_DESCRIPTORS.find((d) => d.cli === cli);
      assert.ok(descriptor !== undefined, cli);
      for (const type of AUTHORED_TYPES) {
        const route = authoredRoute(cli, type);
        const declared: TypeDescriptor | undefined = descriptor.types.find((t) => t.name === type);
        if (route.kind === "place") assert.equal(route.dest, declared?.dest, `${cli}/${type}`);
        if (route.kind === "merge") {
          assert.equal(descriptor.mcp.kind === "json" ? descriptor.mcp.file : "", route.file);
          assert.equal(route.key, declared?.mcpKey, `${cli}/${type}`);
        }
        if (route.kind === "register") assert.equal(descriptor.mcp.kind, "spawn", `${cli}/${type}`);
      }
    }
  });

  test("a command is a skill for three CLIs and the compiled .toml for Gemini CLI", () => {
    for (const cli of ["claude", "copilot", "antigravity"] as Cli[])
      assert.equal(authoredRoute(cli, "commands").kind, "skill", cli);
    assert.deepEqual(authoredRoute("gemini", "commands"), {
      kind: "place",
      dest: ".gemini/commands",
      staged: "commands",
    });
  });
});

describe("R19: installAuthoredTypes", () => {
  test("Gemini CLI: policies are copied, the declaration and the theme are merged into settings.json", () => {
    const r = rig(true, {
      "artifacts/org/policies/p.md": "# p\n",
      "artifacts/org/mcp-servers/acme.json": '{"command":"node"}\n',
      "artifacts/org/themes/dark.json": '{"name":"dark"}\n',
    });
    const staged = path.join(r.ctx.org?.staging ?? "", "dist", "org", ".gemini", "commands");
    fs.mkdirSync(staged, { recursive: true });
    fs.writeFileSync(path.join(staged, "go.toml"), 'prompt = "go"\n');

    installAuthoredTypes({ ctx: r.ctx, cli: "gemini", tier: "org" });

    assert.equal(
      fs.readFileSync(path.join(r.home, ".gemini", "policies", "p.md"), "utf8"),
      "# p\n",
    );
    assert.ok(fs.existsSync(path.join(r.home, ".gemini", "commands", "go.toml")));
    const settings = JSON.parse(
      fs.readFileSync(path.join(r.home, ".gemini", "settings.json"), "utf8"),
    ) as Record<string, Record<string, unknown>>;
    assert.deepEqual(Object.keys(settings["mcpServers"] ?? {}), ["acme"]);
    assert.deepEqual(Object.keys(settings["themes"] ?? {}), ["dark"]);
    assert.ok(
      r.out.includes("  Installed policy: org/p.md -> ~/.gemini/policies/p.md"),
      r.out.join("\n"),
    );
    assert.deepEqual(r.err, []);
  });

  test("Copilot CLI prints one gap line per type it cannot install, and the exit is unaffected", () => {
    const r = rig(true, {
      "artifacts/community/agents/a/AGENT.md": "a",
      "artifacts/community/policies/p.md": "p",
    });
    installAuthoredTypes({ ctx: r.ctx, cli: "copilot", tier: "community" });
    // The agent is compiled with the tier (spec 0318 R6): it is no gap, and it is placed by the tier install.
    assert.deepEqual(
      r.out.map((line) => line.split(" — ")[0]),
      ["  Not installed for Copilot CLI: community/policies (1)"],
    );
    assert.equal(fs.readdirSync(r.home).length, 0, "nothing is written");
  });

  test("an MCP entry that is not a JSON declaration is refused as fork mode refuses it, after every type ran", () => {
    const r = rig(true, {
      "artifacts/org/mcp-servers/server-code/index.js": "",
      "artifacts/org/policies/p.md": "p",
    });
    assert.throws(
      () => installAuthoredTypes({ ctx: r.ctx, cli: "antigravity", tier: "org" }),
      (error: unknown) => error instanceof SetupExit,
    );
    assert.match(r.err[0] ?? "", /server-code' is not a JSON MCP declaration\.$/);
    assert.ok(fs.existsSync(path.join(r.home, ".gemini", "antigravity-cli", "rules", "p.md")));
  });

  test("a checkout run installs nothing: fork mode keeps its own commands", () => {
    const r = rig(false, {});
    installAuthoredTypes({ ctx: r.ctx, cli: "gemini", tier: "org" });
    assert.deepEqual([r.out, r.err, fs.readdirSync(r.home)], [[], [], []]);
  });
});

describe("R18, R19: a tier of authored types alone is offered in a two-root run", () => {
  test("offersTier and tierDefinesComponent see a policy, and the checkout does not", () => {
    const r = rig(true, {
      "artifacts/community/policies/p.md": "p",
      "artifacts/org/skills/.gitkeep": "",
    });
    assert.equal(tierDefinesComponent(r.org, "community"), true);
    assert.equal(tierDefinesComponent(r.org, "org"), false);
    assert.equal(offersTier(r.ctx, "claude", "community"), true);
    assert.equal(offersTier(r.ctx, "claude", "org"), false);
    assert.equal(offersTier(rig(false).ctx, "claude", "community"), false);
  });

  test("the line of an uncompiled tier names no framework path in a two-root run", () => {
    assert.doesNotMatch(notBuiltLine(rig(true).ctx, "org", "/x", "copilot"), /scripts\//);
    assert.match(notBuiltLine(rig(false).ctx, "org", "/x", "copilot"), /scripts\/build-components/);
  });

  test("the organization question is headed by the organization's skills and agents on every CLI (issue #2392)", () => {
    const dest = {
      claude: "~/.claude/skills",
      gemini: "~/.gemini/skills",
      antigravity: "~/.gemini/config/skills",
    };
    const two = rig(true).ctx;
    const fork = rig(false).ctx;
    for (const cli of CLIS) {
      const at = (c: TierCtx): string =>
        cli === "copilot" ? path.join(c.home, ".copilot", "skills") : dest[cli];
      assert.equal(
        overlayHeader(two, cli, "org"),
        `Install your organization's skills and agents to ${at(two)}?`,
      );
      assert.equal(
        overlayHeader(two, cli, "community"),
        `Install 'community' components to ${at(two)}? (opt-in)`,
      );
      assert.equal(
        overlayHeader(fork, cli, "org"),
        `Install 'org' components to ${at(fork)}? (opt-in)`,
      );
    }
  });
});
