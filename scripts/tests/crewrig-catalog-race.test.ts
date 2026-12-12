// crewrig-catalog-race.test.ts — the defences of `catalog adopt` that act in the window between the comparison and the
// write (spec 0315 delta-11 R49), each raced deterministically IN-PROCESS: `runCatalog` is called directly and a
// wrapper on `fs.openSync`, `fs.lstatSync`, `fs.mkdirSync` or the output callback creates the interleaving on every
// run. One test per defence, each failing when that defence is removed from catalog.ts:
//   (a) the link re-check before each write, (b) the `lstat` of the no-hard-link fallback, (c) the `collides` branch,
//   (d) the permission bits set on the published file, and the publish that never replaces an existing file.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { NO_LINKS, WIN } from "./lib/catalog-rig.ts";
import {
  enoent,
  isTempOf,
  makeRoots,
  namesIn,
  orgPath,
  runIn,
  verPath,
  withPatches,
} from "./lib/catalog-inproc.ts";

const COLLIDES = "Left teams/FORGE.md (name collides with an organization entry)";

describe("R49: a file that appears while adopt writes is never replaced", () => {
  test("a competing file created as the temporary file is opened survives byte for byte and is left", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    const teams = path.join(roots.org, "config", "teams");
    const before = namesIn(teams);
    let raced = false;

    const run = withPatches(
      {
        openSync:
          (open) =>
          (p, ...rest) => {
            if (!raced && isTempOf(p, teams, "FORGE.md")) {
              raced = true;
              fs.writeFileSync(path.join(teams, "FORGE.md"), "COMPETING\n");
            }
            return open(p, ...rest);
          },
      },
      () => runIn(roots, "adopt"),
    );

    assert.equal(
      raced,
      true,
      "the competing file was created at the moment the temporary file opened",
    );
    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes(COLLIDES), run.text);
    assert.equal(run.out.includes("Wrote teams/FORGE.md"), false);
    assert.equal(fs.readFileSync(path.join(teams, "FORGE.md"), "utf8"), "COMPETING\n");
    assert.deepEqual(
      namesIn(teams),
      [...before, "FORGE.md"].sort(),
      "only the competing file: no temporary file left",
    );
  });

  // link(2) fails with EEXIST on a dangling link too, which a rename would have replaced.
  test(
    "a dangling link created as the temporary file is opened is kept as it is",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const dangling = path.join(roots.outside, "nowhere.md");
      let raced = false;

      const run = withPatches(
        {
          openSync:
            (open) =>
            (p, ...rest) => {
              if (!raced && isTempOf(p, teams, "FORGE.md")) {
                raced = true;
                fs.symlinkSync(dangling, path.join(teams, "FORGE.md"), "file");
              }
              return open(p, ...rest);
            },
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(raced, true);
      assert.equal(run.code, 0, run.text);
      assert.ok(run.out.includes(COLLIDES), run.text);
      assert.equal(fs.readlinkSync(path.join(teams, "FORGE.md")), dangling);
      assert.equal(fs.existsSync(dangling), false, "nothing was written through the link");
      assert.deepEqual(namesIn(roots.outside), []);
    },
  );

  // Where the file system has no hard links (link fails with ENOTSUP) a new entry is checked with lstat and then renamed
  // over its name: the lstat is the only defence left, and it sees a file that appeared after the comparison.
  test("without hard links, the lstat of the new entry finds a file created after the comparison", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    const teams = path.join(roots.org, "config", "teams");

    const run = withPatches(
      {
        linkSync:
          (link) =>
          (from, to, ...rest) => {
            if (path.resolve(String(to)) !== path.join(teams, "FORGE.md"))
              return link(from, to, ...rest);
            fs.writeFileSync(path.join(teams, "FORGE.md"), "COMPETING\n");
            throw Object.assign(new Error("ENOTSUP: operation not supported, link"), {
              code: "ENOTSUP",
            });
          },
      },
      () => runIn(roots, "adopt"),
    );

    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes(COLLIDES), run.text);
    assert.equal(fs.readFileSync(path.join(teams, "FORGE.md"), "utf8"), "COMPETING\n");
    assert.deepEqual(
      namesIn(teams),
      namesIn(path.join(roots.ver, "config", "teams")),
      "no temporary file left",
    );
  });

  // The folding rule decides on the names, not on what the file system reports: `lstat` is made blind to the entry
  // (as on a case-sensitive file system), so only the `collides` branch can leave it. No file is opened for it.
  test("the collision rule leaves a new entry even where the file system sees no collision", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/ATLAS.md"));
    fs.writeFileSync(orgPath(roots, "teams/atlas.md"), "# my own atlas\n");
    const teams = path.join(roots.org, "config", "teams");
    const opened: string[] = [];

    const run = withPatches(
      {
        lstatSync:
          (lstat) =>
          (p, ...rest) => {
            if (path.resolve(String(p)) === path.join(teams, "ATLAS.md")) throw enoent(String(p));
            return lstat(p, ...rest);
          },
        openSync:
          (open) =>
          (p, ...rest) => {
            if (typeof p === "string" && path.basename(p).startsWith(".ATLAS.md.tmp-"))
              opened.push(p);
            return open(p, ...rest);
          },
      },
      () => runIn(roots, "adopt"),
    );

    assert.equal(run.code, 0, run.text);
    assert.ok(
      run.out.includes("Left teams/ATLAS.md (name collides with an organization entry)"),
      run.text,
    );
    assert.deepEqual(opened, [], "no temporary file is created for a colliding entry");
    assert.equal(fs.readFileSync(path.join(teams, "atlas.md"), "utf8"), "# my own atlas\n");
  });
});

