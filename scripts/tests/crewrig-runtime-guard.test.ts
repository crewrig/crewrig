// crewrig-runtime-guard.test.ts — the path guard of spec 0319 R5: a path that a command writes must not resolve, once the
// symbolic links of its existing ancestors are followed, to the version cache `~/.crewrig/versions/`. The guard has no
// command in PR A (`usage dashboard --out` is its first caller, a later PR), so it is exercised on real directories and
// real links under a temporary HOME. A test that needs a symbolic link skips when the machine refuses to create one.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import {
  assertIsolatedEnvironment,
  assertIsolatedHome,
  isUnderTemporaryRoot,
  isolationProblems,
  realOrResolved,
} from "./lib/real-account-guard.ts";
import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { createHermeticEnv, runBash } from "./lib/hermetic-env.ts";
import { drivePty } from "./lib/pty-drive.ts";
import {
  isInVersionCache,
  realLocation,
  versionCacheRoot,
} from "../lib/crewrig-cli/runtime/guard.ts";
import { buildRigEnvironment, runNode, setEnvVariable, trackRigs } from "./lib/launcher-rig.ts";

const rigs = trackRigs();

/** A home with a cached version `1.0.0` and a directory outside the cache. */
function layout(): { home: string; cache: string; version: string; outside: string; root: string } {
  const rig = rigs.make();
  const cache = versionCacheRoot(rig.home);
  const version = path.join(cache, "1.0.0");
  fs.mkdirSync(path.join(version, "scripts"), { recursive: true });
  fs.writeFileSync(path.join(version, "scripts", "x.ts"), "x\n");
  const outside = path.join(rig.home, "Documents");
  fs.mkdirSync(outside);
  return { home: rig.home, cache, version, outside, root: rig.root };
}

/** Create a link, or skip the calling test when the machine refuses (Windows without the privilege). */
function link(target: string, at: string, t: { skip: (reason: string) => void }): boolean {
  try {
    // A Windows link is typed: a directory link to a file, or a file link to a directory, does not work.
    fs.symlinkSync(
      target,
      at,
      fs.statSync(target, { throwIfNoEntry: false })?.isFile() ? "file" : "dir",
    );
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      t.skip("the machine refuses to create a symbolic link (EPERM)");
      return false;
    }
    throw error;
  }
}

describe("R5: a path beneath the version cache is refused", () => {
  test("the cache, a version, a file in it and a path not yet created in it", () => {
    const { home, cache, version } = layout();

    assert.equal(isInVersionCache(cache, home), true);
    assert.equal(isInVersionCache(version, home), true);
    assert.equal(isInVersionCache(path.join(version, "scripts", "x.ts"), home), true);
    assert.equal(isInVersionCache(path.join(version, "new", "deeper", "report.html"), home), true);
  });

  test("a path beneath a cache that does not exist yet is still refused", () => {
    const rig = rigs.make();

    assert.equal(
      isInVersionCache(path.join(rig.home, ".crewrig", "versions", "9.9.9", "out.html"), rig.home),
      true,
    );
  });

  test("a `..` that climbs back into the cache is refused, a `..` that leaves it is accepted", () => {
    const { home, version, outside } = layout();

    assert.equal(
      isInVersionCache(path.join(outside, "..", ".crewrig", "versions", "1.0.0", "o.html"), home),
      true,
    );
    assert.equal(
      isInVersionCache(path.join(version, "..", "..", "..", "Documents", "o.html"), home),
      false,
    );
  });

  test("a symbolic link in an existing ancestor that leads into the cache is refused", (t) => {
    const { home, version, outside } = layout();
    if (!link(version, path.join(outside, "shortcut"), t)) return;

    assert.equal(isInVersionCache(path.join(outside, "shortcut", "report.html"), home), true);
    assert.equal(
      isInVersionCache(path.join(outside, "shortcut", "sub", "report.html"), home),
      true,
    );
  });

  test("a dangling link whose target lies beneath the cache is refused", (t) => {
    const { home, version, outside } = layout();
    const dangling = path.join(outside, "report.html");
    try {
      fs.symlinkSync(path.join(version, "not-yet", "report.html"), dangling);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EPERM")
        return t.skip("the machine refuses to create a symbolic link (EPERM)");
      throw error;
    }

    assert.equal(isInVersionCache(dangling, home), true);
  });

  test("a chain of links, a relative link and a cache that is itself a link all end in the same answer", (t) => {
    const { home, cache, version, outside, root } = layout();
    const moved = path.join(root, "moved-cache");
    fs.renameSync(cache, moved);
    if (!link(moved, cache, t)) return;
    const first = path.join(outside, "first");
    const second = path.join(outside, "second");
    fs.symlinkSync(path.join("..", ".crewrig", "versions", "1.0.0"), first, "dir");
    fs.symlinkSync(first, second, "dir");

    assert.equal(isInVersionCache(path.join(second, "o.html"), home), true);
    assert.equal(isInVersionCache(path.join(moved, "1.0.0", "o.html"), home), true);
    assert.equal(fs.existsSync(version), true);
  });

  test("a cycle of links ends in an answer and is not an escape hatch for the cache", (t) => {
    const { home, outside } = layout();
    if (!link(path.join(outside, "b"), path.join(outside, "a"), t)) return;
    fs.symlinkSync(path.join(outside, "a"), path.join(outside, "b"), "dir");

    const answer = isInVersionCache(path.join(outside, "a", "o.html"), home);

    assert.equal(answer, false);
  });

  test("a case variant of the cache is refused where the file system ignores case", (t) => {
    const { home, version } = layout();
    const swapped = path.join(home, ".CREWRIG", "versions", "1.0.0", "o.html");
    if (!fs.existsSync(path.join(home, ".CREWRIG")))
      return t.skip("the file system is case-sensitive");

    assert.equal(isInVersionCache(swapped, home), true);
    assert.equal(fs.existsSync(version), true);
  });
});

