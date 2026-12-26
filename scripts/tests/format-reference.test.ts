// format-reference.test.ts — the organization format reference (spec 0320 R3 to R6, R20, R22).
//
// The reference is generated from artifacts/FORMAT.md by scripts/lib/format-reference/generate.ts, written by a
// framework compile to dist/reference/organization-format.md, and compared with the field inventory of `build`
// by scripts/check-format-reference.ts. Every case runs the real generator on the real source (or on a mutation
// of its text held in memory), and the build and the check run as real child processes in per-test temporary
// trees. Nothing is mocked.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import { FIELD_INVENTORY } from "../lib/build-components/field-inventory.ts";
import { divergenceFindings } from "../lib/format-reference/divergence.ts";
import { generateFormatReference } from "../lib/format-reference/generate.ts";
import { FormatReferenceError } from "../lib/format-reference/markers.ts";
import {
  findReferencePathViolations,
  type ReferencePathViolation,
} from "../lib/format-reference/self-contained.ts";
import { createFixtureTree, REPO, REMOVE_OPTIONS } from "./lib/build-fixture-tree.ts";
import { trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { archiveOfVersion, newWorld } from "./lib/org-rig.ts";

const rigs = trackRigs();
const servers = trackServers();

const NODE_FLAGS = ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"];
const CHECK_SCRIPT = path.join(REPO, "scripts", "check-format-reference.ts");
const SOURCE = fs.readFileSync(path.join(REPO, "artifacts", "FORMAT.md"), "utf8");
const REFERENCE = generateFormatReference(SOURCE);

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "format-reference-")));
after(() => fs.rmSync(scratch, REMOVE_OPTIONS));
let counter = 0;
/** A fresh directory per call: no test shares a path with another. */
function freshDir(): string {
  counter += 1;
  const dir = path.join(scratch, `case-${counter}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const MARKER_COMMENT = /<!--\s*org-format:[\s\S]*?-->/g;
const TABLE_HEADER = /^\|\s*(Field|Key)\s*\|\s*Type\s*\|/;
const SMALL_TABLE = ["| Field | Type | Description |", "|---|---|---|", "| `a` | string | x |"];
const small = (...before: string[]): string =>
  ["# Title", "", ...before, ...SMALL_TABLE, ""].join("\n");

/** The generated field tables: each one's header cells and rows (cells). */
function fieldTables(text: string): { header: string[]; rows: string[][] }[] {
  const lines = text.split("\n");
  const cells = (line: string): string[] =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  const tables: { header: string[]; rows: string[][] }[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (!TABLE_HEADER.test(lines[i])) continue;
    let end = i + 2;
    while (end < lines.length && lines[end].trim().startsWith("|")) end += 1;
    tables.push({
      header: cells(lines[i]),
      rows: lines.slice(i + 2, end).map(cells),
    });
    i = end - 1;
  }
  return tables;
}

/** `text` with the one line that starts with `prefix` replaced by `to` (it must exist exactly once). */
function replaceLine(text: string, prefix: string, to: (line: string) => string | null): string {
  const lines = text.split("\n");
  const at = lines.map((l, i) => (l.startsWith(prefix) ? i : -1)).filter((i) => i !== -1);
  assert.equal(
    at.length,
    1,
    `the mutation target '${prefix}' must be one line, found ${at.length}`,
  );
  const next = to(lines[at[0]]);
  if (next === null) lines.splice(at[0], 1);
  else lines[at[0]] = next;
  return lines.join("\n");
}

function throwsFormatError(source: string, pattern: RegExp): FormatReferenceError {
  let caught: unknown;
  assert.throws(
    () => generateFormatReference(source),
    (error: unknown) => {
      caught = error;
      return error instanceof FormatReferenceError && pattern.test(error.message);
    },
  );
  return caught as FormatReferenceError;
}

describe("R3 the generator on the real source", () => {
  test("two runs are byte-identical, and the output is LF only (a CRLF source gives the same bytes)", () => {
    assert.equal(generateFormatReference(SOURCE), REFERENCE);
    assert.equal(generateFormatReference(SOURCE.replace(/\n/g, "\r\n")), REFERENCE);
    assert.ok(!REFERENCE.includes("\r"));
    assert.ok(REFERENCE.endsWith("\n") && !REFERENCE.endsWith("\n\n"));
  });

  test("the reference opens with its H1 and the note follows it (MD041)", () => {
    const [heading, , note] = REFERENCE.split("\n");
    assert.match(heading, /^# \S/);
    assert.match(note, /^> Reference for the framework version /);
  });

  test("no marker comment survives, and an omitted region is gone while its source text is not", () => {
    assert.match(SOURCE, /org-format:/);
    assert.doesNotMatch(REFERENCE, /org-format/);
    assert.doesNotMatch(REFERENCE, /<!--/);
    const regions = [
      ...SOURCE.matchAll(/<!-- org-format: omit-begin -->([\s\S]*?)<!-- org-format: omit-end -->/g),
    ];
    assert.ok(regions.length > 0, "the source has omit regions");
    for (const region of regions) {
      const probe = region[1]
        .split("\n")
        .map((l) => l.trim())
        .find((l) => l.length > 30);
      assert.ok(probe !== undefined);
      assert.ok(SOURCE.includes(probe));
      assert.ok(!REFERENCE.includes(probe), `omitted text is in the reference: ${probe}`);
    }
  });

  test("the organization text replaces the framework text of its region", () => {
    const orgTexts = [...SOURCE.matchAll(/<!-- org-format: org ([^\n]*?)-->/g)]
      .map((m) => m[1].trim())
      .filter((t) => t !== "");
    assert.ok(orgTexts.length > 10, "the source has organization-only replacements");
    for (const text of orgTexts) assert.ok(REFERENCE.includes(text), `missing: ${text}`);
    assert.ok(!REFERENCE.includes("artifacts/core/skills/<name>/SKILL.md"));
    assert.ok(REFERENCE.includes("`artifacts/org/skills/<name>/SKILL.md`"));
  });

  test("every field table reads Field, Type, Read by build, with a full dotted path and a yes or no cell", () => {
    const tables = fieldTables(REFERENCE);
    const embedded = SOURCE.split("\n").filter((l) =>
      /^\| Field \| Type \| Read by build/.test(l),
    ).length;
    const markers = (SOURCE.match(/<!-- org-format: fields/g) ?? []).length;
    assert.ok(markers >= 4, "the source marks at least the four field tables");
    assert.equal(tables.length, markers + embedded);
    for (const table of tables) {
      assert.deepEqual(table.header.slice(0, 3), ["Field", "Type", "Read by build"]);
      for (const row of table.rows) {
        assert.match(row[0], /^`[^`]+`$/, `the first cell is a backticked path: ${row[0]}`);
        assert.ok(row[2] === "yes" || row[2] === "no", `'${row[2]}' for ${row[0]}`);
      }
    }
    const rows = new Map(tables.flatMap((t) => t.rows).map((r) => [r[0].slice(1, -1), r]));
    for (const full of [
      "claude.agent",
      "metadata.provenance.version",
      "metadata.model.intelligence",
      "metadata.model.tuning.top-p",
      "metadata.tools",
    ]) {
      assert.equal(rows.get(full)?.[2], "yes", full);
    }
    assert.equal(rows.get("type")?.[2], "no");
    assert.equal(rows.get("name")?.[2], "yes");
  });
});

