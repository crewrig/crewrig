// governance-cli-tool-names.test.ts — cases of scripts/lib/governance/cli-tool-names.ts and its entry
// scripts/check-cli-tool-names.ts (issue #2540). LEVEL_OLD holds the verbatim paragraphs of
// config/level/*.md that name a tool before the wording fix (commit aa7abd85b); LEVEL_NEW the same
// paragraphs after it. Fixtures live in mkdtemp directories only; the test never reads the committed tree.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateCliToolNames, TOOL_ROWS, wordingOf } from "../lib/governance/cli-tool-names.ts";

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(SCRIPTS, "check-cli-tool-names.ts");
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "cli-tool-names-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
/** A fixture root holding the given files (repo-relative path -> text). */
function fixture(files: Record<string, string>): string {
  const root = path.join(tmp, `r${n++}`);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const check = (files: Record<string, string>) => evaluateCliToolNames(fixture(files));
const findings = (stdout: string) =>
  stdout.split("\n").filter((l) => l.startsWith("cli-tool-names: "));

/** The paragraphs of each level file, one entry per line; "" separates two paragraphs. */
const LEVEL_OLD: Record<string, string[]> = {
  "CONFIRMED.md": [
    "- Ask a short, contextual question (via `ask_user` or open conversation)",
    "  to gauge their familiarity.",
    "- If a gap is detected:",
    "  - Provide a concise, accessible introduction to the topic within the",
    "    context of the real task at hand.",
    "  - Suggest one or two curated resources (official docs, articles, talks)",
    "    for deeper exploration.",
    "  - Record the identified gap in the memory MCP server (if available) or",
    "    a local note.",
    "",
    "Continue monitoring growth through short, contextual questions (via",
    "`ask_user`) embedded in the natural flow of work — especially when the",
    "conversation enters a previously identified blind spot or a newly",
    "encountered domain. These lightweight checkpoints confirm that newly",
    "introduced concepts are being absorbed over time.",
    "",
    "1. **Explain the purpose first:** tell the user clearly that this is a",
    "   quick sharpness check designed to keep foundational skills fresh in a",
    "   world where AI handles them routinely. Be transparent about the",
    "   motivation.",
    "2. **Ask for consent:** use `ask_user` (type: choice) to let them accept",
    "   or defer the exercise. Never force it.",
    "3. **After completion (or deferral):** record the date of the last exercise",
    "   in the memory MCP server or local note. Do not propose another one until",
    "   a reasonable interval has passed.",
    "4. **If the user struggles:** treat it as a normal learning moment — provide",
    "   a clear refresher without judgment, and note it in the knowledge tree.",
  ],
  "EXPERT.md": [
    "- Acknowledge transparently that AI-assisted workflows can erode hands-on",
    "  reflexes over time, even for senior practitioners.",
    "- Propose a training partnership: occasional, context-relevant exercises",
    "  designed to keep foundational and intermediate skills sharp.",
    "- Use `ask_user` (type: choice) to let them choose their preferred mode:",
    "  - **Surprise me:** accept unannounced skill checks woven into regular",
    "    work sessions — sometimes on confirmed-level topics, sometimes on",
    "    expert-level ones.",
    "  - **Ask first:** always request consent before each exercise.",
    "  - **Not now:** disable exercises entirely (revisit the preference",
    "    periodically).",
    "- Record their choice in memory.",
    "",
    "- Keep it short — experts do not have time to waste.",
    "- Tie it to the current task context whenever possible.",
    "- Exercises can range from confirmed-level basics (write a specific git",
    "  command, implement a standard pattern from memory) to expert-level",
    "  challenges (sketch a system design for a given constraint, evaluate a",
    "  trade-off between two architectures).",
    '- If the user chose "Ask first," explain the purpose briefly and request',
    "  confirmation via `ask_user` before proceeding.",
    "- After completion, provide honest feedback. If rust is detected, propose",
    "  a targeted refresher plan — specific exercises or reading — and record",
    "  it in the knowledge tree.",
    "- Record the date of the last exercise in memory; respect a reasonable",
    "  interval before the next one.",
    "",
    "Even at this level, track growth on previously identified gaps through",
    "short contextual questions (via `ask_user`) during real work — especially",
    "when the conversation enters a domain flagged as rusty or unfamiliar.",
    "When a genuine blind spot surfaces:",
  ],
  "INTERN.md": [
    "Before executing a significant action, involve the user in the choice. Use",
    "`ask_user` to either:",
    "",
    "- Summarize the key concepts encountered during the session.",
    "- Ask the user to explain one or two of them back in their own words (via",
    "  `ask_user`).",
    "- Identify any remaining gaps and suggest targeted follow-up exercises or",
    "  reading material.",
  ],
  "JUNIOR.md": [
    "- When a design choice arises, ask the user which approach they would favor",
    "  and why (via `ask_user` or open conversation).",
    "- When a pattern appears (dependency injection, error handling strategy, API",
    "  design), briefly ask if they are familiar with it before explaining.",
    "- Use their answers to build an internal picture of what they master and where",
    "  gaps remain.",
    "",
    "- **Duration:** a few interactions, under 5 minutes total.",
    "- **Before starting:** explain the purpose transparently — e.g., \"I'd like to",
    "  take a couple of minutes to check how you feel about some topics we've",
    '  covered recently. This helps me tailor my support to your progression."',
    "- **Format:** 2-4 targeted questions (via `ask_user`) on recently encountered",
    "  concepts, mixing known strengths and suspected gaps.",
    "- **After completion:** share a brief, encouraging summary of progress. Update",
    "  the knowledge tree in memory accordingly.",
  ],
};
const LEVEL_NEW: Record<string, string[]> = {
  "CONFIRMED.md": [
    "- Ask a short, contextual question in open conversation or with the",
    "  structured question tool (`AskUserQuestion` on Claude Code, `ask_user` on",
    "  Gemini CLI and Copilot CLI, `ask_question` on Antigravity CLI) to gauge",
    "  their familiarity.",
    "- If a gap is detected:",
    "  - Provide a concise, accessible introduction to the topic within the",
    "    context of the real task at hand.",
    "  - Suggest one or two curated resources (official docs, articles, talks)",
    "    for deeper exploration.",
    "  - Record the identified gap in the memory MCP server (if available) or",
    "    a local note.",
    "",
    "Continue monitoring growth through short, contextual questions (via the",
    "structured question tool) embedded in the natural flow of work — especially",
    "when the conversation enters a previously identified blind spot or a newly",
    "encountered domain. These lightweight checkpoints confirm that newly",
    "introduced concepts are being absorbed over time.",
    "",
    "1. **Explain the purpose first:** tell the user clearly that this is a",
    "   quick sharpness check designed to keep foundational skills fresh in a",
    "   world where AI handles them routinely. Be transparent about the",
    "   motivation.",
    "2. **Ask for consent:** use the structured question tool with a closed list of",
    "   options to let them accept or defer the exercise. Never force it.",
    "3. **After completion (or deferral):** record the date of the last exercise",
    "   in the memory MCP server or local note. Do not propose another one until",
    "   a reasonable interval has passed.",
    "4. **If the user struggles:** treat it as a normal learning moment — provide",
    "   a clear refresher without judgment, and note it in the knowledge tree.",
  ],
  "EXPERT.md": [
    "- Acknowledge transparently that AI-assisted workflows can erode hands-on",
    "  reflexes over time, even for senior practitioners.",
    "- Propose a training partnership: occasional, context-relevant exercises",
    "  designed to keep foundational and intermediate skills sharp.",
    "- Use the structured question tool (`AskUserQuestion` on Claude Code, `ask_user`",
    "  on Gemini CLI and Copilot CLI, `ask_question` on Antigravity CLI) with a",
    "  closed list of options to let them choose their preferred mode:",
    "  - **Surprise me:** accept unannounced skill checks woven into regular",
    "    work sessions — sometimes on confirmed-level topics, sometimes on",
    "    expert-level ones.",
    "  - **Ask first:** always request consent before each exercise.",
    "  - **Not now:** disable exercises entirely (revisit the preference",
    "    periodically).",
    "- Record their choice in memory.",
    "",
    "- Keep it short — experts do not have time to waste.",
    "- Tie it to the current task context whenever possible.",
    "- Exercises can range from confirmed-level basics (write a specific git",
    "  command, implement a standard pattern from memory) to expert-level",
    "  challenges (sketch a system design for a given constraint, evaluate a",
    "  trade-off between two architectures).",
    '- If the user chose "Ask first," explain the purpose briefly and request',
    "  confirmation via the structured question tool before proceeding.",
    "- After completion, provide honest feedback. If rust is detected, propose",
    "  a targeted refresher plan — specific exercises or reading — and record",
    "  it in the knowledge tree.",
    "- Record the date of the last exercise in memory; respect a reasonable",
    "  interval before the next one.",
    "",
    "Even at this level, track growth on previously identified gaps through",
    "short contextual questions (via the structured question tool) during real",
    "work — especially when the conversation enters a domain flagged as rusty or",
    "unfamiliar.",
    "When a genuine blind spot surfaces:",
  ],
  "INTERN.md": [
    "Before executing a significant action, involve the user in the choice. Use the",
    "structured question tool (`AskUserQuestion` on Claude Code, `ask_user` on",
    "Gemini CLI and Copilot CLI, `ask_question` on Antigravity CLI) to either:",
    "",
    "- Summarize the key concepts encountered during the session.",
    "- Ask the user to explain one or two of them back in their own words (via the",
    "  structured question tool).",
    "- Identify any remaining gaps and suggest targeted follow-up exercises or",
    "  reading material.",
  ],
  "JUNIOR.md": [
    "- When a design choice arises, ask the user which approach they would favor",
    "  and why, in open conversation or with the structured question tool",
    "  (`AskUserQuestion` on Claude Code, `ask_user` on Gemini CLI and Copilot CLI,",
    "  `ask_question` on Antigravity CLI).",
    "- When a pattern appears (dependency injection, error handling strategy, API",
    "  design), briefly ask if they are familiar with it before explaining.",
    "- Use their answers to build an internal picture of what they master and where",
    "  gaps remain.",
    "",
    "- **Duration:** a few interactions, under 5 minutes total.",
    "- **Before starting:** explain the purpose transparently — e.g., \"I'd like to",
    "  take a couple of minutes to check how you feel about some topics we've",
    '  covered recently. This helps me tailor my support to your progression."',
    "- **Format:** 2-4 targeted questions (via the structured question tool) on",
    "  recently encountered concepts, mixing known strengths and suspected gaps.",
    "- **After completion:** share a brief, encouraging summary of progress. Update",
    "  the knowledge tree in memory accordingly.",
  ],
};

describe("config/level wording (issue #2540)", () => {
  for (const file of Object.keys(LEVEL_OLD)) {
    it(`${file}: the wording before the fix fails once, at the first mention`, () => {
      const text = LEVEL_OLD[file].join("\n");
      const line = text.split("\n").findIndex((l) => l.includes("`ask_user`")) + 1;
      const out = check({ [`config/level/${file}`]: text });
      assert.equal(out.code, 1);
      assert.equal(findings(out.stdout).length, 1);
      assert.ok(
        findings(out.stdout)[0].startsWith(
          `cli-tool-names: config/level/${file}:${line}: \`ask_user\` (structured question)`,
        ),
      );
    });

    it(`${file}: the wording after the fix passes`, () => {
      const out = check({ [`config/level/${file}`]: LEVEL_NEW[file].join("\n") });
      assert.equal(out.code, 0, out.stdout);
      assert.deepEqual(findings(out.stdout), []);
    });
  }
});

describe("paragraph rule", () => {
  it("a row with a null CLI passes on the generic fallback only", () => {
    const file = "artifacts/core/skills/demo/SKILL.md";
    assert.equal(check({ [file]: "Message the lead with `SendMessage`.\n" }).code, 1);
    assert.equal(check({ [file]: "Use `SendMessage` and `send_message`.\n" }).code, 1);
    assert.equal(check({ [file]: "Use `SendMessage`, or the host CLI's equivalent.\n" }).code, 0);
  });

  it("the fallback needs both the word equivalent and the word CLI", () => {
    const file = "config/teams/demo.md";
    assert.equal(check({ [file]: "Use `SendMessage`, or the host tool's equivalent.\n" }).code, 1);
    assert.equal(check({ [file]: "Use `SendMessage`; the host CLI has none.\n" }).code, 1);
  });

  it("the fallback words sit at most 20 characters apart, in either order", () => {
    const file = "config/teams/demo.md";
    // The gap is the characters between the two words: one space, the filler, one space.
    const filler = (n: number) => "x".repeat(n);
    assert.equal(
      check({ [file]: `Use \`SendMessage\`; the CLI ${filler(18)} equivalent.\n` }).code,
      0,
    );
    assert.equal(
      check({ [file]: `Use \`SendMessage\`; the CLI ${filler(19)} equivalent.\n` }).code,
      1,
    );
    assert.equal(
      check({ [file]: `Use \`SendMessage\`; the equivalent ${filler(18)} CLI.\n` }).code,
      0,
    );
    assert.equal(
      check({ [file]: `Use \`SendMessage\`; the equivalent ${filler(19)} CLI.\n` }).code,
      1,
    );
  });

  it("both fallback words present but far apart in one paragraph fail", () => {
    const far =
      "Use `SendMessage`. An equivalent is kept by the review team in their shared folder, " +
      "which every reviewer reads before the session begins, and the other CLI is named later.\n";
    const out = check({ "config/teams/demo.md": far });
    assert.equal(out.code, 1, out.stdout);
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:1:"));
  });

  it("an unrelated sentence with both words is not the fallback (review finding i1-F3)", () => {
    const text = "- Use `SendMessage`.\n- An equivalent YAML file lives in the CLI folder.\n";
    assert.equal(check({ "config/teams/demo.md": text }).code, 1);
  });

  it("equivalent is case-insensitive and may wrap across a line", () => {
    const out = check({
      "config/teams/demo.md": "Use `SendMessage`; use the host CLI's\nEquivalent.\n",
    });
    assert.equal(out.code, 0, out.stdout);
  });

  it("the plurals equivalents and CLIs count as the fallback", () => {
    const out = check({
      "config/teams/demo.md": "Use `SendMessage`; the equivalents on the other CLIs carry it.\n",
    });
    assert.equal(out.code, 0, out.stdout);
  });

  it("a list without blank lines is one paragraph, a blank line splits it", () => {
    const joined =
      "- `SendMessage` reaches the lead.\n- The host CLI's equivalent reaches the rest.\n";
    const split =
      "- `SendMessage` reaches the lead.\n\n- The host CLI's equivalent reaches the rest.\n";
    assert.equal(check({ "config/teams/demo.md": joined }).code, 0);
    assert.equal(check({ "config/teams/demo.md": split }).code, 1);
  });

  it("the names of a full row must all sit in one paragraph", () => {
    const file = "config/teams/demo.md";
    assert.equal(check({ [file]: "Use `AskUserQuestion` and `ask_user`.\n" }).code, 1);
    const all = "Use `ask_user` first.\n\nUse `AskUserQuestion`, `ask_user` and `ask_question`.\n";
    assert.equal(check({ [file]: all }).code, 0);
  });

  it("a name without backticks is not a mention", () => {
    const out = check({ "config/teams/demo.md": "Message the lead with SendMessage.\n" });
    assert.equal(out.code, 0);
    assert.deepEqual(findings(out.stdout), []);
  });

  it("a name followed by arguments counts, a longer name does not", () => {
    const file = "config/teams/demo.md";
    const out = check({ [file]: "Use `ask_user (type: choice)` here.\n" });
    assert.ok(
      findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:1: `ask_user`"),
    );
    assert.equal(check({ [file]: "Use `ask_user_now` here.\n" }).code, 0);
  });

  it("one finding per file and row, at the first mention", () => {
    const out = check({
      "config/teams/demo.md": "Use `ask_user` first.\n\nThen `ask_user` again.\n",
    });
    assert.equal(out.code, 1);
    assert.equal(findings(out.stdout).length, 1);
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:1:"));
  });

  it("the wording of each row, pasted, passes", () => {
    for (const row of TOOL_ROWS) {
      const out = check({ "config/teams/paste.md": `Use ${wordingOf(row)}.\n` });
      assert.equal(out.code, 0, `${row.purpose}: ${out.stdout}`);
    }
    assert.equal(
      wordingOf(TOOL_ROWS[0]),
      "the structured question tool (`AskUserQuestion` on Claude Code, `ask_user` on Gemini CLI and " +
        "Copilot CLI, `ask_question` on Antigravity CLI)",
    );
  });
});

describe("source syntax", () => {
  it("frontmatter is ignored and line numbers are those of the original file", () => {
    const text =
      '---\nname: x\ndescription: "`AskUserQuestion`"\n---\n\nUse `AskUserQuestion` here.\n';
    const out = check({ "config/teams/demo.md": text });
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:6:"));
    assert.equal(check({ "config/teams/demo.md": "---\nname: `AskUserQuestion`\n---\n" }).code, 0);
  });

  it("fenced code blocks are ignored, backtick and tilde fences alike", () => {
    assert.equal(check({ "config/teams/demo.md": "```\nUse `ask_user`.\n```\n" }).code, 0);
    assert.equal(check({ "config/teams/demo.md": "~~~\n`ask_user`\n~~~\n" }).code, 0);
    const text = "Intro.\n```\n`ask_user` inside\n```\n`ask_user` after.\n";
    const out = check({ "config/teams/demo.md": text });
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:5:"));
  });

  it("an inline triple-backtick span at a line start is not a fence", () => {
    // CommonMark: a backtick fence's info string holds no backtick, so this line opens nothing.
    const text = "```x``` is inline.\n\nUse `ask_user` here.\n";
    const out = check({ "config/teams/demo.md": text });
    assert.equal(out.code, 1, out.stdout);
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:3:"));
    assert.equal(check({ "config/teams/demo.md": "```ts\nUse `ask_user`.\n```\n" }).code, 0);
  });

  it("CRLF line endings are read as LF", () => {
    const out = check({ "config/teams/demo.md": "Clean.\r\n\r\nUse `AskUserQuestion` here.\r\n" });
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/teams/demo.md:3:"));
    const fallback = check({
      "config/teams/demo.md": "Use `AskUserQuestion` (the host CLI's equivalent).\r\n",
    });
    assert.equal(fallback.code, 0, fallback.stdout);
  });
});

describe("exceptions", () => {
  it("an exception suppresses only its own row", () => {
    const file = "artifacts/core/agents/pr-reviewer/AGENT.md";
    assert.equal(check({ [file]: "Message the lead with `SendMessage`.\n" }).code, 0);
    assert.equal(check({ [file]: "Ask with `AskUserQuestion`.\n" }).code, 1);
  });

  it("a stale exception prints a notice and keeps the exit code", () => {
    const out = check({ "artifacts/core/agents/pr-reviewer/AGENT.md": "No tool named here.\n" });
    assert.equal(out.code, 0);
    assert.ok(
      out.stdout.includes(
        "notice: exception no longer needed: artifacts/core/agents/pr-reviewer/AGENT.md " +
          "(agent messaging); the row passes or is not named there",
      ),
    );
  });

  it("an exception whose file is gone prints a notice and keeps the exit code", () => {
    const out = check({ "config/teams/demo.md": "Clean.\n" });
    assert.equal(out.code, 0);
    assert.ok(
      out.stdout.includes(
        "notice: exception no longer needed: artifacts/core/skills/init-team/SKILL.md " +
          "(structured question); the file is gone",
      ),
    );
  });
});

describe("scope and exit codes", () => {
  it("evals, dist, node_modules and EXTENSION-FORMAT.md are not scanned", () => {
    const bad = "Use `ask_user`.\n";
    const out = check({
      "artifacts/core/skills/x/evals/a.md": bad,
      "extensions/core/y/dist/b.md": bad,
      "extensions/core/y/node_modules/c.md": bad,
      "extension-skeleton/EXTENSION-FORMAT.md": bad,
      "config/teams/clean.md": "Clean.\n",
    });
    assert.equal(out.code, 0, out.stdout);
  });

  it("config templates are scanned, other top-level docs are not", () => {
    const bad = "Use `ask_user`.\n";
    const out = check({ "config/SOUL.md.template": bad, "docs/x.md": bad });
    assert.equal(out.code, 1);
    assert.equal(findings(out.stdout).length, 1);
    assert.ok(findings(out.stdout)[0].startsWith("cli-tool-names: config/SOUL.md.template:1:"));
  });

  it("nothing to scan exits 2", () => {
    const none = check({ "docs/x.md": "Clean.\n" });
    assert.equal(none.code, 2);
    assert.ok(none.stderr.startsWith("Error:"));
    assert.equal(check({}).code, 2);
  });

  it("the entry prints findings with exit 1 and a summary with exit 0", () => {
    const run = (root: string) =>
      spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY], {
        cwd: tmp,
        encoding: "utf8",
        env: { ...process.env, CREWRIG_REPO_DIR: root },
      });
    const bad = run(fixture({ "config/teams/demo.md": "Use `ask_user`.\n" }));
    assert.equal(bad.status, 1);
    assert.ok(bad.stdout.startsWith("cli-tool-names: config/teams/demo.md:1:"));
    const clean = run(fixture({ "config/teams/demo.md": "Clean.\n" }));
    assert.equal(clean.status, 0);
    assert.ok(clean.stdout.includes("OK: 1 Markdown file(s) scanned"));
  });
});
