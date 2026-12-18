// crewrig-catalog.test.ts — `node crewrig catalog status|adopt` and the summary line of `setup` (spec 0318 R2, R7, R9;
// spec 0315 delta-11 R49, R50). The links, the name collisions, the escaping of names and the write failure are in
// crewrig-catalog-security.test.ts.
//
// The template launcher runs unmodified against an archive built from manifest.txt alone, an organization directory
// that is a copy of the template (its catalogs equal the pinned ones, so each test edits the organization side to
// create a difference), a temporary HOME and a PATH of node, git and stubs. Real files, real links, real child
// processes.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { trackRigs, trackServers, snapshot } from "./lib/launcher-rig.ts";
import { runEntryOf, treeDigest } from "./lib/org-rig.ts";
import {
  CATALOGS,
  CONTROL,
  LEFT,
  NO_LINKS,
  SUMMARY,
  cat,
  crlf,
  diverge,
  freshFixture,
  lines,
  orgFile,
  orgNames,
  pinnedBytes,
  pinnedDir,
  pinnedNames,
  totalPinned,
} from "./lib/catalog-rig.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();
const fresh = () => freshFixture(rigs, servers);

describe("R49 status: the comparison with the pinned catalogs", () => {
  test("an equal tree prints only the summary line and exits 0", async () => {
    const f = await fresh();
    const before = treeDigest(f.dir);

    const run = await cat(f, ["status"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(lines(run), [SUMMARY(0, 0, totalPinned(f), 0)]);
    assert.equal(treeDigest(f.dir), before, "status writes nothing");
  });

  test("new, changed and organization-only entries: exact lines, catalogs in order, entries in byte order", async () => {
    const f = await fresh();
    diverge(f);
    const before = treeDigest(f.dir);

    const run = await cat(f, ["status"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(lines(run), [
      "new teams/ATLAS.md",
      "new teams/FORGE.md",
      "changed expertise/BACKEND-JAVA.md",
      "new level/EXPERT.md",
      SUMMARY(3, 1, totalPinned(f) - 4, 2),
    ]);
    assert.equal(treeDigest(f.dir), before, "status writes nothing");
  });

  test("the scenario of delta-11: one new upstream entry and one organization-only entry", async () => {
    const f = await fresh();
    fs.rmSync(orgFile(f, "teams/FORGE.md"));
    fs.writeFileSync(orgFile(f, "teams/OPS.md"), "# OPS\n");

    const status = await cat(f, ["status"]);
    const first = await cat(f, ["adopt"]);
    const second = await cat(f, ["adopt"]);

    assert.deepEqual(lines(status), ["new teams/FORGE.md", SUMMARY(1, 0, totalPinned(f) - 1, 1)]);
    assert.equal(first.code, 0, first.out);
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "teams/FORGE.md")),
      pinnedBytes(f, "teams/FORGE.md"),
    );
    assert.equal(fs.readFileSync(orgFile(f, "teams/OPS.md"), "utf8"), "# OPS\n");
    assert.deepEqual(lines(first), ["Wrote teams/FORGE.md"]);
    assert.equal(second.code, 0, second.out);
    assert.doesNotMatch(second.out, /^Wrote /m);
  });

  test("a CRLF copy of a pinned LF file is unchanged, for status and adopt", async () => {
    const f = await fresh();
    const target = orgFile(f, "level/EXPERT.md");
    fs.writeFileSync(target, crlf(pinnedBytes(f, "level/EXPERT.md")));
    const bytes = fs.readFileSync(target);

    const status = await cat(f, ["status"]);
    const adopt = await cat(f, ["adopt"]);

    assert.deepEqual(lines(status), [SUMMARY(0, 0, totalPinned(f), 0)]);
    assert.equal(adopt.code, 0, adopt.out);
    assert.doesNotMatch(adopt.out, /^(Wrote|Left) /m);
    assert.deepEqual(fs.readFileSync(target), bytes, "adopt leaves the CRLF copy alone");
  });

  test("a CRLF copy that also carries a real edit is still changed", async () => {
    const f = await fresh();
    fs.writeFileSync(
      orgFile(f, "level/EXPERT.md"),
      Buffer.concat([crlf(pinnedBytes(f, "level/EXPERT.md")), Buffer.from("Extra.\r\n")]),
    );

    const run = await cat(f, ["status"]);

    assert.deepEqual(lines(run), ["changed level/EXPERT.md", SUMMARY(0, 1, totalPinned(f) - 1, 0)]);
  });

  test("an organization with no catalog directory at all sees every entry as new, without error", async () => {
    const f = await fresh();
    for (const c of CATALOGS) fs.rmSync(path.join(f.dir, "config", c), { recursive: true });

    const run = await cat(f, ["status"]);

    assert.equal(run.code, 0, run.out);
    const expected = CATALOGS.flatMap((c) => pinnedNames(f, c).map((n) => `new ${c}/${n}`));
    assert.deepEqual(lines(run), [...expected, SUMMARY(totalPinned(f), 0, 0, 0)]);
  });

  test("a file that is not an entry (no .md, a leading dot) is ignored, on both sides", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "teams/notes.txt"), "x");
    fs.writeFileSync(orgFile(f, "teams/.hidden.md"), "x");

    const run = await cat(f, ["status"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(lines(run).slice(0, -1), []);
  });
});

