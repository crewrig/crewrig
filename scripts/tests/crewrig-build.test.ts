// crewrig-build.test.ts — `node crewrig build` end to end (spec 0315 R5, R7, R12, R14; delta-01).
//
// Every case runs the template launcher unmodified against a local server that serves an archive built from
// manifest.txt alone, so `build` runs from the cached version root under a temporary HOME (org-rig.ts). Each
// assertion is one a broken command fails: a build that writes outside `dist/` and the `.gitignore`, that
// replaces `dist/` on a failed compile, or that rewrites an ignore file it should only extend.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { homeOutsideVersions, snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  AGENT_MD,
  CONFIG_TOML,
  HOOK_FILES,
  IGNORE_TEXT,
  SKILL_MD,
  newWorld,
  treeDigest,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const SKILL = "artifacts/org/skills/acme-skill/SKILL.md";
const AGENT = "artifacts/org/agents/acme-agent/AGENT.md";
const COMPONENTS = { [SKILL]: SKILL_MD("acme-skill"), [AGENT]: AGENT_MD("acme-agent") };

/** The organization directory as the author left it, with `dist/` and `.gitignore` left out. */
function sources(dir: string): string[] {
  return snapshot(dir).filter(
    (line) => !line.startsWith("dist/") && line !== "dist/" && !line.startsWith(".gitignore"),
  );
}

async function buildWith(world: World, gitignore: string | undefined): Promise<string | undefined> {
  const dir = world.makeOrg(gitignore === undefined ? {} : { gitignore });
  const run = await world.run(dir, "build");
  assert.equal(run.code, 0, run.out);
  const file = path.join(dir, ".gitignore");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
}

describe("R5: build on an empty organization and on one with components", () => {
  test("an empty organization exits 0, says so, and holds the three ignore lines", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg();
    const before = sources(dir);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /organization defines no component/);
    assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), IGNORE_TEXT);
    assert.deepEqual(sources(dir), before, "nothing but dist/ and .gitignore is written");
  });

  test("a skill and an agent are compiled for the four CLIs, and only dist/ and .gitignore are written", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    const before = sources(dir);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /defines no component/);
    for (const [root, skill, agent] of [
      [".claude", "skills/acme-skill/SKILL.md", "agents/acme-agent.md"],
      [".gemini", "skills/acme-skill/SKILL.md", "agents/acme-agent.md"],
      [".github", "skills/acme-skill/SKILL.md", "agents/acme-agent.md"],
      [".agents", "skills/acme-skill/SKILL.md", "agents/acme-agent.md"],
    ]) {
      for (const rel of [skill, agent]) {
        const file = path.join(dir, "dist", "org", root as string, rel as string);
        assert.ok(fs.existsSync(file), `${file} exists`);
      }
    }
    const skill = fs.readFileSync(
      path.join(dir, "dist", "org", ".claude", "skills", "acme-skill", "SKILL.md"),
      "utf8",
    );
    assert.match(skill, /# acme-skill/);
    assert.deepEqual(sources(dir), before);
    assert.deepEqual(homeOutsideVersions(world.rig), [".crewrig/"], "nothing under the home");
  });

  test("the version root is not modified, and two runs on unchanged sources leave identical dist/", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    await world.run(dir, "build");
    const root = world.versionRoot();
    const rootDigest = treeDigest(root);
    const first = snapshot(path.join(dir, "dist"));

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(snapshot(path.join(dir, "dist")), first);
    assert.equal(treeDigest(root), rootDigest, "the version root is byte, path and mode identical");
  });

  test("a hooks directory holding only .gitkeep prints no hook line", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });

    const run = await world.run(dir, "build");

    assert.doesNotMatch(run.out, /organization hook/);
  });
});

/** The files with their keys moved from under `from` to under `to`, so that a link at `from` leads to them. */
function remap(files: Record<string, string>, from: string, to: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([rel, text]) => [
      rel === from || rel.startsWith(`${from}/`) ? `${to}${rel.slice(from.length)}` : rel,
      text,
    ]),
  );
}

/**
 * Makes `link` in the organization `dir` a link to its directory `real`. The placeholder directory that makeOrg lays out at
 * `link`, if any, is replaced. Skips only where the platform does not let the process make a link (EPERM, EACCES, ENOSYS).
 */
