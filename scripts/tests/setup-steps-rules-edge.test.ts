// setup-steps-rules-edge.test.ts — the branches of the rules steps the golden cells do not reach:
// the `find` semantics of the existing listing, the profile resolution, the optional org rules and
// the fail-closed policy of the bare writes. A temporary home and repository stand in for the real ones.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import type { OrgRoots } from "../lib/setup/context.ts";
import { claudeDescriptor } from "../lib/setup/cli-claude.ts";
import { OverlayLinkError } from "../lib/setup/org-roots.ts";
import { listExisting } from "../lib/setup/steps-rules.ts";
import {
  PICKS,
  VALIDATION,
  box,
  rulesDescriptor,
  runRules,
  useRulesSandbox,
} from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();
const posix = { skip: process.platform === "win32" };
const REAL_ROOT = path.resolve(import.meta.dirname, "..", "..");

describe("rules-existing", posix, () => {
  test("lists regular files and links by glob, in the manner of find -maxdepth 1 -type f -o -type l", () => {
    const dir = path.join(box.root, "list");
    fs.mkdirSync(path.join(dir, "sub.md"), { recursive: true });
    fs.writeFileSync(path.join(dir, "a.md"), "");
    fs.writeFileSync(path.join(dir, ".hidden.md"), "");
    fs.writeFileSync(path.join(dir, "b.txt"), "");
    fs.writeFileSync(path.join(dir, "10_x.md"), "");
    fs.symlinkSync(path.join(dir, "missing"), path.join(dir, "dangling.md"));
    assert.deepEqual(listExisting(dir, "*.md").sort(), [
      ".hidden.md",
      "10_x.md",
      "a.md",
      "dangling.md",
    ]);
    assert.deepEqual(listExisting(dir, "[0-9][0-9]_*.md"), ["10_x.md"]);
    assert.deepEqual(listExisting(dir, "*.instructions.md"), []);
  });

  test("a rules directory that is itself a link lists nothing, so nothing is asked", async () => {
    const real = path.join(box.root, "real");
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, "00-soul.md"), "");
    fs.mkdirSync(path.join(box.home, ".claude"));
    fs.symlinkSync(real, path.join(box.home, ".claude", "rules"));
    const result = await runRules(rulesDescriptor("claude", ["rules-existing"]));
    assert.equal(result.status, 0);
    assert.equal(result.out, "");
  });

  test("Copilot creates its instructions directory here (mkdirInExisting); the others do not", async () => {
    assert.equal((await runRules(rulesDescriptor("copilot", ["rules-existing"]))).status, 0);
    assert.ok(fs.statSync(path.join(box.home, ".copilot", "instructions")).isDirectory());
    assert.equal((await runRules(rulesDescriptor("claude", ["rules-existing"]))).status, 0);
    assert.ok(!fs.existsSync(path.join(box.home, ".claude")));
  });

  test("without an answer on a closed input the question fails closed (exit 2) and nothing is removed", async () => {
    fs.mkdirSync(path.join(box.home, ".claude", "rules"), { recursive: true });
    fs.writeFileSync(path.join(box.home, ".claude", "rules", "00-soul.md"), "");
    const result = await runRules(rulesDescriptor("claude", ["rules-existing"]));
    assert.equal(result.status, 2);
    assert.ok(fs.existsSync(path.join(box.home, ".claude", "rules", "00-soul.md")));
  });

  test("refresh deletes only the files the glob matches", async () => {
    const dir = path.join(box.home, ".gemini");
    fs.mkdirSync(dir, { recursive: true });
    for (const name of ["00_SOUL.md", "notes.md", "settings.json"])
      fs.writeFileSync(path.join(dir, name), "");
    const result = await runRules(rulesDescriptor("gemini", ["rules-existing"]), [
      "rules-action=refresh",
    ]);
    assert.equal(result.status, 0);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["notes.md", "settings.json"]);
  });
});