describe("R49 adopt: new entries are copied, changed entries are left unless named", () => {
  test("copies only the new entries, creates a missing catalog directory, deletes nothing, writes no temporary file", async () => {
    const f = await fresh();
    diverge(f);
    fs.rmSync(path.join(f.dir, "config", "level"), { recursive: true });
    const expertiseEdit = fs.readFileSync(orgFile(f, "expertise/BACKEND-JAVA.md"));
    const ops = fs.readFileSync(orgFile(f, "teams/OPS.md"));

    const run = await cat(f, ["adopt"]);

    assert.equal(run.code, 0, run.out);
    for (const rel of ["teams/ATLAS.md", "teams/FORGE.md"])
      assert.deepEqual(fs.readFileSync(orgFile(f, rel)), pinnedBytes(f, rel), rel);
    for (const n of pinnedNames(f, "level"))
      assert.deepEqual(fs.readFileSync(orgFile(f, `level/${n}`)), pinnedBytes(f, `level/${n}`));
    assert.deepEqual(fs.readFileSync(orgFile(f, "expertise/BACKEND-JAVA.md")), expertiseEdit);
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "teams/OPS.md")),
      ops,
      "organization-only entry kept",
    );
    assert.match(run.out, /^Wrote teams\/ATLAS\.md$/m);
    assert.match(run.out, /^Wrote teams\/FORGE\.md$/m);
    assert.match(run.out, /^Wrote level\/EXPERT\.md$/m);
    assert.ok(lines(run).includes(LEFT("expertise/BACKEND-JAVA.md")), run.out);
    const names = orgNames(f);
    assert.deepEqual(
      names.teams,
      [...new Set([...pinnedNames(f, "teams"), "OPS.md"])].sort(),
      "no temporary or stray file next to the entries",
    );
    assert.deepEqual(names.level, pinnedNames(f, "level"));
  });

  test("a second adopt without --overwrite writes nothing", async () => {
    const f = await fresh();
    diverge(f);
    await cat(f, ["adopt"]);
    const before = treeDigest(f.dir);

    const second = await cat(f, ["adopt"]);

    assert.equal(second.code, 0, second.out);
    assert.doesNotMatch(second.out, /^Wrote /m);
    assert.equal(treeDigest(f.dir), before);
  });

  test("adopt stages and commits nothing: no .git is created in the organization directory", async () => {
    const f = await fresh();
    diverge(f);

    await cat(f, ["adopt"]);

    assert.equal(fs.existsSync(path.join(f.dir, ".git")), false);
  });

  test("--overwrite replaces a named changed entry only (scenario of delta-11)", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "level/EXPERT.md"), "# my own EXPERT\n");
    fs.appendFileSync(orgFile(f, "teams/NOVA.md"), "\nlocal\n");
    const nova = fs.readFileSync(orgFile(f, "teams/NOVA.md"));

    const left = await cat(f, ["adopt"]);
    const keptBytes = fs.readFileSync(orgFile(f, "level/EXPERT.md"), "utf8");
    const overwrite = await cat(f, ["adopt", "--overwrite", "level/EXPERT.md"]);

    assert.ok(lines(left).includes(LEFT("level/EXPERT.md")), left.out);
    assert.equal(keptBytes, "# my own EXPERT\n", "kept until named");
    assert.equal(overwrite.code, 0, overwrite.out);
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "level/EXPERT.md")),
      pinnedBytes(f, "level/EXPERT.md"),
    );
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "teams/NOVA.md")),
      nova,
      "the unnamed one is untouched",
    );
    assert.match(overwrite.out, /^Wrote level\/EXPERT\.md$/m);
    assert.ok(lines(overwrite).includes(LEFT("teams/NOVA.md")), overwrite.out);
  });

  test("a changed entry that is left keeps its bytes when adopt runs without --overwrite", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "level/EXPERT.md"), "# my own EXPERT\n");

    const run = await cat(f, ["adopt"]);

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.readFileSync(orgFile(f, "level/EXPERT.md"), "utf8"), "# my own EXPERT\n");
    assert.ok(lines(run).includes(LEFT("level/EXPERT.md")), run.out);
  });

  test("--overwrite is repeatable", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "level/EXPERT.md"), "a\n");
    fs.writeFileSync(orgFile(f, "level/INTERN.md"), "b\n");

    const run = await cat(f, [
      "adopt",
      "--overwrite",
      "level/EXPERT.md",
      "--overwrite",
      "level/INTERN.md",
    ]);

    assert.equal(run.code, 0, run.out);
    for (const rel of ["level/EXPERT.md", "level/INTERN.md"])
      assert.deepEqual(fs.readFileSync(orgFile(f, rel)), pinnedBytes(f, rel));
  });

  test("a repeated --overwrite of an entry that is now equal exits 2 and writes nothing", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "level/EXPERT.md"), "a\n");
    const first = await cat(f, ["adopt", "--overwrite", "level/EXPERT.md"]);
    const before = treeDigest(f.dir);

    const again = await cat(f, ["adopt", "--overwrite", "level/EXPERT.md"]);

    assert.equal(first.code, 0, first.out);
    assert.equal(again.code, 2, again.out);
    assert.equal(treeDigest(f.dir), before);
  });
});

