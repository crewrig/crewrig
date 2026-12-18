// crewrig-runtime-machine.test.ts — the `machine` family from the extracted archive (spec 0319 R2, R4, R5, R7, R11; the
// scenarios "the Playwright MCP entry names the running version" and "doctor-shell finds an interactive alias").
//
// SAFETY (owner-approved, ticket #2236). `machine playwright-mcp` writes assistant configurations and `machine doctor-shell`
// executes `$SHELL -ic`. So `playwright-mcp` runs only at MODULE level (`runFamilyAtModuleLevel`: the version root's own
// `runFamily`, its worker and modules, in a child Node.js process in a temporary HOME with fixture configuration files and
// stub `claude`/`gemini`/`copilot` CLIs on a stub PATH); through the launcher only `doctor-shell` runs, and only with
// SHELL naming a fixture file under the temporary root (assertLauncherRunIsSafe in runtime-rig.ts).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, test } from "node:test";
import { REPO, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  NO_POSIX_FIXTURES,
  RAW_TERMINAL,
  RLO,
  digestTree,
  digestsOf,
  filesUnder,
  fixtureClaude,
  fixtureShell,
  newRuntimeWorld,
  requireIsolation,
  runFamilyAtModuleLevel,
  runModuleProbe,
  writeConfig,
  configOf,
  type RuntimeWorld,
} from "./lib/runtime-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

before(() => requireIsolation(rigs));

const TASK_FORM = /\btask\s+[a-z][\w-]*:[\w:-]+|\btask\s+doctor-shell|Taskfile/;
const DOCS_HINT = "docs/agent-shell-environment.md";
const lines = (text: string): string[] => text.split(/\r?\n/);

