// curate.ts --check and --summary over the eval fixtures, in the `--from-stdin` test mode. Needs python3.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { envelope, run, skillDir } from "./lib/skill-scripts-governance-cli.ts";

const python = ["/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"].find(
  (p) => fs.existsSync(p),
);
const skip =
  process.platform === "win32"
    ? "POSIX only"
    : python === undefined
      ? "python3 not found"
      : undefined;
const files = path.join(skillDir("harness-curator"), "evals", "files");
const curate = (fixture: string, args: string[]) =>
  run("harness-curator", "curate.ts", ["--from-stdin", ...args], {
    input: fs.readFileSync(path.join(files, fixture), "utf8"),
    bin: python === undefined ? undefined : path.dirname(python),
  });

describe("curate.ts --check / --summary", { skip }, () => {
  test("a clean wing is healthy, exit 0", () => {
    const r = curate("wing-clean.json", ["--check"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "healthy\n");
  });
  test("a rotten wing is unhealthy on malformed rows; its routing failure is parked, exit 1", () => {
    // One routing failure out of two qualifying clusters is a share of 0.5, not strictly above 0.5.
    const r = curate("wing-rotten.json", ["--check", "--json"]);
    assert.equal(r.status, 1);
    const e = envelope(r);
    assert.equal(e.ok, false);
    assert.deepEqual(
      e.findings.map((f) => f.rule),
      ["skipped-malformed"],
    );
    assert.deepEqual(e.data?.["unroutable"], ["b"]);
  });
  test("--max-unroutable-ratio 0 is the strict gate: a rotten wing fails on both signals", () => {
    const r = curate("wing-rotten.json", ["--check", "--max-unroutable-ratio", "0", "--json"]);
    assert.equal(r.status, 1);
    assert.deepEqual(
      envelope(r).findings.map((f) => f.rule),
      ["skipped-malformed", "routing-failures"],
    );
  });
  test("one routing failure is parked: the wing stays healthy and names the cluster", () => {
    const r = curate("frictions.json", ["--check"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "healthy\nparked: silent-skip (1)\n");
  });
  test("--max-unroutable-ratio 0 makes one routing failure unhealthy", () => {
    const r = curate("frictions.json", ["--check", "--max-unroutable-ratio", "0", "--json"]);
    assert.equal(r.status, 1);
    assert.deepEqual(
      envelope(r).findings.map((f) => f.rule),
      ["routing-failures"],
    );
  });
  test("--max-malformed-ratio moves the malformed limit", () => {
    const r = curate("wing-rotten.json", ["--check", "--max-malformed-ratio", "0.6", "--json"]);
    assert.deepEqual(envelope(r).findings, []);
  });
  test("--summary prints the counts and the proposed clusters, exit 0", () => {
    const r = curate("frictions.json", ["--summary"]);
    assert.equal(r.status, 0);
    assert.match(
      r.stdout,
      /^- Frictions read: 9 \(valid 8, skipped as malformed 1, already resolved 0\)\n/,
    );
    assert.match(r.stdout, /- Clusters: formed 5, above threshold 3, parked 1, truncated 0\n/);
    assert.match(r.stdout, /- Routing failures: 1\n/);
    assert.match(
      r.stdout,
      /- Proposed: yq-merge \(3\) -> https:\/\/github\.com\/acme\/agent-config\n/,
    );
  });
  test("--summary --json is one envelope with the stats", () => {
    const e = envelope(curate("wing-clean.json", ["--summary", "--json"]));
    assert.equal(e.ok, true);
    assert.equal((e.data?.["stats"] as Record<string, number>)["clusters_above_threshold"], 2);
  });
  test("usage errors keep exit 1: --check with --apply or --deep, --json alone, a bad ratio", () => {
    for (const args of [
      ["--check", "--apply"],
      ["--check", "--deep"],
      ["--json"],
      ["--check", "--max-malformed-ratio", "2"],
    ]) {
      const r = curate("wing-clean.json", args);
      assert.equal(r.status, 1, args.join(" "));
      assert.match(r.stderr, /Error:/);
    }
  });
  test("a plain dry run is unchanged: the JSON report", () => {
    const r = curate("wing-clean.json", ["--dry-run"]);
    assert.equal(
      (JSON.parse(r.stdout) as { stats: { total_drawers: number } }).stats.total_drawers,
      6,
    );
  });
});

const url = "https://github.com/crewrig/crewrig";
const friction = (id: string, sub: string, filed: string, routed: boolean): object => ({
  drawer_id: id,
  room: "tool",
  filed_at: filed,
  content: `FRICTION: ${id}\n\nwriter_agent: t\nsubcategory: ${sub}\n${routed ? `canonical: ${url}\n` : ""}severity: med\nevidence:\n  - x.md:1\n`,
});
const inline = (input: string, args: string[]) =>
  run("harness-curator", "curate.ts", ["--from-stdin", ...args], {
    input,
    bin: python === undefined ? undefined : path.dirname(python),
  });
// The issue scenario: an unroutable cluster filed before the window, a routed cluster and an
// unroutable cluster inside it. Unwindowed, 2 of the 3 qualifying clusters are unroutable.
const scenario = JSON.stringify([
  friction("old-1", "old-unroutable", "2026-03-10T09:00:00", false),
  friction("old-2", "old-unroutable", "2026-03-11T09:00:00", false),
  friction("ok-1", "routed", "2026-06-10T09:00:00", true),
  friction("ok-2", "routed", "2026-06-11T09:00:00", true),
  friction("new-1", "new-unroutable", "2026-06-12T09:00:00", false),
  friction("new-2", "new-unroutable", "2026-06-13T09:00:00", false),
]);

describe("--check gate: unroutable clusters are parked below the limit", { skip }, () => {
  test("unwindowed, 2 of 3 qualifying clusters are unroutable (0.67 > 0.5): unhealthy", () => {
    const r = inline(scenario, ["--check", "--json"]);
    assert.equal(r.status, 1, r.stderr);
    const e = envelope(r);
    assert.deepEqual(
      e.findings.map((f) => f.rule),
      ["routing-failures"],
    );
    assert.match(
      e.findings[0]?.message ?? "",
      /2 of 3 qualifying clusters .* exceeds --max-unroutable-ratio 0\.5/,
    );
    assert.deepEqual(e.data?.["unroutable"], ["old-unroutable", "new-unroutable"]);
  });
  test("the window drops the old unroutable cluster: 1 of 2 (0.5) is parked, healthy", () => {
    const r = inline(scenario, ["--check", "--since", "2026-06-01"]);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "healthy\nparked: new-unroutable (2)\n");
  });
  test("the strict gate still fails the windowed wing with --max-unroutable-ratio 0", () => {
    const r = inline(scenario, [
      "--check",
      "--since",
      "2026-06-01",
      "--max-unroutable-ratio",
      "0",
      "--json",
    ]);
    assert.equal(r.status, 1);
    assert.deepEqual(
      envelope(r).findings.map((f) => f.rule),
      ["routing-failures"],
    );
  });
  test("the limit decides: 0.67 is parked under 0.7 and fails under 0.6", () => {
    assert.equal(inline(scenario, ["--check", "--max-unroutable-ratio", "0.7"]).status, 0);
    assert.equal(inline(scenario, ["--check", "--max-unroutable-ratio", "0.6"]).status, 1);
  });
  test("--summary adds one parked bullet per unroutable cluster", () => {
    const r = inline(scenario, ["--summary"]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(
      r.stdout,
      /- Routing failures: 2\n- Parked \(no canonical\): old-unroutable \(2\)\n- Parked \(no canonical\): new-unroutable \(2\)\n/,
    );
  });
  test("a malformed drawer outside the window does not count in the malformed ratio", () => {
    const input = JSON.stringify([
      friction("in-1", "ok", "2026-06-10T09:00:00", true),
      {
        drawer_id: "m-1",
        room: "tool",
        filed_at: "2026-03-01T09:00:00",
        content: "Not a friction",
      },
      {
        drawer_id: "m-2",
        room: "tool",
        filed_at: "2026-03-02T09:00:00",
        content: "Not a friction",
      },
      {
        drawer_id: "m-3",
        room: "tool",
        filed_at: "2026-03-03T09:00:00",
        content: "Not a friction",
      },
      { drawer_id: "m-4", room: "tool", content: "Not a friction" },
    ]);
    assert.deepEqual(
      envelope(inline(input, ["--check", "--json"])).findings.map((f) => f.rule),
      ["skipped-malformed"],
    );
    const windowed = inline(input, ["--check", "--json", "--since", "2026-06-01"]);
    assert.equal(windowed.status, 0, windowed.stderr);
    const e = envelope(windowed);
    assert.deepEqual(e.findings, []);
    const stats = e.data?.["stats"] as Record<string, number>;
    assert.equal(stats["total_drawers"], 1);
    assert.equal(stats["skipped_malformed"], 0);
    assert.equal(stats["skipped_out_of_window"], 4);
  });
  test("a bad --max-unroutable-ratio is a usage error, exit 1", () => {
    for (const v of ["2", "-0.1", "abc"]) {
      const r = inline(scenario, ["--check", "--max-unroutable-ratio", v]);
      assert.equal(r.status, 1, v);
      assert.match(r.stderr, /^Error: --max-unroutable-ratio must be a number between 0 and 1/m);
    }
  });
});

test("curate.py --help prints usage and exits 0", { skip }, () => {
  const r = spawnSync(
    python as string,
    [path.join(skillDir("harness-curator"), "scripts", "curate.py"), "--help"],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^usage: curate\.py/);
});
