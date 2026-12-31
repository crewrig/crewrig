// crewrig-author-extension-check.test.ts — `node crewrig author check` on organization extensions (spec 0332 R1 to R5, R7,
// R8, R11 launched commands). Real organization directories and git repositories; no code of an extension runs.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, test } from "node:test";

import {
  WINDOWS,
  canSymlink,
  commitAll,
  disposeSandboxes,
  git,
  makeOrg,
  makeSandbox,
  put,
  skillFiles,
  type Sandbox,
} from "./lib/author-rig.ts";
import {
  DECLARATIONS,
  LOCK,
  author,
  checkJson,
  declarations,
  entry,
  extension,
  json,
  lockOf,
  manifestOf,
  organization,
  type ExtensionOptions,
  type Found,
  type Members,
} from "./lib/author-extension-rig.ts";

afterEach(() => disposeSandboxes());

const errors = (findings: readonly Found[]): Found[] =>
  findings.filter((finding) => finding.severity === "error");

/** One run on an organization holding `demo` and the given file maps; asserts that an error matches `pattern`. */
function expectError(pattern: RegExp, ...maps: Record<string, string>[]): void {
  const sb = makeSandbox();
  const run = checkJson(sb, organization(sb, extension("demo"), ...maps));
  assert.equal(run.code, 1, run.out);
  const text = errors(run.findings)
    .map((f) => `${f.file}: ${f.message}`)
    .join("\n");
  assert.match(text, pattern, run.out);
}

function expectClean(...maps: Record<string, string>[]): void {
  const sb = makeSandbox();
  const run = checkJson(sb, organization(sb, ...maps));
  assert.deepEqual(run.findings, [], run.out);
  assert.equal(run.code, 0, run.out);
}

describe("spec 0332 R1 to R4: the declarations", () => {
  const publication = (extra: Members) => ({
    publication: { forge: "github", host: "github.com", repository: "acme/ext", ...extra },
  });
  const BAD: readonly (readonly [string, Members])[] = [
    ["schemaVersion 2", { schemaVersion: 2 }],
    ["schemaVersion as text", { schemaVersion: "1" }],
    ["no publication", { publication: undefined }],
    ["an unknown forge", publication({ forge: "bitbucket" })],
    ["no host", publication({ host: undefined })],
    ["a host with a path", publication({ host: "github.com/acme" })],
    ["an ill-typed repository", publication({ repository: 3 })],
    ["a member publication does not name", publication({ token: "x" })],
    ["a member the spec does not name", { extra: true }],
    ["an empty assistants list", { assistants: [] }],
    ["an unknown assistant", { assistants: ["claude", "cursor"] }],
    ["a repeated assistant", { assistants: ["claude", "claude"] }],
    ["forced that is not a list", { forced: "demo" }],
    ["a forced name that no extension holds", { forced: ["ghost"] }],
    ["an unknown default policy", { removal: { default: "delete" } }],
    ["an unknown policy by name", { removal: { byName: { gone: "never" } } }],
    ["a member removal does not name", { removal: { other: "ask" } }],
  ];
  for (const [title, extra] of BAD) {
    test(`${title} is an error`, () => {
      expectError(/crewrig-extensions\.json/, declarations(extra));
    });
  }

  test("every optional member, a GitLab subgroup path and a removed name under byName are accepted", () => {
    expectClean(
      extension("demo", { manifest: { assistants: ["copilot"] } }),
      declarations({
        publication: { forge: "gitlab", host: "gitlab.acme.test", repository: "a/b/c" },
        assistants: ["claude", "gemini"],
        forced: ["demo"],
        removal: { default: "ask", byName: { demo: "auto", gone: "report" } },
      }),
    );
  });

  test("they are required once an organization extension exists", () => {
    const sb = makeSandbox();
    const run = checkJson(sb, makeOrg(sb, extension("demo")));

    assert.equal(run.code, 1, run.out);
    assert.ok(
      errors(run.findings).some((f) => f.file === DECLARATIONS),
      run.out,
    );
  });

  for (const [title, value] of [
    ["empty", []],
    ["with an unknown value", ["cursor"]],
    ["with a repeat", ["gemini", "gemini"]],
  ] as const) {
    test(`an extension's own assistants list ${title} is an error (R2)`, () => {
      expectError(/demo2.*assistants/, extension("demo2", { manifest: { assistants: value } }));
    });
  }
});