describe("R5: a path outside the version cache is accepted", () => {
  test("a path in the home, beside the cache and in a directory named like it", () => {
    const { home, outside } = layout();
    fs.mkdirSync(path.join(home, ".crewrig", "versions-other"));
    fs.mkdirSync(path.join(home, ".crewrig", "hooks"));

    assert.equal(isInVersionCache(path.join(outside, "report.html"), home), false);
    assert.equal(isInVersionCache(path.join(home, ".crewrig", "usage", "r.html"), home), false);
    assert.equal(
      isInVersionCache(path.join(home, ".crewrig", "versions-other", "r.html"), home),
      false,
    );
    assert.equal(isInVersionCache(path.join(home, ".crewrig", "versionsx"), home), false);
    assert.equal(isInVersionCache(path.join(home, ".crewrig", "hooks", "r.html"), home), false);
  });

  test("a link that leads out of a directory beside the cache is accepted", (t) => {
    const { home, outside } = layout();
    const target = path.join(outside, "elsewhere");
    fs.mkdirSync(target);
    if (!link(target, path.join(home, "alias"), t)) return;

    assert.equal(isInVersionCache(path.join(home, "alias", "o.html"), home), false);
  });

  test("realLocation resolves a path that does not exist through its nearest existing ancestor", () => {
    const { outside } = layout();

    assert.equal(
      realLocation(path.join(outside, "a", "b", "c.html")),
      path.join(fs.realpathSync.native(outside), "a", "b", "c.html"),
    );
  });

  test("the guard reads and writes nothing: the layout is the same after the checks", () => {
    const { home, version } = layout();
    const before = fs.readdirSync(home, { recursive: true }).sort();

    isInVersionCache(path.join(version, "x", "y.html"), home);

    assert.deepEqual(fs.readdirSync(home, { recursive: true }).sort(), before);
  });
});

describe("the guard of the real account (assertIsolatedEnvironment)", () => {
  /** An environment that is isolated: HOME and the temporary directories under a fresh temporary directory. */
  function isolated(): { env: NodeJS.ProcessEnv; root: string } {
    const rig = rigs.make();
    const bin = path.join(rig.root, "bin");
    fs.mkdirSync(bin);
    const tmp = path.join(rig.root, "tmp");
    fs.mkdirSync(tmp);
    return {
      root: rig.root,
      env: { HOME: rig.home, USERPROFILE: rig.home, TMPDIR: tmp, TEMP: tmp, TMP: tmp, PATH: bin },
    };
  }

  /** An executable file named like a service manager, in a temporary directory: it is never run. */
  function fakeManager(dir: string, name: string): void {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }

  test("passes on an environment whose home and temporary directories are under the temporary root and whose PATH holds no manager", () => {
    const { env } = isolated();

    assert.doesNotThrow(() => assertIsolatedEnvironment(env));
    assert.deepEqual(isolationProblems(env), []);
  });

  test("throws on the real home of the account that runs the test", (t) => {
    const { env } = isolated();
    const real = fs.realpathSync(os.homedir());
    if (real.startsWith(fs.realpathSync(os.tmpdir())))
      return t.skip("the home of this account is itself under the temporary root");

    assert.throws(
      () => assertIsolatedEnvironment({ ...env, HOME: real }),
      /HOME=.* is not under the temporary root/,
    );
    assert.throws(() => assertIsolatedEnvironment({ ...env, USERPROFILE: real }), /USERPROFILE=/);
  });

  test("throws on a temporary directory variable that leaves the temporary root", () => {
    const { env } = isolated();

    for (const name of ["TMPDIR", "TEMP", "TMP"]) {
      assert.throws(
        () => assertIsolatedEnvironment({ ...env, [name]: path.parse(process.cwd()).root }),
        new RegExp(`${name}=`),
      );
    }
  });

  test("throws when HOME or USERPROFILE is missing: a child would fall back to the account's", () => {
    const { env } = isolated();

    assert.throws(() => assertIsolatedEnvironment({ ...env, HOME: undefined }), /HOME is not set/);
    assert.throws(
      () => assertIsolatedEnvironment({ ...env, USERPROFILE: "" }),
      /USERPROFILE is not set/,
    );
  });

  test("throws when a PATH entry holds an executable named launchctl, systemctl or schtasks", () => {
    const { env, root } = isolated();

    for (const name of ["launchctl", "systemctl", "schtasks", "schtasks.exe"]) {
      const dir = path.join(root, `with-${name}`);
      fakeManager(dir, name);

      assert.throws(
        () =>
          assertIsolatedEnvironment({
            ...env,
            PATH: [path.join(root, "bin"), dir].join(path.delimiter),
          }),
        new RegExp(`holds ${name.replace(".", "\\.")}`),
      );
    }
  });

  test("throws on this process's own environment on a developer machine: it is the account's", (t) => {
    const real = fs.realpathSync(os.homedir());
    if (real.startsWith(fs.realpathSync(os.tmpdir())))
      return t.skip("the home of this account is itself under the temporary root");

    assert.throws(() => assertIsolatedEnvironment());
  });

  test("the rig's own environment for a child passes it, and no service manager is on its PATH", async () => {
    const rig = rigs.make();
    const { isolatedEnv } = await import("./lib/runtime-rig.ts");

    const env = isolatedEnv(rig, { MEMPALACE_MCP_PORT: "9" });

    assert.deepEqual(isolationProblems(env), []);
    assert.equal(env["HOME"], rig.home);
  });
});

