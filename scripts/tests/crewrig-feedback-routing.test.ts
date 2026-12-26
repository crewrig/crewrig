// crewrig-feedback-routing.test.ts — the friction route of an organization repository, end to end (spec 0323 R1 to R5;
// row `feedback-routing` of docs/distribution-parity-matrix.md).
//
// The scripts under test are the copies that the release build ships in the archive, under dist/library/<cli>/skills/
// (harness-curator/scripts and harness-report/scripts), read from the version root that the launcher extracted from an
// archive built out of manifest.txt, then copied to a directory that holds no CrewRig repository file. They never
// run from artifacts/ or from the checkout. The child environment is built from nothing: a PATH of one shim directory
// that holds `node` and `python3` only (no forge CLI, no MemPalace, even when /usr/bin holds a `gh`), a temporary HOME,
// and none of MEMPALACE_PYTHON, CREWRIG_GITLAB_HOSTS or the host's CI variables.
//
// The organization directory is the template copy of org-rig.ts (`makeOrg`) holding the `crewrig.config.toml` that `init`
// writes for a given feedback_repo (CONFIG_TOML of org-rig.ts; `init` itself is covered by crewrig-init-e2e.test.ts); one
// organization skill declares `feedback: "${FEEDBACK_REPO}"` (R2) and `node crewrig build` compiles it.
// `python3` is a precondition (the curator reads its stdin mode through it): a host without it fails the suite naming
// the interpreter, never skips it. Windows has no `sh` shim and no `python3` name: the suite is POSIX only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { findTool } from "./lib/harness-curator-observe.ts";
import { readConfig, runInit, templateOnlyDir, withOrigin } from "./lib/init-scaffold.ts";
import { SKILL_MD, newWorld, type World } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const SKIP_WIN32 =
  process.platform === "win32"
    ? "POSIX only: the child PATH is a directory of sh shims"
    : undefined;

const FEEDBACK = "https://github.com/acme/crewrig-config";
const GITLAB_FEEDBACK = "https://gitlab.com/acme/crewrig-config";
const ORG_SKILL = "artifacts/org/skills/acme-skill/SKILL.md";
const CLI_ROOTS = [".claude", ".gemini", ".github", ".agents"] as const;
const ROOMS_USED = ["tool", "process", "format"] as const;

interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface Fields {
  package: string;
  version: string;
  canonical: string;
  feedback: string;
}

interface Report {
  clusters: { cluster_key: string; target_repo: string; labels: string[] }[];
  routing_failures: { cluster_key: string; reason: string }[];
}

interface Forge {
  forge: string;
  argv: string[];
}

let world: World;
let orgDir: string;
let scratch: string;
let shim: string;
let home: string;

/** One shim directory holding `node` and `python3`, so no other program is reachable by name. */
function makeShims(python: string): string {
  const dir = path.join(scratch, "shims");
  fs.mkdirSync(dir);
  for (const [name, target] of [
    ["node", process.execPath],
    ["python3", python],
  ] as const) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `#!/bin/sh\nexec '${target}' "$@"\n`);
    fs.chmodSync(file, 0o755);
  }
  return dir;
}