describe("R22 (b) the generator refuses a malformed source and returns nothing", () => {
  test("a field table with no fields marker is refused, naming the table and its line", () => {
    const error = throwsFormatError(
      small(),
      /artifacts\/FORMAT\.md:3: field table '\| Field \| Type \| Description \|' has no fields marker/,
    );
    assert.equal(error.name, "FormatReferenceError");
  });

  test("a real field table whose marker is removed is refused, naming its header and line", () => {
    const lines = SOURCE.split("\n");
    const at = lines.findIndex((l) => l.startsWith("<!-- org-format: fields prefix=claude -->"));
    assert.ok(at !== -1);
    const mutated = replaceLine(SOURCE, "<!-- org-format: fields prefix=claude -->", () => null);
    const header = lines.slice(at + 1).find((l) => TABLE_HEADER.test(l)) as string;
    const error = throwsFormatError(mutated, /has no fields marker before it/);
    assert.ok(error.message.includes(header.trim()));
    assert.match(error.message, new RegExp(`^artifacts/FORMAT\\.md:${at + 1}:`));
  });

  const cases: [string, string, RegExp][] = [
    [
      "an omit-begin never closed",
      small("<!-- org-format: omit-begin -->", "hidden", ""),
      /omit-begin is never closed/,
    ],
    [
      "an omit-end with no opening marker",
      small("<!-- org-format: omit-end -->", ""),
      /omit-end without its opening marker/,
    ],
    [
      "an org region never closed",
      small("<!-- org-format: org text -->", "visible", ""),
      /org is never closed/,
    ],
    [
      "an end-org with no opening marker",
      small("<!-- org-format: end-org -->", ""),
      /end-org without its opening marker/,
    ],
    [
      "an omit region closed by end-org",
      small("<!-- org-format: omit-begin -->", "x", "<!-- org-format: end-org -->", ""),
      /end-org inside the omit-begin region/,
    ],
    [
      "an unknown org-format marker",
      small("<!-- org-format: bogus -->", ""),
      /unknown org-format marker 'bogus'/,
    ],
    [
      "a typo of a marker name",
      small("<!-- org-format: omit-bgin -->", ""),
      /unknown org-format marker/,
    ],
    [
      "org-format outside a comment",
      small("org-format: omit-begin", ""),
      /outside an HTML comment opener/,
    ],
    ["a marker not closed by -->", small("<!-- org-format: omit-begin", ""), /not closed by '-->'/],
    [
      "a fields marker with no table",
      ["# T", "", "<!-- org-format: fields -->", "plain text", ""].join("\n"),
      /not followed by a field table/,
    ],
    [
      "a not-read key the table lacks",
      small("<!-- org-format: fields not-read=zzz -->"),
      /not-read names 'zzz', which this table does not list/,
    ],
  ];
  for (const [name, source, pattern] of cases) {
    test(`${name} is refused`, () => {
      throwsFormatError(source, pattern);
    });
  }

  test("the real source with one omit-end, one end-org or one marker word damaged is refused", () => {
    const first = (text: string, marker: string): string => {
      const at = text.indexOf(marker);
      assert.ok(at !== -1, marker);
      return text.slice(0, at) + text.slice(at + marker.length);
    };
    throwsFormatError(
      first(SOURCE, "<!-- org-format: omit-end -->"),
      /omit-begin|inside the omit-begin/,
    );
    throwsFormatError(first(SOURCE, "<!-- org-format: end-org -->"), /org|end-org/);
    throwsFormatError(
      SOURCE.replace("org-format: omit-begin", "org-format: omit-bgein"),
      /unknown org-format marker/,
    );
  });

  test("a valid small source is generated, so the refusals above are not a generator that always throws", () => {
    const out = generateFormatReference(small("<!-- org-format: fields prefix=p -->"));
    assert.match(out, /\| `p\.a` \| string \| yes \| x \|/);
  });
});

