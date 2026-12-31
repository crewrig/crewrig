// crewrig-manifest-closure.test.ts — the manifest closure of the framework entry point (spec 0314 R6
// and R18): `init` run from an archive built from scripts/lib/framework-release/manifest.txt alone must
// find every file it loads. The archive is extracted with the independent reader of the tests, into a
// directory with no node_modules and nothing else of the checkout above it, so a file the manifest
// forgets is a failure here and not on a user's machine. Each file of the closure is then removed in
// turn, to show the test bites.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { spawnSync } from "node:child_process";
import { isStrippedVariable } from "../lib/crewrig-cli/env.ts";
import { parseManifest, MANIFEST_FILE } from "../lib/framework-release/manifest.ts";
import {
  checkScopes,
  envNamesOf,
  topLevelEnvReads,
  uncoveredEnvNames,
  walkClosure,
} from "./lib/closure-walk.ts";
import { classifyEnvName } from "./lib/env-classes.ts";
import {
  INIT_VERSION,
  PIPELINES,
  assertScaffold,
  runInit,
  templateOnlyDir,
} from "./lib/init-scaffold.ts";
import {
  REPO,
  manifestArchive,
  snapshot,
  testManifestEntries,
  trackRigs,
  type Archive,
  type Rig,
} from "./lib/launcher-rig.ts";
import { readTarGz } from "./lib/tar-reader.ts";

const rigs = trackRigs();
const FEEDBACK = "https://github.com/acme/crewrig-config";

let archive: Archive;

before(() => {
  // The version of the pin of the directories that init runs in (spec 0331 R6).
  archive = manifestArchive(INIT_VERSION);
});

/** Extract the archive into a fresh directory (or `into`); returns the root and the archive's paths. */
function extract(rig: Rig, into?: string): { root: string; paths: string[] } {
  const root = into ?? rig.newDir("version");
  if (into !== undefined) fs.mkdirSync(root, { recursive: true });
  const paths: string[] = [];
  for (const record of readTarGz(archive.file)) {
    paths.push(record.path);
    if (record.type !== "file") continue;
    const target = path.join(root, ...record.path.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, record.data);
  }
  return { root, paths };
}

describe("R18: the manifest entries of WP3", () => {
  const entries = testManifestEntries();

  test("lists the entry descriptor, the entry point, its modules, and the templates and catalogs init copies", () => {
    for (const required of [
      "crewrig.entry.json",
      "scripts/crewrig-cli.ts",
      "scripts/lib/crewrig-cli",
      "config/ORGANIZATION.md.template",
      "config/TOOLS.md.template",
      "config/expertise",
      "config/teams",
      "config/level",
      "templates/org-ci/github.yml",
      "templates/org-ci/gitlab-ci.yml",
      "templates/org-ci/github-publish.yml",
      "templates/org-ci/gitlab-publish.yml",
      "templates/org-ci/gitea-publish.yml",
    ]) {
      assert.ok(entries.includes(required), `manifest.txt lists ${required}`);
    }
  });

  test("does not list the framework's own organization files or the personal seeds", () => {
    const forbidden = [
      "config/ORGANIZATION.md",
      "config/TOOLS.md",
      "config/SOUL.md",
      "config/PROFILE.md",
    ];
    for (const file of forbidden) {
      const covering = parseManifest(fs.readFileSync(MANIFEST_FILE, "utf8")).filter(
        (entry) => entry === file || file.startsWith(`${entry}/`),
      );
      assert.deepEqual(covering, [], `no entry ships ${file}`);
    }
  });

  test("the archive carries the descriptor at its root and naming a regular file of the archive", () => {
    const rig = rigs.make();
    const { root, paths } = extract(rig);

    const descriptor: unknown = JSON.parse(
      fs.readFileSync(path.join(root, "crewrig.entry.json"), "utf8"),
    );

    assert.ok(typeof descriptor === "object" && descriptor !== null);
    const entry = (descriptor as { entry?: unknown }).entry;
    assert.equal(typeof entry, "string");
    assert.ok(paths.includes(String(entry)), `the archive holds ${String(entry)}`);
    assert.ok(fs.statSync(path.join(root, String(entry))).isFile());
  });

  test("the archive holds no test and no checkout-only entry under scripts/", () => {
    const { paths } = extract(rigs.make());
    const scripts = paths.filter((p) => p.startsWith("scripts/"));

    assert.ok(scripts.length >= 2);
    for (const file of scripts) {
      assert.ok(
        !file.startsWith("scripts/tests/") && file !== "scripts/build-components.ts",
        `${file} is not shipped`,
      );
    }
  });
});

