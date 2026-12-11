// crewrig-catalog-security.test.ts — `node crewrig catalog status|adopt` against hostile organization trees: a link
// that leaves the organization directory (spec 0315 delta-06 R32), a name that collides with an organization entry
// after case and Unicode normalisation, a file name that is never echoed raw (delta-08, delta-09) and a write that
// fails (spec 0315 delta-11 R49). The cases that need a symbolic link, a control character in a file name or a
// read-only directory are skipped on win32 with the reason.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { runEntryOf, treeDigest } from "./lib/org-rig.ts";
import {
  CATALOGS,
  CONTROL,
  LEFT,
  NO_CTRL_NAMES,
  NO_LINKS,
  SUMMARY,
  WIN,
  cat,
  freshFixture,
  lines,
  orgFile,
  orgNames,
  pinnedBytes,
  pinnedDir,
  pinnedNames,
  totalPinned,
  type Catalog,
  type Fixture,
} from "./lib/catalog-rig.ts";

const rigs = trackRigs();
const servers = trackServers();
const fresh = () => freshFixture(rigs, servers);

describe("R49: a catalog or an entry behind a link that leaves the organization directory is refused", () => {
  /** A directory outside the organization directory holding a copy of a catalog, a leak marker and a canary. */
  function outsideOf(f: Fixture, catalog: Catalog): string {
    const out = fs.realpathSync(
      fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-out-")),
    );
    process.once("exit", () => fs.rmSync(out, { recursive: true, force: true }));
    fs.cpSync(path.join(f.dir, "config", catalog), out, { recursive: true });
    fs.writeFileSync(path.join(out, "LEAK-MARKER.md"), "SECRET-OUTSIDE-CONTENT\n");
    fs.writeFileSync(path.join(out, "canary.txt"), "canary\n");
    return out;
  }

  for (const catalog of CATALOGS) {
    for (const sub of ["status", "adopt"]) {
      test(
        `config/${catalog} as a link to a directory outside: ${sub} exits 1, names the path, reads and writes nothing through it`,
        { skip: NO_LINKS },
        async () => {
          const f = await fresh();
          const outside = outsideOf(f, catalog);
          fs.rmSync(path.join(outside, "NOVA.md"), { force: true });
          fs.rmSync(path.join(f.dir, "config", catalog), { recursive: true });
          fs.symlinkSync(outside, path.join(f.dir, "config", catalog), "dir");
          const orgBefore = snapshot(f.dir);
          const outsideBefore = snapshot(outside);

          const run = await cat(f, [sub]);

          assert.equal(run.code, 1, run.out);
          assert.match(run.out, new RegExp(`config[\\\\/]${catalog}`));
          assert.doesNotMatch(
            run.out,
            /LEAK-MARKER|SECRET-OUTSIDE-CONTENT/,
            "nothing read through the link",
          );
          assert.deepEqual(snapshot(outside), outsideBefore, "nothing written outside");
          assert.deepEqual(snapshot(f.dir), orgBefore, "nothing written inside");
        },
      );
    }
  }

  test(
    "a refusal in one catalog stops adopt before any other catalog is written",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const outside = outsideOf(f, "level");
      fs.rmSync(path.join(f.dir, "config", "level"), { recursive: true });
      fs.symlinkSync(outside, path.join(f.dir, "config", "level"), "dir");
      fs.rmSync(orgFile(f, "teams/FORGE.md"));

      const run = await cat(f, ["adopt"]);

      assert.equal(run.code, 1, run.out);
      assert.equal(
        fs.existsSync(orgFile(f, "teams/FORGE.md")),
        false,
        "refused before anything is written",
      );
    },
  );

  for (const sub of ["status", "adopt"]) {
    test(
      `an entry that is a link to a file outside: ${sub} exits 1, names it, reads nothing through it`,
      { skip: NO_LINKS },
      async () => {
        const f = await fresh();
        const outside = fs.realpathSync(
          fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-file-")),
        );
        process.once("exit", () => fs.rmSync(outside, { recursive: true, force: true }));
        fs.writeFileSync(path.join(outside, "NOVA.md"), "SECRET-OUTSIDE-CONTENT\n");
        fs.rmSync(orgFile(f, "teams/NOVA.md"));
        fs.symlinkSync(path.join(outside, "NOVA.md"), orgFile(f, "teams/NOVA.md"), "file");
        fs.rmSync(orgFile(f, "teams/FORGE.md"));
        const orgBefore = snapshot(f.dir);
        const outsideBefore = snapshot(outside);

        const run = await cat(f, [sub]);

        assert.equal(run.code, 1, run.out);
        assert.match(run.out, /teams[\\/]NOVA\.md/);
        assert.doesNotMatch(run.out, /SECRET-OUTSIDE-CONTENT/);
        assert.deepEqual(snapshot(outside), outsideBefore, "nothing written through the link");
        assert.deepEqual(snapshot(f.dir), orgBefore, "nothing written inside");
      },
    );
  }

  test(
    "a link entry whose target is a file outside is refused for status with the path named",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const outside = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-file2-")),
      );
      process.once("exit", () => fs.rmSync(outside, { recursive: true, force: true }));
      fs.writeFileSync(path.join(outside, "x.md"), "SECRET-OUTSIDE-CONTENT\n");
      fs.symlinkSync(path.join(outside, "x.md"), orgFile(f, "level/LINKED.md"), "file");

      const run = await cat(f, ["status"]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /level[\\/]LINKED\.md/);
      assert.doesNotMatch(run.out, /SECRET-OUTSIDE-CONTENT/);
    },
  );

  test(
    "an entry that is a link resolving inside the organization directory is compared by its bytes and adopt leaves it as a link",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const notes = path.join(f.dir, "notes");
      fs.mkdirSync(notes);
      fs.writeFileSync(path.join(notes, "nova.md"), "# my own NOVA\n");
      fs.rmSync(orgFile(f, "teams/NOVA.md"));
      fs.symlinkSync(
        path.join("..", "..", "notes", "nova.md"),
        orgFile(f, "teams/NOVA.md"),
        "file",
      );
      const target = fs.readlinkSync(orgFile(f, "teams/NOVA.md"));

      const status = await cat(f, ["status"]);
      const adopt = await cat(f, ["adopt"]);

      assert.equal(status.code, 0, status.out);
      assert.deepEqual(lines(status), [
        "changed teams/NOVA.md",
        SUMMARY(0, 1, totalPinned(f) - 1, 0),
      ]);
      assert.equal(adopt.code, 0, adopt.out);
      assert.ok(lines(adopt).includes(LEFT("teams/NOVA.md")), adopt.out);
      assert.equal(
        fs.lstatSync(orgFile(f, "teams/NOVA.md")).isSymbolicLink(),
        true,
        "still a link",
      );
      assert.equal(fs.readlinkSync(orgFile(f, "teams/NOVA.md")), target);
      assert.equal(fs.readFileSync(path.join(notes, "nova.md"), "utf8"), "# my own NOVA\n");
    },
  );

  test(
    "an inside link whose bytes equal the pinned file is unchanged",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const notes = path.join(f.dir, "notes");
      fs.mkdirSync(notes);
      fs.writeFileSync(path.join(notes, "nova.md"), pinnedBytes(f, "teams/NOVA.md"));
      fs.rmSync(orgFile(f, "teams/NOVA.md"));
      fs.symlinkSync(
        path.join("..", "..", "notes", "nova.md"),
        orgFile(f, "teams/NOVA.md"),
        "file",
      );

      const run = await cat(f, ["status"]);

      assert.deepEqual(lines(run), [SUMMARY(0, 0, totalPinned(f), 0)]);
    },
  );
});