describe("R49: a catalog directory swapped for a link during adopt", () => {
  // The first entry printed is a `Left` (a changed teams entry), so the callback runs after the comparison and before
  // the write of the next catalog: the swap lands exactly between the comparison and the re-check of that catalog.
  test(
    "a swap after the comparison and before the re-check is refused: exit 1, nothing opened outside",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.appendFileSync(orgPath(roots, "teams/ATLAS.md"), "\nLocal edit.\n");
      fs.rmSync(orgPath(roots, "expertise/BACKEND-JAVA.md"));
      const expertise = path.join(roots.org, "config", "expertise");
      const outsideBefore = namesIn(roots.outside);
      const opened: string[] = [];
      let swapped = false;
      const landsOutside = (p: string): boolean => {
        try {
          return fs.realpathSync(path.dirname(p)) === roots.outside;
        } catch {
          return false;
        }
      };

      const run = withPatches(
        {
          openSync:
            (open) =>
            (p, ...rest) => {
              if (typeof p === "string" && landsOutside(p)) opened.push(p);
              return open(p, ...rest);
            },
        },
        () =>
          runIn(roots, "adopt", {
            onOut: (line) => {
              if (swapped || !line.startsWith("Left teams/ATLAS.md")) return;
              swapped = true;
              fs.renameSync(expertise, `${expertise}.real`);
              fs.symlinkSync(roots.outside, expertise, "dir");
            },
          }),
      );

      assert.equal(swapped, true);
      assert.equal(run.code, 1, run.text);
      assert.match(run.text, /config[\\/]expertise/);
      assert.deepEqual(opened, [], "no file was opened through the link");
      assert.deepEqual(namesIn(roots.outside), outsideBefore, "nothing written outside");
      assert.equal(fs.existsSync(path.join(`${expertise}.real`, "BACKEND-JAVA.md")), false);
    },
  );

  // The swap lands after the re-check, when the temporary file is opened: the file is created through the link, so
  // the only defence left is the check of where the written file really is, which removes it and exits 1.
  test(
    "a swap between the re-check and the temporary file does not leave a file outside the organization directory",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const outsideBefore = namesIn(roots.outside);
      let swapped = false;

      const run = withPatches(
        {
          openSync:
            (open) =>
            (p, ...rest) => {
              if (!swapped && isTempOf(p, teams, "FORGE.md")) {
                swapped = true;
                fs.renameSync(teams, `${teams}.real`);
                fs.symlinkSync(roots.outside, teams, "dir");
              }
              return open(p, ...rest);
            },
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(swapped, true, "the directory was swapped as the temporary file opened");
      assert.deepEqual(
        namesIn(roots.outside),
        outsideBefore,
        "no file or temporary file remains outside",
      );
      assert.equal(run.code, 1, run.text);
      assert.match(run.text, /teams[\\/]FORGE\.md|config[\\/]teams/, "the refusal names the path");
      assert.equal(run.out.includes("Wrote teams/FORGE.md"), false, run.text);
    },
  );
});

describe("R49: the published file carries the pinned file's permission bits", () => {
  const skip = WIN ? "POSIX permission bits are not honoured on windows-latest" : false;
  const modeOf = (p: string): number => fs.statSync(p).mode & 0o777;

  // The temporary file is created 0o600; a 0o640 or 0o644 pinned file must not end up owner-only.
  test(
    "a new entry is published with the pinned mode (0o640, 0o644, 0o600), not the temporary file's 0o600",
    { skip },
    () => {
      const roots = makeRoots();
      const cases: [string, number][] = [
        ["teams/FORGE.md", 0o640],
        ["teams/ATLAS.md", 0o644],
        ["level/EXPERT.md", 0o600],
      ];
      for (const [rel, mode] of cases) {
        fs.rmSync(orgPath(roots, rel));
        fs.chmodSync(verPath(roots, rel), mode);
      }

      const run = runIn(roots, "adopt");

      assert.equal(run.code, 0, run.text);
      for (const [rel, mode] of cases) {
        assert.equal(modeOf(orgPath(roots, rel)), mode, `${rel} is ${mode.toString(8)}`);
        assert.deepEqual(
          fs.readFileSync(orgPath(roots, rel)),
          fs.readFileSync(verPath(roots, rel)),
        );
      }
    },
  );

  test("a replaced entry (--overwrite) takes the pinned mode too", { skip }, () => {
    const roots = makeRoots();
    fs.writeFileSync(orgPath(roots, "teams/NOVA.md"), "# local\n");
    fs.chmodSync(orgPath(roots, "teams/NOVA.md"), 0o600);
    fs.chmodSync(verPath(roots, "teams/NOVA.md"), 0o640);

    const run = runIn(roots, "adopt", { overwrite: ["teams/NOVA.md"] });

    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes("Wrote teams/NOVA.md"), run.text);
    assert.equal(modeOf(orgPath(roots, "teams/NOVA.md")), 0o640);
    assert.deepEqual(
      fs.readFileSync(orgPath(roots, "teams/NOVA.md")),
      fs.readFileSync(verPath(roots, "teams/NOVA.md")),
    );
  });
});