describe("no child is spawned with the account's home, or with none (assertIsolatedHome)", () => {
  const account = os.userInfo().homedir;

  test("refuses an unset, empty or account HOME, and accepts another one", () => {
    const { home } = rigs.make();
    const posix = { platform: "linux" } as const;

    assert.throws(() => assertIsolatedHome({}, posix), /HOME is not set/);
    assert.throws(() => assertIsolatedHome({ HOME: "" }, posix), /HOME is not set/);
    assert.throws(() => assertIsolatedHome({ HOME: account }, posix), /real home of the account/);
    assert.doesNotThrow(() => assertIsolatedHome({ HOME: home }, posix));
  });

  test("on Windows judges USERPROFILE too, under any spelling", () => {
    const { home } = rigs.make();
    const windows = { platform: "win32" } as const;

    assert.throws(() => assertIsolatedHome({ HOME: home }, windows), /USERPROFILE is not set/);
    assert.throws(
      () => assertIsolatedHome({ HOME: home, UserProfile: account }, windows),
      /USERPROFILE is the real home of the account/,
    );
    assert.doesNotThrow(() => assertIsolatedHome({ HOME: home, UserProfile: home }, windows));
  });

  // The script does nothing: were the guard gone, the child would still write nothing.
  test("the launcher runner refuses before it spawns", async () => {
    const rig = rigs.make();
    const script = path.join(rig.root, "nothing.js");
    fs.writeFileSync(script, "");

    for (const value of [undefined, account]) {
      await assert.rejects(
        runNode(rig, script, [], { env: { HOME: value, USERPROFILE: value } }),
        /REFUSING TO SPAWN/,
      );
    }
  });

  test("the fixture tree gives an entry a home of its own, and refuses the account's or none", () => {
    const tree = createFixtureTree({ deps: "none" });
    tree.write("home.js", "console.log(process.env.HOME);\n");

    const own = tree.run([], { entry: "home.js" }).stdout.trim();
    assert.notEqual(own, "");
    assert.notEqual(own, account);
    for (const value of [undefined, account]) {
      assert.throws(
        () => tree.run([], { entry: "home.js", env: { HOME: value, USERPROFILE: value } }),
        /REFUSING TO SPAWN/,
      );
    }
  });

  test(
    "the pseudo-terminal driver and the hermetic harness refuse before they spawn",
    { skip: process.platform === "win32" && "both are POSIX only" },
    async () => {
      const spec = { argv: [process.execPath, "-e", ""], cwd: os.tmpdir(), answers: [] };

      for (const env of [{}, { HOME: account }] as Record<string, string>[]) {
        await assert.rejects(drivePty({ ...spec, env, timeoutMs: 10_000 }), /REFUSING TO SPAWN/);
      }
      const harness = createHermeticEnv();
      try {
        const script = path.join(harness.root, "nothing.sh");
        fs.writeFileSync(script, "");
        assert.throws(
          () => runBash(harness, script, [], { env: { HOME: undefined } }),
          /REFUSING TO SPAWN/,
        );
      } finally {
        harness.dispose();
      }
    },
  );
});