function linkInto(
  t: { skip(message?: string): void },
  dir: string,
  real: string,
  link: string,
): boolean {
  fs.rmSync(path.join(dir, link), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(path.join(dir, link)), { recursive: true });
  try {
    fs.symlinkSync(path.join(dir, real), path.join(dir, link), "dir");
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES" && code !== "ENOSYS") throw error;
    t.skip("the platform does not let this test make a symbolic link");
    return false;
  }
}

describe("R1, R7, R8: organization hooks are checked and previewed", () => {
  const HOOKS = {
    ...HOOK_FILES("org", "no-secrets"),
    ...HOOK_FILES("community", "audit", "session-end"),
  };
  const NO_SECRETS = "artifacts/org/hooks/no-secrets/hook.json";

  test("a valid hook in each tier is previewed with its wiring, the gap is named, and the code is 0", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: HOOKS });

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.match(
      run.out,
      /crewrig build: organization hook audit \(community tier\): session-end for antigravity is a gap, not wired: /,
    );
    assert.match(
      run.out,
      /crewrig build: organization hook no-secrets \(org tier\): pre-tool for copilot is a gap, not wired: /,
    );
    const hook = path.join(dir, "dist", "org", "hooks", "no-secrets");
    assert.deepEqual(fs.readdirSync(hook).sort(), [
      "check.mjs",
      "crewrig-wiring.json",
      "hook.json",
    ]);
    const wiring = JSON.parse(fs.readFileSync(path.join(hook, "crewrig-wiring.json"), "utf8")) as {
      event: string;
      wiring: Record<
        string,
        { entry?: { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }; gap?: string }
      >;
    };
    assert.equal(wiring.event, "pre-tool");
    const command = wiring.wiring["claude"]?.entry?.hooks.PreToolUse[0]?.hooks[0]?.command ?? "";
    assert.match(
      command,
      /^node "[^"]*org-hook-runner\.cjs" claude pre-tool "<install-dir>" [0-9a-f]{64} allow$/,
    );
    assert.match(wiring.wiring["copilot"]?.gap ?? "", /pre-tool for copilot is a gap/);
  });

  test("the preview is repeatable: a second build on unchanged sources writes the same dist/", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: HOOKS });
    assert.equal((await world.run(dir, "build")).code, 0);
    const first = snapshot(path.join(dir, "dist"));

    assert.equal((await world.run(dir, "build")).code, 0);

    assert.deepEqual(snapshot(path.join(dir, "dist")), first);
  });

  test("a hook's own file named like the wiring file is kept, and the wiring takes the first free _-prefixed name (R8)", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        ...HOOK_FILES("org", "no-secrets"),
        "artifacts/org/hooks/no-secrets/crewrig-wiring.json": '{"mine": true}\n',
        "artifacts/org/hooks/no-secrets/_crewrig-wiring.json": "taken\n",
        ...HOOK_FILES("community", "audit", "session-end"),
        "artifacts/community/hooks/audit/CREWRIG-WIRING.JSON": "{}\n",
      },
    });

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    const org = path.join(dir, "dist", "org", "hooks", "no-secrets");
    assert.deepEqual(fs.readdirSync(org).sort(), [
      "__crewrig-wiring.json",
      "_crewrig-wiring.json",
      "check.mjs",
      "crewrig-wiring.json",
      "hook.json",
    ]);
    assert.equal(
      fs.readFileSync(path.join(org, "crewrig-wiring.json"), "utf8"),
      '{"mine": true}\n',
    );
    assert.equal(fs.readFileSync(path.join(org, "_crewrig-wiring.json"), "utf8"), "taken\n");
    const wiring = JSON.parse(fs.readFileSync(path.join(org, "__crewrig-wiring.json"), "utf8")) as {
      event: string;
    };
    assert.equal(wiring.event, "pre-tool");
    const audit = path.join(dir, "dist", "community", "hooks", "audit");
    assert.deepEqual(fs.readdirSync(audit).sort(), [
      "CREWRIG-WIRING.JSON",
      "_crewrig-wiring.json",
      "check.mjs",
      "hook.json",
    ]);
    assert.equal(fs.readFileSync(path.join(audit, "CREWRIG-WIRING.JSON"), "utf8"), "{}\n");
  });

  // A link at each level of the hooks home that stays inside the organization is followed (spec 0324 R7, spec 0315 R16).
  const IN_ORG_LINKS = [
    { link: "artifacts", real: "kept/artifacts" },
    { link: "artifacts/org", real: "kept/org" },
    { link: "artifacts/org/hooks", real: "kept/hooks" },
  ];
  for (const { link, real } of IN_ORG_LINKS) {
    test(`a link at ${link} that stays inside the organization is followed: its hook is previewed`, async (t) => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: remap(HOOK_FILES("org", "no-secrets"), link, real) });
      if (!linkInto(t, dir, real, link)) return;

      const run = await world.run(dir, "build");

      assert.equal(run.code, 0, run.out);
      const preview = path.join(dir, "dist", "org", "hooks", "no-secrets");
      assert.deepEqual(fs.readdirSync(preview).sort(), [
        "check.mjs",
        "crewrig-wiring.json",
        "hook.json",
      ]);
      assert.equal(fs.readFileSync(path.join(preview, "check.mjs"), "utf8"), "export {};\n");
      const wiring = JSON.parse(
        fs.readFileSync(path.join(preview, "crewrig-wiring.json"), "utf8"),
      ) as { event: string };
      assert.equal(wiring.event, "pre-tool");
    });

    test(`a link at ${link} with no hook behind it builds as before, and prints no hook line (R1)`, async (t) => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: { [`${real}/.gitkeep`]: "" } });
      if (!linkInto(t, dir, real, link)) return;

      const run = await world.run(dir, "build");

      assert.equal(run.code, 0, run.out);
      assert.doesNotMatch(run.out, /organization hook/);
      assert.equal(fs.existsSync(path.join(dir, "dist", "org", "hooks")), false);
    });
  }

  // A link that leaves the organization is refused by the link check of the preflight, which names the path it judges: the
  // tier directories when the link is above them, the link itself otherwise. Each refused path is printed once.
  const LEAVING_LINKS = [
    { link: "artifacts", named: ["artifacts/community", "artifacts/org"] },
    { link: "artifacts/org", named: ["artifacts/org"] },
    { link: "artifacts/org/hooks", named: ["artifacts/org/hooks"] },
  ];
  for (const { link, named } of LEAVING_LINKS) {
    test(`a link at ${link} that leaves the organization exits 1, names each refused path once, and writes no dist/`, async (t) => {
      const world = await newWorld(rigs, servers);
      const dir = world.makeOrg({ files: {} });
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-outside-hooks-"));
      try {
        for (const [key, text] of Object.entries(HOOK_FILES("org", "no-secrets"))) {
          const rel = key.slice(link.length + 1);
          fs.mkdirSync(path.dirname(path.join(outside, rel)), { recursive: true });
          fs.writeFileSync(path.join(outside, rel), text);
        }
        if (!linkInto(t, dir, path.relative(dir, outside), link)) return;

        const run = await world.run(dir, "build");

        assert.equal(run.code, 1, run.out);
        const refused = run.out
          .split("\n")
          .filter((line) => line.includes("is a link that resolves outside"));
        assert.deepEqual(
          refused,
          named.map(
            (name) =>
              `crewrig build: ${name} is a link that resolves outside the organization directory; nothing is read through it.`,
          ),
          run.out,
        );
        assert.equal(fs.existsSync(path.join(dir, "dist")), false);
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
      }
    });
  }

  test("a defective hook exits 1 naming its hook.json, and the previous dist/ is unchanged", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: HOOKS });
    assert.equal((await world.run(dir, "build")).code, 0);
    const previous = snapshot(path.join(dir, "dist"));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, NO_SECRETS), "utf8")) as Record<
      string,
      unknown
    >;
    fs.writeFileSync(
      path.join(dir, NO_SECRETS),
      JSON.stringify({ ...manifest, script: "check.js" }),
    );

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.ok(run.out.includes(NO_SECRETS), run.out);
    assert.match(run.out, /\.mjs or \.cjs/);
    assert.deepEqual(snapshot(path.join(dir, "dist")), previous, "the previous dist/ is untouched");
  });
});

