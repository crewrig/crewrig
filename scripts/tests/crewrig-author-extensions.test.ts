// crewrig-author-extensions.test.ts — `node crewrig author pack` and `author lock` (spec 0332 R6, R9 to R13 and the
// scenarios). The command runs from a version root extracted from the manifest-only archive, and the artifact is read back
// with the tests' independent tar reader.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import {
  canSymlink,
  disposeSandboxes,
  makeOrg,
  makeSandbox,
  put,
  sha,
  treeSnapshot,
  type Sandbox,
} from "./lib/author-rig.ts";
import {
  LOCK,
  artifactPath,
  author,
  declarations,
  entry,
  extension,
  json,
  lockOf,
  manifestOf,
  organization,
  packedFiles,
} from "./lib/author-extension-rig.ts";
import { readTarGz } from "./lib/tar-reader.ts";

afterEach(() => disposeSandboxes());

const X = "${extensionRoot}";
const readLock = (org: string): string => fs.readFileSync(path.join(org, LOCK), "utf8");
const lockedExtensions = (text: string): Record<string, unknown> =>
  (JSON.parse(text) as { extensions: Record<string, unknown> }).extensions;
const exists = (org: string, file: string): boolean => fs.existsSync(artifactPath(org, file));
const ok = (sb: Sandbox, org: string, args: readonly string[]) => {
  const run = author(sb, org, args);
  assert.equal(run.code, 0, run.out);
  return run;
};

describe("spec 0332 scenarios", () => {
  test("check, pack, then lock records the artifact's name, tag and digest", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo"),
      declarations({ assistants: ["claude", "gemini"] }),
    );

    ok(sb, org, ["check"]);
    ok(sb, org, ["pack"]);
    ok(sb, org, ["lock", "demo"]);

    const digest = createHash("sha256")
      .update(fs.readFileSync(artifactPath(org, "demo-1.0.0.tgz")))
      .digest("hex");
    assert.deepEqual(JSON.parse(readLock(org)), {
      schemaVersion: 1,
      extensions: { demo: entry("demo", "1.0.0", { sha256: digest }) },
    });
  });

  test("with no extension, pack says so in one line, exits 0 and writes nothing", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb);
    const before = treeSnapshot(org);

    ok(sb, org, ["check"]);
    const run = ok(sb, org, ["pack"]);

    assert.equal(run.out.trimEnd().split("\n").length, 1, run.out);
    assert.deepEqual(treeSnapshot(org), before);
  });

  test("a dependency left outside: exit 1 naming extension, file and package, and no artifact at all", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("aaa"),
      extension("zzz", { files: { "dist/index.js": 'import "left-pad";\n' } }),
    );

    const run = author(sb, org, ["pack"]);

    assert.equal(run.code, 1, run.out);
    for (const part of ["zzz", "dist/index.js", "left-pad"])
      assert.ok(run.out.includes(part), run.out);
    assert.ok(!exists(org, "aaa-1.0.0.tgz"), "no artifact of the other extension either");
  });

  test("a launched file that is not built is an error for pack", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo", { files: { "dist/index.js": null } }));

    const run = author(sb, org, ["pack"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /dist\/index\.js/);
    assert.ok(!exists(org, "demo-1.0.0.tgz"));
  });

  test("lock without an artifact names it and changes nothing, for any of the names", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("aaa"), extension("zzz"), lockOf({}));
    ok(sb, org, ["pack", "aaa"]);
    const before = readLock(org);

    const run = author(sb, org, ["lock", "aaa", "zzz"]);

    assert.equal(run.code, 1, run.out);
    assert.match(run.out, /zzz-1\.0\.0\.tgz/);
    assert.equal(readLock(org), before);
  });

  test("a removed extension: check reports the stale entry, lock removes it, the policy stays accepted", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      declarations({ removal: { byName: { gone: "auto" } } }),
      lockOf({ gone: entry("gone") }),
    );

    assert.equal(author(sb, org, ["check"]).code, 1);
    ok(sb, org, ["lock", "gone"]);

    assert.deepEqual(lockedExtensions(readLock(org)), {});
    ok(sb, org, ["check"]);
  });
});