describe("R49, delta-08, delta-09: file names are never echoed raw", () => {
  test(
    "an organization entry named with an escape sequence is not printed raw, and is neither copied over nor deleted",
    { skip: NO_CTRL_NAMES },
    async () => {
      const f = await fresh();
      const evil = "\u001b[31mEVIL\u001b[0m.md";
      fs.writeFileSync(orgFile(f, `teams/${evil}`), "# evil\n");
      fs.rmSync(orgFile(f, "teams/FORGE.md"));

      const status = await cat(f, ["status"]);
      const adopt = await cat(f, ["adopt"]);

      for (const run of [status, adopt]) {
        assert.equal(run.code, 0, run.out);
        assert.equal(
          CONTROL.test(run.out),
          false,
          `no raw control character: ${JSON.stringify(run.out)}`,
        );
      }
      assert.equal(fs.readFileSync(orgFile(f, `teams/${evil}`), "utf8"), "# evil\n");
      assert.deepEqual(
        fs.readFileSync(orgFile(f, "teams/FORGE.md")),
        pinnedBytes(f, "teams/FORGE.md"),
      );
    },
  );

  // The picker (isCatalogueFileName) rejects a C0 name before the link check runs, so a C0 name never reaches the
  // refusal message. A C1 name (U+009B, the 8-bit CSI) is accepted by the picker, reaches the refusal, and is escaped.
  for (const sub of ["status", "adopt"]) {
    test(
      `${sub}: the refusal of an outside link named with a C1 character prints it as \\x9b, never raw`,
      { skip: NO_LINKS || NO_CTRL_NAMES },
      async () => {
        const f = await fresh();
        const outside = fs.realpathSync(
          fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-esc-")),
        );
        process.once("exit", () => fs.rmSync(outside, { recursive: true, force: true }));
        fs.writeFileSync(path.join(outside, "x.md"), "SECRET-OUTSIDE-CONTENT\n");
        fs.symlinkSync(path.join(outside, "x.md"), orgFile(f, "teams/x\u009b.md"), "file");
        const before = snapshot(f.dir);

        const run = await cat(f, [sub]);

        assert.equal(run.code, 1, run.out);
        assert.ok(run.out.includes("teams/x\\x9b.md"), `escaped name expected: ${run.out}`);
        assert.equal(run.out.includes("\u009b"), false, JSON.stringify(run.out));
        assert.equal(CONTROL.test(run.out), false, JSON.stringify(run.out));
        assert.doesNotMatch(run.out, /SECRET-OUTSIDE-CONTENT/);
        assert.deepEqual(snapshot(f.dir), before, "nothing written");
      },
    );
  }

  test("the usage error for a --overwrite value with an escape sequence does not echo the raw byte", async () => {
    const f = await fresh();

    const run = await cat(f, ["adopt", "--overwrite", "\u001b]0;pwned\u0007"]);

    assert.equal(run.code, 2, run.out);
    assert.equal(CONTROL.test(run.out), false, JSON.stringify(run.out));
  });
});