/** Runs a shipped script with `node`, from `cwd`, in an environment built from nothing. */
function run(
  cwd: string,
  script: string,
  args: readonly string[],
  input?: string,
  extra: Readonly<Record<string, string>> = {},
): Run {
  const child = spawnSync(process.execPath, [script, ...args], {
    cwd,
    input,
    encoding: "utf8",
    env: { PATH: shim, HOME: home, LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1", ...extra },
  });
  return { status: child.status, stdout: child.stdout, stderr: child.stderr };
}

/** The `dist/library/<root>/skills` of the version root, i.e. what the archive ships. */
const shippedSkills = (root: string): string =>
  path.join(world.versionRoot(), "dist", "library", root, "skills");

/** The shipped `scripts/` of the two skills copied to a directory of their own, outside any repository. */
function installScripts(root: string): { friction: string; curate: string; dir: string } {
  const dir = path.join(scratch, `installed${root}`);
  for (const skill of ["harness-curator", "harness-report"]) {
    const from = path.join(shippedSkills(root), skill, "scripts");
    assert.ok(fs.existsSync(from), `the archive ships ${from}`);
    // A checkout that ran the sibling curator suites holds bytecode in its trees: the copy keeps sources only.
    fs.cpSync(from, path.join(dir, skill, "scripts"), {
      recursive: true,
      filter: (source) => path.basename(source) !== "__pycache__",
    });
  }
  return {
    dir,
    friction: path.join(dir, "harness-report", "scripts", "friction.ts"),
    curate: path.join(dir, "harness-curator", "scripts", "curate.ts"),
  };
}

/** `friction.ts resolve` of a component, then `friction.ts build` with the fields it printed: a valid payload. */
function payloadOf(
  installed: { friction: string; dir: string },
  component: string,
  options: { room?: string; feedback?: string } = {},
): { payload: string; fields: Fields } {
  const resolved = run(installed.dir, installed.friction, ["resolve", component, "--json"]);
  assert.equal(resolved.status, 0, resolved.stdout + resolved.stderr);
  const fields = (JSON.parse(resolved.stdout) as { data: { fields: Fields } }).data.fields;
  const built = run(installed.dir, installed.friction, [
    "build",
    "--title",
    "the route misled",
    "--room",
    options.room ?? "tool",
    "--writer-agent",
    "feedback-routing-test",
    "--evidence",
    "abc1234:SKILL.md:1",
    "--severity",
    "high",
    "--package",
    fields.package,
    "--version",
    fields.version,
    "--canonical",
    fields.canonical,
    "--feedback",
    options.feedback ?? fields.feedback,
  ]);
  assert.equal(built.status, 0, built.stdout + built.stderr);
  return { payload: built.stdout, fields };
}

/** The stdin drawers of the curator, one per payload, each in the room of the same index. */
const drawers = (...payloads: string[]): string =>
  JSON.stringify(
    payloads.map((content, i) => ({
      drawer_id: `drawer-${i + 1}`,
      room: ROOMS_USED[i]!,
      content,
    })),
  );

/** The curator's dry run on one payload, in its stdin test mode. */
function curate(installed: { curate: string; dir: string }, payload: string): Report {
  const out = run(installed.dir, installed.curate, ["--from-stdin", "--dry-run"], drawers(payload));
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return JSON.parse(out.stdout) as Report;
}

/** The direct-filing command that `friction.ts forge` prints for a payload. */
function forge(installed: { friction: string; dir: string }, payload: string): Forge {
  const file = path.join(installed.dir, "payload.txt");
  fs.writeFileSync(file, payload);
  const out = run(installed.dir, installed.friction, ["forge", "--payload-file", file, "--json"]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  return (JSON.parse(out.stdout) as { data: Forge }).data;
}

describe(
  "spec 0323 R5: an organization friction reaches feedback_repo",
  { skip: SKIP_WIN32 },
  () => {
    before(async () => {
      const python = findTool("python3");
      assert.ok(
        python !== undefined,
        "python3 not found: the curator reads its stdin mode through it, so this suite needs the interpreter",
      );
      scratch = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-fr-")),
      );
      home = path.join(scratch, "home");
      fs.mkdirSync(home);
      shim = makeShims(python);
      world = await newWorld(rigs, servers);
      orgDir = world.makeOrg({ files: { [ORG_SKILL]: SKILL_MD("acme-skill") } });
      const built = await world.run(orgDir, "build");
      assert.equal(built.code, 0, built.out);
    });

    after(() => {
      if (scratch !== undefined) fs.rmSync(scratch, { recursive: true, force: true });
    });

    const builtSkill = (root: string): string =>
      path.join(orgDir, "dist", "org", root, "skills", "acme-skill", "SKILL.md");

    test("R2: the built organization skill carries feedback_repo and no ${...} text", () => {
      for (const root of CLI_ROOTS) {
        const text = fs.readFileSync(builtSkill(root), "utf8");
        assert.ok(
          text.includes(`feedback: "${FEEDBACK}"`),
          `${root}: the marker names feedback_repo`,
        );
        assert.ok(!text.includes("${"), `${root}: no placeholder is left`);
      }
    });

    test("the child environment reaches no forge CLI, no MemPalace and no CrewRig file", () => {
      assert.deepEqual(fs.readdirSync(shim).sort(), ["node", "python3"]);
      const installed = installScripts(".claude");
      const files = fs
        .readdirSync(installed.dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(installed.dir, path.join(entry.parentPath, entry.name)));
      const outside = files.filter(
        (file) =>
          !file.startsWith(path.join("harness-curator", "scripts") + path.sep) &&
          !file.startsWith(path.join("harness-report", "scripts") + path.sep),
      );
      assert.deepEqual(
        outside,
        [],
        "nothing but the two shipped scripts/ trees is in the directory",
      );
      for (const needed of ["curate.ts", "curate.py", "friction.ts"])
        assert.ok(
          files.some((file) => path.basename(file) === needed),
          `${needed} is among the copied files`,
        );
      assert.ok(
        !path.resolve(installed.dir).startsWith(world.versionRoot()),
        "the copies live outside the version root and the checkout",
      );
      const gh = spawnSync("gh", ["--version"], { env: { PATH: shim }, encoding: "utf8" });
      assert.notEqual(gh.status, 0, "gh is not on the child PATH");
    });

    for (const root of CLI_ROOTS) {
      describe(`shipped under dist/library/${root}`, () => {
        test("R1, R3: an organization friction is routed to feedback_repo by the curator and by direct filing", () => {
          const installed = installScripts(root);
          const { payload, fields } = payloadOf(installed, builtSkill(root));
          assert.equal(fields.feedback, FEEDBACK, "resolve reads the marker the build wrote");

          const report = curate(installed, payload);
          assert.equal(report.clusters.length, 1);
          assert.equal(report.clusters[0]?.target_repo, FEEDBACK);
          assert.ok(report.clusters[0]?.labels.includes("harness-feedback"));
          assert.deepEqual(report.routing_failures, []);

          const filing = forge(installed, payload);
          assert.equal(filing.forge, "gh");
          assert.deepEqual(filing.argv.slice(0, 7), [
            "gh",
            "issue",
            "create",
            "--repo",
            "acme/crewrig-config",
            "--label",
            "harness-feedback",
          ]);
        });

        test("a friction on a shipped library skill stays routed upstream, never to feedback_repo", () => {
          const installed = installScripts(root);
          const library = path.join(shippedSkills(root), "harness-curator", "SKILL.md");
          const { payload, fields } = payloadOf(installed, library);
          assert.match(fields.feedback, /^https:\/\/\S+$/);
          assert.equal(
            fields.feedback,
            fields.canonical,
            "a library component feeds back to its canonical",
          );
          assert.notEqual(fields.feedback, FEEDBACK);

          const report = curate(installed, payload);
          assert.equal(report.clusters.length, 1);
          assert.equal(report.clusters[0]?.target_repo, fields.feedback);
          assert.notEqual(report.clusters[0]?.target_repo, FEEDBACK);

          const filing = forge(installed, payload);
          const repo = filing.argv[filing.argv.indexOf("--repo") + 1];
          assert.equal(repo, new URL(fields.feedback).pathname.slice(1));
          assert.notEqual(repo, "acme/crewrig-config");
        });

        test("a friction that names neither feedback nor canonical is parked as a routing failure", () => {
          const installed = installScripts(root);
          const payload =
            "FRICTION: unattributed\n\nwriter_agent: feedback-routing-test\nseverity: high\nevidence:\n  - abc1234:SKILL.md:1\n";
          const report = curate(installed, payload);
          assert.deepEqual(report.clusters, []);
          assert.equal(report.routing_failures.length, 1);
          assert.equal(report.routing_failures[0]?.reason, "missing_canonical");
        });
      });
    }
  },
);

// --------------------------------------------------------------------------- tier 1.1: a GitLab organization

/** A directory of `sh` shims: `node` and `python3`, plus a recording stand-in for each forge CLI of `clis`. */
function forgeShims(clis: readonly string[], name: string): { path: string; calls(): string[][] } {
  const dir = path.join(scratch, `forge-${name}`);
  fs.cpSync(shim, dir, { recursive: true });
  const log = path.join(scratch, `forge-${name}.log`);
  const recorder = path.join(scratch, `forge-${name}.mjs`);
  fs.writeFileSync(
    recorder,
    `import fs from "node:fs";
const [log, ...argv] = process.argv.slice(2);
fs.appendFileSync(log, JSON.stringify(argv) + "\\n");
process.stdout.write(argv[1] === "issue" || argv[0] === "gh" ? "https://forge.invalid/issues/1\\n" : "[]\\n");
`,
  );
  for (const cli of clis) {
    const file = path.join(dir, cli);
    fs.writeFileSync(
      file,
      `#!/bin/sh\nexec '${process.execPath}' '${recorder}' '${log}' ${cli} "$@"\n`,
      { mode: 0o755 },
    );
  }
  return {
    path: dir,
    calls: () =>
      fs.existsSync(log)
        ? fs
            .readFileSync(log, "utf8")
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => JSON.parse(line) as string[])
        : [],
  };
}