describe("spec 0332 R5, R7: the lock", () => {
  const BAD: readonly (readonly [string, Record<string, string>])[] = [
    ["schemaVersion 2", lockOf({}, { schemaVersion: 2 })],
    ["a member the spec does not name", lockOf({}, { extra: 1 })],
    ["no extensions member", { [LOCK]: json({ schemaVersion: 1 }) }],
    ["a text that is not JSON", { [LOCK]: "{" }],
    ["an entry for a name that no extension holds", lockOf({ gone: entry("gone") })],
    ["an entry without sha256", lockOf({ demo: entry("demo", "1.0.0", { sha256: undefined }) })],
    ["an ill-typed version", lockOf({ demo: entry("demo", "1.0.0", { version: 1 }) })],
    ["an unnamed member", lockOf({ demo: entry("demo", "1.0.0", { url: "x" }) })],
    ["a wrong tag", lockOf({ demo: entry("demo", "1.0.0", { tag: "v1.0.0" }) })],
    ["a wrong asset", lockOf({ demo: entry("demo", "1.0.0", { asset: "demo.tgz" }) })],
    ["an upper-case digest", lockOf({ demo: entry("demo", "1.0.0", { sha256: "A".repeat(64) }) })],
    ["a short digest", lockOf({ demo: entry("demo", "1.0.0", { sha256: "a".repeat(63) }) })],
  ];
  for (const [title, files] of BAD) {
    test(`${title} is an error`, () => {
      expectError(/crewrig-extensions\.lock\.json/, files);
    });
  }

  test("an entry for another version than the declared one is a warning, an error under --strict", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"), lockOf({ demo: entry("demo", "0.9.0") }));

    const run = checkJson(sb, org);
    const strict = author(sb, org, ["check", "--strict"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(
      run.findings.map((f) => [f.file, f.severity]),
      [[LOCK, "warning"]],
    );
    assert.equal(strict.code, 1, strict.out);
  });
});

describe("spec 0332 R8: one extension", () => {
  const BAD: readonly (readonly [string, RegExp, ExtensionOptions])[] = [
    ["a manifest that is not JSON", /extension\.json/, { files: { "extension.json": "{" } }],
    ["an invalid manifest", /extension\.json/, { manifest: { hooks: "no" } }],
    ["a name that differs from the directory", /name/, { manifest: { name: "other" } }],
    ["a version that is not SemVer", /SemVer/i, { manifest: { version: "1.0" } }],
    ["no package.json", /package\.json/, { files: { "package.json": null } }],
    [
      "a package.json version that differs",
      /package\.json/,
      { files: { "package.json": '{"version":"2.0.0"}' } },
    ],
    ["claude.bin", /claude\.bin/, { manifest: { claude: { bin: "bin/x" } } }],
  ];
  for (const [title, pattern, options] of BAD) {
    test(`${title} is an error`, () => {
      expectError(pattern, extension("bad", options));
    });
  }

  for (const value of [null, ""]) {
    test(`claude.bin ${JSON.stringify(value)} declares no bin`, () => {
      expectClean(extension("demo", { manifest: { claude: { bin: value } } }));
    });
  }

  test("a name of the pinned core tier is an error that names the tier", () => {
    expectError(/hello-world.*core/s, extension("hello-world"));
  });

  test("a launched file that is not built is a warning here, and an error under --strict", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo", { files: { "dist/index.js": null } }));

    const run = checkJson(sb, org);
    const strict = author(sb, org, ["check", "--strict"]);

    assert.equal(run.code, 0, run.out);
    assert.deepEqual(
      run.findings.map((f) => f.severity),
      ["warning"],
    );
    assert.match(run.findings[0]?.message ?? "", /dist\/index\.js/);
    assert.equal(strict.code, 1, strict.out);
  });

  test("a directory without extension.json is not an extension, and nothing is then reported", () => {
    const sb = makeSandbox();
    const org = makeOrg(sb, { "extensions/org/notes/README.md": "x\n" });

    const run = author(sb, org, ["check"]);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /extension/);
  });

  test("a named run checks the named extension only", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo"),
      extension("bad", { manifest: { version: "x" } }),
    );

    assert.equal(author(sb, org, ["check", "demo"]).code, 0);
    assert.equal(author(sb, org, ["check", "bad"]).code, 1);
    assert.equal(author(sb, org, ["check", "ghost"]).code, 2);
  });

  test("a name held by a skill and by an extension is accepted, and checks both", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"), skillFiles("demo"));

    const run = author(sb, org, ["check", "demo"]);

    assert.equal(run.code, 0, run.out);
    assert.match(run.out, /1 component\(s\) and 1 extension\(s\) checked/);
  });
});

