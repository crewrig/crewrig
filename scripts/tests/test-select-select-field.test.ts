// Spec 0325 R1, R4: the `select` key of a capability: validation through the reference reader, reading of
// the valid values, and the build ignoring the key.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { ReferenceReadError, readReference } from "../lib/ci-parity/reference-read.ts";
import { readSelectFields } from "../lib/ci-parity/select-field.ts";
import {
  VALID_REFERENCE,
  makeSandbox,
  newRoot,
  runBuildCi,
  writeReferenceDir,
} from "./lib/ci-reference-fixtures.ts";

/** A one-capability reference whose `select` is the given indented YAML (or none). */
const withSelect = (select: string): string =>
  'capabilities:\n  - id: demo\n    name: "Demo"\n    trigger:\n      - on: pull-request\n        branches: [main]\n' +
  `    portability: portable\n${select}    command:\n      - echo hi\n`;

/** The reference-validity messages of a reference text, or [] when it reads. */
function problems(select: string): string[] {
  const root = makeSandbox("select-field-");
  writeReferenceDir(root, withSelect(select));
  try {
    readReference(root);
    return [];
  } catch (e) {
    if (!(e instanceof ReferenceReadError)) throw e;
    return e.violations.map((v) => v.message);
  }
}
const selectOf = (select: string) => {
  const root = makeSandbox("select-field-");
  writeReferenceDir(root, withSelect(select));
  return readSelectFields(readReference(root).doc).get("demo");
};

test("a capability without select is valid and reads as undefined (unaudited)", () => {
  assert.deepEqual(problems(""), []);
  assert.equal(selectOf(""), undefined);
});

test("a select without a reads: key is rejected, and no default comes from paths", () => {
  const got = problems("    select: {mode: shadow}\n");

  assert.equal(got.length, 1);
  assert.match(got[0] ?? "", /capability 'demo': select must carry a reads: key/);
});

test("reads: [] is accepted and reads as an empty list", () => {
  assert.deepEqual(problems("    select: {mode: shadow, reads: []}\n"), []);
  assert.deepEqual(selectOf("    select: {mode: shadow, reads: []}\n"), { reads: [] });
});

test("mode: closure is refused with a message that cites spec 0325 R17 and R18", () => {
  const got = problems("    select: {mode: closure, reads: []}\n");

  assert.equal(got.length, 1);
  assert.match(
    got[0] ?? "",
    /select\.mode closure is refused: .*\(spec 0325 R17\); a grant is an amendment under R18/,
  );
});

test("a missing mode, another mode and an unknown key are rejected", () => {
  assert.match(problems("    select: {reads: []}\n").join("\n"), /must carry mode: shadow/);
  assert.match(
    problems("    select: {mode: authoritative, reads: []}\n").join("\n"),
    /select\.mode must be shadow, not 'authoritative'/,
  );
  assert.match(
    problems("    select: {mode: shadow, reads: [], extra: 1}\n").join("\n"),
    /unknown key 'extra'/,
  );
});

test("an unsupported glob in reads is rejected, naming the entry", () => {
  const got = problems('    select: {mode: shadow, reads: ["a/**", "b/{c,d}"]}\n');

  assert.equal(got.length, 1);
  assert.match(got[0] ?? "", /select\.reads entry 2:/);
});

test("reads that is not a list, or holds an empty entry, is rejected", () => {
  assert.match(
    problems("    select: {mode: shadow, reads: a/**}\n").join("\n"),
    /must be a list of globs/,
  );
  assert.match(
    problems('    select: {mode: shadow, reads: [""]}\n').join("\n"),
    /entry 1 must be a non-empty glob string/,
  );
});

test("select that is not a mapping is rejected", () => {
  assert.match(problems("    select: shadow\n").join("\n"), /select must be a mapping/);
});

test("flow style and block style parse to the same reads, in order", () => {
  const flow = selectOf('    select: {mode: shadow, reads: ["x/**", "y.json"]}\n');
  const block = selectOf(
    '    select:\n      mode: shadow\n      reads:\n        - "x/**"\n        - y.json\n',
  );

  assert.deepEqual(flow, { reads: ["x/**", "y.json"] });
  assert.deepEqual(block, flow);
});

test("build-ci output is byte-identical with and without a select key", () => {
  const plain = newRoot(VALID_REFERENCE);
  const keyed = VALID_REFERENCE.replace(
    "    portability: portable\n",
    '    portability: portable\n    select: {mode: shadow, reads: ["config/**"]}\n',
  );
  assert.ok(keyed.includes("select:"), "the fixture carries the key");
  const withKey = newRoot(keyed);

  const a = runBuildCi(plain);
  const b = runBuildCi(withKey);

  assert.equal(a.status, 0, a.stderr);
  assert.equal(b.status, 0, b.stderr);
  assert.equal(
    fs.readFileSync(path.join(withKey, ".gitlab-ci.yml"), "utf8"),
    fs.readFileSync(path.join(plain, ".gitlab-ci.yml"), "utf8"),
  );
});
