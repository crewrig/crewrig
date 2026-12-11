// crewrig-catalog.test.ts — `node crewrig catalog status|adopt` and the summary line of `setup` (spec 0318 R2, R7, R9;
// spec 0315 delta-11 R49, R50; the refusal of a link of delta-06 R32; the escaping of delta-08 and delta-09).
//
// The template launcher runs unmodified against an archive built from manifest.txt alone, an organization directory
// that is a copy of the template (its catalogs equal the pinned ones, so each test edits the organization side to
// create a difference), a temporary HOME and a PATH of node, git and stubs. Real files, real links, real child
// processes. Linux and windows-latest: the cases that need a symbolic link, or a file name with a control character,
// are skipped on win32 with the reason (creating a link needs a privilege there; Windows refuses control characters
// in a file name).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import {
  REPO,
  snapshot,
  trackRigs,
  trackServers,
  type RunResult,
} from "./lib/launcher-rig.ts";
import {
  IGNORE_TEXT,
  newWorld,
  runEntryOf,
  treeDigest,
  type World,
} from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const CATALOGS = ["teams", "expertise", "level"] as const;
type Catalog = (typeof CATALOGS)[number];

const WIN = process.platform === "win32";
const NO_LINKS = WIN
  ? "creating a symbolic link needs a privilege that windows-latest runners lack"
  : false;
const NO_CTRL_NAMES = WIN
  ? "Windows refuses control characters in a file name"
  : false;
const SUMMARY = (n: number, c: number, s: number, o: number): string =>
  `Catalogs: ${n} new, ${c} changed, ${s} same, ${o} organization-only.`;
const LEFT = (rel: string): string =>
  `Left ${rel} (changed upstream; --overwrite names it)`;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f]/;

interface Fixture {
  world: World;
  dir: string;
}

/** A world and an organization directory whose catalogs equal the pinned ones; the version root is cached. */
async function fresh(): Promise<Fixture> {
  const world = await newWorld(rigs, servers);
  const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
  const prime = await world.run(dir, "catalog", ["status"]);
  assert.ok(prime.code !== null, "the launcher ran");
  return { world, dir };
}

/** `node crewrig catalog <args>`; the exit code is never one of 10..14 (R3). */
async function cat(
  f: Fixture,
  args: readonly string[],
  dir = f.dir,
): Promise<RunResult> {
  const run = await f.world.run(dir, "catalog", args);
  assert.ok(
    run.code === 0 || run.code === 1 || run.code === 2,
    `exit code ${run.code}: ${run.out}`,
  );
  return run;
}

const pinnedDir = (f: Fixture, catalog: Catalog): string =>
  path.join(f.world.versionRoot(), "config", catalog);
const orgFile = (f: Fixture, rel: string): string =>
  path.join(f.dir, "config", ...rel.split("/"));
const pinnedBytes = (f: Fixture, rel: string): Buffer => {
  const [catalog, file] = rel.split("/") as [Catalog, string];
  return fs.readFileSync(path.join(pinnedDir(f, catalog), file));
};
/** Pinned entry names of a catalog, ascending byte order. */
function pinnedNames(f: Fixture, catalog: Catalog): string[] {
  return fs
    .readdirSync(pinnedDir(f, catalog))
    .filter((n) => n.endsWith(".md") && !n.startsWith("."))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
const totalPinned = (f: Fixture): number =>
  CATALOGS.reduce((sum, c) => sum + pinnedNames(f, c).length, 0);
const lines = (run: RunResult): string[] =>
  run.stdout.split(/\r?\n/).filter((l) => l !== "");
const crlf = (buf: Buffer): Buffer =>
  Buffer.from(buf.toString("utf8").replace(/\n/g, "\r\n"));

/** The organization's catalog files (names), to prove no temporary file is left next to them. */
function orgNames(f: Fixture): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const c of CATALOGS) {
    const d = path.join(f.dir, "config", c);
    out[c] = fs.existsSync(d) ? fs.readdirSync(d).sort() : [];
  }
  return out;
}