describe("spec 0320 R20 the reference states what build does not require", () => {
  const stripped = SOURCE.replace(MARKER_COMMENT, "");

  test("the marker comments leave the visible text of the source as it was", () => {
    assert.match(
      stripped,
      /1\. Every source file MUST have `name`, `description`, and `type` in\n {3}the frontmatter\./,
    );
    assert.match(stripped, /2\. The `type` field MUST be one of: `skill`, `command`, `agent`\./);
    assert.match(stripped, /3\. The body \(content after the closing `---`\) MUST NOT be empty\./);
    assert.match(
      stripped,
      /\| Field \| Type \| Description \|\n\|-------\|------\|-------------\|\n\| `name` \| string \| Component identifier \(kebab-case\) \|\n\| `description` \| string \| Brief description for discovery\. Used by both tools\. \|\n\| `type` \| string \| `skill`, `command`, or `agent` \|/,
    );
  });

  test("the reference says build does not read type, accepts an absent description and an empty body, and skips a nameless component", () => {
    const rule = (n: number): string => {
      const rules = REFERENCE.slice(REFERENCE.indexOf("## Validation Rules"));
      const line = rules.split("\n").find((l) => l.startsWith(`${n}. `));
      assert.ok(line !== undefined, `rule ${n}`);
      return line;
    };
    assert.match(
      rule(1),
      /`build` refuses a `name` that is a `\.\.` path segment or holds a control character/,
    );
    assert.match(rule(1), /skips with one warning and exit 0 a component with no `name`/);
    assert.match(rule(1), /does not read `type`/);
    assert.match(rule(1), /without refusing an absent or empty one/);
    assert.match(
      rule(1),
      /For a skill, an agent or a command, it reports as an error a component that `build` skips because it reads no `name`/,
    );
    assert.match(rule(2), /`build` does not read `type`/);
    assert.match(rule(2), /does not refuse a wrong `type`/);
    assert.match(rule(3), /`build` does not refuse an empty body/);
    assert.match(REFERENCE, /\| `type` \| string \| no \| `skill`, `command`, or `agent` \|/);
    const enforced = REFERENCE.split("\n").find((l) => l.startsWith("**What `build` enforces.**"));
    assert.ok(enforced !== undefined, "the What `build` enforces paragraph");
    const paragraph = REFERENCE.slice(REFERENCE.indexOf(enforced)).split("\n\n")[0] as string;
    assert.match(paragraph.replaceAll("\n", " "), /a component that `build` skips included/);
  });
});