describe("rules-shared", posix, () => {
  test("the org rules are placed after the store when AGENTS.org.md exists, and skipped otherwise", async () => {
    const without = await runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION);
    assert.ok(!without.out.includes("66_ORG_RULES"));
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "# org\n");
    const withOrg = await runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION);
    const lines = withOrg.out.split("\n").filter((l) => l.startsWith("  Copied"));
    assert.deepEqual(lines.slice(4, 7), [
      "  Copied dir: artifacts/core/system-context -> ~/.crewrig/system-context",
      "  Copied: AGENTS.org.md -> 66_ORG_RULES.md",
      "  Copied: SOUL.md -> 00_SOUL.md",
    ]);
    assert.equal(
      fs.readFileSync(path.join(box.home, ".gemini", "66_ORG_RULES.md"), "utf8"),
      "# org\n",
    );
  });

  test("Claude never places org rules; a store missing from the list is placed after the last entry", async () => {
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "# org\n");
    const d = rulesDescriptor("claude", ["rules-shared"]);
    const result = await runRules(
      {
        ...d,
        rules: {
          ...d.rules,
          shared: d.rules.shared.filter((r) => r.src !== d.rules.store.src),
        },
      },
      VALIDATION,
    );
    const lines = result.out.split("\n").filter((l) => l.startsWith("  Copied"));
    assert.equal(lines.length, 6);
    assert.match(lines[5] ?? "", /^ {2}Copied dir: artifacts\/core\/system-context/);
    assert.ok(!result.out.includes("66_ORG_RULES"));
  });
});

describe("rules-selection: the profile", posix, () => {
  const profile = (): string => path.join(box.home, ".claude", "rules", "30-profile.md");
  const src = (): string => path.join(box.repo, "config", "PROFILE.md");
  const select = (answers: string[]) =>
    runRules(rulesDescriptor("claude", ["rules-selection"]), [...PICKS, ...answers]);

  test("a profile equal to the repository one prints that it is up to date", async () => {
    fs.mkdirSync(path.dirname(profile()), { recursive: true });
    fs.copyFileSync(src(), profile());
    const result = await select([]);
    assert.ok(result.out.endsWith("Level: CONFIRMED\n\nProfile is up to date.\n"));
  });

  test("a differing profile asks profile-method: keep-local leaves it, overwrite moves it to .ori", async () => {
    fs.mkdirSync(path.dirname(profile()), { recursive: true });
    fs.writeFileSync(profile(), "local\n");
    const kept = await select(["profile-method=keep-local"]);
    assert.match(
      kept.out,
      /Local profile differs from repository version\.\n.*\nKeeping local profile\.\n$/s,
    );
    assert.equal(fs.readFileSync(profile(), "utf8"), "local\n");
    const over = await select(["profile-method=overwrite"]);
    assert.ok(
      over.out.endsWith("  Copied: PROFILE.md -> rules/30-profile.md (backup saved as .ori)\n"),
    );
    assert.equal(fs.readFileSync(`${profile()}.ori`, "utf8"), "local\n");
    assert.deepEqual(fs.readFileSync(profile()), fs.readFileSync(src()));
  });

  test("Copilot (direct) asks nothing about the profile and prints none of its lines", async () => {
    const result = await runRules(rulesDescriptor("copilot", ["rules-selection"]), PICKS);
    assert.ok(!result.out.includes("profile"));
    assert.ok(
      !fs.existsSync(path.join(box.home, ".copilot", "instructions", "30-profile.instructions.md")),
    );
  });
});