describe("the Windows system directory holds schtasks.exe, and only that (any platform, by parameters)", () => {
  const SYSTEM = "C:\\Windows\\system32";
  const OTHER = "D:\\tools";
  /** The names each directory holds: the listing a test passes in place of the file system. */
  const listing =
    (held: Record<string, readonly string[]>) =>
    (dir: string): readonly string[] =>
      held[dir] ?? [];
  /** An environment with an isolated HOME and USERPROFILE and the given PATH, in the separator of the platform. */
  function envWith(pathValue: string): NodeJS.ProcessEnv {
    const home = rigs.make().home;
    return { HOME: home, USERPROFILE: home, PATH: pathValue };
  }

  test("on win32 the schtasks.exe of the system directory is allowed, the same file in another directory is refused", () => {
    const problems = isolationProblems(envWith([SYSTEM, OTHER].join(";")), {
      platform: "win32",
      systemRoot: "C:\\Windows",
      listDir: listing({ [SYSTEM]: ["schtasks.exe", "notepad.exe"], [OTHER]: ["schtasks.exe"] }),
    });

    assert.deepEqual(problems, [`PATH entry ${OTHER} holds schtasks.exe`]);
  });

  test("the system directory is compared as Windows compares directories: case, slashes and a trailing separator", () => {
    const entry = "c:/WINDOWS/SYSTEM32/";
    const problems = isolationProblems(envWith(entry), {
      platform: "win32",
      systemRoot: "C:\\Windows",
      listDir: listing({ [entry]: ["schtasks.exe"] }),
    });

    assert.deepEqual(problems, []);
  });

  test("in the system directory only schtasks.exe is allowed: launchctl, systemctl and a bare schtasks are refused", () => {
    const problems = isolationProblems(envWith(SYSTEM), {
      platform: "win32",
      systemRoot: "C:\\Windows",
      listDir: listing({
        [SYSTEM]: ["launchctl.exe", "systemctl.exe", "schtasks", "schtasks.exe"],
      }),
    });

    assert.deepEqual(problems, [
      `PATH entry ${SYSTEM} holds launchctl.exe`,
      `PATH entry ${SYSTEM} holds systemctl.exe`,
      `PATH entry ${SYSTEM} holds schtasks`,
    ]);
  });

  test("without a known system root the exemption does not apply: the system directory is refused like any other", () => {
    const problems = isolationProblems(envWith(SYSTEM), {
      platform: "win32",
      systemRoot: "",
      listDir: listing({ [SYSTEM]: ["schtasks.exe"] }),
    });

    assert.deepEqual(problems, [`PATH entry ${SYSTEM} holds schtasks.exe`]);
  });

  test("off Windows a directory named like the system directory is not special: its schtasks.exe is refused", () => {
    const posix = "/opt/windows/system32";
    const problems = isolationProblems(envWith(posix), {
      platform: "linux",
      systemRoot: "/opt/windows",
      listDir: listing({ [posix]: ["schtasks.exe"] }),
    });

    assert.deepEqual(problems, [`PATH entry ${posix} holds schtasks.exe`]);
  });

  test("on win32 the home and temporary-directory checks still apply to the system directory's PATH", () => {
    const problems = isolationProblems(
      { HOME: "D:\\Users\\someone", USERPROFILE: "D:\\Users\\someone", PATH: SYSTEM },
      {
        platform: "win32",
        systemRoot: "C:\\Windows",
        listDir: listing({ [SYSTEM]: ["schtasks.exe"] }),
      },
    );

    assert.ok(
      problems.some((p) => p.startsWith("HOME=")),
      problems.join("\n"),
    );
    assert.deepEqual(
      problems.filter((p) => p.startsWith("PATH entry")),
      [],
    );
  });
});

describe("the guard rejects the real home and a temporary root that contains it (fixed paths, any platform)", () => {
  /** A fake account: a home that exists, a sibling temporary root, and an isolated child environment under the root. */
  function account(): { realHome: string; tmpRoot: string; env: NodeJS.ProcessEnv; base: string } {
    const rig = rigs.make();
    const base = fs.realpathSync.native(rig.root);
    const realHome = path.join(base, "account", "alice");
    const tmpRoot = path.join(base, "scratch");
    const childHome = path.join(tmpRoot, "run-1", "home");
    fs.mkdirSync(realHome, { recursive: true });
    fs.mkdirSync(childHome, { recursive: true });
    const env: NodeJS.ProcessEnv = {
      HOME: childHome,
      USERPROFILE: childHome,
      TMPDIR: path.join(tmpRoot, "run-1"),
      PATH: childHome,
    };
    return { realHome, tmpRoot, env, base };
  }

  test("an environment under a temporary root that does not contain the account's home passes", () => {
    const { realHome, tmpRoot, env } = account();

    assert.deepEqual(isolationProblems(env, { tmpRoot, realHome }), []);
  });

  test("a HOME or a USERPROFILE equal to the real home is rejected, by name and also through a link to it", (t) => {
    const { tmpRoot, env } = account();
    // The real home is inside the temporary root here, so only the equality rule can tell it from a fresh directory.
    const inside = path.join(tmpRoot, "account-home");
    fs.mkdirSync(inside);

    assert.match(
      isolationProblems({ ...env, HOME: inside }, { tmpRoot, realHome: inside }).join("\n"),
      /HOME=.* is the real home of the account/,
    );
    assert.match(
      isolationProblems({ ...env, USERPROFILE: inside }, { tmpRoot, realHome: inside }).join("\n"),
      /USERPROFILE=.* is the real home of the account/,
    );
    assert.throws(
      () => assertIsolatedEnvironment({ ...env, HOME: inside }, { tmpRoot, realHome: inside }),
      /REFUSING TO RUN/,
    );
    const alias = path.join(tmpRoot, "alias-of-home");
    if (link(inside, alias, t)) {
      assert.match(
        isolationProblems({ ...env, HOME: alias }, { tmpRoot, realHome: inside }).join("\n"),
        /is the real home of the account/,
      );
    }
  });

  test("a temporary root that is the file system root is rejected", () => {
    const { realHome, env } = account();
    const fsRoot = path.parse(realHome).root;

    const problems = isolationProblems(env, { tmpRoot: fsRoot, realHome });

    assert.match(problems.join("\n"), /the temporary root .* is the file system root/);
  });

  test("a temporary root that is an ancestor of the real home, or the real home itself, is rejected", () => {
    const { realHome, env, base } = account();

    for (const tmpRoot of [base, path.dirname(realHome), realHome]) {
      const problems = isolationProblems(env, { tmpRoot, realHome });

      assert.match(
        problems.join("\n"),
        /the temporary root .* is the real home of the account or an ancestor of it/,
        tmpRoot,
      );
    }
  });

  test("a temporary root beside the real home, or below it only through a sibling, is not an ancestor", () => {
    const { realHome, env, tmpRoot } = account();

    assert.deepEqual(isolationProblems(env, { tmpRoot, realHome }), []);
    assert.deepEqual(
      isolationProblems(env, { tmpRoot, realHome: path.join(tmpRoot, "..", "account", "alice") }),
      [],
    );
  });

  test("the default reference is the account's real home from os.userInfo(): a child HOME equal to it throws", (t) => {
    const { env, tmpRoot } = account();
    const real = fs.realpathSync.native(os.userInfo().homedir);
    if (real.startsWith(fs.realpathSync.native(os.tmpdir())))
      return t.skip("the home of this account is itself under the temporary root");

    assert.throws(
      () => assertIsolatedEnvironment({ ...env, HOME: real, USERPROFILE: real }, { tmpRoot }),
      /is the real home of the account/,
    );
  });
});