describe("R18: init run from an archive built from the manifest alone", () => {
  test("scaffolds the organization config repository with the files of the archive and nothing else", async () => {
    const rig = rigs.make();
    const { root } = extract(rig);
    const dir = templateOnlyDir(rig);

    const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK], {
      entry: path.join(root, "scripts", "crewrig-cli.ts"),
    });

    assert.equal(run.code, 0, run.out);
    assert.equal(run.stderr, "", "no warning, and no file of the checkout was needed");
    assertScaffold(dir, FEEDBACK, { source: root });
  });

  test("the extraction directory sees nothing of the checkout above it", () => {
    const rig = rigs.make();
    const { root } = extract(rig);

    assert.ok(!path.resolve(root).startsWith(REPO));
    assert.ok(!fs.existsSync(path.join(root, "node_modules")));
    assert.ok(!fs.existsSync(path.join(root, "scripts", "tests")));
  });

  // The modules `init` loads at import time (spec 0315 R12 keeps the entry's static graph small); the commands
  // build, setup and update load theirs on demand, and their own closure tests cover them.
  for (const module of [
    "scripts/crewrig-cli.ts",
    "scripts/lib/crewrig-cli/args.ts",
    "scripts/lib/crewrig-cli/command-args.ts",
    "scripts/lib/crewrig-cli/env.ts",
    "scripts/lib/crewrig-cli/exit.ts",
    "scripts/lib/crewrig-cli/forge.ts",
    "scripts/lib/crewrig-cli/org-dir.ts",
    "scripts/lib/crewrig-cli/origin.ts",
    "scripts/lib/crewrig-cli/plain-url.ts",
    "scripts/lib/crewrig-cli/scaffold.ts",
    "scripts/lib/crewrig-cli/toml.ts",
    "scripts/lib/crewrig-cli/toml-read.ts",
  ]) {
    test(`fails without ${module}, so a manifest that forgets it is caught`, async () => {
      const rig = rigs.make();
      const { root } = extract(rig);
      fs.rmSync(path.join(root, ...module.split("/")));
      const dir = templateOnlyDir(rig);
      const before = snapshot(dir);

      const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK], {
        entry: path.join(root, "scripts", "crewrig-cli.ts"),
      });

      assert.notEqual(run.code, 0, run.out);
      assert.ok(run.out.includes(path.basename(module)), run.out);
      assert.deepEqual(snapshot(dir), before, "nothing is written");
    });
  }

  for (const missing of [
    "config/ORGANIZATION.md.template",
    "config/TOOLS.md.template",
    "config/teams",
    "config/level",
    "config/expertise",
  ]) {
    test(`init refuses an archive without ${missing}: code 1, nothing written`, async () => {
      const rig = rigs.make();
      const { root } = extract(rig);
      fs.rmSync(path.join(root, ...missing.split("/")), { recursive: true });
      const dir = templateOnlyDir(rig);
      const before = snapshot(dir);

      const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK], {
        entry: path.join(root, "scripts", "crewrig-cli.ts"),
      });

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(snapshot(dir), before);
    });
  }

  for (const forge of ["github", "gitlab"] as const) {
    test(`init --ci ${forge} from the archive writes the pipeline the archive ships`, async () => {
      const rig = rigs.make();
      const { root } = extract(rig);
      const dir = templateOnlyDir(rig);

      const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK, "--ci", forge], {
        entry: path.join(root, "scripts", "crewrig-cli.ts"),
      });

      assert.equal(run.code, 0, run.out);
      assertScaffold(dir, FEEDBACK, { source: root, pipeline: forge });
    });

    test(`init --ci ${forge} refuses an archive without its pipeline: code 1, nothing written`, async () => {
      const rig = rigs.make();
      const { root } = extract(rig);
      fs.rmSync(path.join(root, ...PIPELINES[forge].source.split("/")));
      const dir = templateOnlyDir(rig);
      const before = snapshot(dir);

      const run = await runInit(rig, dir, ["--feedback-repo", FEEDBACK, "--ci", forge], {
        entry: path.join(root, "scripts", "crewrig-cli.ts"),
      });

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(snapshot(dir), before);
    });
  }
});