describe("spec 0332 R11: launched commands", () => {
  const X = "${extensionRoot}";
  const server = (command: unknown, args?: unknown): Members => ({
    mcpServers: { main: { command, ...(args === undefined ? {} : { args }) } },
  });
  const hook = (command: string): Members => ({
    hooks: [{ id: "h", event: "UserPromptSubmit", command }],
  });
  const files = { "hooks/h.js": "", "dist/index.js": "" };

  const REFUSED: readonly (readonly [string, Members])[] = [
    ["npx", server("npx", ["-y", "some-server"])],
    ["node with a flag first", server("node", ["--inspect", `${X}/dist/index.js`])],
    ["node with a path outside ${extensionRoot}", server("node", ["dist/index.js"])],
    ["a path that leaves the extension", server("node", [`${X}/../x.js`])],
    ["a file under node_modules", server("node", [`${X}/node_modules/a/i.js`])],
    ["a language server that is not node", { claude: { lsp: { ts: { command: "tsserver" } } } }],
    ["a hook that chains", hook(`node ${X}/hooks/h.js && rm -rf x`)],
    ["a hook that pipes", hook(`node ${X}/hooks/h.js | tee log`)],
    ["a hook that redirects", hook(`node ${X}/hooks/h.js > log`)],
    ["a hook with a second command after ;", hook(`node ${X}/hooks/h.js; id`)],
    ["a hook on two lines", hook(`node ${X}/hooks/h.js\nid`)],
    ["a hook with a substitution", hook(`node ${X}/hooks/h.js "$(id)"`)],
    ["a hook that is not node", hook(`bash ${X}/hooks/h.js`)],
  ];
  for (const [title, manifest] of REFUSED) {
    test(`${title} is an error`, () => {
      expectError(/broken/, extension("broken", { manifest, files }));
    });
  }

  const ACCEPTED: readonly (readonly [string, Members])[] = [
    ["a server with arguments", server("node", [`${X}/dist/index.js`, "--port", "1"])],
    [
      "a server reached by a URL",
      { mcpServers: { r: { transport: "http", url: "https://example.test/mcp" } } },
    ],
    ["a quoted hook with arguments", hook(`node "${X}/hooks/h.js" --tag "a;b"`)],
    ["a path with a . segment", server("node", [`${X}/./dist/index.js`])],
  ];
  for (const [title, manifest] of ACCEPTED) {
    test(`${title} is accepted`, () => {
      expectClean(extension("demo", { manifest, files }));
    });
  }
});

