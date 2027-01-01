// crewrig-extension-org-artifact.test.ts — the download, the digest, the cache and the strict reading of an artifact (spec 0334
// R6, R7). The flow downloads through a stand-in `gh`; the archive refusals are written byte by byte, and the accepted form is
// the one the release archive writer produces.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, it } from "node:test";

import { extractArchive, readArchive } from "../lib/crewrig-cli/extension/org/archive.ts";
import { writeArchive } from "../lib/packaging/tar-writer.ts";
import { entryHeader, pad } from "../lib/packaging/tar-header.ts";
import {
  artifact,
  cacheFile,
  copyDirOf,
  ghServing,
  json,
  makeOrgRig,
  publish,
  runOrg,
  writesOf,
} from "./lib/crewrig-extension-org-rig.ts";

const orgState = (home: string): string => path.join(home, ".crewrig", "org-extensions");

describe("the folders of the flow are private (R7)", () => {
  it(
    "creates the organization folder and its cache 0700",
    { skip: process.platform === "win32" },
    async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      const audit = artifact(rig, "audit");
      publish(rig, [audit], false);
      ghServing(rig, [audit]);
      assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
      for (const dir of [orgState(rig.home), path.join(orgState(rig.home), "cache")]) {
        assert.equal(fs.statSync(dir).mode & 0o777, 0o700, dir);
      }
    },
  );
});

describe("download, verify, cache (R6, R7)", () => {
  it("downloads through the forge tool, caches by digest, then installs offline with no tool", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    const audit = artifact(rig, "audit");
    publish(rig, [audit], false);
    const forge = ghServing(rig, [audit]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    assert.deepEqual(forge().unknown, []);
    assert.deepEqual(fs.readFileSync(cacheFile(rig, audit.sha256)), audit.bytes);
    assert.equal(fs.existsSync(path.join(orgState(rig.home), "staging")), false);
    const calls = forge().calls.length;
    fs.rmSync(path.join(rig.bin, process.platform === "win32" ? "gh.exe" : "gh"));
    assert.equal((await runOrg(rig, { names: ["audit"] })).status, 0);
    assert.equal(forge().calls.length, calls);
  });

  it("downloads again when the cached bytes no longer match the lock", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    const audit = artifact(rig, "audit");
    publish(rig, [audit]);
    fs.writeFileSync(cacheFile(rig, audit.sha256), "tampered");
    const forge = ghServing(rig, [audit]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    assert.ok(forge().calls.length > 0);
    assert.deepEqual(fs.readFileSync(cacheFile(rig, audit.sha256)), audit.bytes);
  });

  it("keeps nothing and installs nothing when the asset does not match the digest", async () => {
    const rig = makeOrgRig();
    const audit = artifact(rig, "audit");
    publish(rig, [audit], false);
    ghServing(rig, [{ ...audit, bytes: Buffer.from("other content") }]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /audit.*digest/);
    assert.equal(fs.existsSync(cacheFile(rig, audit.sha256)), false);
    assert.equal(fs.existsSync(path.join(orgState(rig.home), "staging")), false);
    assert.deepEqual(writesOf(rig), []);
  });

  it("names the missing tool and the extension, and never prints a token", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")], false);
    rig.env["GH_TOKEN"] = "ghp_secretvalue123";
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /audit.*\bgh\b/);
    assert.equal(res.text.includes("ghp_secretvalue123"), false);
  });

  it("names the tool, the extension and the operation for a missing release", async () => {
    const rig = makeOrgRig({ clis: ["claude"] });
    publish(rig, [artifact(rig, "audit")], false);
    ghServing(rig, []);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 1);
    assert.match(res.text, /audit.*\bgh\b|\bgh\b.*audit/);
  });

  const mismatches: [string, Record<string, unknown>][] = [
    ["another name", { name: "other" }],
    ["another version", { version: "9.9.9" }],
  ];
  for (const [label, manifest] of mismatches) {
    it(`refuses an artifact whose extension.json bears ${label}`, async () => {
      const rig = makeOrgRig({ clis: ["claude"] });
      publish(rig, [artifact(rig, "audit", { manifest })]);
      const res = await runOrg(rig, { names: ["audit"] });
      assert.equal(res.status, 1, res.text);
      assert.deepEqual(writesOf(rig), []);
      assert.equal(fs.existsSync(copyDirOf(rig, "claude", "audit")), false);
    });
  }

  it("runs no script of the artifact", async () => {
    const rig = makeOrgRig({ clis: ["claude", "gemini"] });
    const marker = path.join(rig.root, "ran");
    const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x");\n`;
    publish(rig, [
      artifact(rig, "audit", {
        files: {
          "dist/index.js": script,
          "package.json": json({
            name: "audit",
            version: "1.0.0",
            scripts: { postinstall: "node dist/index.js" },
          }),
        },
      }),
    ]);
    const res = await runOrg(rig, { names: ["audit"] });
    assert.equal(res.status, 0, res.text);
    assert.equal(fs.existsSync(marker), false);
  });
});