describe("R4 R5 self-containment of the generated reference", () => {
  // The build refuses with this same function (build-components/format-reference.ts).
  const tokensOf = (text: string): string[] =>
    findReferencePathViolations(text).map((v) => v.token);

  test("the real generated reference has no violation", () => {
    assert.deepEqual(findReferencePathViolations(REFERENCE), []);
  });

  // Built at run time: a home-directory literal in a tracked file fails the machine-path scan.
  const HOME_LIKE = ["", "Users", "someone", "crewrig"].join("/");
  const flagged: [string, string, string][] = [
    ["an absolute macOS path", `See \`${HOME_LIKE}\` here.`, HOME_LIKE],
    ["a parent segment", "Read ../../templates/x.md first.", "../../templates/x.md"],
    ["a framework directory", "See taskfiles/ci/governance.yml.", "taskfiles/ci/governance.yml"],
    [
      "artifacts/Community in any case",
      "In artifacts/Community/skills/x it lives.",
      "artifacts/Community/skills/x",
    ],
    [
      "a parent segment behind the organization directory",
      "Go to artifacts/org/../../docs/x now.",
      "artifacts/org/../../docs/x",
    ],
    ["a Windows drive path", "Open C:\\Users\\me\\x today.", "C:\\Users\\me\\x"],
    ["a task command in a code span", "Run `task ci:pre-push` first.", "task ci:pre-push"],
  ];
  for (const [name, text, token] of flagged) {
    test(`${name} is flagged`, () => {
      assert.ok(
        tokensOf(text).includes(token),
        `${token} not in ${JSON.stringify(tokensOf(text))}`,
      );
    });
  }

  const allowed: [string, string][] = [
    ["the organization directory", "Put it in artifacts/org/skills/x/SKILL.md."],
    ["dist", "Output goes to dist/org/.claude/skills/x/SKILL.md."],
    ["the user data directory", "State is under ~/.crewrig/cache."],
    ["the author command", "Run `node crewrig author format`."],
    ["an https URL", "See https://code.claude.com/docs/en/skills for more."],
    ["a slash command", "Type /init-team to start."],
    ["prose that says task list", "The task list is short."],
  ];
  for (const [name, text] of allowed) {
    test(`${name} is not flagged`, () => {
      assert.deepEqual(findReferencePathViolations(text), []);
    });
  }

  test("a finding carries the 1-based line and the rule", () => {
    const found: ReferencePathViolation[] = findReferencePathViolations("ok\n\nsee ../x/y\n");
    assert.deepEqual(found, [{ line: 3, token: "../x/y", rule: "parent-segment" }]);
  });
});

