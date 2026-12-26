// Spec 0325 R3 and R4, spec 0318 R3 and R5: a test-select declaration comment at the start of a line of a TypeScript or
// JavaScript file names the files of an opaque site or of a data read, so its repository paths are no finding of the
// self-contained check and no counted occurrence. Every other occurrence of the same path stays a finding. Real files
// in per-test temporary directories, no mock; the unit cases pass an explicit exemption list (`[]`).

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEMO,
  check,
  demoSkill,
  ex,
  tokensOf,
} from "./lib/framework-release-self-contained-rig.ts";

const EXEC = "scripts/lib/service/exec.ts";
const BACKEND = "scripts/lib/service/schedule-backend.ts";
const SITE = `${DEMO}/scripts/site.ts`;

describe("self-contained check: a test-select declaration comment names no finding (spec 0325 R3)", () => {
  it("reports none of the repository paths of a loads declaration", () => {
    const files = demoSkill({
      [SITE]: [
        "export async function load(svc: string) {",
        `  // test-select: loads ${BACKEND}, ${EXEC}`,
        "  return import(svc);",
        "}",
        "",
      ].join("\n"),
    });

    assert.deepEqual(tokensOf(check(files, []), SITE), []);
  });

  it("reports none of the repository path of a reads declaration, indented with a tab", () => {
    const files = demoSkill({ [SITE]: "export {};\n\t// test-select: reads docs/guide.md\n" });

    assert.deepEqual(tokensOf(check(files, []), SITE), []);
  });

  it("still reports the same path in code in the file that holds the declaration", () => {
    const files = demoSkill({
      [SITE]: [
        `  // test-select: loads ${BACKEND}, ${EXEC}`,
        `  const target = "${EXEC}";`,
        "  export { target };",
      ].join("\n"),
    });

    const result = check(files, []);

    assert.deepEqual(
      result.findings.map((f) => [f.line, f.token]),
      [[2, EXEC]],
    );
  });

  it("does not count a declaration toward the count of an exemption", () => {
    const files = demoSkill({
      [SITE]: [`  // test-select: loads ${BACKEND}`, `  export const b = "${BACKEND}";`].join("\n"),
    });

    const result = check(files, [ex(SITE, BACKEND, "#2155", "owner removes it", 1)]);

    assert.deepEqual(result.findings, []);
    assert.deepEqual(result.countMismatches, []);
    assert.deepEqual(result.staleExemptions, []);
  });
});

describe("self-contained check: any other occurrence of the same path stays a finding (spec 0325 R3)", () => {
  const FORMS: { name: string; line: string }[] = [
    { name: "a string literal in code", line: `export const target = "${EXEC}";` },
    { name: "a line comment that is not a declaration", line: `// see ${EXEC}` },
    { name: "a single-line block comment", line: `/* loads ${EXEC} */` },
    { name: "a declaration after code on its line", line: `foo(); // test-select: loads ${EXEC}` },
    {
      name: "a declaration inside a string literal",
      line: `export const s = "// test-select: loads ${EXEC}";`,
    },
  ];

  for (const form of FORMS) {
    it(`still reports the path in ${form.name}`, () => {
      const files = demoSkill({ [SITE]: `export {};\n${form.line}\n` });

      assert.deepEqual(tokensOf(check(files, []), SITE), [EXEC]);
    });
  }

  it("still reports a declaration-shaped line of a markdown file, which is no comment there", () => {
    const note = `${DEMO}/references/note.md`;
    const files = demoSkill({ [note]: `# n\n\n// test-select: loads ${EXEC}\n` });

    assert.deepEqual(tokensOf(check(files, []), note), [EXEC]);
  });
});