describe("R5, R7: a defective component", () => {
  const defective = SKILL_MD("acme-skill").replace("name: acme-skill", "name: ../evil");

  test("exits 1 naming the source file, keeps the previous dist/ unchanged, keeps the ignore lines", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    assert.equal((await world.run(dir, "build")).code, 0);
    const previous = snapshot(path.join(dir, "dist"));
    const ignore = fs.readFileSync(path.join(dir, ".gitignore"), "utf8");
    fs.writeFileSync(path.join(dir, SKILL), defective);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.ok(run.out.includes(path.join("acme-skill")), run.out);
    assert.match(run.out, /SKILL\.md/);
    assert.deepEqual(snapshot(path.join(dir, "dist")), previous, "the previous dist/ is untouched");
    assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), ignore);
  });

  test("with no .gitignore the three lines are still written, and no dist/ is created", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: { [SKILL]: defective } });

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), IGNORE_TEXT);
    assert.ok(!fs.existsSync(path.join(dir, "dist")), "no dist/ after a failed first build");
  });

  test("a failed build leaves no temporary compile directory behind", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: { [SKILL]: defective } });
    const tmp = path.join(world.rig.root, "tmp");
    fs.mkdirSync(tmp);
    const env = { TMPDIR: tmp, TMP: tmp, TEMP: tmp };

    const failed = await world.run(dir, "build", [], { env });
    fs.writeFileSync(path.join(dir, SKILL), SKILL_MD("acme-skill"));
    const fine = await world.run(dir, "build", [], { env });

    assert.equal(failed.code, 1, failed.out);
    assert.equal(fine.code, 0, fine.out);
    assert.deepEqual(
      fs.readdirSync(tmp),
      [],
      "the staging directories are removed in both outcomes",
    );
  });
});