// ------------------------------------------------------------------------------------ the static closure

/** The archive as a map of path to bytes, read with the independent reader of the tests. */
function archiveFiles(): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const record of readTarGz(archive.file)) {
    if (record.type === "file") files.set(record.path, record.data);
  }
  return files;
}

const tracked = (() => {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: REPO, encoding: "utf8" });
  const names = new Set(listed.stdout.split("\0"));
  return (rel: string): boolean => names.has(rel);
})();

/** The entry files of the closure: the commands, the four hooks, and what `setup` spawns by path. */
const ENTRIES = [
  "scripts/crewrig-cli.ts",
  "hooks/usage-capture.ts",
  "hooks/antigravity-statusline-shim.ts",
  "hooks/mempalace-transcript.ts",
  "hooks/worktree-git-guard.ts",
  // The command of an organization hook (spec 0324 R9, R21).
  "hooks/org-hook-runner.cjs",
  "scripts/session-check-hooks.ts",
  "scripts/lib/node-floor-guard.js",
];

/**
 * A reference a command makes on purpose to a checkout-only file: `build-components.ts` is only named for diagnostics,
 * and `prune-transcripts.ts` is only the usage name a checkout prints (`commandForm` in runtime-command.ts and
 * history-import/prune-run.ts; an archive prints the launcher form and never loads the file). `worktree-claim.ts` is
 * the path the guard's scope module compares a command against (isClaimRun); it never loads the file, and an archive
 * holds no claim tool (the guard's archive answer, R9). `usage-task.ts` is the usage declaration that `declareUsage`
 * (skill-evals/usage.ts) spawns for a real evals run only: `author evals` refuses a real run before the runner starts
 * (spec 0320 R24), and a mock run declares nothing, so an archive never loads the file.
 */
const UNSHIPPED = new Set([
  "scripts/build-components.ts",
  "scripts/prune-transcripts.ts",
  "scripts/worktree-claim.ts",
  "scripts/usage-task.ts",
]);

describe("R10: the static closure of build, setup, update and the hooks, over the archive", () => {
  test("follows module-path strings and spawned scripts, not only import specifiers", () => {
    const { reached } = walkClosure(archiveFiles(), ENTRIES, tracked, UNSHIPPED);

    for (const [file, how] of [
      ["scripts/lib/crewrig-cli/build.ts", "a dynamic import() of the entry point"],
      [
        "scripts/lib/setup/mcp-claude-step.ts",
        "a module-path string of a strategy table (steps-mcp.ts)",
      ],
      [
        "scripts/lib/setup/mcp-agy-step.ts",
        "a module-path string of a strategy table (steps-mcp.ts)",
      ],
      ["scripts/lib/org-hooks/runner.ts", "the require() of the organization hook runner"],
      ["scripts/lib/org-hooks/run-script.ts", "a module of the organization hook runner"],
      ["scripts/tls-exec.ts", "a spawned script: path.join(<root>, 'scripts', 'tls-exec.ts')"],
      ["scripts/session-check-hooks.ts", "a spawned script"],
      ["scripts/lib/build-components/main.ts", "the compile that build and setup share"],
      ["scripts/lib/setup/steps-distribution.ts", "the distribution-only step"],
      ["scripts/lib/service/exec.ts", "the service manager seam"],
      ["scripts/lib/usage-capture/index.js", "a CommonJS require without an extension"],
    ] as const) {
      assert.ok(reached.includes(file), `${file} is reached (${how})`);
    }
    assert.ok(reached.length > 150, `${reached.length} files reached`);
  });

  test("every reached file that the checkout tracks is in the archive", () => {
    const { missing } = walkClosure(archiveFiles(), ENTRIES, tracked, UNSHIPPED);

    assert.deepEqual(missing, []);
  });

  test("removing any file of the closure from the archive is reported, naming the file", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);

    for (const file of reached) {
      const without = new Map(files);
      without.delete(file);

      const { missing } = walkClosure(without, ENTRIES, tracked, UNSHIPPED);

      assert.ok(
        missing.some((hole) => hole === file || hole.endsWith(`-> ${file}`)),
        `removing ${file} is not reported`,
      );
    }
  });

  test("the R41(c) scopes hold over the whole closure: CommonJS files in commonjs scopes, ECMAScript files in the root", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);

    assert.deepEqual(
      checkScopes(files, reached).map((finding) => `${finding.file}: ${finding.problem}`),
      [],
    );
  });

  test("fails on a scope file removed, and on an ECMAScript file put in a scoped directory", () => {
    const files = archiveFiles();
    files.delete("scripts/lib/usage-store/package.json");
    files.set("scripts/lib/usage-capture/esm.ts", Buffer.from("export const x = 1;\n"));
    const index = (files.get("scripts/lib/usage-capture/index.js") as Buffer).toString("utf8");
    files.set(
      "scripts/lib/usage-capture/index.js",
      Buffer.from(`${index}\nrequire('./esm.ts');\n`),
    );

    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);
    const problems = checkScopes(files, reached).map((finding) => finding.file);

    assert.ok(problems.includes("scripts/lib/usage-store/mcp.js"));
    assert.ok(problems.includes("scripts/lib/usage-capture/esm.ts"));
  });
});

