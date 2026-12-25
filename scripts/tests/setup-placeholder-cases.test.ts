// setup-placeholder-cases.test.ts — the cases of the warning about shipped content (spec 0256 requirement 47,
// deviation 44(v)) that are checked once, on claude: a sentence that quotes the placeholder, CRLF, an edited sample,
// keep, --link, an organization run, and the reader on an absent file. The four CLIs are in
// setup-placeholder-warning.test.ts; the tables and the upstream guards in setup-placeholder-tables.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, test } from "node:test";

import type { PlaceholderCtx } from "../lib/setup/placeholder-warning.ts";
import { warnPlaceholders } from "../lib/setup/placeholder-warning.ts";
import {
  BULLET_ORG,
  FILLED_ORG,
  FILLED_TOOLS,
  OWN_LISTS_ORG,
  OWN_TEAM,
  ORG_PLACEHOLDER,
  SENTENCE_ORG,
  STEPS,
  SPAWN,
  UNFILLED_ORG,
  install,
  orgFillPath,
  picksFor,
  place,
  placeholderWarning,
  prepareSandbox,
  real,
  realTest,
  sampleWarning,
  teamsDirPath,
  toCrlf,
  warningCount,
  writeAt,
} from "./setup-placeholder-fixtures.ts";
import {
  DESCRIPTORS,
  POSIX,
  orgRootsFor,
  readRule,
  rule,
  setup,
} from "./setup-rules-refresh-fixtures.ts";
import { box, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();
beforeEach(prepareSandbox);

describe("claude: the cases checked once", () => {
  test("an organization file that quotes the placeholder inside a sentence of its own is not warned", async () => {
    place("config/ORGANIZATION.md", SENTENCE_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    const result = await install("claude", "MYTEAM");
    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", "20-organization.md"), SENTENCE_ORG);
    assert.equal(warningCount(result.err), 0, result.err);
  });

  test("a CRLF organization file is warned, its placeholder line read with LF", async () => {
    place("config/ORGANIZATION.md", toCrlf(UNFILLED_ORG));
    place("config/TOOLS.md", FILLED_TOOLS);
    const result = await install("claude", "MYTEAM");
    assert.equal(result.status, 0, result.err);
    const warning = placeholderWarning("20-organization.md", ORG_PLACEHOLDER, orgFillPath());
    assert.ok(result.err.includes(warning), result.err);
    assert.equal(warningCount(result.err), 1, result.err);
  });

  test("a filled organization file that keeps one template bullet is reported, quoting the bullet", async () => {
    place("config/ORGANIZATION.md", BULLET_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    const result = await install("claude", "MYTEAM");
    assert.equal(result.status, 0, result.err);
    const warning = placeholderWarning("20-organization.md", "- [Rule 1]", orgFillPath());
    assert.ok(result.err.includes(warning), result.err);
    assert.equal(warningCount(result.err), 1, result.err);
  });

  test("a filled organization file with its own bullets, checkboxes and Markdown links is not reported", async () => {
    place("config/ORGANIZATION.md", OWN_LISTS_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    const result = await install("claude", "MYTEAM");
    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", "20-organization.md"), OWN_LISTS_ORG);
    assert.equal(warningCount(result.err), 0, result.err);
  });

  realTest("a CRLF copy of the sample NOVA is warned as the sample", async () => {
    place("config/ORGANIZATION.md", FILLED_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    place("config/teams/NOVA.md", toCrlf(real("config/teams/NOVA.md")));
    const result = await install("claude", "NOVA");
    assert.equal(result.status, 0, result.err);
    const warning = sampleWarning("claude", "50-team.md", "NOVA", teamsDirPath());
    assert.ok(result.err.includes(warning), result.err);
    assert.equal(warningCount(result.err), 1, result.err);
  });

  realTest("a sample with one word changed is installed and not warned", async () => {
    const original = real("config/teams/NOVA.md");
    const edited = original.replace("customer-facing", "consumer-facing");
    assert.notEqual(edited, original, "the sample holds the word that the test changes");
    place("config/ORGANIZATION.md", FILLED_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    place("config/teams/NOVA.md", edited);
    const result = await install("claude", "NOVA");
    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", "50-team.md"), edited);
    assert.equal(warningCount(result.err), 0, result.err);
  });

  test("keep with a placeholder already installed: the installed file is unchanged and the warning is printed", async () => {
    place("config/ORGANIZATION.md", UNFILLED_ORG);
    place("config/TOOLS.md", FILLED_TOOLS);
    const first = await install("claude", "MYTEAM");
    assert.equal(first.status, 0, first.err);
    // The adopter fills the source afterwards: keep does not copy it, so the installed placeholder stays.
    place("config/ORGANIZATION.md", FILLED_ORG);
    const kept = await setup("claude", "keep", {
      steps: STEPS,
      picks: picksFor("MYTEAM"),
      spawn: SPAWN,
    });
    assert.equal(kept.status, 0, kept.err);
    assert.equal(readRule("claude", "20-organization.md"), UNFILLED_ORG);
    const warning = placeholderWarning("20-organization.md", ORG_PLACEHOLDER, orgFillPath());
    assert.ok(kept.err.includes(warning), kept.err);
  });

  test(
    "--link: the installed organization file is a link, and it is warned through the link",
    { skip: POSIX.skip },
    async () => {
      place("config/ORGANIZATION.md", UNFILLED_ORG);
      place("config/TOOLS.md", FILLED_TOOLS);
      const result = await install("claude", "MYTEAM", { argv: ["--link"] });
      assert.equal(result.status, 0, result.err);
      assert.ok(fs.lstatSync(rule("claude", "20-organization.md")).isSymbolicLink());
      const warning = placeholderWarning("20-organization.md", ORG_PLACEHOLDER, orgFillPath());
      assert.ok(result.err.includes(warning), result.err);
    },
  );

  test("an organization run names the organization directory", async () => {
    const org = orgRootsFor("claude");
    writeAt(path.join(org.dir, "config", "ORGANIZATION.md"), UNFILLED_ORG);
    writeAt(path.join(org.dir, "config", "TOOLS.md"), FILLED_TOOLS);
    writeAt(path.join(org.dir, "config", "teams", "MYTEAM.md"), OWN_TEAM);
    const result = await install("claude", "MYTEAM", { org });
    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", "20-organization.md"), UNFILLED_ORG);
    const fill = path.join(org.dir, "config", "ORGANIZATION.md");
    const warning = placeholderWarning("20-organization.md", ORG_PLACEHOLDER, fill);
    assert.ok(result.err.includes(warning), result.err);
    assert.equal(warningCount(result.err), 1, result.err);
  });

  test("an absent installed file, or a directory in its place, is not a warning and nothing throws", () => {
    const lines: string[] = [];
    const io = { out: () => {}, err: (line: string) => void lines.push(line), errRaw: () => {} };
    const ctx: PlaceholderCtx = { cli: "claude", home: box.home, repoDir: box.repo, io };
    warnPlaceholders(ctx, DESCRIPTORS.claude);
    fs.mkdirSync(path.join(box.home, ".claude", "rules", "20-organization.md"), {
      recursive: true,
    });
    warnPlaceholders(ctx, DESCRIPTORS.claude);
    assert.deepEqual(lines, []);
  });
});
