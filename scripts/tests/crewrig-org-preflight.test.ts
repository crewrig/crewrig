// crewrig-org-preflight.test.ts — the preflight of `build` and `setup` over the organization overlays (spec 0315 R17,
// R20 to R23; spec 0315 delta-05 R29 and R30). The unit cases call the preflight on scratch organization directories
// and show each kind of result: an absent overlay (one line), a valid one (nothing printed), and a malformed one of each
// kind (code 1, the file and the reason named, nothing written). The end-to-end cases run `build` and `setup` through the
// launcher, from an archive built from the manifest alone with no node_modules above it: the checker of spec 0199 has to
// load from there, and a malformed overlay leaves the `.gitignore`, the previous `dist/` and the home unchanged.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import type { Io } from "../lib/build-components/types.ts";
import * as jsYaml from "js-yaml";
import { preflightOrganization } from "../lib/setup/org-preflight.ts";
import { REPO, snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { IGNORE_TEXT, newWorld, SKILL_MD, treeDigest, type World } from "./lib/org-rig.ts";

const ABSENT_NAMES = [
  "AGENTS.org.md",
  "mcp-servers.org.json",
  "model-prices.org.json",
  "model-mappings/claude.org.yml",
  "model-mappings/gemini.org.yml",
  "model-mappings/copilot.org.yml",
  "model-mappings/antigravity.org.yml",
];

const rigs = trackRigs();
const servers = trackServers();

let scratch: string;
let counter = 0;

before(() => {
  scratch = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-org-preflight-")),
  );
});