describe("scenario: doctor-shell finds an interactive alias", { skip: NO_POSIX_FIXTURES }, () => {
  test("through the launcher: exit 0 and a warning, then `--strict` exits 1; neither names the docs file the archive does not ship", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const shell = fixtureShell(world.rig, ["alias rm='rm -i'"]);
    await world.cache();
    const before = digestsOf(world);

    const plain = await world.run(["machine", "doctor-shell"], { env: { SHELL: shell } });
    const strict = await world.run(["machine", "doctor-shell", "--strict"], {
      env: { SHELL: shell },
    });

    assert.equal(plain.code, 0, plain.out);
    assert.match(plain.stdout, /doctor-shell: warning: rm is aliased to 'rm -i'/);
    assert.equal(strict.code, 1, strict.out);
    assert.match(strict.stdout, /doctor-shell: warning: rm is aliased to 'rm -i'/);
    for (const run of [plain, strict]) {
      assert.ok(!run.out.includes(DOCS_HINT), `the archive ships no ${DOCS_HINT}: ${run.out}`);
      assert.match(run.stdout, /hint: agent tool shells inherit these aliases/);
      assert.doesNotMatch(run.out, TASK_FORM);
    }
    assert.deepEqual(digestsOf(world), before, "doctor-shell wrote something");
  });

  test("cp, mv and rm are each judged by their expansion: -i, -I, -iv, --interactive warn; -v, -r and a plain name do not", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const warn = fixtureShell(world.rig, [
      "alias cp='cp -iv'",
      "alias mv='mv --interactive'",
      "alias rm='rm -I'",
    ]);
    const ok = fixtureShell(world.rig, [
      "alias cp='cp -v'",
      "alias mv='mv -r'",
      "alias rm='rm'",
      "alias ls='ls -i'",
    ]);

    const warned = await world.run(["machine", "doctor-shell"], { env: { SHELL: warn } });
    const clean = await world.run(["machine", "doctor-shell", "--strict"], { env: { SHELL: ok } });

    assert.deepEqual(
      lines(warned.stdout).filter((line) => line.includes("warning:")),
      [
        "doctor-shell: warning: cp is aliased to 'cp -iv'",
        "doctor-shell: warning: mv is aliased to 'mv --interactive'",
        "doctor-shell: warning: rm is aliased to 'rm -I'",
      ],
    );
    assert.equal(clean.code, 0, clean.out);
    assert.match(
      clean.stdout,
      /doctor-shell: ok: no cp, mv or rm alias in .* adds an interactive flag/,
    );
  });

  test("a shell that cannot answer is an info line and exit 0, even under --strict (nothing to report)", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const dir = world.rig.newDir("broken-shell");
    const broken = path.join(dir, "fixture-broken");
    fs.writeFileSync(broken, "#!/bin/sh\nexit 3\n");
    fs.chmodSync(broken, 0o755);

    const run = await world.run(["machine", "doctor-shell", "--strict"], {
      env: { SHELL: broken },
    });

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /doctor-shell: info: cannot probe .* nothing to report/);
  });

  test("SHELL not set: one info line and exit 0 (module level: the launcher runner refuses an unset SHELL)", async () => {
    const world = await newRuntimeWorld(rigs, servers);

    const run = await runFamilyAtModuleLevel(world, "machine", ["doctor-shell"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /SHELL is not set, so there is no shell to probe/);
  });

  test("the launcher runner refuses doctor-shell unless SHELL names a fixture file under the temporary root", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const launches = world.launches;

    assert.throws(() => world.run(["machine", "doctor-shell"]), /SHELL is not set/);
    assert.throws(
      () => world.run(["machine", "doctor-shell"], { env: { SHELL: "/bin/sh" } }),
      /SHELL is not under the temporary root|not isolated from the real account/,
    );
    assert.equal(world.launches, launches, "a launcher process was started");
  });

  test("a shell name with a control character in an alias line is written escaped", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const shell = fixtureShell(world.rig, [`alias rm='rm -i ${RLO}\u001b[31m'`]);

    const run = await world.run(["machine", "doctor-shell"], { env: { SHELL: shell } });

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.stdout, RAW_TERMINAL);
    assert.match(run.stdout, /rm -i \\u202e\\x1b\[31m/);
  });

  /** doctor-shell of a given root, at module level: the archive's own, or the checkout's (the task-form half). */
  async function doctorShellOf(
    world: RuntimeWorld,
    root: string,
    argv: readonly string[],
    shell: string,
  ) {
    return runModuleProbe(
      world,
      `const { doctorShell } = await load("doctor-shell.ts");
process.exitCode = await doctorShell({ argv: args, env: process.env, platform: process.platform, io });
`,
      argv,
      { SHELL: shell },
      { root },
    );
  }

  test("a checkout (a root with a Taskfile.yml) keeps its hint, which names docs/agent-shell-environment.md", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const shell = fixtureShell(world.rig, ["alias rm='rm -i'"]);

    const checkout = await doctorShellOf(world, REPO, [], shell);
    const archive = await doctorShellOf(world, world.versionRoot, [], shell);

    assert.equal(checkout.code, 0, checkout.out);
    assert.ok(checkout.stdout.includes(DOCS_HINT), checkout.stdout);
    assert.ok(!archive.stdout.includes(DOCS_HINT), archive.stdout);
  });

  test("the usage text names the launcher form in an archive and the task form's entry in a checkout", async () => {
    const world = await newRuntimeWorld(rigs, servers);
    const shell = fixtureShell(world.rig, []);

    const archive = await doctorShellOf(world, world.versionRoot, ["--help"], shell);
    const checkout = await doctorShellOf(world, REPO, ["--help"], shell);

    assert.equal(archive.code, 0, archive.out);
    assert.match(archive.stdout, /Usage: node crewrig machine doctor-shell \[--strict\]/);
    assert.doesNotMatch(archive.stdout, TASK_FORM);
    assert.match(checkout.stdout, /Usage: doctor-shell \[--strict\]/);
  });
});

