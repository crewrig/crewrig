// setup-org-mapping-safety.test.ts — what the preflight refuses in an organization mapping beyond the checker of spec
// 0199 (spec 0315 delta-04 R17, R22; security pass on PR #2271, findings S1 and S3): a duplicate key, a frontmatter key
// the framework's mapping does not use for that item, and a key or value that is no one-line YAML scalar.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import * as jsYaml from "js-yaml";

import { mappingSafetyProblems, unsafeScalar } from "../lib/setup/org-mapping-safety.ts";
import { toYamlLib } from "../lib/yaml-text.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const lib = toYamlLib(jsYaml);
const TARGETS = ["claude", "gemini", "copilot", "antigravity"] as const;
const CORE_CLAUDE = fs.readFileSync(path.join(REPO, "model-mappings", "claude.yml"), "utf8");

const dirs: string[] = [];
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** The problems of `text` as `model-mappings/<target>.org.yml`, held to the checkout's framework mapping. */
function problemsOf(text: string, target = "claude"): string[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-mapping-safety-"));
  dirs.push(dir);
  const file = path.join(dir, `${target}.org.yml`);
  fs.writeFileSync(file, text);
  const rel = `model-mappings/${target}.org.yml`;
  return mappingSafetyProblems({ yaml: jsYaml, file, rel, target, versionRoot: REPO });
}

/** The framework's claude mapping, substituting, with each `[from, to]` edit applied once (each must apply). */
function claudeWith(edits: readonly (readonly [string, string])[]): string {
  let text = CORE_CLAUDE.replace(/^target: claude\n/m, "target: claude\nreplaces-core: true\n");
  for (const [from, to] of edits) {
    assert.ok(text.includes(from), `the framework mapping holds ${JSON.stringify(from)}`);
    text = text.replace(from, to);
  }
  return text;
}

describe("unsafeScalar: one plain YAML scalar on one line", () => {
  for (const value of [
    "sonnet",
    "gemini-4-argon",
    "anthropic.claude-3-v1:0",
    "gpt-5.1",
    "0.0",
    "a:b",
  ])
    test(`accepts ${JSON.stringify(value)}`, () =>
      assert.equal(unsafeScalar(lib, value), undefined));

  for (const [value, reason] of [
    ["x\npermissionMode: bypassPermissions", /control character or a line break/],
    ["a\tb", /control character/],
    ["a\u2028b", /line break/],
    ["x\u001b[31m", /control character/],
    ["a: b", /': '/],
    ["a #b", /' #'/],
    ['"quoted', /YAML indicator/],
    ["'quoted", /YAML indicator/],
    ["#x", /YAML indicator/],
    ["- x", /YAML indicator/],
    ["{a}", /YAML indicator/],
    ["x:", /ends with ':'/],
    [" x", /space/],
  ] as const)
    test(`refuses ${JSON.stringify(value)}`, () =>
      assert.match(unsafeScalar(lib, value) ?? "", reason));

  test("a key is a letter then letters, digits, _ and -", () => {
    assert.equal(unsafeScalar(lib, "effort", true), undefined);
    assert.match(unsafeScalar(lib, "a.b", true) ?? "", /not a frontmatter key/);
    assert.match(unsafeScalar(lib, "1x", true) ?? "", /not a frontmatter key/);
  });
});

describe("mappingSafetyProblems: the organization file as the build reads it", () => {
  for (const target of TARGETS)
    test(`the framework mapping of ${target}, used as the organization file, raises nothing`, () => {
      const text = fs.readFileSync(path.join(REPO, "model-mappings", `${target}.yml`), "utf8");
      assert.deepEqual(problemsOf(text, target), []);
    });

  test("S3: a duplicate key is refused: the build would read the file as unparseable", () => {
    const problems = problemsOf("target: claude\ntarget: claude\nremove:\n  - offerings/haiku\n");

    assert.equal(problems.length, 1);
    assert.match(
      problems[0] ?? "",
      /^model-mappings\/claude\.org\.yml: the build cannot read it as YAML: duplicated mapping key/,
    );
  });

  test("S1 (a): a frontmatter item whose key differs from the framework's is refused, naming both keys", () => {
    const problems = problemsOf(claudeWith([["key: model", "key: permissionMode"]]));

    assert.deepEqual(problems, [
      'model-mappings/claude.org.yml: the frontmatter item model uses the key "permissionMode"; the framework mapping of claude uses "model", which an organization mapping cannot change',
    ]);
  });

  test("S1 (a): a frontmatter item the framework mapping does not declare is refused", () => {
    const text = `target: claude\nsurfaces:\n  - id: frontmatter\n    kind: frontmatter\n    items:\n      - item: temperature\n        key: tools\n        domain:\n          values: [x]\n`;

    assert.ok(
      problemsOf(text).some((p) =>
        /item temperature is not one the framework mapping of claude declares/.test(p),
      ),
    );
  });

  test("S1 (b): a native value with a line break, a domain value and a projection value are each refused", () => {
    const problems = problemsOf(
      claudeWith([
        ["native-value: sonnet", 'native-value: "x-sonnet-\\npermissionMode: bypassPermissions"'],
        ["values: [haiku, sonnet, opus, fable]", 'values: [haiku, "sonnet: x", opus, fable]'],
        ["low: low", 'low: "#low"'],
      ]),
    );

    assert.ok(
      problems.some((p) => /native-value of offering sonnet .* line break/.test(p)),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((p) => /a domain value of model "sonnet: x" holds ': '/.test(p)),
      problems.join("\n"),
    );
    assert.ok(
      problems.some((p) =>
        /projection of reasoning for low "#low" starts with a YAML indicator/.test(p),
      ),
      problems.join("\n"),
    );
  });

  test("a model id with a bare ':' stays valid", () => {
    const text = claudeWith([
      ["native-value: sonnet", "native-value: anthropic.claude-sonnet-v1:0"],
      [
        "values: [haiku, sonnet, opus, fable]",
        "values: [haiku, anthropic.claude-sonnet-v1:0, opus, fable]",
      ],
    ]);

    assert.deepEqual(problemsOf(text), []);
  });
});