after(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** An organization directory with the given files (a key ending in `/` is a directory). */
function orgWith(files: Record<string, string>): string {
  counter += 1;
  const dir = path.join(scratch, `org-${counter}`);
  fs.mkdirSync(path.join(dir, "artifacts", "org", "skills"), { recursive: true });
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(dir, rel);
    if (rel.endsWith("/")) {
      fs.mkdirSync(target, { recursive: true });
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

/** The names listed on an absent line (spec 0315 R17): the text after "nothing is deployed for them: ", without the period. */
function absentNames(line: string): string[] {
  const lead = "nothing is deployed for them: ";
  return line
    .slice(line.indexOf(lead) + lead.length)
    .replace(/\.$/, "")
    .split(", ");
}

/** Run the preflight of `build` on `dir`, capturing both streams. */
function preflight(
  dir: string,
  command: "build" | "setup" = "build",
): { code: number; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    out: (line) => void out.push(line),
    err: (line) => void err.push(line),
    errRaw: (text) => void err.push(text),
  };
  const code = preflightOrganization({
    orgDir: dir,
    command,
    io,
    versionRoot: REPO,
    yaml: jsYaml,
  });
  return { code, out, err };
}

describe("R1, R17: a hooks home that is absent, or holds only .gitkeep, is named on the absent line, once", () => {
  const HOOK: Record<string, string> = {
    "artifacts/org/hooks/guard/hook.json": `${JSON.stringify({
      name: "guard",
      description: "Refuses a command.",
      event: "pre-tool",
      script: "guard.mjs",
    })}\n`,
    "artifacts/org/hooks/guard/guard.mjs": "export {};\n",
    "artifacts/community/hooks/.gitkeep": "",
  };
  for (const command of ["build", "setup"] as const) {
    test(`${command}: the home that holds only .gitkeep is named on the one absent line, and the home that holds a hook is not`, () => {
      const dir = orgWith(HOOK);

      const run = preflight(dir, command);

      assert.equal(run.code, 0, run.err.join("\n"));
      assert.equal(run.out.length, 1, run.out.join("\n"));
      const names = absentNames(run.out[0] ?? "");
      assert.ok(names.includes("artifacts/community/hooks"), names.join(", "));
      assert.ok(!names.includes("artifacts/org/hooks"), names.join(", "));
      assert.equal(names.length, ABSENT_NAMES.length + 1, names.join(", "));
    });
  }
});

describe("R17: the absent case prints one line and changes nothing", () => {
  test("an organization with no overlay exits 0 and names every absent overlay in one stdout line", () => {
    const dir = orgWith({});
    const before = snapshot(dir);

    const run = preflight(dir);

    assert.equal(run.code, 0);
    assert.equal(run.out.length, 1, run.out.join("\n"));
    for (const name of ABSENT_NAMES) assert.ok(run.out[0]?.includes(name), `${name} is named`);
    assert.match(run.out[0] ?? "", /nothing is deployed/);
    assert.deepEqual(run.err, []);
    assert.deepEqual(snapshot(dir), before, "the preflight writes nothing");
  });

  test("a valid overlay of each kind is used silently: the line names only the overlays that are absent", () => {
    const dir = orgWith({
      "AGENTS.org.md": "# Rules\n",
      "mcp-servers.org.json": '{"mcpServers": {"tool": {"command": "tool-bin"}}}\n',
      "model-prices.org.json": '{"entries": {}, "copilot": {}}\n',
      "model-mappings/claude.org.yml": "target: claude\n",
      "model-mappings/gemini.org.yml": "target: gemini\n",
      "model-mappings/copilot.org.yml": "target: copilot\n",
      "model-mappings/antigravity.org.yml": "target: antigravity\n",
    });

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.equal(run.out.length, 1, run.out.join("\n"));
    assert.deepEqual(
      absentNames(run.out[0] ?? ""),
      ["artifacts/community/hooks", "artifacts/org/hooks"],
      "every overlay is present: the one line names the two hooks homes, which hold nothing",
    );
    assert.deepEqual(run.err, []);
  });

  test("an overlay holding only whitespace is absent, not malformed", () => {
    const dir = orgWith({ "AGENTS.org.md": "  \n\n", "mcp-servers.org.json": "\n" });

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.ok(run.out[0]?.includes("AGENTS.org.md") && run.out[0].includes("mcp-servers.org.json"));
  });
  test("an entry of model-mappings that is not <name>.org.yml is no mapping overlay and stops nothing (R22)", () => {
    const dir = orgWith({
      "model-mappings/notes.org.md": "free text\n",
      "model-mappings/claude.org.yaml": "target: bogus\n",
    });

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.deepEqual(run.err, []);
  });
});

describe("R17, R20 to R23: one malformed file of each kind stops the run with the file named", () => {
  /** A link from the organization directory to a file or a directory outside it, made under the scratch root. */
  const linkOut = (name: string, kind: "file" | "dir") => (dir: string) => {
    const target = path.join(scratch, `outside-${name}`);
    if (kind === "file") fs.writeFileSync(target, "# Outside\n");
    else fs.mkdirSync(target, { recursive: true });
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.symlinkSync(target, path.join(dir, name), kind);
  };
  const cases: readonly {
    label: string;
    files: Record<string, string>;
    prepare?: (dir: string) => void;
    expect: RegExp;
  }[] = [
    {
      label: "AGENTS.org.md is a directory, not a regular file (R20)",
      files: { "AGENTS.org.md/": "" },
      expect: /AGENTS\.org\.md: is not a regular file/,
    },
    {
      label: "mcp-servers.org.json is not valid JSON (R21)",
      files: { "mcp-servers.org.json": '{"mcpServers": ' },
      expect: /mcp-servers\.org\.json: not valid JSON/,
    },
    {
      label: "mcp-servers.org.json has an array for its root (R21)",
      files: { "mcp-servers.org.json": "[]\n" },
      expect: /mcp-servers\.org\.json: the root is not an object/,
    },
    {
      label: "mcpServers is a string (R21)",
      files: { "mcp-servers.org.json": '{"mcpServers": "tool"}\n' },
      expect: /mcp-servers\.org\.json: mcpServers is not an object/,
    },
    {
      label: "one server is not an object, and the server is named (R21)",
      files: { "mcp-servers.org.json": '{"mcpServers": {"bad": 1}}\n' },
      expect: /mcp-servers\.org\.json: server bad: mcpServers\.bad is not an object/,
    },
    {
      label: "model-prices.org.json has entries as a list (R23)",
      files: { "model-prices.org.json": '{"entries": []}\n' },
      expect: /model-prices\.org\.json: entries is not an object/,
    },
    {
      label: "model-prices.org.json has copilot as a string (R23)",
      files: { "model-prices.org.json": '{"copilot": "plan"}\n' },
      expect: /model-prices\.org\.json: copilot is not an object/,
    },
    {
      label: "model-prices.org.json is not valid JSON (R23)",
      files: { "model-prices.org.json": "{" },
      expect: /model-prices\.org\.json: not valid JSON/,
    },
    {
      label:
        "model-prices.org.json is larger than 1 MiB: named with the limit (R23, spec 0320 R14)",
      files: { "model-prices.org.json": `{}${" ".repeat(1024 * 1024)}` },
      expect: /model-prices\.org\.json: is larger than 1048576 bytes/,
    },
    {
      label:
        "a mapping the checker refuses on its own, reported as the checker reports it (R22, R30)",
      files: { "model-mappings/claude.org.yml": "target: bogus\n" },
      expect: /model-mappings\/claude\.org\.yml: A1 /,
    },
    {
      label: "a mapping that makes the checker throw, named and without a stack trace (R30)",
      files: { "model-mappings/gemini.org.yml": "target: gemini\n---\ntarget: gemini\n" },
      expect: /model-mappings\/gemini\.org\.yml: .*single document/,
    },
    {
      label: "a mapping named claud.org.yml, a typo of the target (R22)",
      files: { "model-mappings/claud.org.yml": "target: claude\n" },
      expect:
        /model-mappings\/claud\.org\.yml: names no mapping target.*claude, gemini, copilot, antigravity/,
    },
    {
      label: "AGENTS.org.md is a link that resolves outside the organization directory (R16)",
      files: {},
      prepare: linkOut("AGENTS.org.md", "file"),
      expect: /AGENTS\.org\.md is a link that resolves outside/,
    },
    {
      label: "a nested link under artifacts/community resolves outside (R16)",
      files: {},
      prepare: linkOut("artifacts/community/skills/escape", "dir"),
      expect: /artifacts\/community\/skills\/escape is a link that resolves outside/,
    },
  ];

  for (const { label, files, prepare, expect } of cases) {
    test(label, () => {
      const dir = orgWith(files);
      prepare?.(dir);
      const before = snapshot(dir);

      const run = preflight(dir);

      assert.equal(run.code, 1, run.out.join("\n"));
      assert.ok(
        run.err.some((line) => expect.test(line)),
        `expected ${expect} in: ${run.err.join(" | ")}`,
      );
      assert.ok(
        run.err.every((line) => !/\n\s+at /.test(line) && !/\.ts:\d+:\d+/.test(line)),
        "no stack trace is printed",
      );
      assert.deepEqual(snapshot(dir), before, "the preflight writes nothing");
    });
  }
});

describe("R17: the end-to-end commands refuse a malformed overlay before any write", () => {
  let world: World;

  before(async () => {
    world = await newWorld(rigs, servers);
  });

  test("build exits 1, the .gitignore and the previous dist/ are unchanged, and the malformed file is named", async () => {
    const dir = world.makeOrg({
      gitignore: "# the author's own lines\n",
      files: { "artifacts/org/skills/acme-skill/SKILL.md": SKILL_MD("acme-skill") },
    });
    const first = await world.run(dir, "build");
    assert.equal(first.code, 0, first.out);
    const gitignore = fs.readFileSync(path.join(dir, ".gitignore"), "utf8");
    assert.equal(gitignore, `# the author's own lines\n${IGNORE_TEXT}`);
    const dist = treeDigest(path.join(dir, "dist"));

    fs.writeFileSync(path.join(dir, ".gitignore"), "# the author's own lines\n");
    fs.writeFileSync(path.join(dir, "mcp-servers.org.json"), '{"mcpServers": {"bad": 1}}\n');
    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /crewrig build: mcp-servers\.org\.json: server bad/);
    assert.equal(
      fs.readFileSync(path.join(dir, ".gitignore"), "utf8"),
      "# the author's own lines\n",
    );
    assert.equal(treeDigest(path.join(dir, "dist")), dist, "the previous dist/ is unchanged");
  });

  test("build with no .gitignore and a malformed price list writes neither a .gitignore nor a dist/", async () => {
    const dir = world.makeOrg();
    fs.writeFileSync(path.join(dir, "model-prices.org.json"), '{"entries": []}\n');

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /model-prices\.org\.json: entries is not an object/);
    assert.equal(fs.existsSync(path.join(dir, ".gitignore")), false);
    assert.equal(fs.existsSync(path.join(dir, "dist")), false);
  });

  test("build runs the checker of spec 0199 from the archive: a refused mapping file exits 1 without a module error", async () => {
    const dir = world.makeOrg();
    fs.mkdirSync(path.join(dir, "model-mappings"), { recursive: true });
    fs.writeFileSync(path.join(dir, "model-mappings", "claude.org.yml"), "target: bogus\n");

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /model-mappings\/claude\.org\.yml: A1 /);
    assert.doesNotMatch(run.out, /Cannot find (module|package)|MODULE_NOT_FOUND|js-yaml/);
  });

  test("build of a mapping that makes the checker throw exits 1 with no stack trace", async () => {
    const dir = world.makeOrg();
    fs.mkdirSync(path.join(dir, "model-mappings"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "model-mappings", "gemini.org.yml"),
      "target: gemini\n---\ntarget: gemini\n",
    );

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /model-mappings\/gemini\.org\.yml: .*single document/);
    assert.doesNotMatch(run.out, /\n\s+at /);
  });

  test("build of an empty organization says which overlays are absent and exits 0", async () => {
    const dir = world.makeOrg();

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.out,
      /absent organization overlays, nothing is deployed for them: .*AGENTS\.org\.md/,
    );
  });

  test("setup refuses a malformed price list before any install, and the home is unchanged", async () => {
    const dir = world.makeOrg();
    const primed = await world.run(dir, "build");
    assert.equal(primed.code, 0, primed.out);
    fs.writeFileSync(path.join(dir, "model-prices.org.json"), '{"entries": []}\n');
    const home = snapshot(world.rig.home);

    const run = await world.setup(dir, "claude");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /crewrig setup: model-prices\.org\.json: entries is not an object/);
    assert.deepEqual(snapshot(world.rig.home), home, "nothing in the home changed");
  });
});