describe("spec 0332 R6: lock", () => {
  test("leaves the other entries unchanged and is byte-identical when run again", () => {
    const sb = makeSandbox();
    const other = entry("other", "1.0.0", { sha256: sha("other") });
    const org = organization(sb, extension("demo"), extension("other"), lockOf({ other }));
    ok(sb, org, ["pack", "demo"]);

    ok(sb, org, ["lock", "demo"]);
    const first = readLock(org);
    ok(sb, org, ["lock", "demo"]);

    assert.deepEqual(lockedExtensions(first)["other"], other);
    assert.equal(readLock(org), first);
  });

  test("a name that neither the lock nor an extension holds is a usage error", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"));

    const run = author(sb, org, ["lock", "ghost"]);

    assert.equal(run.code, 2, run.out);
    assert.ok(!fs.existsSync(path.join(org, LOCK)));
  });
});

describe("spec 0332 R10: the artifact", () => {
  test("holds the listed files, every launched file and what they load, and nothing else", () => {
    const sb = makeSandbox();
    const manifest = {
      mcpServers: { main: { command: "node", args: [`${X}/out/server.js`] } },
      claude: { lsp: { ts: { command: "node", args: [`${X}/lsp/server.cjs`] } } },
      hooks: [{ id: "h", event: "UserPromptSubmit", command: `node "${X}/scripts/hook.js"` }],
      context: { source: "CONTEXT.md" },
    };
    const org = organization(
      sb,
      extension("demo", {
        manifest,
        files: {
          "dist/index.js": null,
          "out/server.js": 'import "../lib/helper.js";\n',
          "lib/helper.js": "export {};\n",
          "lsp/server.cjs": 'require("./d");\n',
          "lsp/d/package.json": '{"main":"m.js"}',
          "lsp/d/m.js": "",
          "scripts/hook.js": "export {};\n",
          "hooks/extra.json": "{}",
          "CONTEXT.md": "c\n",
          "commands/c.md": "c\n",
          "skills/s/SKILL.md": "s\n",
          "skills/s/node_modules/x/i.js": "",
          "agents/a.md": "a\n",
          "node_modules/dep/index.js": "",
          "src/server.ts": "export {};\n",
          "README.md": "r\n",
          "lib/unused.js": "",
        },
      }),
    );

    ok(sb, org, ["pack"]);

    assert.deepEqual(packedFiles(org, "demo-1.0.0.tgz"), [
      "./CONTEXT.md",
      "./agents/a.md",
      "./commands/c.md",
      "./extension.json",
      "./hooks/extra.json",
      "./lib/helper.js",
      "./lsp/d/m.js",
      "./lsp/d/package.json",
      "./lsp/server.cjs",
      "./out/server.js",
      "./package.json",
      "./scripts/hook.js",
      "./skills/s/SKILL.md",
    ]);
    for (const record of readTarGz(artifactPath(org, "demo-1.0.0.tgz"))) {
      assert.ok(record.path.startsWith("./"), record.path);
    }
  });

  test("an extension that launches nothing is packaged whatever its files import", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: { mcpServers: undefined },
        files: { "dist/index.js": 'import "left-pad";\n' },
      }),
    );

    ok(sb, org, ["pack"]);

    assert.deepEqual(packedFiles(org, "demo-1.0.0.tgz"), ["./extension.json", "./package.json"]);
  });

  test("replaces an existing artifact of the same name, and ignores the assistants", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo", { manifest: { assistants: ["gemini"] } }));
    put(org, "dist/extensions/demo-1.0.0.tgz", "old");

    ok(sb, org, ["pack"]);

    assert.ok(packedFiles(org, "demo-1.0.0.tgz").includes("./dist/index.js"));
    assert.deepEqual(fs.readdirSync(path.join(org, "dist", "extensions")), ["demo-1.0.0.tgz"]);
  });
});

