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

  /**
   * The real files of every interim exemption (and the skill markers above them), copied from this
   * checkout into the fixture, so each entry still matches its token there. `stale` blanks one entry's
   * file, which makes that entry stale. Returns the archive paths seeded.
   */
  function seedInterim(stale?: Exemption): string[] {
    const files: Record<string, string> = {};
    for (const e of INTERIM_EXEMPTIONS) {
      const real = path.join(REPO, e.file);
      if (!fs.existsSync(real)) continue; // an unbuilt dist/ copy is not in this checkout either
      files[e.file] = stale?.file === e.file ? "# clean\n" : fs.readFileSync(real, "utf8");
      let dir = path.posix.dirname(e.file);
      while (dir !== "." && dir !== "") {
        for (const marker of ["SKILL.md", "AGENT.md"]) {
          const rel = `${dir}/${marker}`;
          if (fs.existsSync(path.join(REPO, rel)) && files[rel] === undefined)
            files[rel] = fs.readFileSync(path.join(REPO, rel), "utf8");
        }
        // a skill's own scripts/ siblings ship with it, so the reference to them stays resolvable
        const scriptsDir = path.join(REPO, dir, "scripts");
        if (fs.existsSync(scriptsDir) && fs.statSync(scriptsDir).isDirectory()) {
          for (const name of fs.readdirSync(scriptsDir)) {
            const rel = `${dir}/scripts/${name}`;
            const abs = path.join(REPO, rel);
            if (fs.statSync(abs).isFile() && files[rel] === undefined)
              files[rel] = fs.readFileSync(abs, "utf8");
          }
        }
        dir = path.posix.dirname(dir);
      }
    }
    fx.commit(files);
    return Object.keys(files);
  }

  const CLEAN_SKILL = {
    "artifacts/library/skills/ok/SKILL.md": "# ok\nRun `scripts/run.ts` now.\n",
    "artifacts/library/skills/ok/scripts/run.ts": "export {};\n",
  };

  function seedClean(): string[] {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    return [...Object.keys(CLEAN_SKILL), ...seedInterim()];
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

  it("fails on a stale exemption, with its message, and writes no archive", async () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    const target = INTERIM_EXEMPTIONS.find((e) => fs.existsSync(path.join(REPO, e.file)));
    assert.ok(target, "an interim entry whose file exists in this checkout");
    const seeded = seedInterim(target);

    const res = await build([...Object.keys(CLEAN_SKILL), ...seeded]);

    assert.notEqual(res.code, 0);
    assertNothingWritten(res.outDir);
    assert.ok(
      res.err
        .join("\n")
        .includes(
          `stale exemption: ${target.file} ${target.token} (owner ${target.ticket}): remove the entry`,
        ),
      res.err.join("\n"),
    );
  });

  it("takes only the interim entries of the files a --manifest lists: unlisted ones are not stale", async () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    // none of the interim entries' files is listed, so none of them can be reported stale
    assert.ok(INTERIM_EXEMPTIONS.length > 0);

    const res = await build(Object.keys(CLEAN_SKILL));

    assert.equal(res.code, 0, res.err.join("\n"));
    assert.doesNotMatch(res.err.join("\n"), /stale exemption/);
  });

  it("still reports stale an interim entry whose file the --manifest lists with the token absent", async () => {
    vendorYaml();
    fx.commit({ ...CLEAN_SKILL });
    const target = INTERIM_EXEMPTIONS.find((e) => fs.existsSync(path.join(REPO, e.file)));
    assert.ok(target, "an interim entry whose file exists in this checkout");
    fx.commit({ [target.file]: "# clean\n" });

    const res = await build([...Object.keys(CLEAN_SKILL), target.file]);

    assert.notEqual(res.code, 0);
    assert.ok(
      res.err.join("\n").includes(`stale exemption: ${target.file} ${target.token} (`),
      res.err.join("\n"),
    );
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