describe("R16: a file is checked through every directory link inside the organization, and a dangling link by its target", () => {
  /** A file outside the organization directory, made under the scratch root. */
  const outsideFile = (name: string): string => {
    const file = path.join(scratch, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      "---\nname: outside\ndescription: a file outside the organization\n---\n\nSECRET-BODY-LINE\n",
    );
    return file;
  };

  test("a directory link inside, then a file link out (two hops) is refused, and the file named", () => {
    const dir = orgWith({ "stash/": "" });
    fs.symlinkSync(outsideFile("two-hop/SKILL.md"), path.join(dir, "stash", "SKILL.md"));
    fs.symlinkSync("../../../stash", path.join(dir, "artifacts", "org", "skills", "evil"), "dir");
    const before = snapshot(dir);

    const run = preflight(dir);

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(
      run.err.some((line) =>
        /artifacts\/org\/skills\/evil\/SKILL\.md is a link that resolves outside/.test(line),
      ),
      run.err.join(" | "),
    );
    assert.deepEqual(snapshot(dir), before, "the preflight writes nothing");
  });

  test("the same two hops in an agent under artifacts/community are refused as well", () => {
    const dir = orgWith({ "stash/": "" });
    fs.symlinkSync(outsideFile("agent/AGENT.md"), path.join(dir, "stash", "AGENT.md"));
    fs.mkdirSync(path.join(dir, "artifacts", "community", "agents"), { recursive: true });
    fs.symlinkSync(
      "../../../stash",
      path.join(dir, "artifacts", "community", "agents", "evil"),
      "dir",
    );

    const run = preflight(dir);

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(
      run.err.some((line) => /artifacts\/community\/agents\/evil\/AGENT\.md is a link/.test(line)),
    );
  });

  test("a directory link inside, reaching a file inside, is followed and accepted", () => {
    const dir = orgWith({ "stash/SKILL.md": "---\nname: inside\n---\n" });
    fs.symlinkSync("../../../stash", path.join(dir, "artifacts", "org", "skills", "alias"), "dir");

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join(" | "));
    assert.deepEqual(run.err, []);
  });

  test("a directory link that loops back into the tree ends the walk and exits 0", () => {
    const dir = orgWith({});
    fs.symlinkSync("..", path.join(dir, "artifacts", "org", "skills", "loop"), "dir");

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join(" | "));
  });

  test("an overlay whose parent link leads out is refused although its file does not exist yet", () => {
    const dir = orgWith({});
    const outside = path.join(scratch, `notyet-${counter}`);
    fs.symlinkSync(outside, path.join(dir, "sub"), "dir");
    fs.symlinkSync("sub/f", path.join(dir, "AGENTS.org.md"));

    const first = preflight(dir);
    assert.equal(first.code, 1, first.out.join("\n"));
    assert.ok(
      first.err.some((line) => /AGENTS\.org\.md is a link that resolves outside/.test(line)),
    );

    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, "f"), "# late\n");
    const second = preflight(dir);
    assert.equal(second.code, 1, "judged again: the file appearing outside changes nothing");
  });

  test("a dangling overlay whose target stays inside the organization directory is absent, as before", () => {
    const dir = orgWith({});
    fs.symlinkSync("missing.md", path.join(dir, "AGENTS.org.md"));

    const run = preflight(dir);

    assert.equal(run.code, 0, run.err.join(" | "));
    assert.ok(run.out[0]?.includes("AGENTS.org.md"));
  });
});

