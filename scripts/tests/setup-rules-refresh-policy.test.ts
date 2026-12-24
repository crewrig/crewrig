// setup-rules-refresh-policy.test.ts — the organization policies the tier step places in `~/.claude/rules` count as
// installed by CrewRig (spec 0256 R46 d). Claude Code is the one CLI whose policies lie in its setup's rules directory.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, test } from "node:test";

import type { OrgRoots } from "../lib/setup/context.ts";
import { recordFile } from "../lib/setup/install-record-file.ts";
import { installAuthoredTypes } from "../lib/setup/tier-authored.ts";
import { put } from "./setup-home-link-fixtures.ts";
import {
  backedUp,
  backupDirs,
  copyOf,
  digestOf,
  forgetDigests,
  leftInPlace,
  orgRootsFor,
  policyPlacement,
  readRule,
  recordPolicy,
  rule,
  setup,
  writeRawRecord,
} from "./setup-rules-refresh-fixtures.ts";
import { box, useRulesSandbox } from "./setup-steps-rules-fixtures.ts";

useRulesSandbox();

const only = { steps: ["rules-existing"] } as const;
const POLICY = "acme-policy.md";
let org: OrgRoots;
const source = (name = POLICY): string => path.join(org.dir, "artifacts", "org", "policies", name);

/** The tier step's authored types of a two-root run, as `runTierInstall` calls them. */
function installPolicies(): string[] {
  const out: string[] = [];
  installAuthoredTypes({
    ctx: {
      io: { out: (l) => void out.push(l), err: (l) => assert.fail(l), errRaw: () => undefined },
      env: {},
      platform: process.platform,
      link: false,
      repoDir: box.repo,
      home: box.home,
      org,
    },
    cli: "claude",
    tier: "org",
  });
  return out;
}

beforeEach(() => {
  org = orgRootsFor("claude");
  put(source(), "# policy\n");
});

describe("a refresh from a checkout after the policy was withdrawn", () => {
  test("an unedited policy is gone, with no backup", async () => {
    installPolicies();
    fs.rmSync(source());

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(rule("claude", POLICY)), false);
    assert.deepEqual(backupDirs("claude"), []);
  });

  test("an edited policy is backed up, then gone", async () => {
    installPolicies();
    fs.rmSync(source());
    fs.writeFileSync(rule("claude", POLICY), "my edit\n");

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(rule("claude", POLICY)), false);
    assert.equal(fs.readFileSync(copyOf("claude", POLICY), "utf8"), "my edit\n");
  });
});

describe("a refresh in a two-root run", () => {
  test("leaves the policy to the install record: not removed, not listed, no backup", async () => {
    installPolicies();
    fs.writeFileSync(rule("claude", POLICY), "my edit\n");
    put(rule("claude", "99-mine.md"), "mine\n");

    const result = await setup("claude", "refresh", { ...only, org });

    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", POLICY), "my edit\n");
    assert.match(result.out, /Left in place \(not installed by this step\): 99-mine\.md\n/);
    assert.deepEqual(backupDirs("claude"), []);
  });
});

describe("the tier step overwrites a rule file", () => {
  test("an edited policy is backed up first, and the copy is named", () => {
    installPolicies();
    fs.writeFileSync(rule("claude", POLICY), "my edit\n");

    const out = installPolicies();

    const copy = copyOf("claude", POLICY);
    assert.equal(fs.readFileSync(copy, "utf8"), "my edit\n");
    assert.ok(out.includes(`  Backed up: ${rule("claude", POLICY)} -> ${copy}`), out.join("\n"));
    assert.equal(readRule("claude", POLICY), "# policy\n");
  });

  test("a user's own file of the same name is backed up, after a kept rule set too", async () => {
    put(rule("claude", POLICY), "my own file\n");
    assert.equal((await setup("claude", "keep", only)).status, 0);

    installPolicies();

    assert.equal(fs.readFileSync(copyOf("claude", POLICY), "utf8"), "my own file\n");
    assert.equal(readRule("claude", POLICY), "# policy\n");
  });

  test("an unedited policy whose source changed is replaced with no backup", () => {
    installPolicies();
    fs.writeFileSync(source(), "# policy v2\n");

    installPolicies();

    assert.equal(readRule("claude", POLICY), "# policy v2\n");
    assert.deepEqual(backupDirs("claude"), []);
  });

  test("a failed backup exits 1 and overwrites nothing", () => {
    put(rule("claude", POLICY), "my own file\n");
    put(path.join(box.home, ".crewrig", "backups"), "a file, not a directory\n");

    assert.throws(installPolicies);

    assert.equal(readRule("claude", POLICY), "my own file\n");
  });

  test("a policy entry that is a directory still installs, twice, with no backup", () => {
    fs.rmSync(source());
    put(source("acme-dir/inner.md"), "# inner\n");

    installPolicies();
    installPolicies();

    assert.equal(readRule("claude", "acme-dir/inner.md"), "# inner\n");
    assert.deepEqual(backedUp("claude"), []);
  });
});