describe("the guard covers where pipx keeps its interpreter (PIPX_HOME, XDG_*, LOCALAPPDATA, APPDATA), by platform", () => {
  /** A fake machine: a temporary root, a real home outside it, and a child environment that is isolated. */
  function machine(): { tmpRoot: string; realHome: string; env: NodeJS.ProcessEnv } {
    const rig = rigs.make();
    const base = fs.realpathSync.native(rig.root);
    const tmpRoot = path.join(base, "scratch");
    const realHome = path.join(base, "account", "alice");
    const childHome = path.join(tmpRoot, "run", "home");
    fs.mkdirSync(childHome, { recursive: true });
    fs.mkdirSync(realHome, { recursive: true });
    return { tmpRoot, realHome, env: { HOME: childHome, USERPROFILE: childHome, PATH: childHome } };
  }

  const NAMES = [
    "PIPX_HOME",
    "PIPX_BIN_DIR",
    "XDG_DATA_HOME",
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
    "XDG_CACHE_HOME",
    "LOCALAPPDATA",
    "APPDATA",
  ];

  for (const platform of ["win32", "linux", "darwin"] as const) {
    test(`${platform}: each of them set to a place under the real home fails, named by its variable`, () => {
      const { tmpRoot, realHome, env } = machine();

      for (const name of NAMES) {
        const problems = isolationProblems(
          { ...env, [name]: path.join(realHome, ".local", "share", "pipx") },
          { tmpRoot, realHome, platform },
        );

        assert.match(
          problems.join("\n"),
          new RegExp(`${name}=.* is not under the temporary root`),
          name,
        );
      }
    });
  }

  test("LOCALAPPDATA or PIPX_HOME set to the real home itself fails (the incident: the account's pipx venv would run)", () => {
    const { tmpRoot, realHome, env } = machine();

    for (const name of ["LOCALAPPDATA", "PIPX_HOME"]) {
      assert.throws(
        () =>
          assertIsolatedEnvironment(
            { ...env, [name]: realHome },
            { tmpRoot, realHome, platform: "win32" },
          ),
        new RegExp(`${name}=.* is not under the temporary root`),
        name,
      );
    }
  });

  test("a value under the temporary root passes for every one of them, and an unset one is not a problem", () => {
    const { tmpRoot, realHome, env } = machine();
    const inside = Object.fromEntries(NAMES.map((name) => [name, path.join(tmpRoot, "run", name)]));

    for (const platform of ["win32", "linux"] as const) {
      assert.deepEqual(
        isolationProblems({ ...env, ...inside }, { tmpRoot, realHome, platform }),
        [],
        platform,
      );
      assert.deepEqual(isolationProblems(env, { tmpRoot, realHome, platform }), [], platform);
    }
  });
});

