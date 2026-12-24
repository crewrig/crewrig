// setup-rules-refresh-safety.test.ts — a failed backup deletes nothing (spec 0256 R46 g), and a hostile digest record
// makes the refresh neither reach outside the rules directory nor delete a text without a copy (R46 b).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import { put, treeOf } from "./setup-home-link-fixtures.ts";
import {
  DESCRIPTORS,
  OWN,
  POSIX,
  backedUp,
  backupRoot,
  copyOf,
  installed,
  names,
  recordFileOf,
  rule,
  rulesDir,
  setup,
} from "./setup-rules-refresh-fixtures.ts";
import { box, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

const only = { steps: ["rules-existing"] } as const;
const unreadableSkip =
  process.platform === "win32"
    ? "file modes are POSIX"
    : process.getuid?.() === 0
      ? "root reads a mode 000 file"
      : false;

for (const cli of CLIS) {
  describe(`refresh safety: ${cli}`, () => {
    test("no backup directory can be created: exit 1 naming the file, every rule file intact", async () => {
      const { organization } = names(cli);
      await installed(cli);
      fs.writeFileSync(rule(cli, organization), "edited\n");
      put(path.join(box.home, ".crewrig", "backups"), "a file, not a directory\n");
      const before = treeOf(rulesDir(cli));

      const result = await setup(cli);

      assert.equal(result.status, 1);
      assert.deepEqual(treeOf(rulesDir(cli)), before);
      assert.ok(result.err.includes(organization), `the file is not named:\n${result.err}`);
    });

    test(
      "one copy of several fails: exit 1 naming it, every rule file still in place",
      { skip: unreadableSkip },
      async () => {
        const { organization, team, soul } = names(cli);
        await installed(cli);
        for (const name of [organization, team, soul])
          fs.writeFileSync(rule(cli, name), "edited\n");
        const before = treeOf(rulesDir(cli));
        fs.chmodSync(rule(cli, team), 0o000);

        const result = await setup(cli);

        fs.chmodSync(rule(cli, team), 0o644);
        assert.equal(result.status, 1);
        assert.ok(result.err.includes(`cannot back up ${rule(cli, team)}`), result.err);
        assert.deepEqual(treeOf(rulesDir(cli)), before);
      },
    );

    test("a record naming paths outside the rules directory: nothing there is touched", async () => {
      await installed(cli);
      const { rulesDir: rel } = DESCRIPTORS[cli].homes;
      const sha = "a".repeat(64);
      const entry = { type: "file", sha256: sha };
      const outside = path.join(box.root, "outside.md");
      const elsewhere = path.posix.join(path.posix.dirname(rel), "elsewhere", OWN[cli]);
      const nested = path.posix.join(rel, "sub", OWN[cli]);
      const sibling = path.posix.join(path.posix.dirname(rel), OWN[cli]);
      const victims = [
        outside,
        path.join(box.home, elsewhere),
        path.join(box.home, nested),
        path.join(box.home, sibling),
      ];
      for (const file of victims) put(file, "victim\n");
      put(
        recordFileOf(cli),
        JSON.stringify({
          version: 1,
          files: {
            "../outside.md": entry,
            [outside]: entry,
            [`${rel}/../${OWN[cli]}`]: entry,
            [`${rel}/sub/../../${OWN[cli]}`]: entry,
            [`${rel}\\..\\${OWN[cli]}`]: entry,
            [elsewhere]: entry,
            [nested]: entry,
            [sibling]: entry,
          },
        }),
      );

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      for (const file of victims) assert.equal(fs.readFileSync(file, "utf8"), "victim\n", file);
      for (const name of backedUp(cli)) assert.notEqual(name, "outside.md");
    });

    test("a record of the wrong shape or with wrong types deletes no text without a copy", async () => {
      const { organization } = names(cli);
      const own = OWN[cli];
      const key = `${DESCRIPTORS[cli].homes.rulesDir}/${organization}`;
      const records = [
        "null",
        "[]",
        '"text"',
        '{"version":2,"files":{}}',
        '{"version":1,"files":null}',
        '{"version":1,"files":[1]}',
        JSON.stringify({ version: 1, files: { [key]: null } }),
        JSON.stringify({ version: 1, files: { [key]: { type: "dir", sha256: "a".repeat(64) } } }),
        JSON.stringify({ version: 1, files: { [key]: { type: "file", sha256: 7 } } }),
        JSON.stringify({
          version: 1,
          files: { [key]: { type: "file", sha256: "a".repeat(64), policy: "yes" } },
        }),
      ];
      await installed(cli);
      put(rule(cli, own), "mine\n");
      for (const text of records) {
        fs.writeFileSync(rule(cli, organization), `edited before ${text}\n`);
        fs.writeFileSync(recordFileOf(cli), text);
        fs.rmSync(backupRoot(cli), { recursive: true, force: true });

        const result = await setup(cli, "refresh", only);

        assert.equal(result.status, 0, `${text}: ${result.err}`);
        assert.equal(fs.readFileSync(copyOf(cli, organization), "utf8"), `edited before ${text}\n`);
        assert.equal(fs.readFileSync(rule(cli, own), "utf8"), "mine\n");
      }
    });

    test("a recorded link cannot smuggle a deletion through it", POSIX, async () => {
      await installed(cli);
      const target = path.join(box.root, "target.md");
      fs.writeFileSync(target, "keep me\n");
      fs.rmSync(rule(cli, names(cli).organization));
      fs.symlinkSync(target, rule(cli, names(cli).organization));

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      assert.equal(fs.readFileSync(target, "utf8"), "keep me\n");
    });
  });
}