describe("spec 0315 R12: the environment names of the closure are all covered by the strip", () => {
  test("the closure mentions the variables of the classes, so the check is not vacuous", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);
    const names = new Set(
      reached.flatMap((file) => envNamesOf((files.get(file) as Buffer).toString("utf8"))),
    );

    for (const name of [
      "CREWRIG_TLS_CA",
      "CREWRIG_USAGE_ROOT",
      "MEMPALACE_MCP_EVICT_CMD",
      "MEMPALACE_MCP_HOST",
      "MEMPALACE_PYTHON",
      "MEMPALACE_CHROMA_PORT",
    ]) {
      assert.ok(names.has(name), `${name} is read somewhere in the closure`);
    }
  });

  test("no name of the neighbourhood of the classes is left to neither the strip nor the allowlist", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);

    assert.deepEqual(uncoveredEnvNames(files, reached), []);
  });

  test("env.ts strips every name of the classes that the closure reads, except the six and the launcher variable", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ENTRIES, tracked, UNSHIPPED);
    const names = new Set(
      reached.flatMap((file) => envNamesOf((files.get(file) as Buffer).toString("utf8"))),
    );

    for (const name of names) {
      const cls = classifyEnvName(name);
      assert.equal(isStrippedVariable(name), cls === "stripped", `${name} (${cls})`);
    }
  });

  test("fails on a new variable of the neighbourhood that no class covers", () => {
    const files = archiveFiles();
    files.set(
      "scripts/lib/setup/new-reader.ts",
      Buffer.from('export const f = (env: NodeJS.ProcessEnv) => env["MCP_DAEMON_NEW_SEAM"];\n'),
    );

    assert.deepEqual(uncoveredEnvNames(files, ["scripts/lib/setup/new-reader.ts"]), [
      "MCP_DAEMON_NEW_SEAM (scripts/lib/setup/new-reader.ts)",
    ]);
  });

  test("no module of the commands reads process.env while it loads", () => {
    const files = archiveFiles();
    const { reached } = walkClosure(files, ["scripts/crewrig-cli.ts"], tracked, UNSHIPPED);

    const reads = reached.flatMap((file) =>
      topLevelEnvReads(file, (files.get(file) as Buffer).toString("utf8")),
    );

    assert.deepEqual(reads, []);
  });

  test("fails on a top-level read, and ignores a parameter default and a read inside a function", () => {
    assert.deepEqual(topLevelEnvReads("a.ts", "const home = process.env.HOME;\n"), [
      "a.ts: const home = process.env.HOME;",
    ]);
    assert.deepEqual(
      topLevelEnvReads(
        "b.ts",
        "export function f(env: NodeJS.ProcessEnv = process.env) {\n  return process.env.X ?? env.Y;\n}\n",
      ),
      [],
    );
  });
});

// ------------------------------------------------------------------------------------ the checker of spec 0199