describe("R5, delta-03 R6: a version root whose package.json has no name", () => {
  test("exits 1 naming the version root's package.json, and keeps the previous dist/ unchanged", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    assert.equal((await world.run(dir, "build")).code, 0);
    const previous = snapshot(path.join(dir, "dist"));
    fs.writeFileSync(path.join(world.versionRoot(), "package.json"), '{"type": "module"}\n');

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /package\.json: `name` must be a non-empty string/);
    assert.deepEqual(snapshot(path.join(dir, "dist")), previous, "the previous dist/ is untouched");
  });
});

describe("R5: two components claiming one installed name", () => {
  test("exit 1, name both source files, and write no dist/", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        "artifacts/org/skills/acme-a/SKILL.md": SKILL_MD("acme-same"),
        "artifacts/org/skills/acme-b/SKILL.md": SKILL_MD("acme-same"),
      },
    });

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.ok(run.out.includes(path.join("acme-a", "SKILL.md")), run.out);
    assert.ok(run.out.includes(path.join("acme-b", "SKILL.md")), run.out);
    assert.ok(run.out.includes("FAILED"), run.out);
    assert.equal(fs.existsSync(path.join(dir, "dist")), false, "no dist/ is written");
  });
});

describe("R7: the .gitignore of the organization directory", () => {
  test("an absent file is created with the three lines", async () => {
    const world = await newWorld(rigs, servers);

    assert.equal(await buildWith(world, undefined), IGNORE_TEXT);
  });

  test("a file with one unrelated line and no final line feed keeps it and gains the lines on their own lines", async () => {
    const world = await newWorld(rigs, servers);

    assert.equal(await buildWith(world, "node_modules"), `node_modules\n${IGNORE_TEXT}`);
  });

  test("a file ending with a line feed gains the lines at its end, existing bytes kept", async () => {
    const world = await newWorld(rigs, servers);

    assert.equal(
      await buildWith(world, "# mine\r\nnode_modules/\n\n"),
      `# mine\r\nnode_modules/\n\n${IGNORE_TEXT}`,
    );
  });

  test("a partial file gains only the missing lines, never a duplicate, never reordered", async () => {
    const world = await newWorld(rigs, servers);

    assert.equal(
      await buildWith(world, "dist/\nnode_modules\nconfig/PROFILE.md\n"),
      "dist/\nnode_modules\nconfig/PROFILE.md\nconfig/SOUL.md\n",
    );
  });

  test("the slash-prefixed form and trailing spaces count as present: a complete file is byte-identical", async () => {
    const world = await newWorld(rigs, servers);
    const complete = "/config/SOUL.md  \nconfig/PROFILE.md\n/dist/\nnode_modules";

    assert.equal(await buildWith(world, complete), complete);
  });

  test("a second build changes nothing (the scenario of a .gitignore holding only node_modules)", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: "node_modules\n" });
    await world.run(dir, "build");
    const after = fs.readFileSync(path.join(dir, ".gitignore"), "utf8");

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.readFileSync(path.join(dir, ".gitignore"), "utf8"), after);
    assert.equal(after, `node_modules\n${IGNORE_TEXT}`);
  });

  test("build creates neither config/SOUL.md nor config/PROFILE.md", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });

    await world.run(dir, "build");

    assert.ok(!fs.existsSync(path.join(dir, "config", "SOUL.md")));
    assert.ok(!fs.existsSync(path.join(dir, "config", "PROFILE.md")));
  });
});