/** A difference of every kind: 2 new in teams, 1 changed in expertise, 1 new in level, 2 organization-only. */
function diverge(f: Fixture): void {
  fs.rmSync(orgFile(f, "teams/ATLAS.md"));
  fs.rmSync(orgFile(f, "teams/FORGE.md"));
  fs.appendFileSync(orgFile(f, "expertise/BACKEND-JAVA.md"), "\nLocal edit.\n");
  fs.rmSync(orgFile(f, "level/EXPERT.md"));
  fs.writeFileSync(orgFile(f, "teams/OPS.md"), "# OPS\n");
  fs.writeFileSync(orgFile(f, "level/ZEN.md"), "# ZEN\n");
}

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

    assert.deepEqual(lines(status), [
      "new teams/FORGE.md",
      SUMMARY(1, 0, totalPinned(f) - 1, 1),
    ]);
    assert.equal(first.code, 0, first.out);
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "teams/FORGE.md")),
      pinnedBytes(f, "teams/FORGE.md"),
    );
    assert.equal(
      fs.readFileSync(orgFile(f, "teams/OPS.md"), "utf8"),
      "# OPS\n",
    );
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
    assert.deepEqual(
      fs.readFileSync(target),
      bytes,
      "adopt leaves the CRLF copy alone",
    );
  });

  test("a CRLF copy that also carries a real edit is still changed", async () => {
    const f = await fresh();
    fs.writeFileSync(
      orgFile(f, "level/EXPERT.md"),
      Buffer.concat([
        crlf(pinnedBytes(f, "level/EXPERT.md")),
        Buffer.from("Extra.\r\n"),
      ]),
    );

    const run = await cat(f, ["status"]);

    assert.deepEqual(lines(run), [
      "changed level/EXPERT.md",
      SUMMARY(0, 1, totalPinned(f) - 1, 0),
    ]);
  });

  test("an organization with no catalog directory at all sees every entry as new, without error", async () => {
    const f = await fresh();
    for (const c of CATALOGS)
      fs.rmSync(path.join(f.dir, "config", c), { recursive: true });

    const run = await cat(f, ["status"]);

    assert.equal(run.code, 0, run.out);
    const expected = CATALOGS.flatMap((c) =>
      pinnedNames(f, c).map((n) => `new ${c}/${n}`),
    );
    assert.deepEqual(lines(run), [
      ...expected,
      SUMMARY(totalPinned(f), 0, 0, 0),
    ]);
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
    const expertiseEdit = fs.readFileSync(
      orgFile(f, "expertise/BACKEND-JAVA.md"),
    );
    const ops = fs.readFileSync(orgFile(f, "teams/OPS.md"));

    const run = await cat(f, ["adopt"]);

    assert.equal(run.code, 0, run.out);
    for (const rel of ["teams/ATLAS.md", "teams/FORGE.md"])
      assert.deepEqual(
        fs.readFileSync(orgFile(f, rel)),
        pinnedBytes(f, rel),
        rel,
      );
    for (const n of pinnedNames(f, "level"))
      assert.deepEqual(
        fs.readFileSync(orgFile(f, `level/${n}`)),
        pinnedBytes(f, `level/${n}`),
      );
    assert.deepEqual(
      fs.readFileSync(orgFile(f, "expertise/BACKEND-JAVA.md")),
      expertiseEdit,
    );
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
    assert.equal(
      fs.readFileSync(orgFile(f, "level/EXPERT.md"), "utf8"),
      "# my own EXPERT\n",
    );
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
      const parentBefore = snapshot(path.dirname(f.dir)).filter(
        (l) => !l.startsWith("home/"),
      );
      const before = treeDigest(f.dir);

      const run = await cat(f, [
        "adopt",
        "--overwrite",
        "level/EXPERT.md",
        "--overwrite",
        value,
      ]);

      assert.equal(run.code, 2, run.out);
      assert.equal(
        treeDigest(f.dir),
        before,
        "nothing written, not even the valid names",
      );
      assert.deepEqual(
        snapshot(path.dirname(f.dir)).filter((l) => !l.startsWith("home/")),
        parentBefore,
        "nothing created outside the organization directory",
      );
      assert.equal(fs.existsSync(path.join(f.dir, "x")), false);
      assert.equal(fs.existsSync(path.join(f.dir, "config", "x")), false);
      assert.equal(
        CONTROL.test(run.out),
        false,
        "no raw control character echoed",
      );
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

    const run = await cat(f, [
      "adopt",
      "--overwrite",
      orgFile(f, "teams/ATLAS.md"),
    ]);

    assert.equal(run.code, 2, run.out);
    assert.equal(
      fs.readFileSync(orgFile(f, "teams/ATLAS.md"), "utf8"),
      "edited\n",
    );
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

    const run = await f.world.run(
      f.dir,
      "catalog",
      ["status", "--org-dir", f.dir],
      {
        cwd: elsewhere,
      },
    );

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
      const run = await runEntryOf(f.world, f.world.versionRoot(), f.dir, [
        "catalog",
        sub,
      ]);

      assert.equal(run.code, 1, run.out);
      assert.match(run.out, /node crewrig setup --cli <name>/);
      assert.equal(treeDigest(f.dir), before);
    }
  });
});