describe("spec 0332 R8: a changed file requires a changed version", () => {
  function committed(sb: Sandbox): string {
    const org = organization(sb, extension("demo", { files: { "src/a.ts": "export {};\n" } }));
    commitAll(sb, org);
    return org;
  }
  const at = (org: string, rel: string): string => path.join(org, "extensions/org/demo", rel);
  const run = (sb: Sandbox, org: string) => checkJson(sb, org, ["--base", "HEAD"]);

  const CHANGES: readonly (readonly [string, (sb: Sandbox, org: string) => void])[] = [
    ["a modified file", (_sb, org) => fs.appendFileSync(at(org, "src/a.ts"), "// x\n")],
    ["a deleted file", (_sb, org) => fs.rmSync(at(org, "src/a.ts"))],
    [
      "an added tracked file",
      (sb, org) => {
        put(org, "extensions/org/demo/src/b.ts", "export {};\n");
        git(sb, org, ["add", "-A"]);
      },
    ],
  ];
  for (const [title, change] of CHANGES) {
    test(`${title} without a version change is an error`, () => {
      const sb = makeSandbox();
      const org = committed(sb);
      change(sb, org);

      const result = run(sb, org);

      assert.equal(result.code, 1, result.out);
      assert.match(result.out, /version-not-bumped/);
    });
  }

  test("the same change with both versions raised passes", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    fs.appendFileSync(at(org, "src/a.ts"), "// x\n");
    put(org, "extensions/org/demo/extension.json", json(manifestOf("demo", { version: "1.0.1" })));
    put(org, "extensions/org/demo/package.json", json({ version: "1.0.1", type: "module" }));

    const result = run(sb, org);

    assert.deepEqual(result.findings, [], result.out);
  });

  test("an untracked file and an extension absent from the base are not governed", () => {
    const sb = makeSandbox();
    const org = committed(sb);
    put(org, "extensions/org/demo/src/untracked.ts", "export {};\n");
    for (const [rel, text] of Object.entries(extension("fresh"))) put(org, rel, text);
    git(sb, org, ["add", "extensions/org/fresh"]);

    const result = run(sb, org);

    assert.deepEqual(result.findings, [], result.out);
  });

  test("with no base the comparison is skipped with a notice, an error under --strict", () => {
    const sb = makeSandbox();
    const org = organization(sb, extension("demo"));

    const run1 = author(sb, org, ["check"]);
    const strict = author(sb, org, ["check", "--strict"]);

    assert.equal(run1.code, 0, run1.out);
    assert.match(run1.out, /versions: skipped/);
    assert.equal(strict.code, 1, strict.out);
  });

  // Windows file systems accept no control character in a name.
  test(
    "an odd name beneath an extension skips its comparison with a notice",
    { skip: WINDOWS },
    () => {
      const sb = makeSandbox();
      const org = committed(sb);
      put(org, "extensions/org/demo/src/odd\tname", "x\n");
      git(sb, org, ["add", "-A"]);

      const result = run(sb, org);

      assert.equal(result.code, 0, result.out);
      assert.match(result.data.notices.join("\n"), /versions: skipped/);
    },
  );
});