describe("R49: a new pinned entry whose name equals an organization entry up to case or Unicode normalisation is left", () => {
  const COLLIDES = " (name collides with an organization entry)";
  const STATUS_NOTE = " (name collides with an organization entry; adopt leaves it)";

  /**
   * Status, then adopt twice, with the organization side already arranged. The pinned entry `pinned` of `catalog` is
   * new by name, and an organization entry with another name (the same after NFC and lower-casing) exists. A second new
   * entry, teams/FORGE.md, proves that the other entries are still copied. The names differ byte for byte, so the case
   * is a collision on a case-insensitive file system (the copy would land on the organization entry) and a stray
   * second file on a case-sensitive one: either way an unfixed adopt writes.
   */
  async function expectLeft(
    f: Fixture,
    run: (args: readonly string[]) => ReturnType<typeof cat>,
    catalog: Catalog,
    pinned: string,
    counts: { news: number; same: number; orgOnly: number },
  ): Promise<void> {
    const rel = `${catalog}/${pinned}`;
    const before = snapshot(f.dir);
    const namesBefore = orgNames(f);

    const status = await run(["status"]);
    const afterStatus = snapshot(f.dir);
    const first = await run(["adopt"]);
    const afterFirst = snapshot(f.dir);
    const second = await run(["adopt"]);

    assert.equal(status.code, 0, status.out);
    assert.ok(lines(status).includes(`new ${rel}${STATUS_NOTE}`), status.out);
    assert.equal(lines(status).at(-1), SUMMARY(counts.news, 0, counts.same, counts.orgOnly));
    assert.deepEqual(afterStatus, before, "status writes nothing");
    assert.equal(first.code, 0, first.out);
    assert.ok(lines(first).includes(`Left ${rel}${COLLIDES}`), first.out);
    assert.doesNotMatch(first.out, new RegExp(`^Wrote ${rel.replace(/[.\\]/g, "\\$&")}`, "m"));
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "teams/FORGE.md")),
      pinnedBytes(f, "teams/FORGE.md"),
      "the other new entry is copied",
    );
    assert.ok(lines(first).includes("Wrote teams/FORGE.md"), first.out);
    // Everything but the copied entry is byte for byte what it was, links included, with no temporary file.
    assert.deepEqual(
      afterFirst.filter((l) => !l.includes("FORGE.md")),
      before.filter((l) => !l.includes("FORGE.md")),
    );
    assert.deepEqual(
      orgNames(f)[catalog],
      [...namesBefore[catalog]!, ...(catalog === "teams" ? ["FORGE.md"] : [])].sort(),
    );
    assert.equal(second.code, 0, second.out);
    assert.doesNotMatch(second.out, /^Wrote /m);
    assert.ok(lines(second).includes(`Left ${rel}${COLLIDES}`), second.out);
    assert.deepEqual(snapshot(f.dir), afterFirst, "a repeated adopt is a no-op");
  }

  test("pinned ATLAS.md against an organization-only atlas.md (case)", async () => {
    const f = await fresh();
    const total = totalPinned(f);
    fs.rmSync(orgFile(f, "teams/ATLAS.md"));
    fs.rmSync(orgFile(f, "teams/FORGE.md"));
    fs.writeFileSync(orgFile(f, "teams/atlas.md"), "# my own atlas\n");

    await expectLeft(f, (args) => cat(f, args), "teams", "ATLAS.md", {
      news: 2,
      same: total - 2,
      orgOnly: 1,
    });

    assert.equal(fs.readFileSync(orgFile(f, "teams/atlas.md"), "utf8"), "# my own atlas\n");
  });

  // The pinned catalogs hold no accented name, so one is added to the cached version root, and the entry point of that
  // root is run directly (the launcher would restore a cache that fails its digest).
  test("a pinned NFC cafe-acute.md against an organization-only NFD one (normalisation)", async () => {
    const f = await fresh();
    const total = totalPinned(f);
    const nfc = "café.md";
    const nfd = "café.md";
    assert.notEqual(nfc, nfd);
    fs.writeFileSync(path.join(pinnedDir(f, "teams"), nfc), "# pinned cafe\n");
    fs.rmSync(orgFile(f, "teams/FORGE.md"));
    fs.writeFileSync(orgFile(f, `teams/${nfd}`), "# my own cafe\n");

    await expectLeft(
      f,
      (args) => runEntryOf(f.world, f.world.versionRoot(), f.dir, ["catalog", ...args]),
      "teams",
      nfc,
      { news: 2, same: total - 1, orgOnly: 1 },
    );

    assert.equal(fs.readFileSync(orgFile(f, `teams/${nfd}`), "utf8"), "# my own cafe\n");
  });

  test(
    "pinned ATLAS.md against an organization entry that is a link named atlas.md (link kept, target kept)",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const total = totalPinned(f);
      const notes = path.join(f.dir, "notes");
      fs.mkdirSync(notes);
      fs.writeFileSync(path.join(notes, "atlas.md"), "# my own atlas\n");
      fs.rmSync(orgFile(f, "teams/ATLAS.md"));
      fs.rmSync(orgFile(f, "teams/FORGE.md"));
      const target = path.join("..", "..", "notes", "atlas.md");
      fs.symlinkSync(target, orgFile(f, "teams/atlas.md"), "file");

      await expectLeft(f, (args) => cat(f, args), "teams", "ATLAS.md", {
        news: 2,
        same: total - 2,
        orgOnly: 1,
      });

      assert.equal(fs.lstatSync(orgFile(f, "teams/atlas.md")).isSymbolicLink(), true);
      assert.equal(fs.readlinkSync(orgFile(f, "teams/atlas.md")), target);
      assert.equal(fs.readFileSync(path.join(notes, "atlas.md"), "utf8"), "# my own atlas\n");
    },
  );

  // Not covered separately: the defence of adopt that lstats the target of a new entry just before writing. Every
  // construction that makes the lstat find something also makes the name collide by the rule above (the entry is not
  // new by name, or collides), so only a race between the comparison and the write could reach it; a deterministic
  // test of that window does not exist. The code review covers it.
});

