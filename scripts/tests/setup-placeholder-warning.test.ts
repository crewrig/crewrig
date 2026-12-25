// setup-placeholder-warning.test.ts — the warning about shipped content that is not the adopter's own (spec 0256
// requirement 47, deviation 44(v)): the cases of each of the four CLIs, on the real descriptors with the rules steps
// and the summary step. The cases checked once are in setup-placeholder-cases.test.ts, the tables and the upstream
// guards in setup-placeholder-tables.test.ts.

import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";

import {
  CLIS,
  FILLED_ORG,
  FILLED_TOOLS,
  ORG_PLACEHOLDER,
  TOOLS_PLACEHOLDER,
  UNFILLED_ORG,
  destOf,
  install,
  orgFillPath,
  place,
  placeholderWarning,
  prepareSandbox,
  real,
  realTest,
  sampleWarning,
  teamDest,
  teamsDirPath,
  toolsFillPath,
  warningCount,
} from "./setup-placeholder-fixtures.ts";
import { readRule } from "./setup-rules-refresh-fixtures.ts";
import { useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();
beforeEach(prepareSandbox);

const ORG_SRC = "config/ORGANIZATION.md";
const TOOLS_SRC = "config/TOOLS.md";

for (const cli of CLIS) {
  describe(`${cli}: the warning of requirement 47`, () => {
    test("an unfilled organization file is installed and warned; the team is the adopter's own", async () => {
      place(ORG_SRC, UNFILLED_ORG);
      place(TOOLS_SRC, FILLED_TOOLS);
      const result = await install(cli, "MYTEAM");
      assert.equal(result.status, 0, result.err);
      assert.equal(readRule(cli, destOf(cli, ORG_SRC)), UNFILLED_ORG);
      const warning = placeholderWarning(destOf(cli, ORG_SRC), ORG_PLACEHOLDER, orgFillPath());
      assert.ok(result.err.includes(warning), result.err);
      assert.equal(warningCount(result.err), 1, result.err);
    });

    test("filled organization and tools files and the adopter's own team yield no warning", async () => {
      place(ORG_SRC, FILLED_ORG);
      place(TOOLS_SRC, FILLED_TOOLS);
      const result = await install(cli, "MYTEAM");
      assert.equal(result.status, 0, result.err);
      assert.equal(readRule(cli, destOf(cli, ORG_SRC)), FILLED_ORG);
      assert.equal(warningCount(result.err), 0, result.err);
    });

    test("an unfilled tools file is installed and warned, quoting its placeholder", async () => {
      place(ORG_SRC, FILLED_ORG);
      place(TOOLS_SRC, `# Tools\n\n${TOOLS_PLACEHOLDER}\n`);
      const result = await install(cli, "MYTEAM");
      assert.equal(result.status, 0, result.err);
      const warning = placeholderWarning(
        destOf(cli, TOOLS_SRC),
        TOOLS_PLACEHOLDER,
        toolsFillPath(),
      );
      assert.ok(result.err.includes(warning), result.err);
      assert.equal(warningCount(result.err), 1, result.err);
    });

    realTest(
      "the real organization template that init copies is warned, quoting its first placeholder",
      async () => {
        const template = real("config/ORGANIZATION.md.template");
        place(ORG_SRC, template);
        place(TOOLS_SRC, FILLED_TOOLS);
        const result = await install(cli, "MYTEAM");
        assert.equal(result.status, 0, result.err);
        assert.equal(readRule(cli, destOf(cli, ORG_SRC)), template);
        const line = "# [REQUIRED] Replace with your organization's actual name.";
        const warning = placeholderWarning(destOf(cli, ORG_SRC), line, orgFillPath());
        assert.ok(result.err.includes(warning), result.err);
        assert.equal(warningCount(result.err), 1, result.err);
      },
    );

    realTest("the real tools template that init copies is warned", async () => {
      const template = real("config/TOOLS.md.template");
      place(ORG_SRC, FILLED_ORG);
      place(TOOLS_SRC, template);
      const result = await install(cli, "MYTEAM");
      assert.equal(result.status, 0, result.err);
      assert.equal(readRule(cli, destOf(cli, TOOLS_SRC)), template);
      const warning = placeholderWarning(
        destOf(cli, TOOLS_SRC),
        TOOLS_PLACEHOLDER,
        toolsFillPath(),
      );
      assert.ok(result.err.includes(warning), result.err);
      assert.equal(warningCount(result.err), 1, result.err);
    });

    realTest(
      "the shipped sample NOVA is installed and warned by name, with the teams directory",
      async () => {
        place(ORG_SRC, FILLED_ORG);
        place(TOOLS_SRC, FILLED_TOOLS);
        const result = await install(cli, "NOVA");
        assert.equal(result.status, 0, result.err);
        assert.equal(readRule(cli, teamDest(cli)), real("config/teams/NOVA.md"));
        const warning = sampleWarning(cli, teamDest(cli), "NOVA", teamsDirPath());
        assert.ok(result.err.includes(warning), result.err);
        assert.equal(warningCount(result.err), 1, result.err);
      },
    );
  });
}
