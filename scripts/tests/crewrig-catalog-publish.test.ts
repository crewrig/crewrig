// crewrig-catalog-publish.test.ts — what the publish of `catalog adopt` adds over a check-then-rename (spec 0315 delta-11
// R49), raced in-process through wrappers on `fs.linkSync`, `fs.openSync` and `fs.writeFileSync`:
//   - the hard link closes the window between the lstat and the name: a file created right before the link survives;
//   - the file system without hard links (link fails with EPERM, ENOTSUP, ENOSYS or EOPNOTSUPP) falls back to an
//     exclusive create, which never replaces a file either, and removes what it created when its write fails;
//   - the published file never carries a setuid, setgid or sticky bit of the pinned file.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { WIN } from "./lib/catalog-rig.ts";
import {
  entriesIn,
  isEntry,
  makeRoots,
  namesIn,
  noLinkError,
  orgPath,
  runIn,
  verPath,
  withPatches,
} from "./lib/catalog-inproc.ts";

const COLLIDES = "Left teams/FORGE.md (name collides with an organization entry)";
const skip = WIN ? "POSIX permission bits are not honoured on windows-latest" : false;
const modeOf = (p: string, mask = 0o777): number => fs.statSync(p).mode & mask;

describe("R49: a file created right before the link survives", () => {
  test("a competitor created inside the link call is left: Left line, exit 0, nothing else written", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    const teams = path.join(roots.org, "config", "teams");
    const before = namesIn(teams);
    let raced = false;

    const run = withPatches(
      {
        linkSync:
          (link) =>
          (from, to, ...rest) => {
            if (isEntry(to, roots, "teams", "FORGE.md")) {
              raced = true;
              fs.writeFileSync(path.join(teams, "FORGE.md"), "COMPETING\n");
            }
            return link(from, to, ...rest);
          },
      },
      () => runIn(roots, "adopt"),
    );

    assert.equal(raced, true, "the competitor was created just before the link call");
    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes(COLLIDES), run.text);
    assert.equal(fs.readFileSync(path.join(teams, "FORGE.md"), "utf8"), "COMPETING\n");
    assert.deepEqual(entriesIn(teams), [...before, "FORGE.md"].sort());
    assert.deepEqual(namesIn(teams), [...before, "FORGE.md"].sort(), "no temporary file left");
  });
});

describe("R49: without hard links, a new entry is an exclusive create", () => {
  const noLink =
    (code: string, roots: ReturnType<typeof makeRoots>, before?: (to: string) => void) =>
    (link: (...args: never[]) => unknown) =>
    (from: string, to: string, ...rest: never[]) => {
      if (!isEntry(to, roots, "teams", to.endsWith("FORGE.md") ? "FORGE.md" : "ATLAS.md"))
        return link(...([from, to, ...rest] as never[]));
      before?.(to);
      throw noLinkError(code);
    };

  for (const code of ["EPERM", "ENOTSUP", "ENOSYS", "EOPNOTSUPP"]) {
    test(`${code}: a competitor created just before the fallback survives byte for byte`, () => {
      const roots = makeRoots();
      fs.rmSync(orgPath(roots, "teams/FORGE.md"));
      const teams = path.join(roots.org, "config", "teams");
      const before = namesIn(teams);
      let raced = false;

      const run = withPatches(
        {
          linkSync: noLink(code, roots, (to) => {
            raced = true;
            fs.writeFileSync(to, "COMPETING\n");
          }) as never,
        },
        () => runIn(roots, "adopt"),
      );

      assert.equal(raced, true);
      assert.equal(run.code, 0, run.text);
      assert.ok(run.out.includes(COLLIDES), run.text);
      assert.equal(fs.readFileSync(path.join(teams, "FORGE.md"), "utf8"), "COMPETING\n");
      assert.deepEqual(namesIn(teams), [...before, "FORGE.md"].sort(), "no temporary file left");
    });
  }

  // The competitor appears after the last look at the name (an lstat that found nothing, or the instant before the open):
  // a check-then-rename would replace it, an exclusive create cannot.
  test("a competitor created after the last look at the name still survives", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    const teams = path.join(roots.org, "config", "teams");
    const before = namesIn(teams);
    let raced = 0;
    let fellBack = false;
    const compete = (): void => {
      if (fellBack && raced++ === 0) fs.writeFileSync(path.join(teams, "FORGE.md"), "COMPETING\n");
    };

    const run = withPatches(
      {
        linkSync: ((link: (...a: never[]) => unknown) =>
          (...args: never[]) => {
            fellBack = true;
            return noLink("EPERM", roots)(link)(...(args as unknown as [string, string]));
          }) as never,
        lstatSync:
          (lstat) =>
          (p, ...rest) => {
            try {
              const stat = lstat(p, ...rest);
              if (stat === undefined && isEntry(p, roots, "teams", "FORGE.md")) compete();
              return stat;
            } catch (error) {
              if (isEntry(p, roots, "teams", "FORGE.md")) compete();
              throw error;
            }
          },
        openSync:
          (open) =>
          (p, ...rest) => {
            if (isEntry(p, roots, "teams", "FORGE.md")) compete();
            return open(p, ...rest);
          },
      },
      () => runIn(roots, "adopt"),
    );

    assert.ok(raced > 0, "the competitor was created after the last look at the name");
    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes(COLLIDES), run.text);
    assert.equal(fs.readFileSync(path.join(teams, "FORGE.md"), "utf8"), "COMPETING\n");
    assert.deepEqual(namesIn(teams), [...before, "FORGE.md"].sort());
  });

  test(
    "the happy path writes the entry whole, with the pinned mode and no setuid bit",
    { skip },
    () => {
      const roots = makeRoots();
      for (const rel of ["teams/FORGE.md", "teams/ATLAS.md"]) fs.rmSync(orgPath(roots, rel));
      fs.chmodSync(verPath(roots, "teams/FORGE.md"), 0o640);
      fs.chmodSync(verPath(roots, "teams/ATLAS.md"), 0o4755);
      const teams = path.join(roots.org, "config", "teams");

      const run = withPatches({ linkSync: noLink("EPERM", roots) as never }, () =>
        runIn(roots, "adopt"),
      );

      assert.equal(run.code, 0, run.text);
      assert.ok(run.out.includes("Wrote teams/FORGE.md"), run.text);
      assert.ok(run.out.includes("Wrote teams/ATLAS.md"), run.text);
      assert.equal(modeOf(path.join(teams, "FORGE.md")), 0o640);
      assert.equal(modeOf(path.join(teams, "ATLAS.md"), 0o7777), 0o755);
      for (const file of ["FORGE.md", "ATLAS.md"])
        assert.deepEqual(
          fs.readFileSync(path.join(teams, file)),
          fs.readFileSync(path.join(roots.ver, "config", "teams", file)),
        );
      assert.deepEqual(namesIn(teams), namesIn(path.join(roots.ver, "config", "teams")));
    },
  );

  test("a failure while writing the created file removes it and exits 1 with 'could not write'", () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    const teams = path.join(roots.org, "config", "teams");
    const before = namesIn(teams);
    const targetFds = new Set<number>();
    const fail = (original: (...args: never[]) => unknown) =>
      ((fd: unknown, ...rest: never[]) => {
        if (typeof fd === "number" && targetFds.has(fd))
          throw Object.assign(new Error("EIO: i/o error, write"), { code: "EIO" });
        return original(...([fd, ...rest] as never[]));
      }) as never;

    const run = withPatches(
      {
        linkSync: noLink("EPERM", roots) as never,
        openSync:
          (open) =>
          (p, ...rest) => {
            const fd = open(p, ...rest) as number;
            if (isEntry(p, roots, "teams", "FORGE.md")) targetFds.add(fd);
            return fd;
          },
        writeFileSync: fail,
        writeSync: fail,
      },
      () => runIn(roots, "adopt"),
    );

    assert.equal(targetFds.size > 0, true, "the fallback opened the target itself");
    assert.equal(run.code, 1, run.text);
    assert.match(run.text, /could not write teams\/FORGE\.md/);
    assert.deepEqual(namesIn(teams), before, "no partial file and no temporary file left");
  });
});