describe("R49: a catalog directory link is the only thing a swap could abuse", () => {
  // The window between the comparison and the write, in which a catalog directory or an entry is swapped for a link
  // to the outside, cannot be raced deterministically from a test. What is deterministic is covered above: a catalog
  // directory that is already a link leaving the organization directory is refused before any write ("a refusal in
  // one catalog stops adopt before any other catalog is written"). The swap window is covered by the code review.
  test(
    "the deterministic half: a catalog link to the outside stops adopt before the first write",
    {
      skip: NO_LINKS,
    },
    async () => {
      const f = await fresh();
      const outside = fs.realpathSync(
        fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-swap-")),
      );
      process.once("exit", () => fs.rmSync(outside, { recursive: true, force: true }));
      fs.cpSync(path.join(f.dir, "config", "expertise"), outside, { recursive: true });
      fs.rmSync(path.join(f.dir, "config", "expertise"), { recursive: true });
      fs.symlinkSync(outside, path.join(f.dir, "config", "expertise"), "dir");
      fs.rmSync(orgFile(f, "teams/FORGE.md"));
      const before = snapshot(f.dir);
      const outsideBefore = snapshot(outside);

      const run = await cat(f, ["adopt"]);

      assert.equal(run.code, 1, run.out);
      assert.deepEqual(snapshot(f.dir), before);
      assert.deepEqual(snapshot(outside), outsideBefore);
    },
  );
});