describe("organization-supplied names are printed with control characters escaped (spec 0250 R35)", () => {
  test("a server name holding an ESC sequence is printed escaped, and no raw ESC reaches stderr", () => {
    const dir = orgWith({ "mcp-servers.org.json": '{"mcpServers": {"bad\\u001b[2K": 1}}\n' });

    const run = preflight(dir);

    assert.equal(run.code, 1, run.out.join("\n"));
    const text = run.err.join("\n");
    assert.ok(text.includes("bad\\x1b[2K"), text);
    assert.ok(!text.includes("\u001b"), "no raw ESC is printed");
  });

  test(
    "a mapping file name holding an ESC sequence is printed escaped",
    { skip: process.platform === "win32" },
    () => {
      const dir = orgWith({ "model-mappings/claud\u001b[2K.org.yml": "target: claude\n" });

      const run = preflight(dir);

      assert.equal(run.code, 1, run.out.join("\n"));
      const text = run.err.join("\n");
      assert.ok(text.includes("claud\\x1b[2K.org.yml"), text);
      assert.ok(!text.includes("\u001b"), "no raw ESC is printed");
    },
  );
});

describe("R32: class (i) of the table is refused like the others when a link leads out of the organization directory", () => {
  /** A file outside the organization directory, standing for a credentials file. */
  const credentials = (): string => {
    const file = path.join(scratch, `credentials-${counter}`);
    fs.writeFileSync(file, "aws_secret_access_key = SECRET\n");
    return file;
  };
  const refused = (run: { err: string[] }, rel: string): boolean =>
    run.err.some((line) => line.includes(`${rel} is a link that resolves outside`));

  test("config/TOOLS.md linked to a file outside is refused, named, with code 1", () => {
    const dir = orgWith({ "config/ORGANIZATION.md": "# Org\n" });
    fs.symlinkSync(credentials(), path.join(dir, "config", "TOOLS.md"));

    const run = preflight(dir, "setup");

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(refused(run, "config/TOOLS.md"), run.err.join("\n"));
  });

  test("a config/teams directory that is a link out is refused and named", () => {
    const dir = orgWith({ "config/": "" });
    const elsewhere = path.join(scratch, `elsewhere-teams-${counter}`);
    fs.mkdirSync(elsewhere, { recursive: true });
    fs.writeFileSync(path.join(elsewhere, "ops.md"), "# ops\n");
    fs.symlinkSync(elsewhere, path.join(dir, "config", "teams"), "dir");

    const run = preflight(dir, "setup");

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(refused(run, "config/teams"), run.err.join("\n"));
  });

  test("a regular config/teams holding one entry that is a link out is refused, the entry named", () => {
    const dir = orgWith({ "config/teams/dev.md": "# dev\n" });
    fs.symlinkSync(credentials(), path.join(dir, "config", "teams", "ops.md"));

    const run = preflight(dir, "setup");

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(refused(run, "config/teams/ops.md"), run.err.join("\n"));
    assert.ok(!run.err.some((line) => /config\/teams\/dev\.md/.test(line)));
  });

  test("a link that stays inside the organization directory is accepted", () => {
    const dir = orgWith({ "shared/tools.md": "# tools\n", "config/": "" });
    fs.symlinkSync("../shared/tools.md", path.join(dir, "config", "TOOLS.md"));

    const run = preflight(dir, "setup");

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.deepEqual(run.err, []);
  });

  test("absent SOUL.md, PROFILE.md and teams stay accepted and no absent line names a config/ path", () => {
    const dir = orgWith({ "config/ORGANIZATION.md": "# Org\n", "config/TOOLS.md": "# Tools\n" });

    const run = preflight(dir, "setup");

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.deepEqual(run.err, []);
    assert.doesNotMatch(run.out.join("\n"), /config[\\/]/);
  });

  test("a dangling link out at a class (i) path is refused, judged by the place it names", () => {
    const dir = orgWith({ "config/": "" });
    fs.symlinkSync(
      path.join(scratch, "nonexistent-outside", "ORGANIZATION.md"),
      path.join(dir, "config", "ORGANIZATION.md"),
    );

    const run = preflight(dir, "setup");

    assert.equal(run.code, 1, run.out.join("\n"));
    assert.ok(refused(run, "config/ORGANIZATION.md"), run.err.join("\n"));
  });

  test("a dangling link at a class (i) path whose target stays inside is not refused", () => {
    const dir = orgWith({ "config/": "" });
    fs.symlinkSync("../nothing.md", path.join(dir, "config", "SOUL.md"));

    const run = preflight(dir, "setup");

    assert.equal(run.code, 0, run.err.join("\n"));
    assert.doesNotMatch(run.out.join("\n"), /config[\\/]/);
  });

  test("build reads no class (i) path: the same escaping link does not stop it", () => {
    const dir = orgWith({ "config/": "" });
    fs.symlinkSync(credentials(), path.join(dir, "config", "TOOLS.md"));

    const run = preflight(dir, "build");

    assert.equal(run.code, 0, run.err.join("\n"));
  });
});

