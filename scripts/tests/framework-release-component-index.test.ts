// Spec 0331 R6, R7: the component index of the release archive (framework-release/component-index.ts). Its cases are
// apart from framework-release-build.test.ts, which the 300-line gate (monorepo-release-file-size.test.ts) keeps short.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { main } from "../lib/framework-release/build-main.ts";
import { Fixture } from "./lib/framework-release-fixture.ts";
import { readTarGz } from "./lib/tar-reader.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");

let fx: Fixture;
let manifest = "";
beforeEach(() => {
  fx = new Fixture();
  manifest = path.join(fx.root, "manifest.txt");
});
afterEach(() => fx.dispose());

async function build(lines: string, kind = "prerelease", tag = "crewrig-v1.0.0-next.1") {
  fs.writeFileSync(manifest, lines);
  const out: string[] = [];
  const err: string[] = [];
  const outDir = path.join(fx.root, "out");
  const code = await main(
    [
      "--kind",
      kind,
      "--tag",
      tag,
      "--out",
      outDir,
      "--root",
      fx.work,
      "--repository",
      "o/r",
      "--workflow-path",
      ".github/workflows/w.yml",
      "--manifest",
      manifest,
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
    {},
  );
  return { code, out, err, outDir };
}

/**
 * The js-yaml package beside the fixture, as `npm ci` leaves it (spec 0315 step 6): the release build
 * stages it, and the lock it is checked against names the same version.
 */
function vendorYaml(): void {
  const src = path.join(REPO, "node_modules", "js-yaml");
  const dst = path.join(fx.work, "node_modules", "js-yaml");
  fs.mkdirSync(path.join(dst, "dist"), { recursive: true });
  const pkg = fs.readFileSync(path.join(src, "package.json"), "utf8");
  fs.writeFileSync(path.join(dst, "package.json"), pkg);
  fs.copyFileSync(path.join(src, "LICENSE"), path.join(dst, "LICENSE"));
  fs.copyFileSync(path.join(src, "dist", "js-yaml.mjs"), path.join(dst, "dist", "js-yaml.mjs"));
  const version = (JSON.parse(pkg) as { version: string }).version;
  const lock = { packages: { "node_modules/js-yaml": { version } } };
  fs.writeFileSync(path.join(fx.work, "package-lock.json"), JSON.stringify(lock));
}

function seed(): void {
  fx.commit({ "rules/a.md": "a", "rules/sub/b.md": "b", "hooks/run.ts": "h", "other/c.txt": "c" });
  vendorYaml();
}

describe("spec 0331 R6, R7: the component index of the release archive", () => {
  const INDEX = "dist/reference/framework-components.json";
  const skillMd = (name: string): string => `---\nname: ${name}\n---\n`;
  const sources = {
    "artifacts/core/skills/init-team/SKILL.md": skillMd("init-team"),
    "artifacts/core/agents/reviewer/AGENT.md": skillMd("reviewer"),
    "artifacts/library/skills/shared/SKILL.md": skillMd("shared"),
  };

  it("names each source, its release version and whether organizations receive it", async () => {
    seed();
    fx.commit(sources);
    const res = await build(`rules\n${INDEX}\n`);
    assert.equal(res.code, 0, res.err.join("\n"));
    const record = readTarGz(path.join(res.outDir, "crewrig-1.0.0-next.1.tgz")).find(
      (r) => r.path === INDEX,
    );
    assert.ok(record, "the archive holds the index");
    const text = record.data.toString("utf8");
    assert.ok(!text.includes("\r"));
    assert.deepEqual(JSON.parse(text), {
      schema: 1,
      version: "1.0.0-next.1",
      components: [
        {
          type: "agent",
          name: "reviewer",
          source: "artifacts/core/agents/reviewer/AGENT.md",
          shipped: false,
        },
        {
          type: "skill",
          name: "init-team",
          source: "artifacts/core/skills/init-team/SKILL.md",
          shipped: true,
        },
        {
          type: "skill",
          name: "shared",
          source: "artifacts/library/skills/shared/SKILL.md",
          shipped: true,
        },
      ],
    });
  });

  it("fails on a source git does not track, whose link would not resolve at the tag", async () => {
    seed();
    fs.mkdirSync(path.join(fx.work, "artifacts", "core", "skills", "draft"), { recursive: true });
    fs.writeFileSync(
      path.join(fx.work, "artifacts", "core", "skills", "draft", "SKILL.md"),
      skillMd("draft"),
    );
    const res = await build("rules\n");
    assert.equal(res.code, 1);
    assert.match(res.err.join("\n"), /artifacts\/core\/skills\/draft\/SKILL\.md.*track/);
    assert.equal(fs.existsSync(res.outDir), false);
  });
});