/** The closure of `checkFile` that the manifest lists, file by file (spec 0315 R29). */
const CHECKER_FILES: readonly string[] = [
  ...[
    "check-file",
    "nodes",
    "pass-grounds",
    "pass-guard",
    "pass-offerings",
    "pass-org",
    "pass-projection",
    "pass-shape",
    "pass-surfaces",
    "pass-totality",
    "select",
    "surface-find",
    "types",
    "vocab",
  ].map((name) => `scripts/lib/model-mappings/${name}.ts`),
  ...["index", "load", "render"].map((name) => `scripts/lib/yq-accessors/${name}.ts`),
];

/** The files of those directories that `checkFile` does not load: the manifest must not list them. */
const NOT_CHECKER_FILES: readonly string[] = [
  "scripts/lib/model-mappings/entry.ts",
  "scripts/lib/model-mappings/pass-selection.ts",
  "scripts/lib/model-mappings/targets.ts",
  "scripts/lib/yq-accessors/comments.ts",
];

/** Calls `checkFile` from the directory of the archive, as a separate process with no `node_modules` above it. */
const CHECK_DRIVER = `import path from "node:path";
import { pathToFileURL } from "node:url";
const [root, file, target] = process.argv.slice(2);
const { checkFile } = await import(pathToFileURL(path.join(root, "scripts", "lib", "model-mappings", "check-file.ts")).href);
const failures = [];
try {
  checkFile(file, target, true, (id, message) => failures.push(id + " " + message));
  process.stdout.write(JSON.stringify({ failures }));
} catch (error) {
  process.stdout.write(JSON.stringify({ thrown: String(error.message) }));
}
`;

describe("spec 0315 R29: the checker of spec 0199 is shipped and runs from the archive alone", () => {
  test("the manifest lists the closure of checkFile file by file, and no other file of its two directories", () => {
    const entries = parseManifest(fs.readFileSync(MANIFEST_FILE, "utf8"));

    for (const file of CHECKER_FILES)
      assert.ok(entries.includes(file), `manifest.txt lists ${file}`);
    for (const file of NOT_CHECKER_FILES) {
      const covering = entries.filter((entry) => file === entry || file.startsWith(`${entry}/`));
      assert.deepEqual(covering, [], `no entry ships ${file}`);
    }
  });

  test("every shipped file of the closure resolves its relative imports inside the archive, and only load.ts names js-yaml", () => {
    const files = archiveFiles();
    const named: string[] = [];
    for (const file of CHECKER_FILES) {
      const text = (files.get(file) as Buffer).toString("utf8");
      if (text.includes("js-yaml")) named.push(file);
      for (const match of text.matchAll(
        /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g,
      )) {
        const target = path.posix.normalize(
          path.posix.join(path.posix.dirname(file), match[1] ?? ""),
        );
        assert.ok(
          files.has(target),
          `${file} imports ${match[1]}, which the archive lacks (${target})`,
        );
      }
    }
    assert.deepEqual(
      named,
      ["scripts/lib/yq-accessors/load.ts"],
      "js-yaml is named by the reader alone",
    );
  });

  test("checkFile runs from an archive built from the manifest alone, under an ancestor with no node_modules", () => {
    const rig = rigs.make();
    const ancestor = rig.newDir("ancestor");
    fs.writeFileSync(
      path.join(ancestor, "package.json"),
      `${JSON.stringify({ type: "commonjs" })}\n`,
    );
    const root = path.join(ancestor, "version");
    extract(rig, root);
    assert.ok(!fs.existsSync(path.join(ancestor, "node_modules")));
    assert.ok(!fs.existsSync(path.join(root, "node_modules")));
    const driverDir = rig.newDir("driver");
    const driver = path.join(driverDir, "check.mjs");
    fs.writeFileSync(driver, CHECK_DRIVER);
    const run = (file: string): { failures?: string[]; thrown?: string; stderr: string } => {
      const child = spawnSync(process.execPath, [driver, root, file, "claude"], {
        cwd: driverDir,
        env: rig.env(),
        encoding: "utf8",
      });
      assert.equal(child.status, 0, child.stderr);
      const parsed = JSON.parse(child.stdout) as { failures?: string[]; thrown?: string };
      return { ...parsed, stderr: child.stderr };
    };
    const orgDir = rig.newDir("org");
    const valid = path.join(orgDir, "valid", "claude.org.yml");
    const refused = path.join(orgDir, "refused", "claude.org.yml");
    const thrown = path.join(orgDir, "thrown", "claude.org.yml");
    for (const file of [valid, refused, thrown])
      fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(valid, "target: claude\n");
    fs.writeFileSync(refused, "target: bogus\n");
    fs.writeFileSync(thrown, "target: claude\n---\ntarget: claude\n");

    assert.deepEqual(run(valid).failures, [], "a valid file has no failure");
    assert.ok(
      (run(refused).failures ?? []).some((line) => line.startsWith("A1 ")),
      "the refused file gets the original failure A1",
    );
    assert.match(
      run(thrown).thrown ?? "",
      /single document/,
      "a document the reader refuses is thrown, named",
    );
  });

  test("an archive without its vendored js-yaml refuses with its own message, and no bare js-yaml import is tried", () => {
    const rig = rigs.make();
    const root = path.join(rig.newDir("ancestor"), "version");
    extract(rig, root);
    fs.rmSync(path.join(root, "dist", "vendor", "js-yaml", "js-yaml.mjs"));
    const driverDir = rig.newDir("driver");
    const driver = path.join(driverDir, "check.mjs");
    fs.writeFileSync(driver, CHECK_DRIVER);
    const orgDir = rig.newDir("org");
    const file = path.join(orgDir, "claude.org.yml");
    fs.writeFileSync(file, "target: claude\n");

    const child = spawnSync(process.execPath, [driver, root, file, "claude"], {
      cwd: driverDir,
      env: rig.env(),
      encoding: "utf8",
    });

    assert.notEqual(child.status, 0, child.stdout);
    assert.match(child.stderr, /crewrig: js-yaml is not available/);
    assert.doesNotMatch(
      child.stderr,
      /Cannot find (package|module) 'js-yaml'|ERR_MODULE_NOT_FOUND/,
    );
  });
});