describe("R6 R22 (e) the divergence check reads the marking of each field", () => {
  const cases = (text: string): string[] =>
    divergenceFindings(text, FIELD_INVENTORY).map((f) => `${f.subject} ${f.case}`);

  test("the real generated reference agrees with the real inventory", () => {
    assert.deepEqual(cases(REFERENCE), []);
  });

  const rowOf = (key: string): string => `| \`${key}\` |`;
  const mutations: [string, string, string][] = [
    [
      "a yes row dropped",
      replaceLine(REFERENCE, rowOf("claude.agent"), () => null),
      "claude.agent validated-not-documented",
    ],
    [
      "type marked yes",
      replaceLine(REFERENCE, rowOf("type"), (l) => l.replace("| no |", "| yes |")),
      "type documented-not-validated",
    ],
    [
      "a Type cell changed",
      replaceLine(REFERENCE, rowOf("claude.context"), (l) =>
        l.replace("| string |", "| integer |"),
      ),
      "claude.context type-mismatch",
    ],
    [
      "a field the inventory has marked no",
      replaceLine(REFERENCE, rowOf("metadata.tools"), (l) => l.replace("| yes |", "| no |")),
      "metadata.tools documented-not-read",
    ],
    [
      "a Read by build cell that is maybe",
      replaceLine(REFERENCE, rowOf("license"), (l) => l.replace("| yes |", "| maybe |")),
      "malformed-read-by-build",
    ],
  ];
  for (const [name, text, expected] of mutations) {
    test(`${name} is reported as '${expected}'`, () => {
      const found = cases(text);
      assert.ok(
        found.some(
          (f) => f === expected || (expected === "malformed-read-by-build" && f.endsWith(expected)),
        ),
        `got ${JSON.stringify(found)}`,
      );
      assert.ok(found.length >= 1 && found.length <= 2, "only the mutated field is reported");
    });
  }

  test("a table whose header lacks Read by build is reported as a malformed header", () => {
    const text = replaceLine(
      REFERENCE,
      "| Field | Type | Read by build | Domain | Unconstrained state |",
      () => "| Field | Type | Domain | Unconstrained state |",
    );
    const found = cases(text);
    assert.ok(
      found.some((f) => f.endsWith("malformed-header")),
      JSON.stringify(found),
    );
  });
});