describe("R49: a --overwrite value that names no changed entry exits 2 before anything is written", () => {
  const cases: [string, string][] = [
    ["an unchanged entry", "level/INTERN.md"],
    ["an unknown entry", "level/NOPE.md"],
    ["an organization-only entry", "teams/OPS.md"],
    ["no catalog", "INTERN.md"],
    ["an unknown catalog", "other/INTERN.md"],
    ["an empty value", ""],
    ["a catalog without a file", "teams/"],
    ["a parent segment first", "../x"],
    ["a parent segment inside", "teams/../../x"],
    ["a parent segment to another entry", "teams/../level/EXPERT.md"],
    ["extra segments", "teams/a/b.md"],
    ["a backslash path", "teams\\ATLAS.md"],
    ["a control character", "teams/ATLAS.md\u0001"],
    ["a line feed", "teams/ATLAS.md\n../x"],
    ["an escape character", "teams/\u001b[2Jx.md"],
    ["a file name without .md", "teams/ATLAS"],
    ["a leading dot", "teams/.ATLAS.md"],
    ["a dot segment", "./teams/ATLAS.md"],
  ];
  for (const [label, value] of cases) {
    test(`${label}: ${JSON.stringify(value)}`, async () => {
      const f = await fresh();
      fs.writeFileSync(orgFile(f, "level/EXPERT.md"), "# my own EXPERT\n");
      fs.writeFileSync(orgFile(f, "teams/OPS.md"), "# OPS\n");
      fs.rmSync(orgFile(f, "teams/FORGE.md"));
      const parentBefore = snapshot(path.dirname(f.dir)).filter((l) => !l.startsWith("home/"));
      const before = treeDigest(f.dir);

      const run = await cat(f, ["adopt", "--overwrite", "level/EXPERT.md", "--overwrite", value]);

      assert.equal(run.code, 2, run.out);
      assert.equal(treeDigest(f.dir), before, "nothing written, not even the valid names");
      assert.deepEqual(
        snapshot(path.dirname(f.dir)).filter((l) => !l.startsWith("home/")),
        parentBefore,
        "nothing created outside the organization directory",
      );
      assert.equal(fs.existsSync(path.join(f.dir, "x")), false);
      assert.equal(fs.existsSync(path.join(f.dir, "config", "x")), false);
      assert.equal(CONTROL.test(run.out), false, "no raw control character echoed");
    });
  }

  test("an absolute path exits 2 and creates nothing at that path", async () => {
    const f = await fresh();
    const outside = path.join(f.world.rig.newDir("abs"), "ATLAS.md");
    fs.writeFileSync(orgFile(f, "teams/ATLAS.md"), "edited\n");
    const before = treeDigest(f.dir);

    const run = await cat(f, ["adopt", "--overwrite", outside]);

    assert.equal(run.code, 2, run.out);
    assert.equal(fs.existsSync(outside), false);
    assert.equal(treeDigest(f.dir), before);
  });

  test("an absolute path to a catalog entry of the organization directory exits 2", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "teams/ATLAS.md"), "edited\n");

    const run = await cat(f, ["adopt", "--overwrite", orgFile(f, "teams/ATLAS.md")]);

    assert.equal(run.code, 2, run.out);
    assert.equal(fs.readFileSync(orgFile(f, "teams/ATLAS.md"), "utf8"), "edited\n");
  });
});