describe("R16, R32: an entry whose name holds a backslash is judged as the one file it is (POSIX)", () => {
  const skip =
    process.platform === "win32" &&
    "a backslash is a path separator on win32, not a file-name byte";
  const secret = (): string => {
    const file = path.join(scratch, `secret-${counter}`);
    fs.writeFileSync(file, "aws_secret_access_key = SECRET\n");
    return file;
  };

  for (const command of ["build", "setup"] as const) {
    test(
      `${command}: artifacts/community/skills/a\\b.md linked out is refused, named, code 1`,
      { skip },
      () => {
        const dir = orgWith({ "artifacts/community/skills/": "" });
        fs.symlinkSync(secret(), path.join(dir, "artifacts", "community", "skills", "a\\b.md"));

        const run = preflight(dir, command);

        assert.equal(run.code, 1, run.out.join("\n"));
        assert.ok(
          run.err.some((line) =>
            line.includes("artifacts/community/skills/a\\b.md is a link that resolves outside"),
          ),
          run.err.join("\n"),
        );
      },
    );
  }

  test(
    "setup: config/teams/ops\\x.md (class (i)) linked out is refused, named, code 1",
    { skip },
    () => {
      const dir = orgWith({ "config/teams/dev.md": "# dev\n" });
      fs.symlinkSync(secret(), path.join(dir, "config", "teams", "ops\\x.md"));

      const run = preflight(dir, "setup");

      assert.equal(run.code, 1, run.out.join("\n"));
      assert.ok(
        run.err.some((line) =>
          line.includes("config/teams/ops\\x.md is a link that resolves outside"),
        ),
        run.err.join("\n"),
      );
    },
  );
});
