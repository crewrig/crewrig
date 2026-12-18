// crewrig-catalog-swap.test.ts — the check of where a written catalog file really is (spec 0315 delta-06 R32, delta-11
// R49), raced in-process. `config/<catalog>` is swapped for a link to a directory outside the organization directory at
// the instant that matters, through a wrapper on `fs.linkSync` or `fs.renameSync`:
//   - right after the publish: the check must delete the target ONLY when it is the very file adopt wrote (same device
//     and inode), and never a pre-existing file of that name outside the organization directory;
//   - right before the link: the name is then taken in the swapped-in directory, which must not be read as an ordinary
//     collision (`Left`, exit 0) but as the refusal it is (exit 1).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { NO_LINKS } from "./lib/catalog-rig.ts";
import {
  entriesIn,
  isEntry,
  makeRoots,
  orgPath,
  runIn,
  swapDirForLink,
  verPath,
  withPatches,
} from "./lib/catalog-inproc.ts";

const KEPT = "OUTSIDE: a file that was here before adopt ran\n";
const REMOVED = /the written file was removed/;

describe("R32: the location check after a write never deletes a file it did not write", () => {
  test(
    "a new entry: swap right after the link, a pre-existing outside file of that name survives byte for byte",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const outsideFile = path.join(roots.outside, "FORGE.md");
      fs.writeFileSync(outsideFile, KEPT);
      let swapped = false;

      const run = withPatches(
        {
          linkSync:
            (link) =>
            (from, to, ...rest) => {
              const result = link(from, to, ...rest);
              if (isEntry(to, roots, "teams", "FORGE.md")) {
                swapped = true;
                swapDirForLink(teams, `${teams}.real`, roots.outside);
              }
              return result;
            },
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(swapped, true, "the directory was swapped right after the publish");
      assert.equal(run.code, 1, run.text);
      assert.equal(fs.readFileSync(outsideFile, "utf8"), KEPT, "the outside file is untouched");
      assert.deepEqual(
        fs.readFileSync(path.join(`${teams}.real`, "FORGE.md")),
        fs.readFileSync(verPath(roots, "teams/FORGE.md")),
        "the file adopt wrote is where the moved directory holds it",
      );
      assert.match(run.text, /config[\\/]teams|teams[\\/]FORGE\.md/);
      assert.match(run.text, /nothing was removed/);
      assert.doesNotMatch(run.text, REMOVED, "the message does not claim a removal");
      assert.equal(run.out.includes("Wrote teams/FORGE.md"), false, run.text);
    },
  );

  test(
    "a replaced entry (--overwrite): swap right after the rename, a pre-existing outside file of that name survives",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.writeFileSync(orgPath(roots, "teams/NOVA.md"), "# local\n");
      const teams = path.join(roots.org, "config", "teams");
      const outsideFile = path.join(roots.outside, "NOVA.md");
      fs.writeFileSync(outsideFile, KEPT);
      let swapped = false;

      const run = withPatches(
        {
          renameSync:
            (rename) =>
            (from, to, ...rest) => {
              const result = rename(from, to, ...rest);
              if (isEntry(to, roots, "teams", "NOVA.md")) {
                swapped = true;
                swapDirForLink(teams, `${teams}.real`, roots.outside);
              }
              return result;
            },
        },
        () => runIn(roots, "adopt", { overwrite: ["teams/NOVA.md"] }),
      );

      assert.equal(swapped, true, "the directory was swapped right after the rename");
      assert.equal(run.code, 1, run.text);
      assert.equal(fs.readFileSync(outsideFile, "utf8"), KEPT, "the outside file is untouched");
      assert.deepEqual(
        fs.readFileSync(path.join(`${teams}.real`, "NOVA.md")),
        fs.readFileSync(verPath(roots, "teams/NOVA.md")),
      );
      assert.match(run.text, /nothing was removed/);
      assert.doesNotMatch(run.text, REMOVED);
    },
  );

  // The directory is moved out of the organization directory and a link to it takes its place: the target then names the
  // very file adopt wrote (same device and inode), which sits outside, so it is removed and the message says so.
  test(
    "the target is the very file written, now outside the organization directory: it is removed and the message says so",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const moved = path.join(roots.outside, "teams-moved");
      let swapped = false;

      const run = withPatches(
        {
          linkSync:
            (link) =>
            (from, to, ...rest) => {
              const result = link(from, to, ...rest);
              if (isEntry(to, roots, "teams", "FORGE.md")) {
                swapped = true;
                swapDirForLink(teams, moved, moved);
              }
              return result;
            },
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(swapped, true);
      assert.equal(run.code, 1, run.text);
      assert.equal(fs.existsSync(path.join(moved, "FORGE.md")), false, "the written file is gone");
      assert.match(run.text, REMOVED);
      assert.doesNotMatch(run.text, /nothing was removed/);
      assert.equal(run.out.includes("Wrote teams/FORGE.md"), false, run.text);
    },
  );

  test(
    "a replaced entry that is the very file written, now outside, is removed too",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.writeFileSync(orgPath(roots, "teams/NOVA.md"), "# local\n");
      const teams = path.join(roots.org, "config", "teams");
      const moved = path.join(roots.outside, "teams-moved");

      const run = withPatches(
        {
          renameSync:
            (rename) =>
            (from, to, ...rest) => {
              const result = rename(from, to, ...rest);
              if (isEntry(to, roots, "teams", "NOVA.md")) swapDirForLink(teams, moved, moved);
              return result;
            },
        },
        () => runIn(roots, "adopt", { overwrite: ["teams/NOVA.md"] }),
      );

      assert.equal(run.code, 1, run.text);
      assert.equal(fs.existsSync(path.join(moved, "NOVA.md")), false);
      assert.match(run.text, REMOVED);
    },
  );
});

describe("R32: a swap before the link is a refusal, not an ordinary collision", () => {
  // The temporary file is copied into the outside directory so the real link finds both of its names there: the link
  // fails with EEXIST (outside/FORGE.md exists), exactly as it does for a name that was taken after the comparison.
  test(
    "the swapped-in directory holds the name: exit 1, not Left and exit 0, and the outside file is untouched",
    { skip: NO_LINKS },
    () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const outsideFile = path.join(roots.outside, "FORGE.md");
      fs.writeFileSync(outsideFile, KEPT);
      let swapped = false;

      const run = withPatches(
        {
          linkSync:
            (link) =>
            (from, to, ...rest) => {
              if (isEntry(to, roots, "teams", "FORGE.md")) {
                swapped = true;
                fs.copyFileSync(
                  String(from),
                  path.join(roots.outside, path.basename(String(from))),
                );
                swapDirForLink(teams, `${teams}.real`, roots.outside);
              }
              return link(from, to, ...rest);
            },
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(swapped, true, "the directory was swapped just before the link");
      assert.equal(run.code, 1, run.text);
      assert.equal(
        run.out.some((line) => line.startsWith("Left ")),
        false,
        run.text,
      );
      assert.equal(fs.readFileSync(outsideFile, "utf8"), KEPT);
      assert.deepEqual(entriesIn(roots.outside), ["FORGE.md"], "nothing else was created outside");
      assert.equal(run.out.includes("Wrote teams/FORGE.md"), false, run.text);
    },
  );
});
