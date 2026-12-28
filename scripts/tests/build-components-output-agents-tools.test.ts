// build-components-output-agents-tools.test.ts — the metadata.tools group of build-components-output-agents.test.ts,
// in its own file (spec 0291 R8-R15, R37-R41; plan step 4): one declaration, three spellings, the vocabulary of each
// CLI, the drops and their diagnostics, and the refusals. The cases, names and bodies are unchanged; the expected
// fragments are in lib/agent-output-blocks.ts, and the other agent groups stay in build-components-output-agents.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, test } from "node:test";

import { createFixtureTree } from "./lib/build-fixture-tree.ts";
import { agent, CONFIG, lines, seedMappings } from "./fixtures/build-components/entry-kit.ts";
import { BLOCK, OMIT } from "./lib/agent-output-blocks.ts";

// metadata.tools (spec 0291 R8-R15): byte goldens over fixture agents in a throwaway tree, never a
// shipped agent. The build under test accepts the whole vocabulary; the ban on `execute` and `edit`
// for shipped agents lives in the key check, not here.
describe("metadata.tools: one declaration, three spellings (spec 0291 R11-R14)", () => {
  const CLASSES = "read, search, edit, execute, web, agent, skill, message";
  const meta = (list: string): string[] => ["metadata:", `  tools: ${list}`];
  const fmFile = (lines: string[], claude = false): string =>
    `---\nname: ag\ndescription: "An agent."\n${lines.join("\n")}${lines.length > 0 ? "\n" : ""}${claude ? OMIT : ""}---\n\nAgent body.\n${BLOCK}`;
  const BODY = "Agent body.\n";

  function built(list: string, ...args: string[]) {
    const tree = createFixtureTree();
    tree.config(CONFIG);
    tree.artifact("core/agents/ag/AGENT.md", agent("ag", BODY, meta(list)));
    const res = tree.run(args);
    return { tree, res };
  }
  const stream = (stderr: string): string[] => lines(stderr).filter((l) => l.startsWith("tools-"));
  const drop = (target: string, declared: string, reason: string): string =>
    ["tools-drop", "ag", target, "metadata.tools", declared, reason].join("\t");

  // The four names that `agy` 1.5.9 accepts and silently ignores (spec 0291 R37): never emitted.
  const SILENT = ["grep_search", "find_by_name", "list_dir", "read_url_content"];
  const ANTI_ALL =
    "[read_file, edit_file, write_file, run_command, manage_task, search_web, invoke_subagent, send_message]";

  // class, claude, copilot, gemini, antigravity
  const TABLE: ReadonlyArray<
    readonly [string, string, string | null, string | null, string | null]
  > = [
    ["read", "Read", "[read]", "[read_file, read_many_files, list_directory]", "[read_file]"],
    ["search", "Grep, Glob", "[search]", "[grep_search, glob]", "[read_file]"],
    ["edit", "Edit, Write", "[edit]", "[write_file, replace]", "[edit_file, write_file]"],
    ["execute", "Bash", "[execute]", "[run_shell_command]", "[run_command, manage_task]"],
    ["web", "WebFetch, WebSearch", "[web]", "[web_fetch, google_web_search]", "[search_web]"],
    ["agent", "Agent", "[agent]", null, "[invoke_subagent]"],
    ["skill", "Skill", null, "[activate_skill]", null],
    ["message", "SendMessage", null, null, "[send_message]"],
  ];

  for (const [cls, claude, copilot, gemini, antigravity] of TABLE) {
    test(`the class ${cls} alone`, () => {
      // A CLI with no name for the class fails the build (R13, R29, spec 0291 R39); the others write the bytes.
      const targets = ["claude"];
      if (antigravity !== null) targets.push("antigravity");
      if (copilot !== null) targets.push("copilot");
      if (gemini !== null) targets.push("gemini");
      for (const target of targets) {
        const { tree, res } = built(`[${cls}]`, "--target", target);
        assert.equal(res.status, 0, res.stderr);
        if (target === "claude")
          assert.equal(tree.read(".claude/agents/ag.md"), fmFile([`tools: ${claude}`], true));
        if (target === "copilot")
          assert.equal(tree.read(".github/agents/ag.md"), fmFile([`tools: ${copilot}`]));
        if (target === "gemini")
          assert.equal(tree.read(".gemini/agents/ag.md"), fmFile([`tools: ${gemini}`]));
        if (target === "antigravity")
          assert.equal(tree.read(".agents/agents/ag.md"), fmFile([`tools: ${antigravity}`]));
      }
      for (const [target, name, dir] of [
        ["copilot", "Copilot CLI", ".github"],
        ["gemini", "Gemini CLI", ".gemini"],
        ["antigravity", "Antigravity CLI", ".agents"],
      ] as const) {
        if ((target === "copilot" ? copilot : target === "gemini" ? gemini : antigravity) !== null)
          continue;
        const { tree, res } = built(`[${cls}]`, "--target", target);
        assert.equal(res.status, 1, res.stderr);
        assert.ok(res.stderr.includes(`metadata.tools has no ${name} name for ${cls}`), res.stderr);
        assert.equal(tree.exists(`${dir}/agents/ag.md`), false);
      }
    });
  }

  test("all eight classes: the Gemini and Antigravity names pinned literally, the drops of each CLI", () => {
    const { tree, res } = built(`[${CLASSES}]`);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      tree.read(".claude/agents/ag.md"),
      fmFile(
        [
          "tools: Read, Grep, Glob, Edit, Write, Bash, WebFetch, WebSearch, Agent, Skill, SendMessage",
        ],
        true,
      ),
    );
    assert.equal(
      tree.read(".github/agents/ag.md"),
      fmFile(["tools: [read, search, edit, execute, web, agent]"]),
    );
    assert.equal(
      tree.read(".gemini/agents/ag.md"),
      fmFile([
        "tools: [read_file, read_many_files, list_directory, grep_search, glob, write_file, replace, run_shell_command, web_fetch, google_web_search, activate_skill]",
      ]),
    );
    assert.equal(tree.read(".agents/agents/ag.md"), fmFile([`tools: ${ANTI_ALL}`]));
    for (const name of SILENT)
      assert.doesNotMatch(tree.read(".agents/agents/ag.md"), new RegExp(name));
    assert.deepEqual(stream(res.stderr).sort(), [
      drop("antigravity", "skill", "no-equivalent-on-cli"),
      drop("copilot", "skill,message", "no-equivalent-on-cli"),
      drop("gemini", "agent,message", "no-equivalent-on-cli"),
    ]);
  });

  test("the order of the source does not matter: every file is byte-identical to the vocabulary order", () => {
    const forward = built(`[${CLASSES}]`);
    const reversed = built("[message, skill, agent, web, execute, edit, search, read]");
    assert.equal(reversed.res.status, 0, reversed.res.stderr);
    for (const rel of [".claude", ".github", ".gemini", ".agents"].map((d) => `${d}/agents/ag.md`))
      assert.equal(reversed.tree.read(rel), forward.tree.read(rel), rel);
    assert.deepEqual(stream(reversed.res.stderr).sort(), stream(forward.res.stderr).sort());
  });

  test("a block-style list reads like the flow one", () => {
    const tree = createFixtureTree();
    tree.config(CONFIG);
    tree.artifact(
      "core/agents/ag/AGENT.md",
      agent("ag", BODY, ["metadata:", "  tools:", "    - search", "    - read"]),
    );
    assert.equal(tree.run([]).status, 0);
    assert.equal(tree.read(".github/agents/ag.md"), fmFile(["tools: [read, search]"]));
  });

  test("opt-in: a source without metadata.tools gets no tools key on Claude, Copilot and Gemini, the vendor all-tools line on Antigravity (R12, spec 0291 R40)", () => {
    const tree = createFixtureTree();
    tree.config(CONFIG);
    tree.artifact("core/agents/ag/AGENT.md", agent("ag", BODY, ["metadata:", "  other: x"]));
    const res = tree.run([]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(stream(res.stderr).length, 0);
    for (const rel of [".claude", ".github", ".gemini"].map((d) => `${d}/agents/ag.md`)) {
      assert.equal(tree.read(rel), fmFile([], rel.startsWith(".claude")), rel);
      assert.doesNotMatch(tree.read(rel), /tools/);
    }
    assert.equal(
      tree.read(".agents/agents/ag.md"),
      fmFile(["tools: [read_file, edit_file, write_file, run_command, manage_task, search_web]"]),
    );
  });

  test("the tools line follows the directed model line and precedes the provenance block (R11)", () => {
    const tree = createFixtureTree();
    tree.config(CONFIG);
    seedMappings(tree);
    tree.artifact(
      "core/agents/ag/AGENT.md",
      agent("ag", BODY, [
        "license: MIT",
        "metadata:",
        "  model:",
        "    intelligence: high",
        "  tools: [read, search]",
        "  provenance:",
        '    canonical: "https://example.test/o/r"',
      ]),
    );
    assert.equal(tree.run([]).status, 0);
    const claude = tree.read(".claude/agents/ag.md");
    const keys = (claude.split("---\n")[1] ?? "").split("\n").filter((l) => /^\S.*:/.test(l));
    assert.deepEqual(
      keys.map((l) => l.split(":")[0]),
      ["name", "description", "license", "model", "tools", "omitClaudeMd", "metadata"],
    );
    assert.match(
      claude,
      /\nmodel: sonnet\ntools: Read, Grep, Glob\nomitClaudeMd: true\nmetadata:\n/,
    );
    assert.match(tree.read(".github/agents/ag.md"), /\ntools: \[read, search\]\nmetadata:\n/);
  });

  test("Antigravity: [web, read, search, skill] writes the mapped line and one tools-drop for skill, on standard error and in the --diagnostics file (R37-R39)", () => {
    const tree = createFixtureTree();
    tree.config(CONFIG);
    tree.artifact("core/agents/ag/AGENT.md", agent("ag", BODY, meta("[web, read, search, skill]")));
    const log = tree.resolve("diag.log");
    const res = tree.run(["--target", "antigravity", "--diagnostics", log]);
    assert.equal(res.status, 0, res.stderr);
    assert.equal(tree.read(".agents/agents/ag.md"), fmFile(["tools: [read_file, search_web]"]));
    const want = drop("antigravity", "skill", "no-equivalent-on-cli");
    assert.deepEqual(stream(res.stderr), [want]);
    assert.deepEqual(lines(fs.readFileSync(log, "utf8")), [want]);
  });

  test("Antigravity: [read, search] de-duplicates to [read_file] and drops nothing (R37, R39)", () => {
    const { tree, res } = built("[read, search]", "--target", "antigravity");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(tree.read(".agents/agents/ag.md"), fmFile(["tools: [read_file]"]));
    assert.deepEqual(stream(res.stderr), []);
  });

  test("Antigravity: [read, skill] writes [read_file] and one drop with declared skill (R39)", () => {
    const { tree, res } = built("[read, skill]", "--target", "antigravity");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(tree.read(".agents/agents/ag.md"), fmFile(["tools: [read_file]"]));
    assert.deepEqual(stream(res.stderr), [drop("antigravity", "skill", "no-equivalent-on-cli")]);
  });

  test("Antigravity: [skill] alone fails the build, naming the CLI and the reason, no file, no empty list (R39)", () => {
    const { tree, res } = built("[skill]", "--target", "antigravity");
    assert.equal(res.status, 1, res.stderr);
    assert.match(
      res.stderr,
      /^Error: .*AGENT\.md: metadata\.tools has no Antigravity CLI name for skill \(no name on that CLI/m,
    );
    assert.equal(tree.exists(".agents/agents/ag.md"), false);
    assert.doesNotMatch(res.stderr, /tools: \[\]/);
  });

  test("Antigravity: --target antigravity alone writes the same line as --target all (R41)", () => {
    const alone = built("[execute, edit]", "--target", "antigravity");
    const all = built("[execute, edit]");
    assert.equal(
      alone.tree.read(".agents/agents/ag.md"),
      fmFile(["tools: [edit_file, write_file, run_command, manage_task]"]),
    );
    assert.equal(alone.tree.read(".agents/agents/ag.md"), all.tree.read(".agents/agents/ag.md"));
  });

  test("Gemini: [read, agent] lists the read names only and records the omission (R13)", () => {
    const { tree, res } = built("[read, agent]", "--target", "gemini");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      tree.read(".gemini/agents/ag.md"),
      fmFile(["tools: [read_file, read_many_files, list_directory]"]),
    );
    assert.deepEqual(stream(res.stderr), [drop("gemini", "agent", "no-equivalent-on-cli")]);
  });

  test("skill and message together, in vocabulary order whatever the source order (spec 0291 R28, R29)", () => {
    for (const list of ["[skill, message]", "[message, skill]"]) {
      const { tree, res } = built(list);
      assert.equal(res.status, 1, res.stderr); // Copilot has neither name: R29 fails the build
      const claude = built(list, "--target", "claude");
      assert.equal(
        claude.tree.read(".claude/agents/ag.md"),
        fmFile(["tools: Skill, SendMessage"], true),
      );
      const gemini = built(list, "--target", "gemini");
      assert.equal(gemini.res.status, 0, gemini.res.stderr);
      assert.equal(gemini.tree.read(".gemini/agents/ag.md"), fmFile(["tools: [activate_skill]"]));
      assert.deepEqual(stream(gemini.res.stderr), [
        drop("gemini", "message", "no-equivalent-on-cli"),
      ]);
      const agy = built(list, "--target", "antigravity");
      assert.equal(agy.tree.read(".agents/agents/ag.md"), fmFile(["tools: [send_message]"]));
      assert.deepEqual(stream(agy.res.stderr), [
        drop("antigravity", "skill", "no-equivalent-on-cli"),
      ]);
      assert.equal(tree.exists(".github/agents/ag.md"), false);
    }
  });

  test("the scenario [message, skill, edit]: Claude, Gemini, Copilot and Antigravity (spec 0291)", () => {
    const { tree, res } = built("[message, skill, edit]");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      tree.read(".claude/agents/ag.md"),
      fmFile(["tools: Edit, Write, Skill, SendMessage"], true),
    );
    assert.equal(
      tree.read(".gemini/agents/ag.md"),
      fmFile(["tools: [write_file, replace, activate_skill]"]),
    );
    assert.equal(tree.read(".github/agents/ag.md"), fmFile(["tools: [edit]"]));
    assert.equal(
      tree.read(".agents/agents/ag.md"),
      fmFile(["tools: [edit_file, write_file, send_message]"]),
    );
    assert.deepEqual(stream(res.stderr).sort(), [
      drop("antigravity", "skill", "no-equivalent-on-cli"),
      drop("copilot", "skill,message", "no-equivalent-on-cli"),
      drop("gemini", "message", "no-equivalent-on-cli"),
    ]);
  });

  test("Copilot: [skill, message] fails the build, naming the CLI and the reason, no empty list (R29)", () => {
    const { tree, res } = built("[skill, message]", "--target", "copilot");
    assert.equal(res.status, 1, res.stderr);
    assert.match(
      res.stderr,
      /^Error: .*AGENT\.md: metadata\.tools has no Copilot CLI name for skill, message \(no name on that CLI/m,
    );
    assert.equal(tree.exists(".github/agents/ag.md"), false);
    assert.doesNotMatch(res.stderr, /tools: \[\]/);
  });

  test("Copilot: [read, skill] lists read only and records the omission (R29)", () => {
    const { tree, res } = built("[read, skill]", "--target", "copilot");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(tree.read(".github/agents/ag.md"), fmFile(["tools: [read]"]));
    assert.deepEqual(stream(res.stderr), [drop("copilot", "skill", "no-equivalent-on-cli")]);
  });

  test("Gemini: [agent] alone fails the build, no file and no empty list (R13)", () => {
    const { tree, res } = built("[agent]", "--target", "gemini");
    assert.equal(res.status, 1, res.stderr);
    assert.match(res.stderr, /^Error: .*AGENT\.md: metadata\.tools has no Gemini CLI name/m);
    assert.equal(tree.exists(".gemini/agents/ag.md"), false);
    assert.doesNotMatch(res.stderr, /tools: \[\]/);
  });

  test("a fixture agent declaring execute and edit builds for all four CLIs: the rule is the checker's (R15, R17)", () => {
    const { tree, res } = built("[read, execute, edit]");
    assert.equal(res.status, 0, res.stderr);
    assert.equal(
      tree.read(".gemini/agents/ag.md"),
      fmFile([
        "tools: [read_file, read_many_files, list_directory, write_file, replace, run_shell_command]",
      ]),
    );
    assert.equal(
      tree.read(".claude/agents/ag.md"),
      fmFile(["tools: Read, Edit, Write, Bash"], true),
    );
    assert.equal(tree.read(".github/agents/ag.md"), fmFile(["tools: [read, edit, execute]"]));
    assert.equal(
      tree.read(".agents/agents/ag.md"),
      fmFile(["tools: [read_file, edit_file, write_file, run_command, manage_task]"]),
    );
  });

  const INVALID: ReadonlyArray<readonly [string, string, string]> = [
    ["a scalar, not a list", "read", "read"],
    ["a mapping, not a list", "{read: true}", "mapping"],
    ["an empty list", "[]", "[]"],
    ["a string outside the vocabulary", "[shell]", "shell"],
    ["a differently cased name", "[read, Read]", "Read"],
    ["a duplicate", "[read, search, read]", "read"],
    ["an empty-string element", '[read, ""]', ""],
    ["a nested list element", "[read, [search]]", ""],
  ];
  for (const [label, value, shown] of INVALID) {
    for (const target of ["all", "antigravity", "claude"]) {
      test(`${label} stops the build (--target ${target}), naming the file, the key, the value and the eight classes (R10)`, () => {
        const { tree, res } = built(value, "--target", target);
        assert.equal(res.status, 1, res.stderr);
        assert.match(res.stderr, /artifacts\/core\/agents\/ag\/+AGENT\.md: metadata\.tools /);
        assert.ok(res.stderr.includes(`value: ${shown};`), res.stderr);
        assert.ok(res.stderr.includes(`the admitted classes are ${CLASSES}`), res.stderr);
        for (const d of [".claude", ".github", ".gemini", ".agents"])
          assert.equal(tree.exists(`${d}/agents/ag.md`), false, `${d} written despite the refusal`);
      });
    }
  }
});
