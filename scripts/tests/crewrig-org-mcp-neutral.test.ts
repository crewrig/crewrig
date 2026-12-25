// crewrig-org-mcp-neutral.test.ts — `build` and `setup` read a tier `mcp-servers/<name>.json` as one neutral server
// (spec 0315 delta-07 R33, R34, R35), end to end. The template launcher runs unmodified against an archive built from
// manifest.txt alone, with the isolation of org-rig.ts (a PATH of node, git and stub `claude`/`agy`, a temporary HOME,
// an answer for every question). A member outside the vocabulary is named once per server and never reaches a CLI;
// a server with no endpoint, or a native remote shape, ends a two-root run with code 1 before any write.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT, answerArgs, newWorld, type World } from "./lib/org-rig.ts";
import { withoutPlaceholderWarnings } from "./lib/placeholder-warning-lines.ts";

const rigs = trackRigs();
const servers = trackServers();

const BOTH_TIERS = answerArgs({ "overlay.community": "yes", "overlay.org": "yes" });
const SENTINEL_A = "SENTINEL-VALUE-7f3a";
const SENTINEL_B = "SENTINEL-VALUE-9c2e";
const TIER = "artifacts/community/mcp-servers";
const NATIVE = JSON.stringify({
  command: "acme",
  trust: true,
  includeTools: [SENTINEL_A],
  "x-note": SENTINEL_B,
});

const warnings = (text: string): string[] =>
  withoutPlaceholderWarnings(text)
    .split("\n")
    .filter((l) => l.trimStart().startsWith("WARNING:"));

/** The home without the version cache that the first command extracts (what setup itself could write). */
const home = (world: World): string[] =>
  snapshot(world.rig.home).filter(
    (line) => line !== ".crewrig/" && !line.startsWith(".crewrig/versions/"),
  );

function settings(world: World, rel: string): Record<string, Record<string, unknown>> {
  return JSON.parse(
    fs.readFileSync(path.join(world.rig.home, ...rel.split("/")), "utf8"),
  ) as Record<string, Record<string, unknown>>;
}

describe("R34: a dropped member is named, its value is not", () => {
  test("build: the preflight prints one WARNING naming acme.json, acme and trust, and the exit code is 0", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { [`${TIER}/acme.json`]: '{"command":"acme","trust":true}' },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    const lines = warnings(run.stdout);
    assert.equal(lines.length, 1, run.out);
    assert.ok(
      lines[0]?.includes("acme.json") && lines[0].includes("acme") && lines[0].includes("trust"),
    );
  });

  test("a two-root setup warns once, in the whole run, by the preflight", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { [`${TIER}/acme.json`]: '{"command":"acme","trust":true}' },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 0, run.out);
    const lines = warnings(run.out);
    assert.equal(lines.length, 1, run.out);
    assert.ok(
      lines[0]?.includes("acme.json") && lines[0].includes("acme") && lines[0].includes("trust"),
    );
    assert.deepEqual(settings(world, ".gemini/settings.json")["mcpServers"]?.["acme"], {
      command: "acme",
    });
  });

  test("a tier declaration and a manifest server with the same members: exactly two lines, tier first, no value, exit 0", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        [`${TIER}/acme.json`]: NATIVE,
        "mcp-servers.org.json": JSON.stringify({
          mcpServers: { acme2: JSON.parse(NATIVE) as unknown },
        }),
      },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 0, run.out);
    const lines = warnings(run.stdout);
    assert.equal(lines.length, 2, run.out);
    assert.ok(lines[0]?.includes("artifacts/community/mcp-servers/acme.json"), lines[0]);
    assert.ok(
      lines[0]?.includes("acme") && lines[0].includes("includeTools, trust, x-note"),
      lines[0],
    );
    assert.ok(lines[1]?.includes("mcp-servers.org.json") && lines[1].includes("acme2"), lines[1]);
    assert.ok(lines[1]?.includes("includeTools, trust, x-note"), lines[1]);
    assert.ok(!run.out.includes("SENTINEL-VALUE"), "no output line holds a dropped value");
    const written = fs.readFileSync(path.join(world.rig.home, ".gemini", "settings.json"), "utf8");
    assert.ok(!written.includes("SENTINEL-VALUE") && !written.includes("includeTools"));
  });

  test("claude: the argv holds no trust or includeTools", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: { [`${TIER}/acme.json`]: NATIVE }, gitignore: IGNORE_TEXT });

    const run = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);

    assert.equal(run.code, 0, run.out);
    const adds = world.tools.calls("claude").filter((a) => a[0] === "mcp" && a[1] === "add");
    assert.deepEqual(
      adds.filter((a) => a.includes("acme")),
      [["mcp", "add", "--scope", "user", "acme", "--", "acme"]],
    );
    assert.equal(warnings(run.out).length, 1, run.out);
    assert.ok(!JSON.stringify(world.tools.calls("claude")).includes("SENTINEL-VALUE"));
  });
});

