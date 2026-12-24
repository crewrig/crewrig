// setup-rules-refresh.test.ts — the `refresh` answer on the four CLIs (spec 0256 R46 a, b, c, f): it deletes only what
// CrewRig installed, backs up what CrewRig did not write, and stays silent on what it wrote itself. The personal files
// are in setup-rules-refresh-personal.test.ts, failures and hostile records in setup-rules-refresh-safety.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import { put, treeOf } from "./setup-home-link-fixtures.ts";
import {
  OWN,
  POSIX,
  backedUp,
  backupDirs,
  copyOf,
  installed,
  names,
  readRule,
  rule,
  rulesDir,
  setup,
} from "./setup-rules-refresh-fixtures.ts";
import { box, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

const only = { steps: ["rules-existing"] } as const;

for (const cli of CLIS) {
  describe(`refresh: ${cli}`, () => {
    test("a file of the user's own stays unchanged, is named, and no backup is made", async () => {
      await installed(cli);
      put(rule(cli, OWN[cli]), "mine\n");

      const result = await setup(cli);

      assert.equal(result.status, 0, result.err);
      assert.equal(readRule(cli, OWN[cli]), "mine\n");
      assert.ok(result.out.includes(`Left in place (not installed by this step): ${OWN[cli]}\n`));
      assert.ok(fs.existsSync(rule(cli, names(cli).organization)), "CrewRig files installed again");
      assert.deepEqual(backupDirs(cli), []);
    });

    test("an edited file and an unrecorded one are backed up, both paths printed, then replaced", async () => {
      const { organization, team } = names(cli);
      await installed(cli);
      const original = readRule(cli, organization);
      fs.writeFileSync(rule(cli, organization), "edited by hand\n");
      // Same name as an installed one, but the record has never seen it.
      fs.rmSync(path.join(box.home, ".crewrig", "rule-digests"), { recursive: true });
      const teamText = readRule(cli, team);

      const result = await setup(cli);

      assert.equal(result.status, 0, result.err);
      for (const [name, text] of [
        [organization, "edited by hand\n"],
        [team, teamText],
      ] as const) {
        const copy = copyOf(cli, name);
        assert.equal(fs.readFileSync(copy, "utf8"), text);
        assert.ok(result.out.includes(`  Backed up: ${rule(cli, name)} -> ${copy}\n`), result.out);
      }
      assert.equal(readRule(cli, organization), original);
    });

    test(
      "an installed name that is now a link is backed up with its link text",
      POSIX,
      async () => {
        const { organization } = names(cli);
        await installed(cli);
        const notes = path.join(box.root, "notes.md");
        fs.writeFileSync(notes, "my notes\n");
        fs.rmSync(rule(cli, organization));
        fs.symlinkSync(notes, rule(cli, organization));

        const result = await setup(cli);

        assert.equal(result.status, 0, result.err);
        const copy = copyOf(cli, organization);
        assert.equal(fs.readlinkSync(copy), notes);
        assert.equal(fs.readFileSync(notes, "utf8"), "my notes\n", "the target is never touched");
        assert.equal(fs.lstatSync(rule(cli, organization)).isSymbolicLink(), false);
      },
    );

    test("a second refresh makes no backup, also after a non-personal source changed", async () => {
      await installed(cli);
      assert.equal((await setup(cli)).status, 0);
      fs.appendFileSync(path.join(box.repo, "config", "ORGANIZATION.md"), "new line\n");
      fs.appendFileSync(path.join(box.repo, "config", "teams", "ATLAS.md"), "new line\n");

      const result = await setup(cli);

      assert.equal(result.status, 0, result.err);
      assert.deepEqual(backupDirs(cli), []);
      assert.match(readRule(cli, names(cli).organization), /new line/);
    });

    test("--link: a second refresh of the recorded links makes no backup", POSIX, async () => {
      await installed(cli, ["--link"]);
      assert.ok(fs.lstatSync(rule(cli, names(cli).soul)).isSymbolicLink(), "the run linked");
      fs.appendFileSync(path.join(box.repo, "config", "SOUL.md"), "new line\n");

      const result = await setup(cli, "refresh", { argv: ["--link"] });

      assert.equal(result.status, 0, result.err);
      assert.deepEqual(backupDirs(cli), []);
    });

    test("a recorded name the descriptor no longer places is cleaned, backed up only if edited", async () => {
      const retired = OWN[cli].replace("99", "77");
      const kept = OWN[cli].replace("99", "78");
      await installed(cli);
      // Imported here so that the other cases of this file still load on a tree without the record (failing-before run).
      const { noteWritten } = await import("../lib/setup/rule-digests.ts");
      const io = { err: () => assert.fail("no warning expected") };
      for (const name of [retired, kept]) {
        put(rule(cli, name), `${name} as installed\n`);
        noteWritten({ home: box.home, cli, io }, rule(cli, name));
      }
      fs.writeFileSync(rule(cli, kept), "edited\n");

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      assert.equal(fs.existsSync(rule(cli, retired)), false);
      assert.equal(fs.existsSync(rule(cli, kept)), false);
      assert.deepEqual(backedUp(cli), [kept]);
      assert.doesNotMatch(result.out, /Left in place/);
    });

    test("a wrong-case spelling of an installed name is never lost", async () => {
      const name = names(cli).organization;
      const spelled = name.replace("ORGANIZATION", "organization").replace("20-org", "20-ORG");
      assert.notEqual(spelled, name);
      put(rule(cli, spelled), "typed by hand\n");
      const folds = fs.existsSync(rule(cli, name));

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      if (folds) {
        // The same file on this volume: copied before it goes.
        const [dir] = backupDirs(cli);
        assert.ok(dir, result.out);
        assert.deepEqual(
          fs.readdirSync(dir).map((n) => n.toLowerCase()),
          [name.toLowerCase()],
        );
        assert.equal(fs.readFileSync(path.join(dir, name), "utf8"), "typed by hand\n");
      } else {
        assert.equal(readRule(cli, spelled), "typed by hand\n");
        assert.ok(result.out.includes(spelled), result.out);
      }
    });

    test("a directory at an installed name is neither backed up, removed nor an error", async () => {
      const { profile, organization } = names(cli);
      await installed(cli);
      // Recorded as a file by the first run, a directory now.
      fs.rmSync(rule(cli, profile));
      put(rule(cli, `${profile}/inner.txt`), "inside\n");
      const before = treeOf(rule(cli, profile));

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      assert.deepEqual(treeOf(rule(cli, profile)), before);
      assert.equal(fs.existsSync(rule(cli, organization)), false, "the other rules are refreshed");
      assert.deepEqual(backupDirs(cli), []);
      assert.equal(fs.readdirSync(rulesDir(cli)).includes(profile), true);
    });
  });
}