/** A `mempalace` package that stands in for the one `apply.py` imports to stamp drawers. */
function stubMempalace(): string {
  const root = path.join(scratch, "python-stubs");
  const pkg = path.join(root, "mempalace");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "__init__.py"), "");
  fs.writeFileSync(
    path.join(pkg, "mcp_server.py"),
    `_drawers = {}


def tool_get_drawer(drawer_id):
    return {"content": _drawers.get(drawer_id, "stub")}


def tool_update_drawer(drawer_id, content):
    _drawers[drawer_id] = content
    return {"success": True}
`,
  );
  return root;
}

describe(
  "spec 0323 R7: a GitLab organization needs glab and no other forge CLI",
  { skip: SKIP_WIN32 },
  () => {
    let gitlabDir: string;
    let pythonPath: string;

    before(async () => {
      const python = findTool("python3");
      assert.ok(python !== undefined, "python3 not found: the curator needs it");
      scratch = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-fr-gl-")),
      );
      home = path.join(scratch, "home");
      fs.mkdirSync(home);
      shim = makeShims(python);
      pythonPath = stubMempalace();
      world = await newWorld(rigs, servers);
      gitlabDir = world.makeOrg({
        files: {
          "crewrig.config.toml": `canonical_repo = "https://github.com/crewrig/crewrig"\nfeedback_repo = "${GITLAB_FEEDBACK}"\n`,
          [ORG_SKILL]: SKILL_MD("acme-skill"),
        },
      });
      const built = await world.run(gitlabDir, "build");
      assert.equal(built.code, 0, built.out);
    });

    after(() => {
      if (scratch !== undefined) fs.rmSync(scratch, { recursive: true, force: true });
    });

    const component = (): string =>
      path.join(gitlabDir, "dist", "org", ".claude", "skills", "acme-skill", "SKILL.md");

    for (const root of CLI_ROOTS) {
      test(`R5 on gitlab.com, shipped under dist/library/${root}: clustered and filed on that project`, () => {
        const installed = installScripts(root);
        const { payload, fields } = payloadOf(installed, component());
        assert.equal(fields.feedback, GITLAB_FEEDBACK);

        const report = curate(installed, payload);
        const filing = forge(installed, payload);

        assert.equal(report.clusters[0]?.target_repo, GITLAB_FEEDBACK);
        assert.deepEqual(report.routing_failures, []);
        assert.equal(filing.forge, "glab");
        assert.deepEqual(filing.argv.slice(0, 3), ["glab", "issue", "create"]);
        assert.ok(
          filing.argv.some((arg) => arg.includes("acme/crewrig-config")),
          filing.argv.join(" "),
        );
        assert.ok(!filing.argv.join(" ").includes("crewrig/crewrig "), "never upstream");
      });
    }

    /** `curate.ts --apply` of the shipped scripts, in a PATH that holds the stand-ins of `clis` only. */
    function apply(
      name: string,
      clis: readonly string[],
      targets: readonly string[],
      env: Readonly<Record<string, string>> = {},
    ): { out: Run; calls: string[][] } {
      const installed = installScripts(".claude");
      const payloads = targets.map(
        (target, i) =>
          payloadOf(installed, component(), {
            feedback: target,
            room: ROOMS_USED[i]!,
          }).payload,
      );
      const stubs = forgeShims(clis, name);
      const dry = run(
        installed.dir,
        installed.curate,
        ["--from-stdin", "--dry-run"],
        drawers(...payloads),
        env,
      );
      assert.equal(dry.status, 0, dry.stdout + dry.stderr);
      assert.deepEqual(
        (JSON.parse(dry.stdout) as Report).clusters.map((c) => c.target_repo).sort(),
        [...targets].sort(),
        "one cluster per payload, each on its own target",
      );
      const out = run(
        installed.dir,
        installed.curate,
        ["--from-stdin", "--apply"],
        drawers(...payloads),
        { PATH: stubs.path, PYTHONPATH: pythonPath, ...env },
      );
      return { out, calls: stubs.calls() };
    }

    const created = (calls: readonly string[][]): string[][] =>
      calls.filter((argv) => argv[1] === "issue" && argv[2] === "create");

    test("--apply with a stand-in glab and no gh opens the issue on that project", () => {
      const { out, calls } = apply("gitlab-only", ["glab"], [GITLAB_FEEDBACK]);

      assert.equal(out.status, 0, out.stdout + out.stderr);
      const issues = created(calls);
      assert.equal(issues.length, 1, JSON.stringify(calls));
      assert.equal(issues[0]?.[0], "glab");
      assert.equal(issues[0]?.[issues[0].indexOf("--repo") + 1], GITLAB_FEEDBACK);
    });

    test("--apply on a CREWRIG_GITLAB_HOSTS host needs glab and no gh", () => {
      const { out, calls } = apply(
        "self-hosted",
        ["glab"],
        ["https://code.acme.example/acme/crewrig-config"],
        { CREWRIG_GITLAB_HOSTS: "code.acme.example" },
      );

      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.equal(created(calls)[0]?.[0], "glab");
    });

    const mixed = [FEEDBACK, GITLAB_FEEDBACK];
    const missing: Array<[string, string[], string[], RegExp]> = [
      ["glab, with a GitHub and a GitLab target", ["gh"], mixed, /'glab'/],
      ["gh, with a GitHub and a GitLab target", ["glab"], mixed, /'gh'/],
      ["glab, though gh is installed", ["gh"], [GITLAB_FEEDBACK], /'glab'/],
      ["tea, for another host", ["gh", "glab"], ["https://git.acme.example/acme/cfg"], /'tea'/],
    ];
    for (const [name, clis, targets, named] of missing) {
      test(`--apply without ${name}: exit 3 naming it, and no issue is opened`, () => {
        const { out, calls } = apply(
          `missing-${missing.findIndex((m) => m[0] === name)}`,
          clis,
          targets,
        );

        assert.equal(out.status, 3, out.stdout + out.stderr);
        assert.match(out.stderr, named);
        assert.deepEqual(created(calls), [], JSON.stringify(calls));
      });
    }

    // PR #2584 review i1-F4: the preflight asked for `tea` on an scp-style target that apply.py files with gh or glab.
    const scp = [
      { host: "gitlab.com", cli: "glab", other: "gh" },
      { host: "github.com", cli: "gh", other: "glab" },
    ];
    for (const { host, cli, other } of scp) {
      const target = `git@${host}:acme/crewrig-config`;
      /** `curate.ts --apply --target-repo <target>` with only `clis` installed. */
      const applyTo = (name: string, clis: readonly string[]): { out: Run; calls: string[][] } => {
        const installed = installScripts(".claude");
        const { payload } = payloadOf(installed, component());
        const stubs = forgeShims(clis, name);
        const out = run(
          installed.dir,
          installed.curate,
          ["--from-stdin", "--apply", "--target-repo", target],
          drawers(payload),
          { PATH: stubs.path, PYTHONPATH: pythonPath },
        );
        return { out, calls: stubs.calls() };
      };

      test(`--apply on ${target} requires ${cli} alone, and files through it`, () => {
        const { out, calls } = applyTo(`scp-${cli}`, [cli]);

        assert.equal(out.status, 0, out.stdout + out.stderr);
        assert.deepEqual(
          created(calls).map((argv) => argv[0]),
          [cli],
          JSON.stringify(calls),
        );
      });

      test(`--apply on ${target} without ${cli} exits 3 naming it, not tea`, () => {
        const { out, calls } = applyTo(`scp-no-${cli}`, [other, "tea"]);

        assert.equal(out.status, 3, out.stdout + out.stderr);
        assert.ok(out.stderr.includes(`'${cli}'`), out.stderr);
        assert.deepEqual(created(calls), [], JSON.stringify(calls));
      });
    }

    test("--apply with no cluster to file needs no forge CLI and exits 0", () => {
      const installed = installScripts(".claude");
      const stubs = forgeShims([], "no-cluster");

      const out = run(installed.dir, installed.curate, ["--from-stdin", "--apply"], "[]", {
        PATH: stubs.path,
        PYTHONPATH: pythonPath,
      });

      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.doesNotMatch(out.stderr, /requires the/);
    });

    test("--apply on curator output that is not JSON exits 1 and runs no forge", () => {
      const installed = installScripts(".claude");
      const stubs = forgeShims(["gh", "glab"], "not-json");
      const python = path.join(stubs.path, "garbage-python");
      fs.writeFileSync(python, "#!/bin/sh\necho 'this is not JSON'\n", { mode: 0o755 });

      const out = run(installed.dir, installed.curate, ["--from-stdin", "--apply"], "[]", {
        PATH: stubs.path,
        MEMPALACE_PYTHON: python,
      });

      assert.equal(out.status, 1, out.stdout + out.stderr);
      assert.match(out.stderr, /not JSON/);
      assert.deepEqual(stubs.calls(), []);
    });

    test("--apply with both CLIs files each cluster on its own forge", () => {
      const { out, calls } = apply("both", ["gh", "glab"], mixed);

      assert.equal(out.status, 0, out.stdout + out.stderr);
      assert.deepEqual(
        created(calls)
          .map((argv) => argv[0])
          .sort(),
        ["gh", "glab"],
      );
    });
  },
);

