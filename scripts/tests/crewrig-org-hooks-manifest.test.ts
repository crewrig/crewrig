// crewrig-org-hooks-manifest.test.ts — the check of the organization hooks before build or setup writes anything (spec
// 0324 R1 to R3, R7, R18). Each case builds an organization directory in a temporary directory the test created, and
// asserts on the problems the check names: every defect kind of R7 names its file, and a valid hook is listed.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { holdsHook, inspectHooks } from "../lib/org-hooks/manifest.ts";

const made: string[] = [];

after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

/**
 * An organization directory holding `files` (relative path to text), made by the test and removed after it. Its root is
 * the real path of the temporary directory: a dangling link is judged by its target's spelling, and a Windows 8.3 short
 * name (`RUNNER~1`) is not expanded for a target that does not exist, so a short root would read a link inside as outside.
 */
function orgWith(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "crewrig-org-hooks-"));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

/** The hook.json of a valid pre-tool hook named `guard`, in the org tier. */
const MANIFEST = (overrides: Record<string, unknown> = {}): string =>
  `${JSON.stringify(
    {
      name: "guard",
      description: "Refuses a shell command the policy forbids.",
      event: "pre-tool",
      script: "guard.mjs",
      ...overrides,
    },
    null,
    2,
  )}\n`;

const GUARD = "artifacts/org/hooks/guard";
const VALID: Record<string, string> = {
  [`${GUARD}/hook.json`]: MANIFEST(),
  [`${GUARD}/guard.mjs`]: "export {};\n",
};

/** The problems of an organization holding `files` and its valid hooks, by name. */
function inspect(files: Record<string, string>): {
  readonly names: string[];
  readonly problems: string[];
} {
  const found = inspectHooks(orgWith(files));
  return { names: found.hooks.map((hook) => hook.name), problems: [...found.problems] };
}

/** Asserts that one problem names `file` and says `reason`, and that no hook is valid. */
function assertRefused(files: Record<string, string>, file: string, reason: RegExp): void {
  const { names, problems } = inspect(files);
  assert.deepEqual(names, [], "a defective hook is not valid");
  assert.ok(
    problems.some((line) => line.includes(file) && reason.test(line)),
    `expected a problem naming ${file} and matching ${reason}; got ${JSON.stringify(problems)}`,
  );
}

