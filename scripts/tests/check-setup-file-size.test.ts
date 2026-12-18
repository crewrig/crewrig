// check-setup-file-size.test.ts — black-box test of scripts/check-setup-file-size.ts (spec 0256 R3).
// Each case replays a classified failure of the Windows CI (issue #2417): the 300-line limit must
// fail on a host without Windows. Fixtures live in mkdtemp directories only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(SCRIPTS, "check-setup-file-size.ts");
const tmp = realpathSync(mkdtempSync(path.join(tmpdir(), "setup-file-size-")));
after(() => rmSync(tmp, { recursive: true, force: true }));

const run = (root: string) => {
  const r = spawnSync(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", ENTRY], {
    cwd: tmp,
    encoding: "utf8",
    env: { ...process.env, CREWRIG_REPO_DIR: root },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
};

let n = 0;
/** A fixture root holding `scripts/lib/setup` and the given files (repo-relative path -> content). */
function fixture(files: Record<string, string>, withSetupDir = true): string {
  const root = path.join(tmp, `r${n++}`);
  if (withSetupDir) mkdirSync(path.join(root, "scripts/lib/setup"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

/** `lines` lines, each ended by a line feed. */
const lines = (count: number) => "x\n".repeat(count);

const finding = (rel: string, count: number) =>
  `setup-file-size: ${rel}: ${count} lines (limit 300)`;

describe("check-setup-file-size", () => {
  it("flags the 355-line setup-steps-rules-edge test (CI row 1)", () => {
    const rel = "scripts/tests/setup-steps-rules-edge.test.ts";
    const r = run(fixture({ [rel]: lines(355) }));
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.ok(r.stderr.includes(`${finding(rel, 355)}\n`));
    assert.equal(r.stderr.split("\n").filter((l) => l.startsWith("setup-file-size:")).length, 1);
  });

  it("reports three offenders in one run (CI row 8)", () => {
    const offenders = {
      "scripts/lib/setup/org-mcp-claude-argv.ts": 326,
      "scripts/tests/setup-deps.test.ts": 337,
      "scripts/tests/setup-org-mcp-shape.test.ts": 317,
    };
    const r = run(
      fixture(Object.fromEntries(Object.entries(offenders).map(([p, c]) => [p, lines(c)]))),
    );
    assert.equal(r.status, 1);
    for (const [rel, count] of Object.entries(offenders))
      assert.ok(r.stderr.includes(`${finding(rel, count)}\n`), rel);
    assert.equal(r.stderr.split("\n").filter((l) => l.startsWith("setup-file-size:")).length, 3);
  });

  for (const [rel, count] of [
    ["scripts/lib/setup/chroma-install.ts", 303],
    ["scripts/tests/setup-tier-install.test.ts", 307],
  ] as const) {
    it(`flags ${rel} at ${count} lines (CI rows 14 and 22)`, () => {
      const r = run(fixture({ [rel]: lines(count) }));
      assert.equal(r.status, 1);
      assert.ok(r.stderr.includes(finding(rel, count)));
    });
  }

  it("flags a setup-<cli>-interactive.ts entry over the limit", () => {
    const rel = "scripts/setup-claude-interactive.ts";
    const r = run(fixture({ [rel]: lines(310) }));
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(finding(rel, 310)));
  });

  it("passes 300 lines ended by a final line feed", () => {
    const r = run(fixture({ "scripts/lib/setup/a.ts": lines(300) }));
    assert.equal(r.status, 0);
  });

  it("fails 301 lines", () => {
    const rel = "scripts/lib/setup/a.ts";
    const r = run(fixture({ [rel]: lines(301) }));
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(finding(rel, 301)));
  });

  it("passes 300 lines without a final line feed", () => {
    const r = run(fixture({ "scripts/lib/setup/a.ts": lines(299) + "x" }));
    assert.equal(r.status, 0);
  });

  it("fails 301 lines without a final line feed", () => {
    const r = run(fixture({ "scripts/lib/setup/a.ts": lines(300) + "x" }));
    assert.equal(r.status, 1);
  });

  it("ignores a 400-line file outside the three scopes", () => {
    const r = run(
      fixture({
        "scripts/other.ts": lines(400),
        "scripts/tests/other.test.ts": lines(400),
        "scripts/setup-interactive.ts": lines(400),
        "scripts/lib/setup/notes.md": lines(400),
      }),
    );
    assert.equal(r.status, 0);
    assert.equal(r.stderr, "");
  });

  it("exits 2 when scripts/lib/setup is missing", () => {
    const r = run(fixture({ "scripts/tests/setup-a.test.ts": lines(5) }, false));
    assert.equal(r.status, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /scripts\/lib\/setup/);
  });

  it("exits 0 with an OK line on a clean tree", () => {
    const r = run(
      fixture({
        "scripts/lib/setup/a.ts": lines(10),
        "scripts/tests/setup-a.test.ts": lines(20),
      }),
    );
    assert.equal(r.status, 0);
    assert.match(r.stdout, /^OK: /);
    assert.equal(r.stderr, "");
  });
});
