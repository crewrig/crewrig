// ci-node-floor.test.ts — the regression guard of the Node.js floor (spec 0240 R3, ticket #2494): no repository CI
// file pins a Node.js major below FLOOR. The single source of the floor is scripts/lib/node-floor-guard.js.
//
// findPins(files) and findBelowFloor(files, floor) are pure. A file's scope is its path: workflows, composite actions
// (and the default of their `node` input), capabilities (`runtime: node@N`), .gitlab-ci.yml (`node:N`) and the generator
// sources scripts/lib/build-ci/*.ts (literal `node:N`, `node@N`). The skill references, test fixtures and docs are out.
// A version may be quoted, dotted, `v`-prefixed or ranged (">=20", '~20'). A listed version counts in a flow list
// (`node: [20, 22]`), a block list or `default:` under a valueless `node:` or `node-version:` key. An expression
// (`${{ inputs.node }}`) is not a version. In YAML a `#` line, and the text from a ` #` on, is ignored; in TypeScript
// every line counts, since a doc comment quoting a pin is a pin someone may copy. The real-tree case reads the files
// with readdirSync, not `git ls-files`, so a file not yet tracked is checked too.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GUARD = path.join(REPO, "scripts", "lib", "node-floor-guard.js");
const { FLOOR } = createRequire(import.meta.url)(GUARD) as { FLOOR: number };

export interface RepoFile {
  path: string;
  text: string;
}

export interface Pin {
  path: string;
  line: number;
  text: string;
  major: number;
}

type Kind = "yaml" | "action" | "typescript";

const SCOPES: [RegExp, Kind][] = [
  [/^\.github\/workflows\/[^/]+\.yml$/, "yaml"],
  [/^\.github\/actions\/(?:[^/]+\/)*action\.yml$/, "action"],
  [/^ci\/capabilities\/[^/]+\.yml$/, "yaml"],
  [/^\.gitlab-ci\.yml$/, "yaml"],
  [/^scripts\/lib\/build-ci\/[^/]+\.ts$/, "typescript"],
];

/** A version as a pin writes it: an optional quote, an optional range or `v` prefix, then the major and the rest. */
const VERSION = String.raw`['"]?\s*(?:[v~^<>=]+\s*)?(\d+(?:\.\d+)*)`;

const PIN_PATTERNS: RegExp[] = [
  new RegExp(String.raw`\bnode-version:\s*${VERSION}`, "g"),
  new RegExp(String.raw`\bnode:\s*${VERSION}`, "g"),
  new RegExp(String.raw`(?<![\w@/.-])node@(?:[v~^<>=]+)?(\d+(?:\.\d+)*)`, "g"),
];
/** A flow list after a `node:` or `node-version:` key: `node: [20, 22]`, `node-version: [ "22.x" ]`. */
const FLOW_LIST = /\bnode(?:-version)?:\s*\[([^\]]*)\]/g;
/** One list item or value, anchored, in the VERSION form. */
const ITEM = new RegExp(`^\\s*${VERSION}`);

function kindOf(filePath: string): Kind | null {
  for (const [pattern, kind] of SCOPES) {
    if (pattern.test(filePath)) return kind;
  }
  return null;
}