/** A gzip of the given header and content blocks, closed as a tar archive is. */
const tgz = (...parts: Buffer[]): Buffer =>
  zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));

const file = (name: string, text = "x"): Buffer =>
  Buffer.concat([entryHeader(name, "file", 0o644, text.length, 0), pad(Buffer.from(text))]);

/** A header whose type is replaced (a link or a special file), with its checksum recomputed. */
function typed(name: string, type: string): Buffer {
  const block = Buffer.from(entryHeader(name, "file", 0o644, 0, 0));
  block.write(type, 156, 1, "latin1");
  block.fill(0x20, 148, 156);
  let sum = 0;
  for (const byte of block) sum += byte;
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, 8, "latin1");
  return block;
}

describe("the archive reader (R7)", () => {
  const hostile: [string, Buffer][] = [
    ["a parent segment", tgz(file("../escape"))],
    ["an inner parent segment", tgz(file("a/../../escape"))],
    ["an absolute path", tgz(file("/etc/escape"))],
    ["a drive letter", tgz(file("C:/escape"))],
    ["a backslash", tgz(file("a\\b"))],
    ["a symbolic link", tgz(typed("link", "2"))],
    ["a hard link", tgz(typed("link", "1"))],
    ["two names that differ only by case", tgz(file("A.txt"), file("a.txt"))],
    ["a truncated entry", tgz(entryHeader("big", "file", 0o644, 99999, 0))],
    ["bytes that are no gzip", Buffer.from("plain text")],
  ];
  for (const [label, bytes] of hostile) {
    it(`refuses ${label} and writes nothing`, () => {
      const rig = makeOrgRig({ clis: [] });
      const dest = fs.mkdtempSync(path.join(rig.root, "extract-"));
      assert.notEqual(extractArchive(bytes, dest), undefined);
      assert.deepEqual(fs.readdirSync(dest), []);
      assert.equal(fs.existsSync(path.join(rig.root, "escape")), false);
    });
  }

  it("reads back the release writer's PAX paths: not ASCII, and too long for ustar", () => {
    const rig = makeOrgRig({ clis: [] });
    const tree = fs.mkdtempSync(path.join(rig.root, "tree-"));
    const long = `${"d".repeat(90)}/${"f".repeat(110)}.js`;
    for (const rel of ["données/été.js", long]) {
      fs.mkdirSync(path.join(tree, path.dirname(rel)), { recursive: true });
      fs.writeFileSync(path.join(tree, rel), rel);
    }
    const out = path.join(rig.root, "pax.tgz");
    writeArchive(tree, out);
    const parsed = readArchive(fs.readFileSync(out));
    assert.ok(parsed.ok, parsed.ok ? "" : parsed.message);
    const files = parsed.entries.filter((entry) => entry.kind === "file");
    // macOS may hand back a decomposed name: compare in one Unicode form.
    assert.deepEqual(
      files.map((entry) => entry.rel.normalize("NFC")).sort(),
      [long, "données/été.js"].sort(),
    );
  });
});