describe("rules-selection: markers and the fail-closed policy", posix, () => {
  test("the marker holds the entry name and a line feed; a skipped kind removes it", async () => {
    const result = await runRules(rulesDescriptor("claude", ["rules-selection"]), [
      "catalogue.team=ATLAS",
      "catalogue.expertise=",
      "catalogue.level=",
    ]);
    assert.equal(result.status, 0);
    assert.equal(
      fs.readFileSync(path.join(box.home, ".claude", ".selected_team"), "utf8"),
      "ATLAS\n",
    );
    assert.ok(!fs.existsSync(path.join(box.home, ".claude", ".selected_expertise")));
  });

  test("an unwritable marker prints one Error line and exits 1", async () => {
    fs.mkdirSync(path.join(box.home, ".claude", ".selected_team"), {
      recursive: true,
    });
    const result = await runRules(rulesDescriptor("claude", ["rules-selection"]), PICKS);
    assert.equal(result.status, 1);
    assert.match(result.err, /^Error: cannot write .*\.selected_team: .+\n$/);
  });

  test("after keep, the selection step prints and writes nothing", async () => {
    fs.mkdirSync(path.join(box.home, ".claude", "rules"), { recursive: true });
    fs.writeFileSync(path.join(box.home, ".claude", "rules", "00-soul.md"), "");
    const steps = ["rules-existing", "rules-selection"] as const;
    const result = await runRules(rulesDescriptor("claude", steps), ["rules-action=keep"]);
    assert.equal(result.status, 0);
    assert.ok(!result.out.includes("Select your"));
    assert.deepEqual(fs.readdirSync(path.join(box.home, ".claude")).sort(), ["rules"]);
  });
});

describe("rules-shared: a missing core rule (spec 0308 R4)", posix, () => {
  test("an absent 60-memory.md makes the step reject, naming the file", async () => {
    const rules = path.join(box.repo, "artifacts-copy", "core", "rules");
    fs.mkdirSync(rules, { recursive: true });
    fs.copyFileSync(
      path.join(box.repo, "artifacts", "core", "rules", "60-tools.md"),
      path.join(rules, "60-tools.md"),
    );
    fs.rmSync(path.join(box.repo, "artifacts"), { force: true });
    fs.renameSync(path.join(box.repo, "artifacts-copy"), path.join(box.repo, "artifacts"));
    const result = await runRules(
      {
        ...rulesDescriptor("claude", ["rules-shared"]),
        rules: claudeDescriptor.rules,
      },
      [...VALIDATION],
    ).catch((e: unknown) => ({ status: 1, out: "", err: String(e) }));
    assert.notEqual(result.status, 0);
    assert.match(result.err, /60-memory\.md/);
  });
});

describe("home-dirs (spec 0305)", posix, () => {
  const profile = (): string =>
    path.join(box.home, ".crewrig", "claude-profiles", "worker.settings.json");
  const run = (answers: readonly string[]) =>
    runRules(
      {
        ...rulesDescriptor("claude", ["rules-existing", "rules-shared", "home-dirs"]),
        rules: claudeDescriptor.rules,
      },
      answers,
    );

  test("the profiles are deployed when the existing rules are kept, and ~/.claude gains nothing", async () => {
    const rules = path.join(box.home, ".claude", "rules");
    fs.mkdirSync(rules, { recursive: true });
    fs.writeFileSync(path.join(rules, "00-soul.md"), "seeded\n");
    const run1 = await run(["rules-action=keep"]);
    assert.equal(run1.status, 0);
    assert.ok(fs.existsSync(profile()), "worker profile deployed under keep");
    assert.deepEqual(fs.readdirSync(rules), ["00-soul.md"]);
    assert.deepEqual(fs.readdirSync(path.join(box.home, ".claude")), ["rules"]);
  });

  test("a second run refreshes the directory in place", async () => {
    assert.equal((await run([...VALIDATION])).status, 0);
    assert.ok(fs.existsSync(profile()));
    assert.equal((await run(["rules-action=refresh", ...VALIDATION])).status, 0);
    assert.ok(fs.existsSync(profile()));
  });

  test("an absent optional source places nothing and prints nothing", async () => {
    fs.rmSync(path.join(box.repo, "artifacts"), { force: true });
    fs.mkdirSync(path.join(box.repo, "artifacts"));
    const result = await runRules(
      {
        ...rulesDescriptor("claude", ["home-dirs"]),
        rules: claudeDescriptor.rules,
      },
      [],
    );
    assert.equal(result.status, 0);
    assert.equal(result.out, "");
    assert.ok(!fs.existsSync(path.join(box.home, ".crewrig")));
  });
});

