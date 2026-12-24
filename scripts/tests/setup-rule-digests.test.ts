// setup-rule-digests.test.ts — the digest record (spec 0256 R46 b): it names what a setup wrote, and anything wrong with
// it reads as "not recorded", which only ever leads to a backup.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";

import {
  forget,
  isUnchanged,
  noteWritten,
  recordedEntry,
  recordedNames,
  type DigestCtx,
} from "../lib/setup/rule-digests.ts";
import { put } from "./setup-home-link-fixtures.ts";

const POSIX = {
  skip: process.platform === "win32" ? "symbolic links and modes are POSIX" : false,
};
const SHA = "a".repeat(64);

let home: string;
let err: string[];
const ctx = (): DigestCtx => ({ home, cli: "claude", io: { err: (l) => void err.push(l) } });
const dir = (): string => path.join(home, ".claude", "rules");
const at = (name: string): string => path.join(dir(), name);
const record = (): string => path.join(home, ".crewrig", "rule-digests", "claude.json");
const writeRecord = (files: Record<string, unknown>): void =>
  put(record(), JSON.stringify({ version: 1, files }));

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "setup-digests-"));
  err = [];
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe("the digest of a written file", () => {
  test("holds until the file is edited, and is dropped by forget", () => {
    put(at("a.md"), "a\n");
    assert.equal(isUnchanged(ctx(), at("a.md")), false, "unrecorded");

    noteWritten(ctx(), at("a.md"));
    assert.equal(isUnchanged(ctx(), at("a.md")), true);
    fs.appendFileSync(at("a.md"), "more\n");
    assert.equal(isUnchanged(ctx(), at("a.md")), false);
    forget(ctx(), at("a.md"));

    assert.equal(recordedEntry(ctx(), at("a.md")), undefined);
  });

  test("keys the record by the path relative to HOME, and keeps the policy mark", () => {
    put(at("p.md"), "p\n");

    noteWritten(ctx(), at("p.md"), { policy: true });

    const doc = JSON.parse(fs.readFileSync(record(), "utf8")) as { files: object };
    assert.deepEqual(Object.keys(doc.files), [".claude/rules/p.md"]);
    assert.equal(recordedEntry(ctx(), at("p.md"))?.policy, true);
  });

  test("is owner-only and leaves no temporary file", POSIX, () => {
    put(at("a.md"), "a\n");

    noteWritten(ctx(), at("a.md"));

    assert.equal(fs.statSync(record()).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(path.dirname(record())), ["claude.json"]);
  });

  test(
    "of a link is that of its text: a retargeted link and a file in its place differ",
    POSIX,
    () => {
      fs.mkdirSync(dir(), { recursive: true });
      fs.symlinkSync("one.md", at("l.md"));
      noteWritten(ctx(), at("l.md"));
      assert.equal(isUnchanged(ctx(), at("l.md")), true);

      fs.rmSync(at("l.md"));
      fs.symlinkSync("two.md", at("l.md"));
      assert.equal(isUnchanged(ctx(), at("l.md")), false);
      fs.rmSync(at("l.md"));
      fs.writeFileSync(at("l.md"), "one.md");

      assert.equal(isUnchanged(ctx(), at("l.md")), false);
    },
  );

  test("a record that cannot be written warns and goes on", () => {
    put(at("a.md"), "a\n");
    put(path.join(home, ".crewrig"), "a file, not a directory\n");

    noteWritten(ctx(), at("a.md"));

    assert.match(err.join("\n"), /WARNING: could not record the digest of /);
    assert.equal(isUnchanged(ctx(), at("a.md")), false);
  });
});

describe("an unusable record", () => {
  test("reads as empty and is named: the file is then not unchanged", () => {
    put(at("a.md"), "a\n");
    for (const text of ["{ not json", "null", '{"version":2,"files":{}}']) {
      put(record(), text);
      err = [];

      assert.equal(isUnchanged(ctx(), at("a.md")), false, text);
      assert.deepEqual(recordedNames(ctx(), dir(), "*.md"), [], text);
      assert.match(err.join("\n"), /WARNING: the rule digests /, text);
    }
  });

  test("an absent record warns of nothing", () => {
    assert.deepEqual(recordedNames(ctx(), dir(), "*.md"), []);
    assert.deepEqual(err, []);
  });

  test("names only direct children of the rules directory that match the pattern", () => {
    const good = { type: "file", sha256: SHA };
    writeRecord({
      ".claude/rules/ok.md": good,
      ".claude/rules/../escape.md": good,
      ".claude/rules/./dot.md": good,
      "../outside.md": good,
      "/etc/hosts.md": good,
      "C:/x.md": good,
      ".claude/rules/sub/nested.md": good,
      ".claude/other/foreign.md": good,
      ".claude/rules/notes.txt": good,
      "top.md": good,
      ".claude/rules/bad-type.md": { type: "dir", sha256: SHA },
      ".claude/rules/bad-sha.md": { type: "file", sha256: "zz" },
    });

    assert.deepEqual(recordedNames(ctx(), dir(), "*.md"), ["ok.md"]);
    assert.match(err.join("\n"), /WARNING: the rule digests /);
  });
});