describe("spec 0332 R10 (review i1): links on the way to a file", () => {
  const X2 = "${extensionRoot}";
  // Review i1-F1: a link on the way to a listed file is an error, whichever segment of the path it is.
  const LINKED: readonly (readonly [string, Record<string, unknown>, string])[] = [
    [
      "a context source through a linked directory",
      { context: { source: "docs/secret.md" } },
      "docs",
    ],
    ["a commands location through a linked directory", { commands: { location: "cmd/" } }, "cmd"],
    ["a nested skills location through a linked directory", { skills: { location: "a/b/" } }, "a"],
  ];
  for (const [title, members, link] of LINKED) {
    test(`${title} is an error`, (t) => {
      const sb = makeSandbox();
      if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
      const org = organization(sb, extension("demo", { manifest: members }));
      fs.symlinkSync(sb.dir("outside"), path.join(org, "extensions/org/demo", link), "dir");

      const run = checkJson(sb, org);

      assert.equal(run.code, 1, run.out);
      assert.ok(
        run.findings.some((f) => f.severity === "error" && /link/.test(f.message)),
        run.out,
      );
    });
  }

  // Review i2-F3: a launched path through a file is not built, and the run reports it as such, never as a system error.
  test("a launched path through a file is reported as not built, with no system error", () => {
    const sb = makeSandbox();
    const org = organization(
      sb,
      extension("demo", {
        manifest: {
          mcpServers: { main: { command: "node", args: ["${extensionRoot}/package.json/x.js"] } },
        },
      }),
    );

    const run = checkJson(sb, org);

    assert.equal(run.code, 0, run.out);
    assert.doesNotMatch(run.out, /ENOTDIR/);
    assert.ok(
      run.findings.some((f) => f.rule === "launched-missing"),
      run.out,
    );
  });

  // Review i1-F6: a launched file behind a linked directory is an error that names the link, never a file to build.
  test("a launched file behind a linked directory names the link, and is not 'not built'", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
    const org = organization(
      sb,
      extension("demo", { files: { "dist/index.js": null, "build/index.js": "export {};\n" } }),
    );
    const demo = path.join(org, "extensions/org/demo");
    fs.symlinkSync(path.join(demo, "build"), path.join(demo, "dist"), "dir");

    const run = checkJson(sb, org);
    const packed = author(sb, org, ["pack"]);

    assert.equal(run.code, 1, run.out);
    assert.ok(
      run.findings.some((f) => f.severity === "error" && /link/.test(f.message)),
      run.out,
    );
    assert.doesNotMatch(run.out, /not built/);
    assert.equal(packed.code, 1, packed.out);
    assert.doesNotMatch(packed.out, /not built/);
  });

  test("a loaded file behind a linked directory names the link", (t) => {
    const sb = makeSandbox();
    if (!canSymlink(sb)) return t.skip("this host refuses to create a symbolic link");
    const org = organization(
      sb,
      extension("demo", {
        files: { "dist/index.js": 'import "./d/a.js";\n', "elsewhere/a.js": "export {};\n" },
      }),
    );
    const demo = path.join(org, "extensions/org/demo");
    fs.symlinkSync(path.join(demo, "elsewhere"), path.join(demo, "dist/d"), "dir");

    const run = checkJson(sb, org);

    assert.equal(run.code, 1, run.out);
    assert.ok(
      run.findings.some((f) => f.severity === "error" && /link/.test(f.message)),
      run.out,
    );
  });

  // Review i1-F3: a hook command reads a backslash, a single quote and a percent sign as the shells that run it do not.
  const HOOKS_REFUSED: readonly (readonly [string, string])[] = [
    [
      "a backslash that escapes a double quote, then a chain",
      `node ${X2}/hooks/h.js \\" ; echo CHAINED \\"`,
    ],
    [
      "a backslash that escapes a single quote, then a chain",
      `node ${X2}/hooks/h.js \\' ; echo CHAINED \\'`,
    ],
    ["a backslash in double quotes", `node "${X2}/hooks/h.js" "\\" & echo CHAINED "`],
    ["a chain inside single quotes", `node ${X2}/hooks/h.js 'a & echo CHAINED'`],
    ["a double quote inside single quotes", `node ${X2}/hooks/h.js '"' " & echo CHAINED "`],
    ["a percent sign that cmd expands", `node ${X2}/hooks/h.js %PATH%`],
  ];
  for (const [title, command] of HOOKS_REFUSED) {
    test(`a hook with ${title} is an error`, () => {
      expectError(
        /broken/,
        extension("broken", {
          manifest: { hooks: [{ id: "h", event: "UserPromptSubmit", command }] },
          files: { "hooks/h.js": "", "dist/index.js": "" },
        }),
      );
    });
  }
});