describe("R49: usage errors exit 2 and write nothing, naming the two subcommands", () => {
  test("each malformed command line", async () => {
    const f = await fresh();
    const other = f.world.rig.newDir("org-dir-twice");
    const cases: string[][] = [
      [],
      ["frobnicate"],
      ["status", "--frobnicate"],
      ["adopt", "--frobnicate"],
      ["status", "--overwrite", "teams/ATLAS.md"],
      ["status", "--org-dir", f.dir, "--org-dir", other],
      ["adopt", "--org-dir", f.dir, "--org-dir", f.dir],
      ["adopt", "--overwrite"],
      ["adopt", "--org-dir"],
      ["status", "extra"],
    ];
    const before = treeDigest(f.dir);

    for (const args of cases) {
      const run = await cat(f, args);

      assert.equal(run.code, 2, `${JSON.stringify(args)}: ${run.out}`);
      assert.match(run.out, /status/, JSON.stringify(args));
      assert.match(run.out, /adopt/, JSON.stringify(args));
    }

    assert.equal(treeDigest(f.dir), before);
    assert.deepEqual(fs.readdirSync(other), []);
  });

  test("--org-dir names the organization directory, wherever the command runs from", async () => {
    const f = await fresh();
    diverge(f);
    const elsewhere = f.world.rig.newDir("cwd");

    const run = await f.world.run(f.dir, "catalog", ["status", "--org-dir", f.dir], {
      cwd: elsewhere,
    });

    assert.equal(run.code, 0, run.out);
    assert.match(run.stdout, /^new teams\/ATLAS\.md$/m);
  });
});