describe("R49: a write that fails stops adopt with exit 1", () => {
  const ROOT = !WIN && process.getuid?.() === 0;
  const skip = WIN
    ? "a read-only directory does not stop a write the same way on windows-latest"
    : ROOT
      ? "root ignores directory permissions"
      : false;

  // The failure is a real one: level/ is read-only, so creating the temporary file next to level/EXPERT.md fails with
  // EACCES. The comparison only reads, so level/EXPERT.md is a plain new entry and the collision rule is not involved.
  test(
    "a catalog directory that cannot be written: exit 1 naming the file, earlier files kept, no temporary file",
    { skip },
    async () => {
      const f = await fresh();
      fs.rmSync(orgFile(f, "teams/FORGE.md"));
      fs.rmSync(orgFile(f, "level/EXPERT.md"));
      const levelDir = path.join(f.dir, "config", "level");
      const levelBefore = orgNames(f).level;
      fs.chmodSync(levelDir, 0o555);

      let run;
      try {
        run = await cat(f, ["adopt"]);
        assert.equal(run.code, 1, run.out);
        assert.match(run.out, /could not write level\/EXPERT\.md \(EACCES\)/);
        assert.match(run.out, /written before it are kept/);
        assert.deepEqual(
          fs.readFileSync(orgFile(f, "teams/FORGE.md")),
          pinnedBytes(f, "teams/FORGE.md"),
          "the file written before the failure is kept",
        );
        assert.ok(lines(run).includes("Wrote teams/FORGE.md"), run.out);
        assert.equal(fs.existsSync(orgFile(f, "level/EXPERT.md")), false);
        assert.deepEqual(orgNames(f).level, levelBefore, "no partial or temporary file");
        assert.deepEqual(
          orgNames(f).teams,
          pinnedNames(f, "teams"),
          "no temporary file next to the file written earlier",
        );
        assert.equal(CONTROL.test(run.out), false);
      } finally {
        fs.chmodSync(levelDir, 0o755);
      }

      const retry = await cat(f, ["adopt"]);

      assert.equal(retry.code, 0, retry.out);
      assert.deepEqual(
        fs.readFileSync(orgFile(f, "level/EXPERT.md")),
        pinnedBytes(f, "level/EXPERT.md"),
        "once the directory is writable again adopt completes",
      );
      assert.deepEqual(orgNames(f).level, pinnedNames(f, "level"));
    },
  );
});