/** The part of a line that is code: YAML comments removed, TypeScript lines unchanged. */
function codeOf(line: string, kind: Kind): string {
  if (kind === "typescript") return line;
  if (line.trimStart().startsWith("#")) return "";
  return line.replace(/(^|\s)#.*$/, "");
}

function pinOf(filePath: string, line: number, text: string, version: string): Pin {
  return { path: filePath, line, text, major: Number(version.split(".")[0]) };
}

/**
 * The versions listed under a `node:` or `node-version:` key with no value on its line: the `- N` items of a block
 * list and the `default:` value of a composite input. Lines nested under the key are read until one dedents to it.
 */
function blockVersions(filePath: string, lines: string[]): Pin[] {
  const found: Pin[] = [];
  lines.forEach((raw, index) => {
    const head = /^(\s*)(?:node|node-version):\s*$/.exec(codeOf(raw, "yaml"));
    if (head === null) return;
    const indent = head[1].length;
    for (let j = index + 1; j < lines.length; j++) {
      const body = codeOf(lines[j], "yaml");
      if (body.trim() === "") continue;
      if (body.length - body.trimStart().length <= indent) break;
      const item = /^\s*(?:-|default:)(.*)$/.exec(body);
      const version = item === null ? null : ITEM.exec(item[1]);
      if (version !== null) found.push(pinOf(filePath, j + 1, body.trim(), version[1]));
    }
  });
  return found;
}

/** Every Node.js pin of the files in scope, with its line and its major version. */
export function findPins(files: RepoFile[]): Pin[] {
  const pins: Pin[] = [];
  for (const file of files) {
    const kind = kindOf(file.path);
    if (kind === null) continue;
    const lines = file.text.split("\n");
    lines.forEach((raw, index) => {
      const code = codeOf(raw, kind);
      for (const pattern of PIN_PATTERNS) {
        for (const match of code.matchAll(pattern)) {
          pins.push(pinOf(file.path, index + 1, raw.trim(), match[1]));
        }
      }
      for (const flow of code.matchAll(FLOW_LIST)) {
        for (const item of flow[1].split(",")) {
          const version = ITEM.exec(item);
          if (version !== null) pins.push(pinOf(file.path, index + 1, raw.trim(), version[1]));
        }
      }
    });
    if (kind !== "typescript") pins.push(...blockVersions(file.path, lines));
  }
  return pins;
}

/** One problem line per pin whose major version is below `floor`, naming the file, the line and the pin. */
export function findBelowFloor(files: RepoFile[], floor: number): string[] {
  return findPins(files)
    .filter((pin) => pin.major < floor)
    .map(
      (pin) =>
        `${pin.path}:${pin.line}: "${pin.text}" pins Node.js ${pin.major}, below the floor ${floor}`,
    );
}

function listed(dir: string): string[] {
  return readdirSync(path.join(REPO, dir)).sort();
}

function actionFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(path.join(REPO, dir), { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) found.push(...actionFiles(rel));
    else if (entry.name === "action.yml") found.push(rel);
  }
  return found;
}

/** The repository files in scope, read from the working tree. */
function collectRepoFiles(): RepoFile[] {
  const rel: string[] = [".gitlab-ci.yml", ...actionFiles(".github/actions")];
  for (const name of listed(".github/workflows")) {
    if (name.endsWith(".yml")) rel.push(`.github/workflows/${name}`);
  }
  for (const name of listed("ci/capabilities")) {
    if (name.endsWith(".yml")) rel.push(`ci/capabilities/${name}`);
  }
  for (const name of listed("scripts/lib/build-ci")) {
    if (name.endsWith(".ts")) rel.push(`scripts/lib/build-ci/${name}`);
  }
  return rel.sort().map((p) => ({ path: p, text: readFileSync(path.join(REPO, p), "utf8") }));
}

const WORKFLOW = ".github/workflows/fixture.yml";
const CAPABILITY = "ci/capabilities/fixture.yml";
const GITLAB = ".gitlab-ci.yml";
const ACTION = ".github/actions/fixture/action.yml";
const BUILD = "scripts/lib/build-ci/fixture.ts";

/** Each case: a path in scope and a text that pins Node.js below the floor. */
const BELOW_FLOOR: [string, string][] = [
  [WORKFLOW, "node-version: 20"],
  [WORKFLOW, "node-version: 22"],
  [WORKFLOW, "node-version: '22.12.0'"],
  [WORKFLOW, 'node-version: "22"'],
  [WORKFLOW, "node-version: 22 # the minimum"],
  [WORKFLOW, "node-version: v22"],
  [WORKFLOW, 'node-version: ">=20"'],
  [WORKFLOW, "node-version: '~20'"],
  [WORKFLOW, "node-version: ^20.11"],
  [WORKFLOW, "      with: {mode: run, id: x, node: 22, install: none}"],
  [WORKFLOW, "        node: 20"],
  [WORKFLOW, "        node-version: [20, 24]"],
  [WORKFLOW, '        node-version: [ "22.x" ]'],
  [WORKFLOW, "      matrix: {node: [20, 22]}"],
  [WORKFLOW, "    node-version:\n      - 24\n      - 20"],
  [WORKFLOW, "    node:\n      - 22"],
  [WORKFLOW, "    container: node:22-bookworm"],
  [CAPABILITY, "      runtime: node@22"],
  [CAPABILITY, "      runtime: node@v22"],
  [CAPABILITY, "      runtime: [python@3.12, node@22]"],
  [CAPABILITY, '      runtime: "node@22.12.0"'],
  [GITLAB, "  image: node:22"],
  [GITLAB, "  name: node:20"],
  [GITLAB, "  image: node:18.20.0"],
  [ACTION, '  node:\n    description: Node.js major version.\n    default: "22"'],
  [BUILD, "/** `node@22` -> `node:22`, a doc comment */"],
  [BUILD, 'export const IMAGE = "node:22";'],
];