describe("the guard reads a variable under every spelling on Windows and fails on two spellings of one variable", () => {
  function machine(): {
    tmpRoot: string;
    realHome: string;
    outside: string;
    env: NodeJS.ProcessEnv;
  } {
    const rig = rigs.make();
    const base = fs.realpathSync.native(rig.root);
    const tmpRoot = path.join(base, "scratch");
    const childHome = path.join(tmpRoot, "run", "home");
    fs.mkdirSync(childHome, { recursive: true });
    return {
      tmpRoot,
      realHome: path.join(base, "account", "alice"),
      outside: path.join(base, "account", "elsewhere"),
      env: { HOME: childHome, USERPROFILE: childHome, PATH: childHome },
    };
  }

  test("win32: `Temp`, `UserProfile` and `LocalAppData` are read as TEMP, USERPROFILE and LOCALAPPDATA", () => {
    const { tmpRoot, realHome, outside, env } = machine();
    const { USERPROFILE: _u, ...rest } = env;

    const problems = isolationProblems(
      { ...rest, UserProfile: realHome, Temp: outside, LocalAppData: outside },
      { tmpRoot, realHome, platform: "win32" },
    ).join("\n");

    assert.match(problems, /USERPROFILE=.* is the real home of the account/);
    assert.match(problems, /TEMP=.* is not under the temporary root/);
    assert.match(problems, /LOCALAPPDATA=.* is not under the temporary root/);
  });

  test("win32: a variable that appears with two spellings fails, even when both values are fine", () => {
    const { tmpRoot, realHome, env } = machine();
    const inside = path.join(tmpRoot, "run", "tmp");

    const problems = isolationProblems(
      {
        ...env,
        TEMP: inside,
        Temp: inside,
        Path: env["PATH"],
        LOCALAPPDATA: inside,
        LocalAppData: inside,
      },
      { tmpRoot, realHome, platform: "win32" },
    );

    assert.match(problems.join("\n"), /TEMP appears with 2 spellings \(TEMP, Temp\)/);
    assert.match(problems.join("\n"), /LOCALAPPDATA appears with 2 spellings/);
    assert.match(problems.join("\n"), /PATH appears with 2 spellings/);
  });

  test("win32: one spelling, whatever its case, is accepted when its value is isolated", () => {
    const { tmpRoot, realHome, env } = machine();
    const inside = path.join(tmpRoot, "run", "tmp");
    const { PATH: p, ...rest } = env;

    const problems = isolationProblems(
      { ...rest, Path: p, Temp: inside, tmp: inside, LocalAppData: inside },
      { tmpRoot, realHome, platform: "win32" },
    );

    assert.deepEqual(problems, []);
  });

  test("posix: names are case-sensitive, so `Temp` is not TEMP and two spellings are two variables", () => {
    const { tmpRoot, realHome, outside, env } = machine();
    const inside = path.join(tmpRoot, "run", "tmp");

    const problems = isolationProblems(
      { ...env, TEMP: inside, Temp: outside },
      { tmpRoot, realHome, platform: "linux" },
    );

    assert.deepEqual(problems, []);
  });
});

describe("the rig builds a child environment with ONE spelling of every variable it sets (Windows: Path and PATH)", () => {
  /** What a Windows process hands the rig once copied into a plain object: the system's own spellings. */
  const WINDOWS_PROCESS: NodeJS.ProcessEnv = {
    Path: "C:\\Windows\\system32;C:\\Real\\bin",
    SystemRoot: "C:\\Windows",
    ComSpec: "C:\\Windows\\system32\\cmd.exe",
    Temp: "C:\\Users\\real\\AppData\\Local\\Temp",
    TMP: "C:\\Users\\real\\AppData\\Local\\Temp",
    UserProfile: "C:\\Users\\real",
    LocalAppData: "C:\\Users\\real\\AppData\\Local",
  };
  const countOf = (env: NodeJS.ProcessEnv, name: string): string[] =>
    Object.keys(env).filter((key) => key.toUpperCase() === name.toUpperCase());

  test("win32: an environment with `Path`, given PATH, USERPROFILE, TEMP and LOCALAPPDATA, ends with exactly one key of each", () => {
    const { tmpRoot, realHome, home } = layoutOf();

    const env = buildRigEnvironment(
      WINDOWS_PROCESS,
      { home, root: tmpRoot },
      {
        PATH: path.join(tmpRoot, "stubs"),
        TEMP: tmpRoot,
        LOCALAPPDATA: path.join(tmpRoot, "local"),
      },
      "win32",
    );

    for (const name of ["PATH", "USERPROFILE", "HOME", "TEMP", "LOCALAPPDATA"]) {
      assert.equal(countOf(env, name).length, 1, `${name}: ${countOf(env, name).join(", ")}`);
    }
    assert.equal(env["PATH"], path.join(tmpRoot, "stubs"));
    assert.equal(env["Path"], undefined);
    assert.equal(env["USERPROFILE"], home);
    assert.equal(
      env["SystemRoot"],
      "C:\\Windows",
      "a variable the rig does not set is left as the system spells it",
    );
    assert.deepEqual(
      isolationProblems(env, {
        tmpRoot,
        realHome,
        platform: "win32",
        systemRoot: "C:\\Windows",
      }).filter((problem) => /spellings/.test(problem)),
      [],
    );
  });

  test("win32: an undefined value removes the variable under every spelling", () => {
    const { tmpRoot, home } = layoutOf();

    const env = buildRigEnvironment(
      WINDOWS_PROCESS,
      { home, root: tmpRoot },
      { TEMP: undefined, LocalAppData: undefined },
      "win32",
    );

    assert.deepEqual(countOf(env, "TEMP"), []);
    assert.deepEqual(countOf(env, "LOCALAPPDATA"), []);
  });

  test("the guard stays strict: an environment that really holds two spellings still fails", () => {
    const { tmpRoot, realHome, home } = layoutOf();
    const two: NodeJS.ProcessEnv = { HOME: home, USERPROFILE: home, Path: home, PATH: home };

    const problems = isolationProblems(two, { tmpRoot, realHome, platform: "win32" });

    assert.match(problems.join("\n"), /PATH appears with 2 spellings \(Path, PATH\)/);
    assert.throws(
      () => assertIsolatedEnvironment(two, { tmpRoot, realHome, platform: "win32" }),
      /REFUSING TO RUN/,
    );
  });

  test("posix: names are case-sensitive, so the rig keeps `Path` and `PATH` apart as the system does", () => {
    const { tmpRoot, home } = layoutOf();

    const env = buildRigEnvironment({ Path: "a" }, { home, root: tmpRoot }, { PATH: "b" }, "linux");

    assert.deepEqual(countOf(env, "PATH").sort(), ["PATH", "Path"]);
  });

  test("setEnvVariable on win32 replaces a differently spelled variable, and on linux it does not", () => {
    const win: NodeJS.ProcessEnv = { Temp: "x" };
    const posix: NodeJS.ProcessEnv = { Temp: "x" };

    setEnvVariable(win, "TEMP", "y", "win32");
    setEnvVariable(posix, "TEMP", "y", "linux");

    assert.deepEqual(win, { TEMP: "y" });
    assert.deepEqual(posix, { Temp: "x", TEMP: "y" });
  });

  test("the real rig's environment on this machine carries one spelling of PATH, HOME, USERPROFILE and every location", () => {
    const rig = rigs.make();
    const env = rig.env({ PATH: path.join(rig.root, "bin") });

    for (const name of ["PATH", "HOME", "USERPROFILE"])
      assert.equal(countOf(env, name).length, 1, name);
  });

  function layoutOf(): { tmpRoot: string; realHome: string; home: string } {
    const rig = rigs.make();
    const base = fs.realpathSync.native(rig.root);
    const tmpRoot = path.join(base, "scratch");
    const home = path.join(tmpRoot, "run", "home");
    fs.mkdirSync(home, { recursive: true });
    return { tmpRoot, realHome: path.join(base, "account", "alice"), home };
  }
});