describe("spec 0332 R10 (review i1): links and the archive", () => {
  // Review i1-F1: a link on the way to a listed file is never followed, so its target is not packed.
  const LINKED: readonly (readonly [string, Record<string, unknown>, string, string])[] = [
    [
      "a context source through a linked directory",
      { context: { source: "docs/secret.md" } },
      "docs",
      "secret.md",
    ],
    [
      "a commands location through a linked directory",
      { commands: { location: "cmd/" } },
      "cmd",
      "secret.md",
    ],
    [
      "a nested skills location through a linked directory",
      { skills: { location: "a/b/" } },
      "a",
      "b/secret.md",
    ],
  ];
  for (const [title, members, link, inside] of LINKED) {
    test(`${title} is refused, and nothing beneath the link is packed`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
      const org = organization(sb, extension("demo", { manifest: members }));
      const outside = sb.dir("outside");
      fs.mkdirSync(path.dirname(path.join(outside, inside)), { recursive: true });
      fs.writeFileSync(path.join(outside, inside), "outside secret\n");
      fs.symlinkSync(outside, path.join(org, "extensions/org/demo", link), "dir");

      const run = author(sb, org, ["pack"]);

      assert.equal(run.code, 1, run.out);
      assert.ok(!exists(org, "demo-1.0.0.tgz"), "no artifact is written");
    });
  }

  // Review i1-F2: a directory main is followed to the file that Node.js loads, and no root index is needed for it.
  test("a directory main is packed with the file that Node.js loads", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: { mcpServers: { main: { command: "node", args: [`${X}/dist/index.cjs`] } } },
        files: {
          "dist/index.js": null,
          "dist/index.cjs": 'module.exports = require("./d");\n',
          "dist/d/package.json": '{"main":"lib"}\n',
          "dist/d/lib/index.js": "module.exports = 1;\n",
          "dist/d/index.js": "module.exports = 2;\n",
        },
      }),
    );

    ok(sb, org, ["pack"]);

    assert.ok(packedFiles(org, "demo-1.0.0.tgz").includes("./dist/d/lib/index.js"));
  });

  test("a directory main with no index beside it is accepted and packed", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: { mcpServers: { main: { command: "node", args: [`${X}/dist/index.cjs`] } } },
        files: {
          "dist/index.js": null,
          "dist/index.cjs": 'module.exports = require("./d");\n',
          "dist/d/package.json": '{"main":"lib"}\n',
          "dist/d/lib/index.js": "module.exports = 1;\n",
        },
      }),
    );

    ok(sb, org, ["pack"]);

    assert.ok(packedFiles(org, "demo-1.0.0.tgz").includes("./dist/d/lib/index.js"));
  });

  // Review i2-F2: require("..") and require(".") name the directory, as Node.js reads them, even beside a file of the same name.
  test("a parent or current directory require beside a file of the same name packs the file Node.js loads", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: { mcpServers: { main: { command: "node", args: [`${X}/dist/lib/sub/a.cjs`] } } },
        files: {
          "dist/lib/sub/a.cjs": 'module.exports = [require(".."), require("./b.cjs")];\n',
          // Review i3-F4: b.cjs is loaded, so the scan reads its `require(".")`, which must pick sub/index.js, not sub.js.
          "dist/lib/sub/b.cjs": 'module.exports = require(".");\n',
          "dist/lib/sub/index.js": "module.exports = 3;\n",
          "dist/lib/sub.js": "module.exports = 4;\n",
          "dist/lib/index.js": "module.exports = 2;\n",
          "dist/lib.js": "module.exports = 1;\n",
        },
      }),
    );

    ok(sb, org, ["pack"]);

    const packed = packedFiles(org, "demo-1.0.0.tgz");
    assert.ok(packed.includes("./dist/lib/index.js"), packed.join(" "));
    assert.ok(packed.includes("./dist/lib/sub/index.js"), packed.join(" "));
    assert.ok(!packed.includes("./dist/lib/sub.js"), packed.join(" "));
  });

  test("a parent require of a directory with no file beside it packs the directory's index", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: { mcpServers: { main: { command: "node", args: [`${X}/dist/lib/sub/a.cjs`] } } },
        files: {
          "dist/lib/sub/a.cjs": 'module.exports = require("..");\n',
          "dist/lib/index.js": "module.exports = 2;\n",
        },
      }),
    );

    ok(sb, org, ["pack"]);

    assert.ok(packedFiles(org, "demo-1.0.0.tgz").includes("./dist/lib/index.js"));
  });

  // Review i1-F4: the warnings of the check are printed by pack too, so a run of pack alone shows them.
  test("pack prints the warnings of the check, each naming its file and line", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        files: {
          "dist/index.js":
            'const name = process.argv[2];\nawait import(name);\ntry { await import("left-pad"); } catch {}\nexport {};\n',
        },
      }),
    );

    const run = ok(sb, org, ["pack"]);

    assert.match(run.out, /WARN\s+extensions\/org\/demo\/dist\/index\.js:2 \[specifier\]/, run.out);
    assert.match(run.out, /WARN\s+extensions\/org\/demo\/dist\/index\.js:3 \[specifier\]/, run.out);
  });
});