// ------------------------------------------------------------------------------------ the sources of the library tier

/** The role and lifecycle skills and agents that spec 0288 R34 keeps out of every tier an archive serves. */
const R34_EXCLUDED: readonly string[] = [
  "architect",
  "developer",
  "doc-writer",
  "github-actions",
  "gitlab-ci",
  "idea",
  "pr-logbook",
  "pr-reviewer",
  "security",
  "spec-author",
  "tester",
];

// test-select: scans artifacts/library/**
/** The git-tracked sources of the `library` tier that `files` lacks. */
function missingLibrarySources(files: ReadonlyMap<string, Buffer>): string[] {
  const listed = spawnSync("git", ["ls-files", "-z", "--", "artifacts/library"], {
    cwd: REPO,
    encoding: "utf8",
  });
  return listed.stdout
    .split("\0")
    .filter((rel) => rel !== "" && !files.has(rel))
    .sort();
}

describe("spec 0315 R22, R27, R10: the archive ships the sources of the library tier, and no organization tier", () => {
  test("the manifest lists artifacts/library, and every tracked source of the tier is in the archive", () => {
    const files = archiveFiles();

    assert.ok(
      testManifestEntries().includes("artifacts/library"),
      "manifest.txt lists artifacts/library",
    );
    assert.ok(files.has("artifacts/library/skills/harness-curator/SKILL.md"));
    assert.ok(
      !files.has("artifacts/library/agents/harness-curator/AGENT.md"),
      "the retired agent is not shipped",
    );
    assert.deepEqual(missingLibrarySources(files), []);
  });

  test("a source of the tier removed from the archive is reported, naming it", () => {
    const files = archiveFiles();
    files.delete("artifacts/library/skills/harness-curator/scripts/curate.ts");

    assert.deepEqual(missingLibrarySources(files), [
      "artifacts/library/skills/harness-curator/scripts/curate.ts",
    ]);
  });

  test("the archive holds nothing under artifacts/community/ or artifacts/org/, and no R34 name among the library sources", () => {
    const paths = [...archiveFiles().keys()];

    assert.deepEqual(
      paths.filter((p) => p.startsWith("artifacts/community/") || p.startsWith("artifacts/org/")),
      [],
    );
    const names = new Set(
      paths.filter((p) => p.startsWith("artifacts/library/")).map((p) => p.split("/")[3] ?? ""),
    );
    assert.ok(names.has("harness-curator"), "the check reads the component names");
    for (const name of R34_EXCLUDED) assert.ok(!names.has(name), `${name} is not shipped`);
  });
});