describe("the guard rejects a fixture location outside the temporary root (MEMPALACE_PYTHON, MEMPALACE_PALACE_PATH, SHELL, sources)", () => {
  /** A fake machine: a temporary root and, beside it, an "account" directory that holds the files a test must never reach. */
  function machine(): {
    tmpRoot: string;
    realHome: string;
    env: NodeJS.ProcessEnv;
    account: string;
  } {
    const rig = rigs.make();
    const base = fs.realpathSync.native(rig.root);
    const tmpRoot = path.join(base, "scratch");
    const account = path.join(base, "account");
    const childHome = path.join(tmpRoot, "run", "home");
    fs.mkdirSync(childHome, { recursive: true });
    fs.mkdirSync(path.join(account, ".local", "pipx", "venvs", "mempalace", "bin"), {
      recursive: true,
    });
    const env: NodeJS.ProcessEnv = { HOME: childHome, USERPROFILE: childHome, PATH: childHome };
    return { tmpRoot, realHome: path.join(base, "elsewhere"), env, account };
  }

  const NAMES = [
    "MEMPALACE_PYTHON",
    "MEMPALACE_PALACE_PATH",
    "SHELL",
    "CLAUDE_PROJECTS_DIR",
    "GEMINI_TMP_DIR",
    "COPILOT_SESSIONS_DIR",
    "ANTIGRAVITY_HISTORY_FILE",
    "CREWRIG_USAGE_ROOT",
    "PIPX_HOME",
    "XDG_DATA_HOME",
  ];

  test("each of them, when set to a path outside the temporary root, is a problem named by its variable", () => {
    const { tmpRoot, realHome, env, account } = machine();

    for (const name of NAMES) {
      const problems = isolationProblems(
        {
          ...env,
          [name]: path.join(account, ".local", "pipx", "venvs", "mempalace", "bin", "python"),
        },
        { tmpRoot, realHome },
      );

      assert.match(
        problems.join("\n"),
        new RegExp(`${name}=.* is not under the temporary root`),
        name,
      );
    }
    assert.throws(
      () => assertIsolatedEnvironment({ ...env, SHELL: "/bin/zsh" }, { tmpRoot, realHome }),
      /SHELL=\/bin\/zsh is not under the temporary root/,
    );
  });

  test("a value under the temporary root passes, and a variable that is unset or empty is not a problem", () => {
    const { tmpRoot, realHome, env } = machine();
    const inside = path.join(tmpRoot, "run", "fixture");
    const all = Object.fromEntries(NAMES.map((name) => [name, inside]));

    assert.deepEqual(isolationProblems({ ...env, ...all }, { tmpRoot, realHome }), []);
    assert.deepEqual(
      isolationProblems({ ...env, SHELL: "", MEMPALACE_PYTHON: undefined }, { tmpRoot, realHome }),
      [],
    );
  });

  test("a link under the temporary root that leads to the account's file is outside it, by real path", (t) => {
    const { tmpRoot, realHome, env, account } = machine();
    const target = path.join(account, "secret-shell");
    fs.writeFileSync(target, "#!/bin/sh\n");
    const alias = path.join(tmpRoot, "run", "innocent-looking-shell");
    if (link(target, alias, t)) {
      const problems = isolationProblems({ ...env, SHELL: alias }, { tmpRoot, realHome });

      assert.match(problems.join("\n"), /SHELL=.* is not under the temporary root/);
    }
  });

  test("isUnderTemporaryRoot tells a fixture file from the account's, and the root itself is not under itself", () => {
    const { tmpRoot, account } = machine();

    assert.equal(isUnderTemporaryRoot(path.join(tmpRoot, "run", "f"), { tmpRoot }), true);
    assert.equal(isUnderTemporaryRoot(path.join(account, "f"), { tmpRoot }), false);
    assert.equal(isUnderTemporaryRoot(tmpRoot, { tmpRoot }), false);
    assert.equal(
      isUnderTemporaryRoot(path.join(tmpRoot, "..", "scratch-other", "f"), { tmpRoot }),
      false,
    );
  });
});