/** Each case: a path in scope and a text that is not a pin below the floor (a floor-or-above pin, an expression, a comment). */
const NOT_BELOW_FLOOR: [string, string][] = [
  [WORKFLOW, "node-version: 24"],
  [WORKFLOW, 'node-version: "24.0.0"'],
  [WORKFLOW, "node-version: v24"],
  [WORKFLOW, 'node-version: ">=24"'],
  [WORKFLOW, "node-version: ${{ inputs.node }}"],
  [WORKFLOW, "        node: ${{ inputs.node }}"],
  [WORKFLOW, "        node-version: [${{ inputs.node }}]"],
  [WORKFLOW, 'node-version: [ "24.x", 26 ]'],
  [WORKFLOW, "    node-version:\n      - ${{ inputs.node }}\n      - 24"],
  [WORKFLOW, "# node-version: 22"],
  [WORKFLOW, "node-version: 24 # was 22"],
  [WORKFLOW, "node-version: [24, 26] # was [20, 22]"],
  [CAPABILITY, "      runtime: node@24"],
  [CAPABILITY, "      runtime: [python@3.12, node@24]"],
  [CAPABILITY, "# runtime: node@22 (historical)"],
  [CAPABILITY, "      runtime: node@24  # node@22 rule"],
  [CAPABILITY, "      - npm install @types/node@22"],
  [GITLAB, "  image: node:24"],
  [GITLAB, "  image: node:24-alpine"],
  [GITLAB, "# image: node:22"],
  [ACTION, '  node:\n    description: Node.js major version.\n    default: "24"'],
  [BUILD, "const image = `node:${major}`;"],
  [BUILD, "// the floor is node@24"],
  ["docs/fixture.md", "runtime: node@22"],
  [".github/skills/fixture/references/fixture.md", "image: node:22"],
  ["scripts/tests/fixtures/fixture.yml", "runtime: node@22"],
];

describe("findBelowFloor: pins below the floor are flagged", () => {
  for (const [filePath, text] of BELOW_FLOOR) {
    test(`${filePath}: ${JSON.stringify(text)}`, () => {
      const problems = findBelowFloor([{ path: filePath, text }], FLOOR);
      assert.notDeepEqual(problems, [], text);
    });
  }

  test("each versioned form is listed: node@20, node@22 and '22.12.0' each give one problem", () => {
    const text = "      runtime: [node@20, node@22]\n";
    assert.equal(findBelowFloor([{ path: CAPABILITY, text }], FLOOR).length, 2);
  });

  test("each item of a flow list is listed: [20, 22] gives two problems, [24, 20] one", () => {
    const flow = (text: string) => findBelowFloor([{ path: WORKFLOW, text }], FLOOR).length;
    assert.equal(flow("node-version: [20, 22]"), 2);
    assert.equal(flow("node-version: [24, 20]"), 1);
  });

  test("a problem line names the file, the line, the pin and the floor", () => {
    const problems = findBelowFloor(
      [{ path: WORKFLOW, text: "name: ci\nnode-version: 22\n" }],
      FLOOR,
    );
    assert.equal(problems.length, 1);
    assert.ok(problems[0].startsWith(`${WORKFLOW}:2: `), problems[0]);
    assert.ok(problems[0].includes("node-version: 22"), problems[0]);
    assert.ok(problems[0].includes(`below the floor ${FLOOR}`), problems[0]);
  });

  test("the floor argument is the bound: 24 is below a floor of 26", () => {
    assert.equal(findBelowFloor([{ path: WORKFLOW, text: "node-version: 24" }], 26).length, 1);
  });
});

describe("findBelowFloor: pins at or above the floor, expressions and comments are not flagged", () => {
  for (const [filePath, text] of NOT_BELOW_FLOOR) {
    test(`${filePath}: ${JSON.stringify(text)}`, () => {
      assert.deepEqual(findBelowFloor([{ path: filePath, text }], FLOOR), [], text);
    });
  }
});

describe("the real tree", () => {
  const files = collectRepoFiles();

  test("the scan reads the CI files and finds their pins (not vacuous)", () => {
    const paths = new Set(files.map((f) => f.path));
    for (const expected of [
      ".gitlab-ci.yml",
      ".github/workflows/_ci-governance.yml",
      ".github/actions/ci-job/action.yml",
      "ci/capabilities/governance-ci2.yml",
      "scripts/lib/build-ci/tools.ts",
    ]) {
      assert.ok(paths.has(expected), `${expected} is scanned`);
    }
    assert.ok(findPins(files).length > 0, "at least one pin is found");
  });

  test(`no repository CI file pins Node.js below ${FLOOR}`, () => {
    assert.deepEqual(findBelowFloor(files, FLOOR), []);
  });
});