// --------------------------------------------------------------------------- a GitLab project in a subgroup

const SUBGROUP_FEEDBACK = "https://gitlab.com/acme/platform/crewrig-config";

describe(
  "spec 0323 R7 and R10: a project in a GitLab subgroup keeps its whole path",
  { skip: SKIP_WIN32 },
  () => {
    let orgSub: string;
    let pythonPath: string;
    let config: ReturnType<typeof readConfig>;

    before(async () => {
      const python = findTool("python3");
      assert.ok(python !== undefined, "python3 not found: the curator needs it");
      scratch = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-fr-sg-")),
      );
      home = path.join(scratch, "home");
      fs.mkdirSync(home);
      shim = makeShims(python);
      pythonPath = stubMempalace();

      const rig = rigs.make();
      const scaffold = templateOnlyDir(rig);
      withOrigin(rig, scaffold, "git@gitlab.com:acme/platform/crewrig-config.git");
      const init = await runInit(rig, scaffold);
      assert.equal(init.code, 0, init.out);
      config = readConfig(scaffold);

      world = await newWorld(rigs, servers);
      orgSub = world.makeOrg({
        files: { "crewrig.config.toml": config.text, [ORG_SKILL]: SKILL_MD("acme-skill") },
      });
      const built = await world.run(orgSub, "build");
      assert.equal(built.code, 0, built.out);
    });

    after(() => {
      if (scratch !== undefined) fs.rmSync(scratch, { recursive: true, force: true });
    });

    const component = (root: string): string =>
      path.join(orgSub, "dist", "org", root, "skills", "acme-skill", "SKILL.md");

    test("init records the whole path and leaves canonical_repo upstream on two segments", () => {
      assert.equal(config.feedback, SUBGROUP_FEEDBACK);
      assert.equal(config.canonical, "https://github.com/crewrig/crewrig");
    });

    test("the built marker, the clustering and friction.ts forge all name the whole path", () => {
      for (const root of CLI_ROOTS) {
        const installed = installScripts(root);
        const { payload, fields } = payloadOf(installed, component(root));
        assert.equal(fields.feedback, SUBGROUP_FEEDBACK, root);
        assert.equal(fields.canonical, "https://github.com/crewrig/crewrig", root);

        const report = curate(installed, payload);
        const filing = forge(installed, payload);

        assert.equal(report.clusters[0]?.target_repo, SUBGROUP_FEEDBACK, root);
        assert.deepEqual(report.routing_failures, []);
        assert.equal(filing.forge, "glab");
        assert.equal(filing.argv[filing.argv.indexOf("--repo") + 1], SUBGROUP_FEEDBACK);
      }
    });

    test("--apply with a stand-in glab and no gh opens the issue on the subgroup project", () => {
      const installed = installScripts(".claude");
      const { payload } = payloadOf(installed, component(".claude"));
      const stubs = forgeShims(["glab"], "subgroup-apply");

      const out = run(
        installed.dir,
        installed.curate,
        ["--from-stdin", "--apply"],
        drawers(payload),
        { PATH: stubs.path, PYTHONPATH: pythonPath },
      );

      assert.equal(out.status, 0, out.stdout + out.stderr);
      const issues = stubs.calls().filter((argv) => argv[1] === "issue" && argv[2] === "create");
      assert.equal(issues.length, 1, JSON.stringify(stubs.calls()));
      assert.equal(issues[0]?.[issues[0].indexOf("--repo") + 1], SUBGROUP_FEEDBACK);
    });

    for (const [name, extra, expected] of [
      ["the dry run contacts no forge", ["--dry-run"], 0],
      ["the labels are created on the subgroup project through glab", [], 9],
    ] as const) {
      test(`setup-labels.ts on a subgroup: ${name}`, () => {
        const installed = installScripts(".claude");
        const script = path.join(installed.dir, "harness-curator", "scripts", "setup-labels.ts");
        const stubs = forgeShims(["glab"], `subgroup-labels-${expected}`);

        const out = run(installed.dir, script, ["--repo", SUBGROUP_FEEDBACK, ...extra], undefined, {
          PATH: stubs.path,
        });

        assert.equal(out.status, 0, out.stdout + out.stderr);
        const calls = stubs.calls();
        assert.equal(calls.length, expected, JSON.stringify(calls));
        for (const argv of calls)
          assert.ok(
            argv.some((arg) => arg.startsWith("projects/acme%2Fplatform%2Fcrewrig-config/labels/")),
            argv.join(" "),
          );
      });
    }
  },
);