describe(
  "scenario: the Playwright MCP entry names the running version",
  { skip: NO_POSIX_FIXTURES },
  () => {
    /** A home with Claude Code and Gemini CLI configuration files only, and a PATH that offers their CLIs. */
    async function arrange(): Promise<{
      world: RuntimeWorld;
      claude: ReturnType<typeof fixtureClaude>;
      env: Record<string, string>;
      wrapper: string;
    }> {
      const world = await newRuntimeWorld(rigs, servers);
      const claude = fixtureClaude(world.rig);
      fs.writeFileSync(configOf(world.home, "claude"), "{}\n");
      writeConfig(world.home, "gemini", { command: "python3", args: ["/nowhere/wrapper.py"] });
      // delete the mempalace registration the helper wrote: the Gemini file starts with no playwright entry only
      fs.writeFileSync(
        configOf(world.home, "gemini"),
        `${JSON.stringify({ mcpServers: {} }, null, 2)}\n`,
      );
      await world.cache();
      return {
        world,
        claude,
        env: { PATH: `${claude.binDir}${path.delimiter}${world.env()["PATH"] ?? ""}` },
        wrapper: path.join(world.versionRoot, "scripts", "tls-exec.ts"),
      };
    }

    const entryOf = (file: string): { command?: string; args?: string[] } | undefined =>
      (
        JSON.parse(fs.readFileSync(file, "utf8")) as {
          mcpServers?: Record<string, { command?: string; args?: string[] }>;
        }
      ).mcpServers?.["playwright"];

    test("exit 0: the entry of both assistants goes through <version root>/scripts/tls-exec.ts; the others are skipped with one line each", async () => {
      const { world, env, wrapper } = await arrange();
      const org = digestTree(world.org, { excludeGit: true });
      const versionRoot = digestTree(world.versionRoot);

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 0, run.out);
      assert.ok(
        fs.existsSync(wrapper),
        "the wrapper that the entry names is shipped in the archive",
      );
      assert.deepEqual(entryOf(configOf(world.home, "claude")), {
        type: "stdio",
        command: "node",
        args: [wrapper, "npx", "@playwright/mcp@latest"],
        env: {},
      } as never);
      assert.deepEqual(entryOf(configOf(world.home, "gemini")), {
        command: "node",
        args: [wrapper, "npx", "@playwright/mcp@latest"],
      });
      assert.match(
        run.stdout,
        /Claude Code: registered `playwright` \(user scope\) through the trust wrapper\./,
      );
      assert.match(
        run.stdout,
        /Gemini CLI: registered `playwright` in .*settings\.json through the trust wrapper\. Backup: /,
      );
      const skipped = lines(run.stdout).filter((line) => /skipped — /.test(line));
      assert.equal(skipped.length, 2, run.stdout);
      assert.match(
        skipped.join("\n"),
        /GitHub Copilot CLI: skipped — .*mcp-config\.json does not exist \(not created\)\./,
      );
      assert.match(
        skipped.join("\n"),
        /Antigravity CLI: skipped — .*mcp_config\.json does not exist \(not created\)\./,
      );
      assert.equal(
        fs.existsSync(configOf(world.home, "copilot")),
        false,
        "a skipped assistant's file was created",
      );
      assert.equal(fs.existsSync(configOf(world.home, "antigravity")), false);
      assert.equal(
        digestTree(world.org, { excludeGit: true }),
        org,
        "the organization directory changed",
      );
      assert.equal(digestTree(world.versionRoot), versionRoot, "the version root changed");
      assert.doesNotMatch(run.out, TASK_FORM);
    });

    test("a second run changes nothing: the same configuration bytes, no new backup, no new `claude` call", async () => {
      const { world, claude, env, wrapper } = await arrange();
      await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });
      const files = (): string[] => filesUnder(world.home);
      const bytes = (): string[] =>
        [configOf(world.home, "claude"), configOf(world.home, "gemini")].map((f) =>
          fs.readFileSync(f, "utf8"),
        );
      const before = {
        files: files(),
        bytes: bytes(),
        calls: claude.calls().length,
        home: digestTree(world.home),
      };

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Claude Code: `playwright` is already up to date\./);
      assert.match(run.stdout, /Gemini CLI: `playwright` is already up to date\./);
      assert.deepEqual(files(), before.files, "a file or a backup was created");
      assert.deepEqual(bytes(), before.bytes);
      assert.equal(claude.calls().length, before.calls);
      assert.equal(digestTree(world.home), before.home);
      assert.ok(wrapper.length > 0);
    });

    test("a wrapper path baked by an earlier version is relocated to the running version root (R5)", async () => {
      const { world, env, wrapper } = await arrange();
      const stale = "/old/crewrig/versions/0.9.0/scripts/tls-exec.ts";
      fs.writeFileSync(
        configOf(world.home, "gemini"),
        `${JSON.stringify({ mcpServers: { playwright: { command: "node", args: [stale, "npx", "@playwright/mcp@latest"] } } }, null, 2)}\n`,
      );

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 0, run.out);
      assert.match(
        run.stdout,
        new RegExp(
          `Gemini CLI: relocated the \`playwright\` trust wrapper in .* from ${stale.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} to `,
        ),
      );
      assert.deepEqual(entryOf(configOf(world.home, "gemini"))?.args, [
        wrapper,
        "npx",
        "@playwright/mcp@latest",
      ]);
    });

    test("an entry that is not the shape the task writes is left untouched, and the warning names the launcher form", async () => {
      const { world, env } = await arrange();
      const custom = { command: "npx", args: ["-y", "@playwright/mcp@0.0.1"] };
      const file = configOf(world.home, "gemini");
      fs.writeFileSync(
        file,
        `${JSON.stringify({ mcpServers: { playwright: custom } }, null, 2)}\n`,
      );
      const before = fs.readFileSync(file, "utf8");

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 0, run.out);
      assert.equal(fs.readFileSync(file, "utf8"), before);
      assert.match(run.stderr, /Gemini CLI: the `playwright` entry in .* was left untouched/);
      assert.match(run.stderr, /re-run `node crewrig machine playwright-mcp`/);
      assert.doesNotMatch(run.out, TASK_FORM);
    });

    test("an assistant whose CLI is not on the PATH is skipped with one line, and the others are registered", async () => {
      const { world, claude } = await arrange();
      // No gemini stub: the PATH holds the fixture claude, the toolchain (node, git, claude, agy) and nothing else.
      const env = { PATH: `${claude.binDir}${path.delimiter}${world.world.tools.pathValue}` };

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 0, run.out);
      assert.match(run.stdout, /Gemini CLI: skipped — `gemini` is not on PATH\./);
      assert.match(run.stdout, /Claude Code: registered `playwright`/);
      assert.equal(
        entryOf(configOf(world.home, "gemini")),
        undefined,
        "a skipped assistant was written",
      );
    });

    test("with no CLI and no configuration at all every assistant is skipped, exit 0, and the home is unchanged", async () => {
      const world = await newRuntimeWorld(rigs, servers);
      await world.cache();
      const before = digestsOf(world);

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], {
        env: { PATH: world.world.tools.binDir },
      });

      assert.equal(run.code, 0, run.out);
      assert.equal(
        lines(run.stdout).filter((line) => /skipped/.test(line) && !/report/.test(line)).length >=
          4,
        true,
        run.stdout,
      );
      assert.deepEqual(digestsOf(world), before);
    });

    test("the claude calls are the assistant's own CLI, at user scope, with the wrapper path and no secret", async () => {
      const { world, claude, env, wrapper } = await arrange();

      await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.deepEqual(claude.calls(), [
        [
          "mcp",
          "add",
          "--scope",
          "user",
          "playwright",
          "--",
          "node",
          wrapper,
          "npx",
          "@playwright/mcp@latest",
        ],
      ]);
    });

    test("an unreadable Gemini file fails that assistant only: exit 1 after every assistant was processed", async () => {
      const { world, env } = await arrange();
      fs.writeFileSync(configOf(world.home, "gemini"), "{ not json");

      const run = await runFamilyAtModuleLevel(world, "machine", ["playwright-mcp"], { env });

      assert.equal(run.code, 1, run.out);
      assert.match(run.stdout, /Claude Code: registered/);
      assert.match(run.stdout, /Gemini CLI: failed/);
      assert.match(run.stderr, /WARNING: Gemini CLI: .*settings\.json cannot be read/);
    });
  },
);