describe("R49: a catalog or an entry behind a link that leaves the organization directory is refused", () => {
  /** A directory outside the organization directory holding a copy of a catalog, a leak marker and a canary. */
  function outsideOf(f: Fixture, catalog: Catalog): string {
    const out = fs.realpathSync(
      fs.mkdtempSync(
        path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-out-"),
      ),
    );
    process.once("exit", () =>
      fs.rmSync(out, { recursive: true, force: true }),
    );
    fs.cpSync(path.join(f.dir, "config", catalog), out, { recursive: true });
    fs.writeFileSync(
      path.join(out, "LEAK-MARKER.md"),
      "SECRET-OUTSIDE-CONTENT\n",
    );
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
          assert.deepEqual(
            snapshot(outside),
            outsideBefore,
            "nothing written outside",
          );
          assert.deepEqual(
            snapshot(f.dir),
            orgBefore,
            "nothing written inside",
          );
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
          fs.mkdtempSync(
            path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-file-"),
          ),
        );
        process.once("exit", () =>
          fs.rmSync(outside, { recursive: true, force: true }),
        );
        fs.writeFileSync(
          path.join(outside, "NOVA.md"),
          "SECRET-OUTSIDE-CONTENT\n",
        );
        fs.rmSync(orgFile(f, "teams/NOVA.md"));
        fs.symlinkSync(
          path.join(outside, "NOVA.md"),
          orgFile(f, "teams/NOVA.md"),
          "file",
        );
        fs.rmSync(orgFile(f, "teams/FORGE.md"));
        const orgBefore = snapshot(f.dir);
        const outsideBefore = snapshot(outside);

        const run = await cat(f, [sub]);

        assert.equal(run.code, 1, run.out);
        assert.match(run.out, /teams[\\/]NOVA\.md/);
        assert.doesNotMatch(run.out, /SECRET-OUTSIDE-CONTENT/);
        assert.deepEqual(
          snapshot(outside),
          outsideBefore,
          "nothing written through the link",
        );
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
        fs.mkdtempSync(
          path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-file2-"),
        ),
      );
      process.once("exit", () =>
        fs.rmSync(outside, { recursive: true, force: true }),
      );
      fs.writeFileSync(path.join(outside, "x.md"), "SECRET-OUTSIDE-CONTENT\n");
      fs.symlinkSync(
        path.join(outside, "x.md"),
        orgFile(f, "level/LINKED.md"),
        "file",
      );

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
      assert.equal(
        fs.readFileSync(path.join(notes, "nova.md"), "utf8"),
        "# my own NOVA\n",
      );
    },
  );

  test(
    "an inside link whose bytes equal the pinned file is unchanged",
    { skip: NO_LINKS },
    async () => {
      const f = await fresh();
      const notes = path.join(f.dir, "notes");
      fs.mkdirSync(notes);
      fs.writeFileSync(
        path.join(notes, "nova.md"),
        pinnedBytes(f, "teams/NOVA.md"),
      );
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
      assert.equal(
        fs.readFileSync(orgFile(f, `teams/${evil}`), "utf8"),
        "# evil\n",
      );
      assert.deepEqual(
        fs.readFileSync(orgFile(f, "teams/FORGE.md")),
        pinnedBytes(f, "teams/FORGE.md"),
      );
    },
  );

  test(
    "a refusal that names a path with a control character prints it escaped",
    { skip: NO_LINKS || NO_CTRL_NAMES },
    async () => {
      const f = await fresh();
      const outside = fs.realpathSync(
        fs.mkdtempSync(
          path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-esc-"),
        ),
      );
      process.once("exit", () =>
        fs.rmSync(outside, { recursive: true, force: true }),
      );
      fs.writeFileSync(path.join(outside, "x.md"), "SECRET-OUTSIDE-CONTENT\n");
      fs.symlinkSync(
        path.join(outside, "x.md"),
        orgFile(f, "teams/\u001b[31mx.md"),
        "file",
      );

      const status = await cat(f, ["status"]);

      assert.equal(CONTROL.test(status.out), false, JSON.stringify(status.out));
      assert.doesNotMatch(status.out, /SECRET-OUTSIDE-CONTENT/);
    },
  );

  test("the usage error for a --overwrite value with an escape sequence does not echo the raw byte", async () => {
    const f = await fresh();

    const run = await cat(f, ["adopt", "--overwrite", "\u001b]0;pwned\u0007"]);

    assert.equal(run.code, 2, run.out);
    assert.equal(CONTROL.test(run.out), false, JSON.stringify(run.out));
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
        fs.mkdtempSync(
          path.join(fs.realpathSync(os.tmpdir()), "crewrig-catalog-setup-"),
        ),
      );
      process.once("exit", () =>
        fs.rmSync(outside, { recursive: true, force: true }),
      );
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
      CATALOGS.flatMap((c) =>
        snapshot(path.join(f.dir, "config", c)).map((l) => `${c}/${l}`),
      );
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