describe("R33: the type themes stays verbatim in a two-root run (v1-F2)", () => {
  test("gemini: a theme with a member named type is written as authored, with no warning", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { "artifacts/community/themes/acme.json": '{"name":"acme","type":"custom"}\n' },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(settings(world, ".gemini/settings.json")["themes"]?.["acme"], {
      name: "acme",
      type: "custom",
    });
    assert.deepEqual(warnings(run.out), []);
  });
});

describe("R35: a declaration with no endpoint ends a two-root run before any write", () => {
  test("broken.json: code 1, the file and the server named, the home unchanged", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        [`${TIER}/broken.json`]: '{"args":["serve"]}',
        [`${TIER}/acme.json`]: '{"command":"acme"}',
      },
      gitignore: IGNORE_TEXT,
    });
    assert.equal((await world.run(dir, "build")).code, 1, "build shares the preflight");
    const before = home(world);

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 1, run.out);
    assert.ok(run.stderr.includes("broken.json") && run.stderr.includes("broken"), run.stderr);
    assert.deepEqual(home(world), before, "nothing is written in the home");
    assert.deepEqual(
      world.tools.calls("claude").filter((a) => a[1] === "add"),
      [],
    );
  });

  test("jira.json with httpUrl: code 1, the file, the server, the member and the neutral replacement named", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { [`${TIER}/jira.json`]: '{"httpUrl":"https://x.example/mcp"}' },
      gitignore: IGNORE_TEXT,
    });
    assert.equal((await world.run(dir, "build")).code, 1);
    const before = home(world);

    const run = await world.run(dir, "setup", ["--cli", "gemini", ...BOTH_TIERS]);

    assert.equal(run.code, 1, run.out);
    for (const part of ["jira.json", "jira", "httpUrl", '"transport": "http"', '"url"'])
      assert.ok(run.stderr.includes(part), `${part}\n${run.stderr}`);
    assert.deepEqual(home(world), before);
  });

  test("a manifest server with no endpoint: code 1 naming mcp-servers.org.json and the server, nothing written", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        "mcp-servers.org.json": JSON.stringify({ mcpServers: { broken: { args: ["x"] } } }),
      },
      gitignore: IGNORE_TEXT,
    });
    assert.equal((await world.run(dir, "build")).code, 1);
    const before = home(world);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.ok(
      run.stderr.includes("mcp-servers.org.json") && run.stderr.includes("broken"),
      run.stderr,
    );
    assert.deepEqual(home(world), before);
    assert.deepEqual(
      world.tools.calls("claude").filter((a) => a[1] === "add"),
      [],
    );
  });
});

describe("R33, R37: a remote tier declaration registers on Claude Code in a two-root run", () => {
  test("transport http, url and headers become the remote claude mcp add argv", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        [`${TIER}/jira.json`]:
          '{"transport":"http","url":"https://jira.example/mcp","headers":{"Authorization":"Bearer x"}}',
      },
      gitignore: IGNORE_TEXT,
    });

    const run = await world.run(dir, "setup", ["--cli", "claude", ...BOTH_TIERS]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(
      world.tools.calls("claude").filter((a) => a[1] === "add" && a.includes("jira")),
      [
        [
          "mcp",
          "add",
          "--scope",
          "user",
          "--transport",
          "http",
          "jira",
          "https://jira.example/mcp",
          "--header",
          "Authorization: Bearer x",
        ],
      ],
    );
  });
});