describe("R49, R9: the organization directory check and the pinned version root", () => {
  for (const sub of ["status", "adopt"]) {
    test(`${sub}: a directory that is not an organization directory exits 1 naming crewrig.config.toml`, async () => {
      const f = await fresh();
      const other = f.world.rig.newDir("other");

      const run = await cat(f, [sub, "--org-dir", other]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /crewrig\.config\.toml/);
      assert.deepEqual(fs.readdirSync(other), []);
    });
  }

  test("a cached version root that lacks a catalog stops with the message that names setup, nothing written", async () => {
    const f = await fresh();
    fs.rmSync(pinnedDir(f, "level"), { recursive: true });
    fs.rmSync(orgFile(f, "teams/FORGE.md"));
    const before = treeDigest(f.dir);

    // The entry point of the damaged cached root, run directly: the launcher would restore a cache that fails its digest.
    for (const sub of ["status", "adopt"]) {
      const run = await runEntryOf(f.world, f.world.versionRoot(), f.dir, ["catalog", sub]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /node crewrig setup --cli <name>/);
      assert.equal(treeDigest(f.dir), before);
    }
  });
});

describe("R50: setup points to the catalogs, and writes none", () => {
  test("with an upstream difference, setup prints the one line, exits 0 and leaves the organization tree unchanged", async () => {
    const f = await fresh();
    fs.rmSync(orgFile(f, "teams/FORGE.md"));
    fs.appendFileSync(orgFile(f, "level/EXPERT.md"), "\nlocal\n");
    const before = treeDigest(f.dir);

    const run = await f.world.setup(f.dir, "claude");

    assert.equal(run.code, 0, run.out);
    const found = lines(run).filter((l) => l.startsWith("Catalogs:"));
    assert.deepEqual(found, [
      "Catalogs: 1 new and 1 changed upstream; run node crewrig catalog status.",
    ]);
    assert.equal(treeDigest(f.dir), before, "setup writes no catalog file");
    assert.equal(fs.existsSync(orgFile(f, "teams/FORGE.md")), false);
  });

  test("with equal catalogs, setup prints no Catalogs line", async () => {
    const f = await fresh();

    const run = await f.world.setup(f.dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /^Catalogs:/m);
  });

  test("an organization-only entry alone prints no Catalogs line", async () => {
    const f = await fresh();
    fs.writeFileSync(orgFile(f, "teams/OPS.md"), "# OPS\n");

    const run = await f.world.setup(f.dir, "claude");

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /^Catalogs:/m);
  });

  test(
    "a catalog that cannot be compared prints no Catalogs line and writes nothing outside",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const outside = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-setup-")),
      );
      process.once("exit", () => fs.rmSync(outside, { recursive: true, force: true }));
      fs.cpSync(path.join(f.dir, "config", "level"), outside, {
        recursive: true,
      });
      fs.rmSync(path.join(f.dir, "config", "level"), { recursive: true });
      fs.symlinkSync(outside, path.join(f.dir, "config", "level"), "dir");
      const outsideBefore = snapshot(outside);

      const run = await f.world.setup(f.dir, "claude");

      assert.doesNotMatch(run.out, /^Catalogs:/m);
      assert.deepEqual(snapshot(outside), outsideBefore);
    },
  );
});

describe("R49: no run writes a catalog file other than adopt", () => {
  test("build, setup and status leave the three catalogs byte for byte as they were", async () => {
    const f = await fresh();
    diverge(f);
    const catalogsDigest = (): string[] =>
      CATALOGS.flatMap((c) => snapshot(path.join(f.dir, "config", c)).map((l) => `${c}/${l}`));
    const before = catalogsDigest();

    const build = await f.world.run(f.dir, "build");
    const setup = await f.world.setup(f.dir, "claude");
    const status = await cat(f, ["status"]);

    assert.equal(build.code, 0, build.out);
    assert.equal(setup.code, 0, setup.out);
    assert.equal(status.code, 0, status.out);
    assert.deepEqual(catalogsDigest(), before);
  });
});