describe("R49: the published file never carries a setuid bit", () => {
  test("a pinned 0o4755 file is published as 0o755, new and replaced", { skip }, () => {
    const roots = makeRoots();
    fs.rmSync(orgPath(roots, "teams/FORGE.md"));
    fs.writeFileSync(orgPath(roots, "teams/NOVA.md"), "# local\n");
    fs.chmodSync(verPath(roots, "teams/FORGE.md"), 0o4755);
    fs.chmodSync(verPath(roots, "teams/NOVA.md"), 0o4755);

    const run = runIn(roots, "adopt", { overwrite: ["teams/NOVA.md"] });

    assert.equal(run.code, 0, run.text);
    assert.equal(modeOf(orgPath(roots, "teams/FORGE.md"), 0o7777), 0o755, "new entry");
    assert.equal(modeOf(orgPath(roots, "teams/NOVA.md"), 0o7777), 0o755, "replaced entry");
  });

  // A write by an unprivileged owner clears a setuid bit set before it, so the file's mode alone cannot show a widened
  // mask on every platform: the modes handed to fchmod and to the exclusive create are what the test reads.
  for (const [label, links] of [
    ["with hard links", true],
    ["without hard links", false],
  ] as const) {
    test(
      `no mode handed to the file system carries a special bit (${label}), new and replaced`,
      { skip },
      () => {
        const roots = makeRoots();
        fs.rmSync(orgPath(roots, "teams/FORGE.md"));
        fs.writeFileSync(orgPath(roots, "teams/NOVA.md"), "# local\n");
        fs.chmodSync(verPath(roots, "teams/FORGE.md"), 0o4755);
        fs.chmodSync(verPath(roots, "teams/NOVA.md"), 0o4755);
        const modes: number[] = [];
        const orgFds = new Set<number>();

        const run = withPatches(
          {
            openSync:
              (open) =>
              (p, ...rest) => {
                const fd = open(p, ...rest) as number;
                const mode: unknown = (rest as unknown[])[1];
                if (String(p).startsWith(roots.org)) {
                  orgFds.add(fd);
                  if (typeof mode === "number") modes.push(mode);
                }
                return fd;
              },
            fchmodSync:
              (fchmod) =>
              (fd, mode, ...rest) => {
                if (orgFds.has(fd as number)) modes.push(Number(mode));
                return fchmod(fd, mode, ...rest);
              },
            ...(links
              ? {}
              : {
                  linkSync: (() => () => {
                    throw noLinkError("EPERM");
                  }) as never,
                }),
          },
          () => runIn(roots, "adopt", { overwrite: ["teams/NOVA.md"] }),
        );

        assert.equal(run.code, 0, run.text);
        assert.ok(modes.length >= 2, `modes were handed to the file system: ${modes}`);
        assert.deepEqual(
          modes.filter((mode) => (mode & 0o7000) !== 0),
          [],
          "every mode is masked to the permission bits",
        );
        assert.equal(modeOf(orgPath(roots, "teams/FORGE.md"), 0o7777), 0o755);
      },
    );
  }
});