describe("R4: the organization directory is checked first", () => {
  test("a directory without crewrig.config.toml exits 1 naming the file and writes nothing", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg();
    fs.rmSync(path.join(dir, "crewrig.config.toml"));
    const before = snapshot(dir);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /crewrig\.config\.toml/);
    assert.deepEqual(snapshot(dir), before);
  });

  test("--org-dir names another directory, and the working directory is left alone", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    const elsewhere = world.rig.newDir("elsewhere");

    const run = await world.run(dir, "build", ["--org-dir", dir], { cwd: elsewhere });

    assert.equal(run.code, 0, run.out);
    assert.ok(fs.existsSync(path.join(dir, "dist", "org", ".claude", "skills", "acme-skill")));
    assert.deepEqual(fs.readdirSync(elsewhere), []);
  });

  test("an unknown option, or --cli, is a usage error (2) that writes nothing", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg();
    const before = snapshot(dir);

    for (const args of [["--frobnicate"], ["--cli", "claude"], ["--org-dir"]]) {
      const run = await world.run(dir, "build", args);

      assert.equal(run.code, 2, `${args.join(" ")}: ${run.out}`);
    }
    assert.deepEqual(snapshot(dir), before);
  });
});

describe("R7: a .gitignore that is a link leaving the organization directory", () => {
  test("is refused with code 1 and the file it points to is never written", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg();
    const outside = path.join(
      fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-gitignore-target-")),
      "bashrc",
    );
    fs.writeFileSync(outside, "export A=1\n");
    fs.symlinkSync(outside, path.join(dir, ".gitignore"));

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.ok(run.out.includes(".gitignore"), run.out);
    assert.match(run.out, /resolves outside the organization directory/);
    assert.equal(fs.readFileSync(outside, "utf8"), "export A=1\n", "the target is untouched");
  });
});

// Delta-08 R38: crewrig.config.toml is checked under the same rule as the overlay paths. The file sits at the root of
// the organization directory and a junction is a directory link, so no junction case applies here. Real symbolic
// links, as in the .gitignore case above; the suite has no win32 skip for file links, so none is added.
describe("delta-08 R38: a crewrig.config.toml that is a link", () => {
  const ESCAPING =
    /crewrig\.config\.toml is a link that resolves outside the organization directory/;

  /** Replaces the regular crewrig.config.toml of `dir` by a link to `target`. */
  function linkConfig(dir: string, target: string): void {
    const file = path.join(dir, "crewrig.config.toml");
    fs.rmSync(file);
    fs.symlinkSync(target, file);
  }

  function outsideDir(): string {
    return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-config-target-"));
  }

  test("a link to a valid file outside is refused with code 1, and nothing is written", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    const target = path.join(outsideDir(), "crewrig.config.toml");
    fs.writeFileSync(target, CONFIG_TOML);
    linkConfig(dir, target);
    const before = snapshot(dir);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING);
    assert.ok(!fs.existsSync(path.join(dir, ".gitignore")), "no .gitignore is created");
    assert.ok(!fs.existsSync(path.join(dir, "dist")), "no dist/ is created");
    assert.deepEqual(snapshot(dir), before);
    assert.equal(fs.readFileSync(target, "utf8"), CONFIG_TOML, "the target is untouched");
  });

  test("a link to a regular file inside the organization directory is accepted", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    fs.mkdirSync(path.join(dir, "shared"));
    fs.writeFileSync(path.join(dir, "shared", "crewrig.config.toml"), CONFIG_TOML);
    linkConfig(dir, "shared/crewrig.config.toml");

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /resolves outside the organization directory/);
    assert.ok(fs.existsSync(path.join(dir, "dist", "org", ".claude", "skills", "acme-skill")));
  });

  test("a dangling link naming a place outside is refused as escaping, never as missing", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    linkConfig(dir, `/nonexistent-${process.pid}-${Date.now()}/crewrig.config.toml`);

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, ESCAPING);
    assert.doesNotMatch(run.out, /is missing/);
    assert.ok(!fs.existsSync(path.join(dir, ".gitignore")));
    assert.ok(!fs.existsSync(path.join(dir, "dist")));
  });

  test("a dangling link whose target stays inside keeps the existing missing message", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: COMPONENTS });
    linkConfig(dir, "shared/absent.toml");

    const run = await world.run(dir, "build");

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /is missing/);
    assert.doesNotMatch(run.out, /resolves outside the organization directory/);
  });
});