describe("R22 (e) scripts/check-format-reference.ts as a child process", () => {
  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [...NODE_FLAGS, CHECK_SCRIPT, ...args], {
      cwd: REPO,
      encoding: "utf8",
      env: { ...process.env, CREWRIG_REPO_DIR: "", ...env },
    });

  test("with no argument it checks the source of the repository and exits 0", () => {
    const result = run([]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^OK: the reference agrees with the \d+ fields/m);
  });

  test("with the generated file as its one argument it exits 0", () => {
    const file = path.join(freshDir(), "organization-format.md");
    fs.writeFileSync(file, REFERENCE);
    const result = run([file]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  test("a mutated file exits 1 and prints FAIL <field> <case> for the field", () => {
    const file = path.join(freshDir(), "organization-format.md");
    fs.writeFileSync(
      file,
      replaceLine(REFERENCE, "| `claude.context` |", (l) => l.replace("| string |", "| integer |")),
    );
    const result = run([file]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /^FAIL claude\.context type-mismatch$/m);
  });

  test("a missing file exits 2", () => {
    const result = run([path.join(freshDir(), "absent.md")]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /missing input/);
  });

  test("control characters of the checked file are printed escaped, never raw", () => {
    const file = path.join(freshDir(), "organization-format.md");
    let text = replaceLine(REFERENCE, "| `claude.context` |", (l) =>
      l.replace("| `claude.context` |", "| `claude.context\x1b[2J` |"),
    );
    text = replaceLine(text, "| `claude.agent` |", (l) =>
      l.replace("| string |", "| str\x07ing |"),
    );
    fs.writeFileSync(file, text);

    const result = run([file]);

    assert.equal(result.status, 1, result.stdout + result.stderr);
    const out = result.stdout + result.stderr;
    assert.doesNotMatch(out, /[\x1b\x07]/);
    assert.ok(result.stdout.includes("\\x1b[2J"), result.stdout);
    assert.ok(result.stderr.includes("\\x07"), result.stderr);
  });

  test("a directory argument exits 2 with one line and no stack trace", () => {
    const result = run([freshDir()]);

    assert.equal(result.status, 2);
    assert.match(result.stderr, /not a regular file/);
    assert.equal(result.stderr.trim().split("\n").length, 1, result.stderr);
    assert.doesNotMatch(result.stderr, /^\s+at /m);
  });

  const root = typeof process.getuid === "function" && process.getuid() === 0;
  test(
    "an unreadable file exits 2 with one line and no stack trace",
    { skip: process.platform === "win32" || root },
    () => {
      const file = path.join(freshDir(), "organization-format.md");
      fs.writeFileSync(file, REFERENCE);
      fs.chmodSync(file, 0o000);

      const result = run([file]);

      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stderr, /unreadable input/);
      assert.doesNotMatch(result.stderr, /^\s+at /m);
    },
  );

  test("two arguments exit 2 with the usage line", () => {
    const result = run(["a.md", "b.md"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Usage: check-format-reference\.ts/);
  });

  test("a malformed source under CREWRIG_REPO_DIR exits 1 with a malformed-source finding", () => {
    const repo = freshDir();
    fs.mkdirSync(path.join(repo, "artifacts"));
    fs.writeFileSync(path.join(repo, "artifacts", "FORMAT.md"), small());
    const result = run([], { CREWRIG_REPO_DIR: repo });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /^FAIL artifacts\/FORMAT\.md malformed-source$/m);
    assert.match(result.stderr, /has no fields marker before it/);
  });

  test("a repository with no artifacts/FORMAT.md exits 2", () => {
    const result = run([], { CREWRIG_REPO_DIR: freshDir() });
    assert.equal(result.status, 2);
  });
});

describe("R4 the build publishes the reference", () => {
  const REFERENCE_FILE = "dist/reference/organization-format.md";

  test("a framework compile writes dist/reference/organization-format.md equal to the generator output", () => {
    const tree = createFixtureTree();
    tree.artifact("FORMAT.md", SOURCE);

    const result = tree.run([]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(tree.read(REFERENCE_FILE), REFERENCE);
    const left = fs.readdirSync(path.dirname(tree.resolve(REFERENCE_FILE)));
    assert.deepEqual(left, ["organization-format.md"], "no temporary file is left");
  });

  test("--check writes nothing, and leaves an existing reference alone", () => {
    const tree = createFixtureTree();
    tree.artifact("FORMAT.md", SOURCE);

    const result = tree.run(["--check"]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(!tree.exists("dist/reference"), "--check created dist/reference");
    tree.write(REFERENCE_FILE, "kept\n");
    assert.equal(tree.run(["--check"]).status, 0);
    assert.equal(tree.read(REFERENCE_FILE), "kept\n");
  });

  test("issue 2589 an up-to-date reference is not rewritten: its modification time does not move", () => {
    const tree = createFixtureTree();
    tree.artifact("FORMAT.md", SOURCE);
    assert.equal(tree.run([]).status, 0);
    const past = new Date("2001-01-01T00:00:00Z");
    fs.utimesSync(tree.resolve(REFERENCE_FILE), past, past);

    const result = tree.run([]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(fs.statSync(tree.resolve(REFERENCE_FILE)).mtimeMs, past.getTime());
    assert.equal(tree.read(REFERENCE_FILE), REFERENCE);
  });

  test("a stale reference is rewritten to the generator output", () => {
    const tree = createFixtureTree();
    tree.artifact("FORMAT.md", SOURCE);
    assert.equal(tree.run([]).status, 0);
    tree.write(REFERENCE_FILE, "stale\n");

    const result = tree.run([]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(tree.read(REFERENCE_FILE), REFERENCE);
  });

  test("a malformed source fails the compile with the line and writes no reference", () => {
    const tree = createFixtureTree();
    tree.artifact("FORMAT.md", small());

    const result = tree.run([]);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /artifacts\/FORMAT\.md:3: field table .* has no fields marker/);
    assert.ok(!tree.exists(REFERENCE_FILE));
  });

  test("a compile of a tree with no artifacts/FORMAT.md writes nothing and succeeds", () => {
    const tree = createFixtureTree();

    const result = tree.run([]);

    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.ok(!tree.exists("dist/reference"));
  });

  test("the two-root organization build writes no reference", { timeout: 300_000 }, async () => {
    // The archive also carries the source (the manifest does not ship it), so a two-root run that wrote
    // the reference would have a source to generate it from.
    const archive = archiveOfVersion("1.0.0-test.1", {
      replace: { "artifacts/FORMAT.md": SOURCE },
    });
    const world = await newWorld(rigs, servers, archive);
    const dir = world.makeOrg();
    const shipped = path.join(world.versionRoot(), ...REFERENCE_FILE.split("/"));

    const run = await world.run(dir, "build");

    assert.equal(run.code, 0, run.out);
    const found: string[] = [];
    const walk = (current: string): void => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "organization-format.md") found.push(full);
      }
    };
    walk(dir);
    assert.deepEqual(found, [], "the organization directory holds a generated reference");
    assert.equal(
      fs.readFileSync(shipped, "utf8"),
      REFERENCE,
      "the archive ships the reference the framework compile wrote",
    );
  });
});

describe("R5 the build refuses a reference that names a forbidden path", () => {
  const REFERENCE_FILE = "dist/reference/organization-format.md";
  const ANCHOR = "This document specifies the single-source format";
  const withText = (text: string): string => {
    assert.ok(SOURCE.includes(ANCHOR));
    return SOURCE.replace(ANCHOR, `${text} ${ANCHOR}`);
  };
  const lineOf = (source: string, token: string): number =>
    generateFormatReference(source)
      .split("\n")
      .findIndex((l) => l.includes(token)) + 1;

  const cases: [string, string, string][] = [
    ["an absolute path", "/opt/crewrig/notes.md", "(absolute-path)"],
    ["a parent path", "../../templates/x.md", "(parent-segment)"],
  ];
  for (const [name, token, rule] of cases) {
    test(`${name} in the replacement text fails the compile, names the token and line, and writes nothing`, () => {
      const tree = createFixtureTree();
      const source = withText(`See ${token}.`);
      tree.artifact("FORMAT.md", source);
      const line = lineOf(source, token);
      assert.ok(line > 0);

      const result = tree.run([]);

      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.ok(
        result.stderr.includes(`line ${line}: ${token} ${rule}`),
        `stderr: ${result.stderr}`,
      );
      assert.ok(!tree.exists(REFERENCE_FILE), "a reference was written");
      assert.ok(!tree.exists("dist/reference"), "dist/reference was created");
    });
  }
});

describe("R5 the inventory and the build agree on the checkout", () => {
  test("build-components --check exits 0: the committed outputs match the sources the inventory reads", () => {
    const result = spawnSync(
      process.execPath,
      [...NODE_FLAGS, path.join(REPO, "scripts", "build-components.ts"), "--check"],
      {
        cwd: REPO,
        encoding: "utf8",
        env: { ...process.env, CI: "", LC_ALL: "C" },
      },
    );
    assert.equal(result.status, 0, result.stdout.slice(-600) + result.stderr.slice(-600));
    assert.match(result.stdout, /OK: All generated files match source\./);
  });
});
