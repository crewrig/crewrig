// crewrig-dead-instructions.test.ts — spec 0319 R11 and R14, row `dead-instructions` (issue #2236, PR E): a shipped message or
// instruction names only a command that exists where it runs. Four groups:
//   1. the scan itself bites (a pattern without its launcher form is found, a pair is not, a whole target only);
//   2. the scan of the archive extracted from the manifest finds no occurrence of a pattern of R11 without its launcher form;
//   3. the instruction of the Session Start usage declaration names `node crewrig usage task set ...` (R11, last sentence);
//   4. the form-deciding function answers the task form from a checkout and the launcher form from an archive for every
//      pattern of R11, and the interim exemption list holds no entry owned by #2236 any more.
// The archive of group 2 is built from scripts/lib/framework-release/manifest.txt alone and cached as the version root by the
// launcher under a fresh HOME, as the closure test of R12 does; no file of the checkout is read.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { after, before, describe, test } from "node:test";

import { INTERIM_EXEMPTIONS } from "../lib/framework-release/self-contained-exemptions.ts";
import { commandForm, commandLine } from "../lib/runtime-command.ts";
import { PATTERNS, findDeadInstructions } from "./lib/dead-instruction-scan.ts";
import { makeCell } from "./lib/archive-hooks.ts";
import { payload, refusal } from "./lib/guard-asserts.ts";
import { check, listOf, tokensOf } from "./lib/framework-release-self-contained-rig.ts";
import { REPO, ensureBuiltTier, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import {
  filesUnder,
  newRuntimeWorld,
  requireIsolation,
  runtimeArchive,
} from "./lib/runtime-rig.ts";
import { GUARD_TS, cleanEnv, cleanupAll, makeFixture } from "./lib/worktree-fixtures.ts";

const rigs = trackRigs();
const servers = trackServers();

before(() => requireIsolation(rigs));

const FILE = "artifacts/core/rules/example.md";

function found(text: string, file = FILE): string[] {
  return findDeadInstructions(file, text).map((hit) => `${hit.line}: ${hit.token}`);
}

describe("R11: the scan of a pattern without its launcher form bites", () => {
  test("a task form alone is found, and the same form with its launcher form in the sentence is not", () => {
    assert.deepEqual(found("Run `task mempalace:status` to check.\n"), [
      "1: task mempalace:status",
    ]);
    assert.deepEqual(
      found("Run `task mempalace:status` or `node crewrig mempalace status` to check.\n"),
      [],
    );
  });

  test("the sentence may wrap over two lines, but a launcher form in the next sentence does not pair", () => {
    assert.deepEqual(
      found(
        "Run `task mempalace:status`, or\n`node crewrig mempalace status` in an organization repository.\n",
      ),
      [],
    );
    assert.deepEqual(
      found("Run `task mempalace:status`. Or run `node crewrig mempalace status`.\n"),
      ["1: task mempalace:status"],
    );
  });

  test("a list item and a table row hold both forms across their own text only", () => {
    assert.deepEqual(
      found(
        "- Check with `task mempalace:status`,\n  or `node crewrig mempalace status`.\n- Other.\n",
      ),
      [],
    );
    assert.deepEqual(
      found("- Check with `task mempalace:status`.\n- Or `node crewrig mempalace status`.\n"),
      ["1: task mempalace:status"],
    );
    assert.deepEqual(found("| `task doctor-shell` | `node crewrig machine doctor-shell` |\n"), []);
  });

  test("a pattern matches a whole target only", () => {
    assert.deepEqual(found("Run `task usage:dashboard:serve`.\n"), [
      "1: task usage:dashboard:serve",
    ]);
    assert.deepEqual(
      found("Run `task usage:dashboard:serve` or `node crewrig usage dashboard serve`.\n"),
      [],
    );
    assert.deepEqual(found("`task usage:dashboard` is `node crewrig usage dashboard`.\n"), []);
    assert.deepEqual(found("Run `task usage:capture` and `task harness-curate`.\n"), []);
    assert.deepEqual(found("Run `task usage:queryable`.\n"), []);
  });

  test("`task import-<cli>-history` is expanded for the four assistants", () => {
    for (const cli of ["claude", "gemini", "copilot", "antigravity"]) {
      assert.deepEqual(found(`Run \`task import-${cli}-history\`.\n`), [
        `1: task import-${cli}-history`,
      ]);
      assert.deepEqual(
        found(`Run \`task import-${cli}-history\` or \`node crewrig history import ${cli}\`.\n`),
        [],
      );
    }
  });

  test("`node scripts/usage-task.ts` is a pattern, paired by `node crewrig usage task`", () => {
    assert.deepEqual(found("Run `node scripts/usage-task.ts set --channel protocol`.\n"), [
      "1: node scripts/usage-task.ts",
    ]);
    assert.deepEqual(
      found(
        "Run `node scripts/usage-task.ts set` in a checkout, `node crewrig usage task set` in an organization repository.\n",
      ),
      [],
    );
  });

  test("a code file is paired within the next two lines, or names the form through the shared function", () => {
    const code = "src/lib/message.ts";
    assert.deepEqual(found('const m = "run task doctor-shell";\n', code), ["1: task doctor-shell"]);
    assert.deepEqual(
      found('const m = "run task doctor-shell, or\\n  node crewrig machine doctor-shell";\n', code),
      [],
    );
    assert.deepEqual(found('say(commandForm("task doctor-shell"));\n', code), []);
    assert.deepEqual(found("layout.commandLine('task usage:price', '--refresh-fx');\n", code), []);
  });

  test("a fixture under a directory named evals or tests is outside the scan", () => {
    const text = "Run `task mempalace:status`.\n";
    assert.deepEqual(found(text, "artifacts/library/skills/x/evals/files/a.md"), []);
    assert.deepEqual(found(text, "artifacts/library/skills/x/tests/a.md"), []);
    assert.deepEqual(found(text, "artifacts/library/skills/x/SKILL.md"), [
      "1: task mempalace:status",
    ]);
  });
});

describe("R11: the extracted archive names no pattern of R11 without its launcher form", () => {
  test("every text file of the archive built from the manifest is clean", async () => {
    ensureBuiltTier();
    const world = await newRuntimeWorld(rigs, servers, { archive: runtimeArchive() });
    await world.cache();
    const root = world.versionRoot;
    const hits: string[] = [];
    let scanned = 0;
    for (const file of filesUnder(root)) {
      if (file.startsWith("dist/extensions/")) continue; // bundled third-party code; its first-party inputs are R5 of 0318
      const text = fs.readFileSync(path.join(root, file), "utf8");
      scanned += 1;
      for (const hit of findDeadInstructions(file, text))
        hits.push(`${hit.path}:${hit.line}: ${hit.token}`);
    }
    assert.ok(scanned > 100, `the scan read only ${scanned} files`);
    assert.deepEqual(hits, []);
  });

  test("the rules and the system-context files of the archive carry both forms of each pattern they name", async () => {
    const dirs = ["artifacts/core/rules", "artifacts/core/system-context"];
    for (const dir of dirs) {
      for (const name of fs.readdirSync(path.join(REPO, dir))) {
        const text = fs.readFileSync(path.join(REPO, dir, name), "utf8");
        assert.deepEqual(findDeadInstructions(`${dir}/${name}`, text), [], `${dir}/${name}`);
      }
    }
  });
});

describe("R11: the Session Start usage declaration names the launcher form for an organization repository", () => {
  const LAUNCHER = "node crewrig usage task set --task-key <handoff_key> --channel protocol";
  for (const file of [
    "artifacts/core/rules/60-memory.md",
    "artifacts/core/system-context/long-running-task-convention.md",
  ]) {
    test(`${file} names ${LAUNCHER} and no bare node scripts form`, () => {
      const text = fs.readFileSync(path.join(REPO, file), "utf8");
      assert.ok(text.includes(LAUNCHER), `${file} does not name the launcher form`);
      assert.ok(
        text.includes("task usage:task -- set --task-key <handoff_key> --channel protocol"),
        `${file} does not name the task form for a checkout`,
      );
      assert.doesNotMatch(text, /node scripts\//, `${file} keeps a bare node scripts/ form`);
    });
  }
});

describe("R11 b: the form that a message names is decided by the shared function", () => {
  const checkout = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-r11-checkout-"));
  const archive = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-r11-archive-"));
  fs.writeFileSync(path.join(checkout, "Taskfile.yml"), "version: '3'\n");

  test("from a checkout every pattern keeps its spelling, from an archive it names `node crewrig <launcher>`", () => {
    for (const { checkout: spelling, launcher } of PATTERNS) {
      assert.equal(commandForm(spelling, checkout), spelling);
      assert.equal(commandForm(spelling, archive), `node crewrig ${launcher}`, spelling);
    }
  });

  test("the arguments follow `--` in the task form and a space in the launcher form", () => {
    assert.equal(
      commandLine("task usage:price", "--refresh-pricelist", checkout),
      "task usage:price -- --refresh-pricelist",
    );
    assert.equal(
      commandLine("task usage:price", "--refresh-pricelist", archive),
      "node crewrig usage price --refresh-pricelist",
    );
  });
});

describe("R11 and 0318 R3: the self-contained check reads the launcher form as a launcher form", () => {
  const F = "artifacts/core/rules/example.md";

  test("`node crewrig usage task set` is no `task` command, and `task usage:task` with it is paired", () => {
    const files = listOf({
      [F]: "In a checkout run `task usage:task -- set --channel protocol`, else `node crewrig usage task set --channel protocol`.\n",
    });

    assert.deepEqual(tokensOf(check(files, []), F), []);
  });

  test("a task form alone is still a finding, and so is a task command that merely follows the word usage", () => {
    const alone = listOf({ [F]: "Run `task usage:task -- show`.\n" });
    const other = listOf({ [F]: "Run `task build`.\n" });

    assert.deepEqual(tokensOf(check(alone, []), F), ["task usage:task"]);
    assert.deepEqual(tokensOf(check(other, []), F), ["task build"]);
  });
});

describe("R11: the refusal of the worktree guard names a script only where the script exists", () => {
  after(cleanupAll);

  function refusalFrom(script: string, cwd: string): string {
    const run = spawnSync(process.execPath, [script, "claude"], {
      cwd,
      env: cleanEnv(),
      input: payload("git reset --hard", cwd),
      encoding: "utf8",
    });
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stdout, "");
    return run.stderr;
  }

  test("from a checkout the hint names the claim tool by absolute path and `run` (R9)", () => {
    const fixture = makeFixture({ ticket: "T-2" });
    const stderr = refusalFrom(GUARD_TS, fixture.wt);

    assert.equal(stderr, refusal("T-2", "checkout"));
    assert.match(stderr, /worktree-claim\.ts" run --agent <name> -- <command>/);
  });

  test("from an extracted archive the refusal states the rule and names no script (R9)", () => {
    const fixture = makeFixture({ ticket: "T-3" });
    const cell = makeCell(rigs.make(), runtimeArchive(), "absent");
    const stderr = refusalFrom(path.join(cell.root, "hooks", "worktree-git-guard.ts"), fixture.wt);

    assert.equal(stderr, refusal("T-3", "archive"));
    assert.doesNotMatch(stderr, /worktree-claim|scripts\/|\bnode\b/);
  });
});

describe("row `dead-instructions`: the interim exemptions owned by #2236 are gone", () => {
  test("no entry of the interim list is owned by #2236, and the user-validate module is removed", () => {
    assert.deepEqual(
      INTERIM_EXEMPTIONS.filter((entry) => entry.ticket === "#2236"),
      [],
    );
    assert.equal(
      fs.existsSync(
        path.join(REPO, "scripts/lib/framework-release/self-contained-exemptions-user-validate.ts"),
      ),
      false,
    );
  });

  test("what remains is owned by #2581 and names the harness-curator skill", () => {
    assert.ok(INTERIM_EXEMPTIONS.length > 0);
    for (const entry of INTERIM_EXEMPTIONS) {
      assert.equal(entry.ticket, "#2581", `${entry.file} ${entry.token}`);
      assert.match(entry.file, /harness-curator/);
    }
  });
});