describe("a refresh from a checkout of a policy placed before the digest record (review i1-F2)", () => {
  test("the probe: placed by the tier step, digests gone, source withdrawn: removed, no backup, not named", async () => {
    installPolicies();
    recordPolicy();
    forgetDigests();
    fs.rmSync(source());

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(rule("claude", POLICY)), false);
    assert.deepEqual(backupDirs("claude"), []);
    assert.doesNotMatch(leftInPlace(result.out), /acme-policy/);
  });

  test("edited, with no digest entry: backed up first, then removed", async () => {
    installPolicies();
    recordPolicy();
    forgetDigests();
    fs.rmSync(source());
    fs.writeFileSync(rule("claude", POLICY), "my edit\n");

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(rule("claude", POLICY)), false);
    assert.equal(fs.readFileSync(copyOf("claude", POLICY), "utf8"), "my edit\n");
  });

  test("a damaged install record: the policy is not known, so it stays and is named; the record is not written", async () => {
    installPolicies();
    forgetDigests();
    fs.rmSync(source());
    writeRawRecord("{ not json\n");
    const before = fs.readFileSync(recordFile(box.home, "claude"), "utf8");

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", POLICY), "# policy\n");
    const warning = `  WARNING: the install record ${recordFile(box.home, "claude")} is unreadable or not of the expected shape; organization policies only this record names stay in place.`;
    assert.deepEqual(
      result.err.split("\n").filter((line) => line.includes("install record")),
      [warning],
    );
    assert.doesNotMatch(result.err, /nothing is removed/);
    assert.match(result.out, /Left in place \(not installed by this step\): .*acme-policy\.md/);
    assert.equal(fs.readFileSync(recordFile(box.home, "claude"), "utf8"), before);
    assert.deepEqual(backupDirs("claude"), []);
  });

  test("a hostile record: only the policy of the rules directory goes; an outside file and a non-policy stay", async () => {
    installPolicies();
    put(path.join(box.home, ".claude", "agents", "outside.md"), "# outside\n");
    put(rule("claude", "70-other.md"), "# other\n");
    forgetDigests();
    fs.rmSync(source());
    writeRawRecord(
      `${JSON.stringify({
        version: 1,
        cli: "claude",
        placements: [
          policyPlacement(),
          {
            kind: "path",
            path: ".claude/agents/outside.md",
            source: "artifacts/org/policies/outside.md",
            type: "file",
            sha256: digestOf("# outside\n"),
          },
          {
            kind: "path",
            path: ".claude/rules/70-other.md",
            source: "artifacts/org/rules/70-other.md",
            type: "file",
            sha256: digestOf("# other\n"),
          },
        ],
      })}\n`,
    );

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(fs.existsSync(rule("claude", POLICY)), false);
    assert.equal(
      fs.readFileSync(path.join(box.home, ".claude", "agents", "outside.md"), "utf8"),
      "# outside\n",
    );
    assert.equal(readRule("claude", "70-other.md"), "# other\n");
    assert.match(result.out, /Left in place \(not installed by this step\): 70-other\.md\n/);
    assert.deepEqual(backupDirs("claude"), []);
  });

  test("a record with a path that escapes the CLI root is damaged as a whole: nothing is removed", async () => {
    installPolicies();
    put(path.join(box.home, "outside.md"), "# outside\n");
    forgetDigests();
    fs.rmSync(source());
    writeRawRecord(
      `${JSON.stringify({
        version: 1,
        cli: "claude",
        placements: [
          policyPlacement(),
          { ...policyPlacement("outside.md"), path: ".claude/rules/../../outside.md" },
        ],
      })}\n`,
    );

    const result = await setup("claude", "refresh", only);

    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", POLICY), "# policy\n");
    assert.equal(fs.readFileSync(path.join(box.home, "outside.md"), "utf8"), "# outside\n");
    assert.match(result.err, /is unreadable or not of the expected shape/);
  });
});

describe("a refresh in a two-root run of a policy placed before the digest record", () => {
  test("neither removed nor listed: the install record removes it", async () => {
    installPolicies();
    recordPolicy();
    forgetDigests();
    fs.writeFileSync(rule("claude", POLICY), "my edit\n");
    put(rule("claude", "99-mine.md"), "mine\n");

    const result = await setup("claude", "refresh", { ...only, org });

    assert.equal(result.status, 0, result.err);
    assert.equal(readRule("claude", POLICY), "my edit\n");
    assert.match(result.out, /Left in place \(not installed by this step\): 99-mine\.md\n/);
    assert.doesNotMatch(leftInPlace(result.out), /acme-policy/);
    assert.deepEqual(backupDirs("claude"), []);
  });
});
