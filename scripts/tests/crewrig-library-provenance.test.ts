// crewrig-library-provenance.test.ts — the configuration a recompile of the `library` tier is built with (spec 0315
// delta-04 R22; plan of issue #2234, steps 19a and 22a).
//
// Repository side, no archive: the fixed key set of library-provenance.ts is the framework's configuration names, every
// use of a key under artifacts/library/ is a whole provenance value (so adding a framework key or a new use fails here
// until the recovery handles it), and the recovery itself on small version roots: the YAML carrier, the comment
// marker of a Gemini agent, and each refusal, fail closed.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/build-components/config.ts";
import {
  LIBRARY_CONFIG_KEYS,
  LibraryProvenanceError,
  keyUsesOf,
  libraryConfig,
} from "../lib/setup/library-provenance.ts";
import { createYamlText, toYamlLib } from "../lib/yaml-text.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const yaml = createYamlText(toYamlLib(await import("js-yaml")));
const silent = { out: () => {}, err: () => {}, errRaw: () => {} };

const roots: string[] = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

function filesUnder(root: string, rel = ""): string[] {
  return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) => {
    const child = rel === "" ? entry.name : `${rel}/${entry.name}`;
    return entry.isDirectory() ? filesUnder(root, child) : [child];
  });
}

describe("step 22a: the key set and the uses of the keys under artifacts/library/", () => {
  test("the fixed key set is the upper-cased keys of the framework crewrig.config.toml", () => {
    const keys = loadConfig(REPO, process.platform, silent).placeholders.map((p) => p.key);

    assert.deepEqual([...LIBRARY_CONFIG_KEYS].sort(), [...new Set(keys)].sort());
  });

  test("every use of a key under artifacts/library/ is a whole metadata.provenance value", () => {
    const sources = path.join(REPO, "artifacts", "library");
    const uses = filesUnder(sources).flatMap((rel) =>
      keyUsesOf(yaml, rel, fs.readFileSync(path.join(sources, rel), "utf8")),
    );

    assert.ok(uses.length >= 4, `${uses.length} uses found: the check is not vacuous`);
    assert.ok(uses.every((use) => use.key === "CANONICAL_REPO"));
  });

  test("a token that is no configuration key is out of scope: ${NAME}, ${OS}, a template literal", () => {
    const text = "const a = `${NAME}`; const b = `${OS}`; const c = `${RESPONSIVE}`;\n";

    assert.deepEqual(keyUsesOf(yaml, "skills/x/scripts/y.ts", text), []);
  });
});

/** A version root with one library skill and agent, and their compiled counterparts for `cli` (default Claude). */
function versionRoot(options: {
  skill?: string;
  compiledSkill?: string | null;
  agent?: string;
  compiledAgent?: string;
  cliRoot?: string;
}): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-library-prov-")));
  roots.push(root);
  const write = (rel: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const cliRoot = options.cliRoot ?? ".claude";
  write("artifacts/library/skills/s/SKILL.md", options.skill ?? SOURCE("CANONICAL_REPO"));
  if (options.compiledSkill !== null)
    write(`dist/library/${cliRoot}/skills/s/SKILL.md`, options.compiledSkill ?? COMPILED(URL_A));
  if (options.agent !== undefined) {
    write("artifacts/library/agents/a/AGENT.md", options.agent);
    write(`dist/library/${cliRoot}/agents/a.md`, options.compiledAgent ?? "");
  }
  return root;
}

const URL_A = "https://github.com/crewrig/crewrig";
const URL_B = "https://example.com/other/repo";

const SOURCE = (key: string, canonical = `"\${${key}}"`): string =>
  `---\nname: s\nmetadata:\n  provenance:\n    canonical: ${canonical}\n    version: "1.0.0"\n---\n\nBody.\n`;

const COMPILED = (url: string): string =>
  `---\nname: s\nmetadata:\n  provenance:\n    package: "crewrig"\n    version: "1.0.0"\n    canonical: "${url}"\n---\n\nBody.\n`;

const refused = (run: () => unknown, pattern: RegExp): void =>
  assert.throws(
    run,
    (error: unknown) => error instanceof LibraryProvenanceError && pattern.test(error.message),
  );

describe("step 19a: the recovery from the compiled counterparts", () => {
  test("a value is recovered from the YAML carrier; an unused key gets no placeholder", () => {
    const config = libraryConfig(versionRoot({}), "claude", yaml);

    assert.deepEqual(config.placeholders, [{ key: "CANONICAL_REPO", value: URL_A }]);
    assert.equal(config.canonicalRepo, URL_A);
  });

  test("a value is recovered from the comment marker of a Gemini agent", () => {
    const agent = `---\nname: a\nmetadata:\n  provenance:\n    canonical: "\${CANONICAL_REPO}"\n---\n\nAgent.\n`;
    const compiledAgent = `---\nname: a\n---\n<!-- crewrig-provenance: package="crewrig" canonical="${URL_A}" -->\n\nAgent.\n`;
    const root = versionRoot({ agent, compiledAgent, cliRoot: ".gemini" });

    assert.equal(libraryConfig(root, "gemini", yaml).canonicalRepo, URL_A);
  });

  test("two values for one key are refused, naming the key and both values", () => {
    const agent = `---\nname: a\nmetadata:\n  provenance:\n    canonical: "\${CANONICAL_REPO}"\n---\n`;
    const root = versionRoot({ agent, compiledAgent: COMPILED(URL_B) });

    refused(
      () => libraryConfig(root, "claude", yaml),
      /\$\{CANONICAL_REPO\} has two values .*example\.com/,
    );
  });

  test("a missing counterpart, or one without the field, is refused naming the source and the field", () => {
    refused(
      () => libraryConfig(versionRoot({ compiledSkill: null }), "claude", yaml),
      /artifacts\/library\/skills\/s\/SKILL\.md \(metadata\.provenance\.canonical\) has no value/,
    );
    refused(
      () => libraryConfig(versionRoot({ compiledSkill: "---\nname: s\n---\n" }), "claude", yaml),
      /has no value in its compiled counterpart/,
    );
  });

  test("a key outside a provenance field, or a field that is not the whole placeholder, is refused", () => {
    const inBody = `${SOURCE("CANONICAL_REPO")}See \${CANONICAL_REPO}.\n`;
    refused(
      () => libraryConfig(versionRoot({ skill: inBody }), "claude", yaml),
      /\$\{CANONICAL_REPO\} appears in artifacts\/library\/skills\/s\/SKILL\.md outside a metadata\.provenance field/,
    );
    const partial = SOURCE("CANONICAL_REPO", `"\${CANONICAL_REPO}/tree/main"`);
    refused(
      () => libraryConfig(versionRoot({ skill: partial }), "claude", yaml),
      /metadata\.provenance\.canonical of artifacts\/library\/skills\/s\/SKILL\.md is not the whole placeholder/,
    );
  });

  test("a FEEDBACK_REPO use is recovered from the feedback field", () => {
    const skill = `---\nname: s\nmetadata:\n  provenance:\n    feedback: "\${FEEDBACK_REPO}"\n---\n`;
    const compiled = `---\nname: s\nmetadata:\n  provenance:\n    package: "crewrig"\n    feedback: "${URL_B}"\n---\n`;
    const config = libraryConfig(versionRoot({ skill, compiledSkill: compiled }), "claude", yaml);

    assert.deepEqual(config.placeholders, [{ key: "FEEDBACK_REPO", value: URL_B }]);
    assert.equal(config.canonicalRepo, "");
  });
});