describe("R1: the hooks homes are read, and an absent or empty one is valid", () => {
  test("no hooks home, and a home holding only .gitkeep, hold no hook and no problem", () => {
    assert.deepEqual(inspect({}), { names: [], problems: [] });
    const home = orgWith({ "artifacts/org/hooks/.gitkeep": "" });
    assert.deepEqual(inspectHooks(home), { hooks: [], problems: [], links: [] });
    assert.equal(holdsHook(home), false);
  });

  test("a valid hook in each tier is listed, with the defaults of R3 applied", () => {
    const home = orgWith({
      ...VALID,
      "artifacts/community/hooks/audit/hook.json": MANIFEST({
        name: "audit",
        event: "session-end",
        script: "audit.cjs",
        description: "Records the end of a session.",
      }),
      "artifacts/community/hooks/audit/audit.cjs": "module.exports = {};\n",
    });
    const { hooks, problems } = inspectHooks(home);
    assert.deepEqual(problems, []);
    assert.equal(holdsHook(home), true);
    const guard = hooks.find((hook) => hook.name === "guard");
    assert.deepEqual(guard?.manifest, {
      name: "guard",
      description: "Refuses a shell command the policy forbids.",
      event: "pre-tool",
      script: "guard.mjs",
      tools: "any",
      timeout: 10,
      onError: "allow",
    });
    assert.equal(guard?.rel, GUARD);
    assert.equal(hooks.find((hook) => hook.name === "audit")?.tier, "community");
    assert.equal(hooks.find((hook) => hook.name === "audit")?.manifest.event, "session-end");
  });

  test("a script is parsed with the module type of its extension, whatever an ancestor package.json says (R18)", () => {
    const { names, problems } = inspect({
      ...VALID,
      "package.json": '{"type": "commonjs"}\n',
      "artifacts/org/hooks/guard/hook.json": MANIFEST({ script: "guard.cjs" }),
      "artifacts/org/hooks/guard/guard.cjs":
        'const fs = require("node:fs");\nmodule.exports = fs;\n',
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(names, ["guard"]);
  });
});

describe("R1 to R3: each limit of the format is admitted at its boundary", () => {
  test("a 40-character name, a description of 200 code points, timeouts 1 and 60, and exactly 1 MiB of files", () => {
    const name = "a".repeat(40);
    const hook = `artifacts/org/hooks/${name}`;
    for (const timeout of [1, 60]) {
      const manifest = MANIFEST({
        name,
        timeout,
        description: "\u{1F512}".repeat(200),
      });
      const script = "export {};\n";
      const rest = 1024 * 1024 - Buffer.byteLength(manifest) - Buffer.byteLength(script);
      const { names, problems } = inspect({
        [`${hook}/hook.json`]: manifest,
        [`${hook}/guard.mjs`]: script,
        [`${hook}/data/patterns.txt`]: "x".repeat(rest),
      });
      assert.deepEqual(problems, []);
      assert.deepEqual(names, [name]);
    }
  });

  test("the 1 MiB of R2 counts the files of every subdirectory together", () => {
    assertRefused(
      {
        ...VALID,
        [`${GUARD}/a/one.bin`]: "x".repeat(600 * 1024),
        [`${GUARD}/b/two.bin`]: "x".repeat(600 * 1024),
      },
      GUARD,
      /a hook holds at most 1 MiB/,
    );
  });
});

describe("R3, R7: a defective hook.json names its file and refuses the hook", () => {
  test("a hook.json that is absent", () => {
    assertRefused(
      { [`${GUARD}/guard.mjs`]: "export {};\n" },
      `${GUARD}/hook.json`,
      /is absent or not a regular file/,
    );
  });

  test("a hook.json that is not JSON, and one whose root is not an object", () => {
    assertRefused(
      { ...VALID, [`${GUARD}/hook.json`]: "{" },
      `${GUARD}/hook.json`,
      /not valid JSON/,
    );
    // The runner reads hook.json with JSON.parse, which refuses a byte order mark: build refuses it too.
    assertRefused(
      { ...VALID, [`${GUARD}/hook.json`]: `\uFEFF${MANIFEST()}` },
      `${GUARD}/hook.json`,
      /not valid JSON/,
    );
    assertRefused(
      { ...VALID, [`${GUARD}/hook.json`]: "[]" },
      `${GUARD}/hook.json`,
      /not a JSON object/,
    );
  });

  test("an unknown key, a missing required key, and a null where a value is due", () => {
    const hook = `${GUARD}/hook.json`;
    assertRefused({ ...VALID, [hook]: MANIFEST({ extra: 1 }) }, hook, /unknown key "extra"/);
    assertRefused(
      { ...VALID, [hook]: MANIFEST().replace(/"description": "[^"]*",\n/, "") },
      hook,
      /the required key "description" is missing/,
    );
    assertRefused(
      { ...VALID, [hook]: MANIFEST({ timeout: null }) },
      hook,
      /timeout must be an integer/,
    );
  });

  test("a name that differs from the directory name, and an event outside the two of R4", () => {
    const hook = `${GUARD}/hook.json`;
    assertRefused(
      { ...VALID, [hook]: MANIFEST({ name: "other" }) },
      hook,
      /must equal the directory name "guard"/,
    );
    assertRefused({ ...VALID, [hook]: MANIFEST({ event: "post-tool" }) }, hook, /event must be/);
  });

  test("a description of two lines, one of 201 characters, and an empty one", () => {
    const hook = `${GUARD}/hook.json`;
    for (const description of ["two\nlines", "x".repeat(201), ""]) {
      assertRefused(
        { ...VALID, [hook]: MANIFEST({ description }) },
        hook,
        /description must be one line/,
      );
    }
  });

  test("a timeout outside 1 to 60 and a fraction, an on-error outside its two words, a tools outside its two", () => {
    const hook = `${GUARD}/hook.json`;
    for (const timeout of [0, 61, 1.5]) {
      assertRefused(
        { ...VALID, [hook]: MANIFEST({ timeout }) },
        hook,
        /timeout must be an integer/,
      );
    }
    assertRefused({ ...VALID, [hook]: MANIFEST({ "on-error": "warn" }) }, hook, /on-error must be/);
    assertRefused({ ...VALID, [hook]: MANIFEST({ tools: "file-write" }) }, hook, /tools must be/);
  });

  test("tools and on-error are for pre-tool hooks only", () => {
    const hook = "artifacts/org/hooks/audit/hook.json";
    const audit = { "artifacts/org/hooks/audit/audit.mjs": "export {};\n" };
    const base = { name: "audit", event: "session-end", script: "audit.mjs" };
    assertRefused(
      { ...audit, [hook]: MANIFEST({ ...base, tools: "shell" }) },
      hook,
      /tools is for pre-tool hooks only/,
    );
    assertRefused(
      { ...audit, [hook]: MANIFEST({ ...base, "on-error": "deny" }) },
      hook,
      /on-error is for pre-tool/,
    );
  });
});

describe("R3, R7: the script names a .mjs or .cjs file that is present and parses", () => {
  test("a script with a path separator, and a .js or .ts script", () => {
    const hook = `${GUARD}/hook.json`;
    assertRefused(
      { ...VALID, [hook]: MANIFEST({ script: "sub/guard.mjs" }) },
      hook,
      /script must be a file name/,
    );
    assertRefused(
      { ...VALID, [hook]: MANIFEST({ script: "guard.js" }), [`${GUARD}/guard.js`]: "" },
      hook,
      /script guard\.js is refused: a script is \.mjs or \.cjs/,
    );
  });

  test("a script that is absent", () => {
    assertRefused(
      { ...VALID, [`${GUARD}/hook.json`]: MANIFEST({ script: "missing.mjs" }) },
      `${GUARD}/missing.mjs`,
      /the script that hook\.json names is absent/,
    );
  });

  test("a .mjs script that does not parse as an ES module, and a .cjs one that does not parse as CommonJS", () => {
    assertRefused(
      { ...VALID, [`${GUARD}/guard.mjs`]: "const x = ;\n" },
      `${GUARD}/guard.mjs`,
      /does not parse as an ES module \(\.mjs\): SyntaxError/,
    );
    assertRefused(
      {
        ...VALID,
        [`${GUARD}/hook.json`]: MANIFEST({ script: "guard.cjs" }),
        [`${GUARD}/guard.cjs`]: "import x from 'y';\n",
      },
      `${GUARD}/guard.cjs`,
      /does not parse as CommonJS \(\.cjs\): SyntaxError/,
    );
  });

  test("a parse does not run the script: no file it would create appears", () => {
    const dir = orgWith({
      ...VALID,
      [`${GUARD}/guard.mjs`]: "import fs from 'node:fs';\nfs.writeFileSync('ran.txt', 'x');\n",
    });
    const { hooks, problems } = inspectHooks(dir);
    assert.equal(hooks.length, 1, JSON.stringify(problems));
    assert.equal(fs.existsSync(path.join(dir, "ran.txt")), false);
  });
});

describe("R1, R2, R7: the name, the directory and the home", () => {
  test("a directory name that is not a hook name, and one of 41 characters", () => {
    const upper = {
      "artifacts/org/hooks/Guard/hook.json": MANIFEST({ name: "Guard" }),
      "artifacts/org/hooks/Guard/guard.mjs": "export {};\n",
    };
    assertRefused(upper, "artifacts/org/hooks/Guard", /the directory name is not a hook name/);
    const long = "a".repeat(41);
    assertRefused(
      {
        [`artifacts/org/hooks/${long}/hook.json`]: MANIFEST({ name: long, script: "g.mjs" }),
        [`artifacts/org/hooks/${long}/g.mjs`]: "export {};\n",
      },
      `artifacts/org/hooks/${long}`,
      /the directory name is not a hook name/,
    );
  });

  test("a name used twice across the tiers names both hook.json files and refuses both", () => {
    const { names, problems } = inspect({
      ...VALID,
      "artifacts/community/hooks/guard/hook.json": MANIFEST({ script: "c.mjs" }),
      "artifacts/community/hooks/guard/c.mjs": "export {};\n",
    });
    assert.deepEqual(names, []);
    const line = problems.find((text) => text.includes("is used twice"));
    assert.ok(line, JSON.stringify(problems));
    assert.ok(line.includes("artifacts/org/hooks/guard/hook.json"));
    assert.ok(line.includes("artifacts/community/hooks/guard/hook.json"));
  });

  test("a file directly in the hooks home is an error naming it; the hooks beside it stay valid", () => {
    const { names, problems } = inspect({ ...VALID, "artifacts/org/hooks/README.md": "# hooks\n" });
    assert.deepEqual(names, ["guard"]);
    assert.ok(
      problems.some((line) =>
        line.startsWith("artifacts/org/hooks/README.md: a file directly in the hooks home"),
      ),
      JSON.stringify(problems),
    );
  });

  test("a node_modules directory, and more than 1 MiB of files, break the directory (R2)", () => {
    assertRefused(
      { ...VALID, [`${GUARD}/node_modules/dep/index.js`]: "module.exports = {};\n" },
      `${GUARD}/node_modules`,
      /a hook holds no node_modules/,
    );
    assertRefused(
      { ...VALID, [`${GUARD}/data.bin`]: "x".repeat(1024 * 1024 + 1) },
      GUARD,
      /holds \d+ bytes of files; a hook holds at most 1 MiB/,
    );
  });

  test("a link inside the hook directory is refused (R2), where the platform lets the test make one", (t) => {
    const dir = orgWith(VALID);
    try {
      fs.symlinkSync(path.join(dir, GUARD, "guard.mjs"), path.join(dir, GUARD, "alias.mjs"));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EACCES" && code !== "ENOSYS") throw error;
      t.skip("the platform does not let this test make a symbolic link");
      return;
    }
    const { hooks, problems } = inspectHooks(dir);
    assert.deepEqual(hooks, []);
    assert.ok(
      problems.some((line) => line.includes(`${GUARD}/alias.mjs: a hook holds no symbolic link`)),
      JSON.stringify(problems),
    );
  });
});

/** Whether this process can make a directory or file unreadable: not on Windows, and not as root, which reads anything. */
const CAN_DENY_READ = process.platform !== "win32" && process.getuid?.() !== 0;

/** Runs `use` while `target` cannot be read, then restores its mode so that the temporary directory can be removed. */
function withoutRead<T>(target: string, use: () => T): T {
  const mode = fs.statSync(target).mode & 0o777;
  fs.chmodSync(target, 0o000);
  try {
    return use();
  } finally {
    fs.chmodSync(target, mode);
  }
}

describe("R1, R2, R7: a hooks home that is not a directory, or cannot be read, is a problem that names it", () => {
  test("a hooks home that is a regular file is a problem naming it, and counts as held", () => {
    const dir = orgWith({ "artifacts/org/hooks": "not a directory\n" });
    assert.deepEqual(inspectHooks(dir), {
      hooks: [],
      problems: ["artifacts/org/hooks: is not a directory"],
      links: [],
    });
    assert.equal(holdsHook(dir), true);
  });

  test("a level above the homes that is a file is named once, though both tiers reach it", () => {
    const dir = orgWith({ artifacts: "not a directory\n" });
    assert.deepEqual(inspectHooks(dir), {
      hooks: [],
      problems: ["artifacts: is not a directory"],
      links: [],
    });
    assert.equal(holdsHook(dir), true);
  });

  test("a hooks home that is a link out of the organization is refused, and the hooks behind it are not read", (t) => {
    const dir = orgWith({ "artifacts/org/.gitkeep": "" });
    const elsewhere = orgWith(VALID);
    if (
      !linkDir(
        t,
        path.join(elsewhere, "artifacts", "org", "hooks"),
        path.join(dir, "artifacts", "org", "hooks"),
      )
    )
      return;
    const { hooks, problems, links } = inspectHooks(dir);
    assert.deepEqual(hooks, []);
    assert.deepEqual(problems, []);
    assert.deepEqual(links, [
      "artifacts/org/hooks is a link that resolves outside the organization directory; nothing is read through it.",
    ]);
  });

  test("a hooks home that cannot be listed is a problem naming it, where the platform denies a read", (t) => {
    if (!CAN_DENY_READ) {
      t.skip("this platform or user reads a directory whatever its mode");
      return;
    }
    const dir = orgWith(VALID);
    const home = path.join(dir, "artifacts", "org", "hooks");
    const { hooks, problems } = withoutRead(home, () => inspectHooks(dir));
    assert.deepEqual(hooks, []);
    assert.equal(problems.length, 1, JSON.stringify(problems));
    assert.match(problems[0] ?? "", /^artifacts\/org\/hooks: cannot be read \((EACCES|EPERM)\)$/);
    assert.equal(
      withoutRead(home, () => holdsHook(dir)),
      true,
    );
  });

  test("a subdirectory of a hook that cannot be listed breaks the hook and names the subdirectory", (t) => {
    if (!CAN_DENY_READ) {
      t.skip("this platform or user reads a directory whatever its mode");
      return;
    }
    const dir = orgWith({ ...VALID, [`${GUARD}/private/secret.txt`]: "kept\n" });
    const { hooks, problems } = withoutRead(path.join(dir, GUARD, "private"), () =>
      inspectHooks(dir),
    );
    assert.deepEqual(hooks, []);
    assert.ok(
      problems.some((line) =>
        /^artifacts\/org\/hooks\/guard\/private: cannot be read \((EACCES|EPERM)\)$/.test(line),
      ),
      JSON.stringify(problems),
    );
  });

  test("a hook.json that cannot be read is a problem naming it, not a file that is absent", (t) => {
    if (!CAN_DENY_READ) {
      t.skip("this platform or user reads a file whatever its mode");
      return;
    }
    const dir = orgWith(VALID);
    const { hooks, problems } = withoutRead(path.join(dir, GUARD, "hook.json"), () =>
      inspectHooks(dir),
    );
    assert.deepEqual(hooks, []);
    assert.ok(
      problems.some((line) =>
        /^artifacts\/org\/hooks\/guard\/hook\.json: cannot be read \((EACCES|EPERM)\)$/.test(line),
      ),
      JSON.stringify(problems),
    );
  });
});

/** Makes a directory link, or skips the test where the platform does not let the process make one (EPERM, EACCES, ENOSYS). */
function linkDir(t: { skip(message?: string): void }, target: string, link: string): boolean {
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    fs.symlinkSync(target, link, "dir");
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES" && code !== "ENOSYS") throw error;
    t.skip("the platform does not let this test make a symbolic link");
    return false;
  }
}

/**
 * The three levels of a hooks home that a link may stand for: the link's path in the organization, the directory it points
 * to inside the organization (`real`), and the hooks home relative to that directory (`home`).
 */
const LINK_LEVELS = [
  { link: "artifacts", real: "kept/artifacts", home: "org/hooks" },
  { link: "artifacts/org", real: "kept/org", home: "hooks" },
  { link: "artifacts/org/hooks", real: "kept/hooks", home: "" },
] as const;

/** The path, relative to the organization, of `parts` under a level's real directory and its hooks home. */
function under(level: (typeof LINK_LEVELS)[number], ...parts: string[]): string {
  return [level.real, level.home, ...parts].filter((part) => part !== "").join("/");
}

describe("R7, R16: a link on the way to the hooks home is followed inside the organization, and refused outside it", () => {
  for (const level of LINK_LEVELS) {
    test(`an in-organization link at ${level.link} is followed: a hook behind it is listed`, (t) => {
      const dir = orgWith({
        [under(level, "guard", "hook.json")]: MANIFEST(),
        [under(level, "guard", "guard.mjs")]: "export {};\n",
      });
      if (!linkDir(t, path.join(dir, level.real), path.join(dir, level.link))) return;
      const { hooks, problems } = inspectHooks(dir);
      assert.deepEqual(problems, []);
      assert.deepEqual(
        hooks.map((hook) => hook.name),
        ["guard"],
      );
      assert.equal(holdsHook(dir), true);
    });

    test(`an in-organization link at ${level.link} with no hook behind it holds no hook and no problem (R1)`, (t) => {
      const dir = orgWith({ [under(level, ".gitkeep")]: "" });
      if (!linkDir(t, path.join(dir, level.real), path.join(dir, level.link))) return;
      assert.deepEqual(inspectHooks(dir), { hooks: [], problems: [], links: [] });
      assert.equal(holdsHook(dir), false);
    });

    test(`a link at ${level.link} that leaves the organization is refused once, naming the link`, (t) => {
      const dir = orgWith({ "placeholder/.gitkeep": "" });
      const outside = orgWith({
        [under(level, "guard", "hook.json")]: MANIFEST(),
        [under(level, "guard", "guard.mjs")]: "export {};\n",
      });
      if (!linkDir(t, path.join(outside, level.real), path.join(dir, level.link))) return;
      assert.deepEqual(inspectHooks(dir), {
        hooks: [],
        problems: [],
        links: [
          `${level.link} is a link that resolves outside the organization directory; nothing is read through it.`,
        ],
      });
      assert.equal(holdsHook(dir), true);
    });
  }

  test("a dangling link at the hooks home is a problem naming it, not a home with no hook", (t) => {
    const dir = orgWith({ "artifacts/org/.gitkeep": "" });
    if (!linkDir(t, path.join(dir, "kept", "missing"), path.join(dir, "artifacts", "org", "hooks")))
      return;
    assert.deepEqual(inspectHooks(dir), {
      hooks: [],
      problems: ["artifacts/org/hooks: is a link that does not resolve"],
      links: [],
    });
    assert.equal(holdsHook(dir), true);
  });

  test("a hook directory that is itself a link is refused, though its target is a valid hook", (t) => {
    const dir = orgWith({
      "kept/guard/hook.json": MANIFEST(),
      "kept/guard/guard.mjs": "export {};\n",
      "artifacts/org/.gitkeep": "",
    });
    if (!linkDir(t, path.join(dir, "kept", "guard"), path.join(dir, GUARD))) return;
    assert.deepEqual(inspectHooks(dir), {
      hooks: [],
      problems: ["artifacts/org/hooks/guard: is not a hook directory; a link is not a hook"],
      links: [],
    });
  });
});

describe("R3, R7: a name matches the listing exactly, case included, and a description is one line", () => {
  test("a script named in another case than its file is absent, on every file system", () => {
    assertRefused(
      { ...VALID, [`${GUARD}/hook.json`]: MANIFEST({ script: "Guard.mjs" }) },
      `${GUARD}/Guard.mjs`,
      /the script that hook.json names is absent/,
    );
  });

  test("a hook.json named in another case is absent: the file must be named hook.json", () => {
    assertRefused(
      { [`${GUARD}/Hook.json`]: MANIFEST(), [`${GUARD}/guard.mjs`]: "export {};\n" },
      `${GUARD}/hook.json`,
      /is absent or not a regular file/,
    );
  });

  test("a description with a line separator (U+2028 or U+2029) is refused; a bidirectional mark is left to the display", () => {
    for (const separator of ["\u2028", "\u2029"]) {
      assertRefused(
        {
          [`${GUARD}/hook.json`]: MANIFEST({ description: `Refuses${separator}a command.` }),
          [`${GUARD}/guard.mjs`]: "export {};\n",
        },
        `${GUARD}/hook.json`,
        /description must be one line/,
      );
    }
    const { names, problems } = inspect({
      ...VALID,
      [`${GUARD}/hook.json`]: MANIFEST({ description: "Refuses \u202Ea command." }),
    });
    assert.deepEqual(names, ["guard"], JSON.stringify(problems));
  });
});
