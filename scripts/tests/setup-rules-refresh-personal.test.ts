// setup-rules-refresh-personal.test.ts — `config/SOUL.md` and `config/PROFILE.md` are not under version control, so their
// installed copy may be the last one: it is backed up unless it is identical to the present source (spec 0256 R46 c).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { CLIS } from "../lib/setup/context.ts";
import {
  backedUp,
  copyOf,
  installed,
  names,
  orgRootsFor,
  readRule,
  recordFileOf,
  rule,
  setup,
} from "./setup-rules-refresh-fixtures.ts";
import { box, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

const only = { steps: ["rules-existing"] } as const;

for (const cli of CLIS) {
  describe(`refresh of the personal files: ${cli}`, () => {
    test("never edited, but the source now differs: the old texts are in the backup", async () => {
      const { soul, profile } = names(cli);
      await installed(cli);
      const old = [readRule(cli, soul), readRule(cli, profile)];
      for (const name of ["SOUL.md", "PROFILE.md"])
        fs.writeFileSync(path.join(box.repo, "config", name), `# other ${name}\n`);

      const result = await setup(cli);

      assert.equal(result.status, 0, result.err);
      assert.equal(fs.readFileSync(copyOf(cli, soul), "utf8"), old[0]);
      assert.equal(fs.readFileSync(copyOf(cli, profile), "utf8"), old[1]);
      assert.deepEqual(backedUp(cli), [soul, profile].sort());
    });

    test("a two-root run whose organization directory lacks them backs both up", async () => {
      const { soul, profile } = names(cli);
      await installed(cli);
      const old = [readRule(cli, soul), readRule(cli, profile)];

      const result = await setup(cli, "refresh", { ...only, org: orgRootsFor(cli) });

      assert.equal(result.status, 0, result.err);
      assert.equal(fs.readFileSync(copyOf(cli, soul), "utf8"), old[0]);
      assert.equal(fs.readFileSync(copyOf(cli, profile), "utf8"), old[1]);
      assert.equal(fs.existsSync(rule(cli, soul)), false);
      assert.equal(fs.existsSync(rule(cli, profile)), false);
    });

    test("identical to its source: no backup, even with a corrupt digest record", async () => {
      const { soul, profile, organization } = names(cli);
      await installed(cli);
      fs.writeFileSync(recordFileOf(cli), "{ not json");

      const result = await setup(cli, "refresh", only);

      assert.equal(result.status, 0, result.err);
      const copied = backedUp(cli);
      assert.ok(copied.includes(organization), "without a record the other rules are backed up");
      assert.equal(copied.includes(soul), false);
      assert.equal(copied.includes(profile), false);
      assert.match(result.err, /WARNING: the rule digests .* are unreadable/);
    });
  });
}