describe("two-root placement of the organization rules (spec 0315 R16, R20)", posix, () => {
  /** An organization directory and a staging directory beside the sandbox, with the two files the run requires. */
  function orgRoots(): OrgRoots {
    const dir = path.join(box.root, "org");
    const staging = path.join(box.root, "staging");
    fs.mkdirSync(path.join(dir, "config"), { recursive: true });
    fs.mkdirSync(staging, { recursive: true });
    fs.writeFileSync(path.join(dir, "config", "ORGANIZATION.md"), "# ORGANIZATION.md\n");
    fs.writeFileSync(path.join(dir, "config", "TOOLS.md"), "# TOOLS.md\n");
    // A two-root run reads the distribution-only skills from the version root (spec 0315 R6).
    fs.cpSync(
      path.join(REAL_ROOT, ".gemini", "skills", "init-team"),
      path.join(box.repo, ".gemini", "skills", "init-team"),
      { recursive: true },
    );
    fs.mkdirSync(path.join(box.repo, ".gemini", "commands"), { recursive: true });
    for (const command of ["init-soul.toml", "init-personal-profile.toml"]) {
      fs.copyFileSync(
        path.join(REAL_ROOT, ".gemini", "commands", command),
        path.join(box.repo, ".gemini", "commands", command),
      );
    }
    return { dir, staging };
  }
  const placed = (): string => path.join(box.home, ".gemini", "66_ORG_RULES.md");

  test("the organization rules are read from the organization directory, not from the version root", async () => {
    const org = orgRoots();
    fs.writeFileSync(path.join(org.dir, "AGENTS.org.md"), "# org rules\n");
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "# version root placeholder\n");

    const result = await runRules(
      rulesDescriptor("gemini", ["rules-shared"]),
      VALIDATION,
      "",
      [],
      org,
    );

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.readFileSync(placed(), "utf8"), "# org rules\n");
  });

  test("a two-root run without organization rules places none, even when the version root holds a placeholder", async () => {
    const org = orgRoots();
    fs.writeFileSync(path.join(box.repo, "AGENTS.org.md"), "");

    const result = await runRules(
      rulesDescriptor("gemini", ["rules-shared"]),
      VALIDATION,
      "",
      [],
      org,
    );

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(placed()), false);
  });

  test("a link out of the organization directory is judged when the rules are placed, and refused", async () => {
    const org = orgRoots();
    const outside = path.join(box.root, "outside.md");
    fs.writeFileSync(outside, "# outside\n");
    fs.symlinkSync(outside, path.join(org.dir, "AGENTS.org.md"));

    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError && error.file === "AGENTS.org.md",
    );
    assert.equal(fs.existsSync(placed()), false, "nothing is placed");
  });

  test("a dangling link whose parent leads out is refused at placement, though its file is absent when the run starts", async () => {
    const org = orgRoots();
    const outside = path.join(box.root, "notyet");
    fs.symlinkSync(outside, path.join(org.dir, "sub"), "dir");
    fs.symlinkSync("sub/f", path.join(org.dir, "AGENTS.org.md"));

    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError,
    );
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "f"), "# late\n");
    await assert.rejects(
      runRules(rulesDescriptor("gemini", ["rules-shared"]), VALIDATION, "", [], org),
      (error: unknown) => error instanceof OverlayLinkError,
    );
    assert.equal(fs.existsSync(placed()), false, "nothing is placed, whenever the file appears");
  });
});