describe("spec 0332 R12: refusal before writing", () => {
  const broken = () => extension("broken", { manifest: { version: "x" } });
  const REFUSING: readonly (readonly [string, Record<string, string>[]])[] = [
    ["declarations in error", [extension("demo"), declarations({ schemaVersion: 2 })]],
    ["a lock of the wrong shape", [extension("demo"), lockOf({}, { extra: 1 })]],
    ["a selected extension in error", [extension("demo", { manifest: { claude: { bin: "b" } } })]],
  ];
  for (const [title, maps] of REFUSING) {
    test(`${title}: pack and lock exit 1 and write nothing`, () => {
      const sb = makeSandbox();
      const org = organization(sb, ...maps);
      put(org, "dist/extensions/demo-1.0.0.tgz", "old");
      const before = treeSnapshot(org);

      assert.equal(author(sb, org, ["pack", "demo"]).code, 1);
      assert.equal(author(sb, org, ["lock", "demo"]).code, 1);

      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("an error of an unselected extension or lock entry blocks neither command", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"), broken(), lockOf({ gone: entry("gone") }));

    ok(sb, org, ["pack", "demo"]);
    ok(sb, org, ["lock", "demo"]);
  });

  test("a link entry that names no selected extension blocks neither command", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
    const org = organization(sb, extension("demo"));
    fs.symlinkSync(sb.dir("elsewhere"), path.join(org, "extensions/org/linked"), "dir");

    ok(sb, org, ["pack", "demo"]);
    ok(sb, org, ["lock", "demo"]);
  });

  test("the version comparison does not block pack", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, { ...declarations(), ...extension("demo") }, { git: true });
    fs.appendFileSync(path.join(org, "extensions/org/demo/dist/index.js"), "// changed\n");

    ok(sb, org, ["pack"]);
  });
});

describe("spec 0332 R9, R13: no code of the extension runs, and the command conventions", () => {
  test("check, pack and lock run no script, and change only dist/extensions and the lock", () => {
    const sb = makeSandbox();
    const marker = path.join(sb.dir("marker"), "ran");
    const trip = `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(marker)}, "x");\n`;
    const write = `node -e "require('fs').writeFileSync(${JSON.stringify(marker).replaceAll('"', "'")}, 'x')"`;
    const scripts = Object.fromEntries(
      ["preinstall", "install", "prepare", "prepack", "postpack", "build"].map((s) => [s, write]),
    );
    const org = organization(
      sb,
      extension("demo", {
        files: {
          "dist/index.js": trip,
          "package.json": json({ version: "1.0.0", type: "module", scripts }),
        },
      }),
    );
    const before = treeSnapshot(org, ["dist"]);

    ok(sb, org, ["check"]);
    ok(sb, org, ["pack"]);
    ok(sb, org, ["lock", "demo"]);

    assert.ok(!fs.existsSync(marker), "a script of the extension ran");
    const after = treeSnapshot(org, ["dist"]);
    delete after[LOCK];
    assert.deepEqual(after, before);
  });

  test("--org-dir names the organization directory from elsewhere", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"));

    ok(sb, sb.dir("cwd"), ["pack", "--org-dir", org]);

    assert.ok(exists(org, "demo-1.0.0.tgz"));
  });

  const USAGE: readonly (readonly [string, readonly string[]])[] = [
    ["pack with an unknown name", ["pack", "ghost"]],
    ["pack with an unknown option", ["pack", "--force"]],
    ["pack with --org-dir twice", ["pack", "--org-dir", ".", "--org-dir", "."]],
    ["lock without a name", ["lock"]],
    ["lock with an unknown option", ["lock", "demo", "--all"]],
  ];
  for (const [title, args] of USAGE) {
    test(`${title} is a usage error that writes nothing`, () => {
      const sb = makeSandbox();
      const org = organization(sb, extension("demo"));
      const before = treeSnapshot(org);

      const run = author(sb, org, args);

      assert.equal(run.code, 2, run.out);
      assert.deepEqual(treeSnapshot(org), before);
    });
  }

  test("a dist/ that is a link out of the organization directory is refused", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
    const org = organization(sb, extension("demo", { manifest: manifestOf("demo") }));
    const outside = sb.dir("outside");
    fs.symlinkSync(outside, path.join(org, "dist"), "dir");

    const run = author(sb, org, ["pack"]);

    assert.equal(run.code, 1, run.out);
    assert.deepEqual(fs.readdirSync(outside), []);
  });
});