describe("a path that does not exist yet is judged through its nearest existing ancestor (Windows 8.3 short names, any platform)", () => {
  /**
   * A fake file system: the paths in `existing` exist; a path under `base/RUNNER~1` really lives under `base/runneradmin`
   * (the 8.3 short spelling of the user name), and `base/runneradmin/Temp/alias` is a link to `base/account/secret`.
   */
  function fakeVolume(): {
    base: string;
    realpath: (target: string) => string;
    tmpShort: string;
    tmpLong: string;
  } {
    const base = fs.realpathSync.native(rigs.make().root);
    const short = path.join(base, "RUNNER~1");
    const long = path.join(base, "runneradmin");
    const existing = new Set<string>([
      short,
      path.join(short, "Temp"),
      path.join(short, "Temp", "run"),
      path.join(short, "Temp", "alias"),
      long,
      path.join(long, "Temp"),
      path.join(long, "Temp", "run"),
      path.join(long, "Temp", "alias"),
      path.join(base, "account"),
      path.join(base, "account", "secret"),
    ]);
    const realpath = (target: string): string => {
      if (!existing.has(target)) {
        throw Object.assign(new Error(`ENOENT: ${target}`), { code: "ENOENT" });
      }
      const mapped = target.startsWith(short) ? long + target.slice(short.length) : target;
      const alias = path.join(long, "Temp", "alias");
      return mapped === alias || mapped.startsWith(alias + path.sep)
        ? path.join(base, "account", "secret") + mapped.slice(alias.length)
        : mapped;
    };
    return { base, realpath, tmpShort: path.join(short, "Temp"), tmpLong: path.join(long, "Temp") };
  }

  const env = (home: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
    HOME: home,
    USERPROFILE: home,
    PATH: home,
    ...extra,
  });

  test("a file that does not exist, under the short spelling, is under the temporary root given in the long one", () => {
    const { base, realpath, tmpShort, tmpLong } = fakeVolume();
    const home = path.join(tmpShort, "run");

    const problems = isolationProblems(
      env(home, {
        MEMPALACE_PYTHON: path.join(tmpShort, "run", "missing"),
        SHELL: path.join(tmpShort, "x"),
      }),
      { tmpRoot: tmpLong, realHome: path.join(base, "account"), realpath },
    );

    assert.deepEqual(problems, []);
    assert.equal(
      isUnderTemporaryRoot(path.join(tmpShort, "run", "missing"), { tmpRoot: tmpLong, realpath }),
      true,
    );
    assert.equal(
      isUnderTemporaryRoot(path.join(tmpLong, "run", "missing"), { tmpRoot: tmpShort, realpath }),
      true,
    );
  });

  test("a path that does not exist and lies outside the root is outside, whatever the spelling of the root", () => {
    const { base, realpath, tmpShort, tmpLong } = fakeVolume();

    for (const tmpRoot of [tmpShort, tmpLong]) {
      const problems = isolationProblems(
        env(path.join(tmpShort, "run"), {
          MEMPALACE_PYTHON: path.join(base, "account", "missing", "python"),
        }),
        { tmpRoot, realHome: path.join(base, "elsewhere"), realpath },
      );

      assert.match(
        problems.join("\n"),
        /MEMPALACE_PYTHON=.* is not under the temporary root/,
        tmpRoot,
      );
    }
    assert.equal(
      isUnderTemporaryRoot(path.join(base, "RUNNER~2", "x"), { tmpRoot: tmpLong, realpath }),
      false,
    );
  });

  test("a link under the short spelling that leads outside is outside, for the link and for a file that does not exist beneath it", () => {
    const { base, realpath, tmpShort, tmpLong } = fakeVolume();
    const alias = path.join(tmpShort, "alias");

    const problems = isolationProblems(
      env(path.join(tmpShort, "run"), {
        SHELL: alias,
        MEMPALACE_PALACE_PATH: path.join(alias, "new", "palace"),
      }),
      { tmpRoot: tmpLong, realHome: path.join(base, "elsewhere"), realpath },
    );

    assert.match(problems.join("\n"), /SHELL=.* is not under the temporary root/);
    assert.match(problems.join("\n"), /MEMPALACE_PALACE_PATH=.* is not under the temporary root/);
  });

  test("realOrResolved appends the missing tail to the real path of the nearest existing ancestor", () => {
    const { realpath, tmpShort, tmpLong } = fakeVolume();

    assert.equal(
      realOrResolved(path.join(tmpShort, "run", "a", "b"), realpath),
      path.join(tmpLong, "run", "a", "b"),
    );
    assert.equal(realOrResolved(path.join(tmpShort, "run"), realpath), path.join(tmpLong, "run"));
  });

  test("with the real file system: a dangling link is followed to its target, and a missing path keeps its tail", (t) => {
    const rig = rigs.make();
    const outside = path.join(rig.root, "account", "gone", "file");
    const alias = path.join(rig.root, "dangling");
    if (!link(outside, alias, t)) return;

    assert.equal(
      realOrResolved(alias),
      path.join(fs.realpathSync.native(rig.root), "account", "gone", "file"),
    );
    assert.equal(
      realOrResolved(path.join(rig.root, "no", "such", "tail")),
      path.join(fs.realpathSync.native(rig.root), "no", "such", "tail"),
    );
  });
});
