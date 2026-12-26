// Spec 0318 R3 and R5, spec 0310 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { REFERENCE_PATH } from "../lib/format-reference/generate.ts";
import { main } from "../lib/framework-release/build-main.ts";
import { type Exemption, INTERIM_EXEMPTIONS } from "../lib/framework-release/self-contained.ts";
import { Fixture } from "./lib/framework-release-fixture.ts";
import { REPO, check, FINDING_CLASSES } from "./lib/framework-release-self-contained-rig.ts";

// ------------------------------------------------------------------------------ build integration

describe("framework release build runs the self-contained check (spec 0310 R20)", () => {
  let fx: Fixture;
  let manifestFile = "";
  // The interim list is empty (#2581). The build reads that very array, so a synthetic entry, pushed
  // for one test and removed after it, keeps its stale and live handling proved.
  const list = INTERIM_EXEMPTIONS as Exemption[];
  const ENTRY_FILE = "artifacts/library/skills/ok/references/exempt.md";
  const ENTRY: Exemption = {
    file: ENTRY_FILE,
    token: "docs/exempt.md",
    ticket: "#1",
    note: "synthetic entry of this test",
    count: 1,
  };
  afterEach(() => void list.splice(0, list.length));
  beforeEach(() => {
    fx = new Fixture();
    manifestFile = path.join(fx.root, "manifest.txt");
  });
  afterEach(() => fx.dispose());

  /** The js-yaml package beside the fixture, as `npm ci` leaves it: the build stages it. */
  function vendorYaml(): void {
    const src = path.join(REPO, "node_modules", "js-yaml");
    const dst = path.join(fx.work, "node_modules", "js-yaml");
    fs.mkdirSync(path.join(dst, "dist"), { recursive: true });
    const pkg = fs.readFileSync(path.join(src, "package.json"), "utf8");
    fs.writeFileSync(path.join(dst, "package.json"), pkg);
    fs.copyFileSync(path.join(src, "LICENSE"), path.join(dst, "LICENSE"));
    fs.copyFileSync(path.join(src, "dist", "js-yaml.mjs"), path.join(dst, "dist", "js-yaml.mjs"));
    const version = (JSON.parse(pkg) as { version: string }).version;
    const lock = { packages: { "node_modules/js-yaml": { version } } };
    fs.writeFileSync(path.join(fx.work, "package-lock.json"), JSON.stringify(lock));
  }

  async function build(entries: string[]) {
    fs.writeFileSync(manifestFile, `${entries.join("\n")}\n`);
    const out: string[] = [];
    const err: string[] = [];
    const outDir = path.join(fx.root, "out");
    const code = await main(
      [
        "--kind",
        "prerelease",
        "--tag",
        "crewrig-v1.0.0-next.1",
        "--out",
        outDir,
        "--root",
        fx.work,
        "--repository",
        "o/r",
        "--workflow-path",
        ".github/workflows/w.yml",
        "--manifest",
        manifestFile,
      ],
      { out: (l) => out.push(l), err: (l) => err.push(l) },
      {},
    );
    return { code, out, err, outDir };
  }

  function assertNothingWritten(outDir: string): void {
    for (const name of ["notes.md", "sha256.txt", "crewrig-1.0.0-next.1.tgz"]) {
      assert.equal(fs.existsSync(path.join(outDir, name)), false, `${name} must not exist`);
    }
  }

  /** Lists the synthetic entry and commits its file with `text`; returns the archive path. */
  function seedEntry(text = "See `docs/exempt.md`.\n"): string[] {
    list.push(ENTRY);
    fx.commit({ [ENTRY_FILE]: text });
    return [ENTRY_FILE];
  }

  const CLEAN_SKILL = {
    "artifacts/library/skills/ok/SKILL.md": "# ok\nRun `scripts/run.ts` now.\n",
    "artifacts/library/skills/ok/scripts/run.ts": "export {};\n",
  };

  function seedClean(): string[] {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    return [...Object.keys(CLEAN_SKILL), ...seedEntry()];
  }

  it("builds a list with no finding and no stale exemption", async () => {
    const entries = seedClean();

    const res = await build(entries);

    assert.equal(res.code, 0, res.err.join("\n"));
    for (const name of ["notes.md", "sha256.txt", "crewrig-1.0.0-next.1.tgz"])
      assert.ok(fs.existsSync(path.join(res.outDir, name)), name);
  });

  it("fails with every finding listed and writes no archive, notes or digest", async () => {
    const entries = seedClean();
    const tree: Record<string, string> = {};
    for (const c of FINDING_CLASSES) tree[c.file] = c.content;
    tree["artifacts/library/skills/ok/scripts/imp.ts"] = 'import x from "../../shared/h.ts";\n';
    tree["artifacts/library/skills/ok/references/v.md"] =
      "Open `~/.crewrig/versions/<version>/scripts/nowhere.ts`.\n";
    tree["artifacts/library/skills/ok/references/p.md"] =
      "Run `scripts/setup-<cli>-interactive.ts`.\n";
    fx.commit(tree);

    const res = await build([...entries, ...Object.keys(tree)]);

    assert.notEqual(res.code, 0);
    assertNothingWritten(res.outDir);
    const err = res.err.join("\n");
    for (const c of FINDING_CLASSES)
      assert.ok(err.includes(`${c.file}:2: ${c.token} (`), `${c.name}: ${err}`);
    assert.match(err, /ok\/scripts\/imp\.ts:1: .*\.\.\/\.\.\/shared\/h\.ts/);
    assert.match(err, /ok\/references\/v\.md:1: .*nowhere\.ts/);
    assert.match(err, /ok\/references\/p\.md:1: .*scripts\/setup-/);
  });

  const STALE = `stale exemption: ${ENTRY.file} ${ENTRY.token} (owner ${ENTRY.ticket}): remove the entry`;

  it("fails on a stale exemption, with its message, and writes no archive", async () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    const seeded = seedEntry("# clean\n");

    const res = await build([...Object.keys(CLEAN_SKILL), ...seeded]);

    assert.notEqual(res.code, 0);
    assertNothingWritten(res.outDir);
    assert.ok(res.err.join("\n").includes(STALE), res.err.join("\n"));
  });

  it("takes only the interim entries of the files a --manifest lists: unlisted ones are not stale", async () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    seedEntry("# clean\n");

    const res = await build(Object.keys(CLEAN_SKILL));

    assert.equal(res.code, 0, res.err.join("\n"));
    assert.doesNotMatch(res.err.join("\n"), /stale exemption/);
  });

  it("fails an absent manifest entry at the R3 message with no line from the check", async () => {
    const entries = seedClean();
    const flagged = "artifacts/library/skills/ok/references/bad.md";
    fx.commit({ [flagged]: "See `docs/guide.md`.\n" });

    const absent = await build([
      ...entries,
      flagged,
      "artifacts/library/skills/ok/references/none.md",
    ]);

    assert.equal(absent.code, 1);
    const err = absent.err.join("\n");
    assert.match(
      err,
      /manifest entry 'artifacts\/library\/skills\/ok\/references\/none\.md' is absent from the build output/,
    );
    assert.ok(!err.includes(flagged), "the check printed nothing");
    assert.ok(!err.includes("stale exemption"));
    assert.ok(!absent.out.join("\n").includes(flagged));
    assert.equal(fs.existsSync(absent.outDir), false);

    const present = await build([...entries, flagged]);

    assert.notEqual(present.code, 0);
    const presentErr = present.err.join("\n");
    assert.ok(presentErr.includes(`${flagged}:1: docs/guide.md (`), presentErr);
    assert.doesNotMatch(presentErr, /is absent from the build output/);
    assertNothingWritten(present.outDir);
  });

  it("reads the generated format reference as an extra path: a CrewRig path in it refuses the archive (spec 0320 R5)", async () => {
    // The reference lies beneath dist/reference/, outside the shipped set: only the build's extra path reads it.
    const entries = seedClean();
    fx.commit({ [REFERENCE_PATH]: "# Reference\n\nThe rule is in `docs/x.md`.\n" });

    const res = await build([...entries, REFERENCE_PATH]);

    assert.notEqual(res.code, 0, res.out.join("\n"));
    assertNothingWritten(res.outDir);
    const err = res.err.join("\n");
    assert.ok(err.includes(`${REFERENCE_PATH}:3: docs/x.md (`), err);
  });
});
