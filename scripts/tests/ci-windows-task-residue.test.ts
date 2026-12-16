// ci-windows-task-residue.test.ts — the Task Scheduler residue check of a Windows CI group (issue #2321, step 8a;
// spec 0264). Portable: the pure `decideResidue` parser and `runResidue` over an injected `schtasks` runner, so no
// Windows and no Task Scheduler is needed. The runner is the seam (`ScheduleRunner`); nothing here spawns a process.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decideResidue, runResidue, type ScheduleRunner } from "../ci-windows-task-residue.ts";
import type { ExecResult } from "../lib/service/exec.ts";

const ok = (stdout = ""): ExecResult => ({ kind: "ok", status: 0, stdout, stderr: "" });
const refused = (stderr = "ERROR: Access is denied."): ExecResult => ({
  kind: "nonzero",
  status: 1,
  stdout: "",
  stderr,
});

/** A header-less `schtasks /Query /FO CSV /NH` row: task path, next run time, status. */
const row = (task: string): string => `"${task}","N/A","Ready"`;
const listing = (...tasks: string[]): string => tasks.map(row).join("\r\n") + "\r\n";

interface Rig {
  readonly run: ScheduleRunner;
  /** Every argument vector the check passed to schtasks, in order. */
  readonly calls: string[][];
  /** The tasks `/Delete` was asked to remove. */
  readonly deleted: () => string[];
  readonly logs: string[];
  readonly log: (line: string) => void;
}

/** A scripted runner: queries answer from `queries` in order (the last repeats); deletes answer `del`. */
function rig(queries: ExecResult[], del: (task: string) => ExecResult = () => ok()): Rig {
  const calls: string[][] = [];
  const logs: string[] = [];
  let q = 0;
  const run: ScheduleRunner = (args) => {
    calls.push([...args]);
    if (args[0] === "/Query") {
      const r = queries[Math.min(q, queries.length - 1)];
      q += 1;
      assert.ok(r !== undefined, "the rig needs at least one query answer");
      return r;
    }
    assert.equal(args[0], "/Delete", `unexpected schtasks call ${args.join(" ")}`);
    return del(args[2] ?? "");
  };
  return {
    run,
    calls,
    deleted: () => calls.filter((c) => c[0] === "/Delete").map((c) => c[2] ?? ""),
    logs,
    log: (line) => logs.push(line),
  };
}

const PROD = "\\CrewRig\\mempalace-chroma";

describe("decideResidue", () => {
  it("reads an empty listing as no task", () => {
    const d = decideResidue("");
    assert.deepEqual([d.folderTasks, d.delete, d.keep], [[], [], []]);
  });

  it("finds nothing when no task lives under \\CrewRig\\", () => {
    const d = decideResidue(listing("\\Microsoft\\Windows\\Defrag\\ScheduledDefrag", "\\OneDrive"));
    assert.deepEqual(d.folderTasks, []);
  });

  it("parses header-less CSV with quoted names holding commas and spaces", () => {
    const comma = "\\CrewRig\\mempalace-test-a,b c";
    const d = decideResidue(listing(comma, "\\CrewRig\\harness curator, weekly"));
    assert.deepEqual(d.folderTasks, [comma, "\\CrewRig\\harness curator, weekly"]);
    assert.deepEqual(d.delete, [comma]);
    assert.deepEqual(d.keep, ["\\CrewRig\\harness curator, weekly"]);
  });

  it("takes the task path from the first quoted field whatever the other columns hold", () => {
    // A localized listing changes the text of the other columns (and of the header), not the first column.
    const d = decideResidue('"\\CrewRig\\crewrig-test-1","Nicht zutreffend","Bereit"\n');
    assert.deepEqual(d.delete, ["\\CrewRig\\crewrig-test-1"]);
  });

  it("tolerates LF, CRLF, blank lines and indentation", () => {
    const d = decideResidue(`\n  ${row("\\CrewRig\\crewrig-test-1")}\r\n\r\n${row(PROD)}\n`);
    assert.deepEqual(d.folderTasks, ["\\CrewRig\\crewrig-test-1", PROD]);
  });

  it("ignores a line whose first field is not quoted", () => {
    const d = decideResidue("INFO: no tasks\n\\CrewRig\\crewrig-test-1,N/A,Ready\n");
    assert.deepEqual(d.folderTasks, []);
  });

  it("ignores tasks outside \\CrewRig\\, including look-alike folders", () => {
    const d = decideResidue(
      listing(
        "\\Other\\CrewRig\\crewrig-test-1",
        "\\CrewRigX\\crewrig-test-1",
        "\\CrewRig",
        "\\crewrig-test-1",
      ),
    );
    assert.deepEqual(d.folderTasks, []);
  });

  it("matches the folder and the prefixes case-insensitively", () => {
    const d = decideResidue(listing("\\crewrig\\MemPalace-TEST-7"));
    assert.deepEqual(d.delete, ["\\crewrig\\MemPalace-TEST-7"]);
  });

  it("deletes only leaves that start with a throwaway prefix", () => {
    const d = decideResidue(
      listing(
        "\\CrewRig\\mempalace-test-1",
        "\\CrewRig\\crewrig-test-abc",
        "\\CrewRig\\mempalace-test", // no dash suffix
        "\\CrewRig\\xmempalace-test-1", // the prefix is not at the start
        "\\CrewRig\\crewrig-testing", // `crewrig-test` without the dash
        "\\CrewRig\\mempalace-testament-1",
        PROD,
      ),
    );
    assert.deepEqual(d.delete, ["\\CrewRig\\mempalace-test-1", "\\CrewRig\\crewrig-test-abc"]);
    assert.equal(d.keep.length, 5);
    assert.ok(d.keep.includes(PROD));
  });

  it("never deletes a throwaway-named task in a sub-folder of \\CrewRig\\", () => {
    const nested = "\\CrewRig\\sub\\mempalace-test-1";
    const d = decideResidue(listing(nested));
    assert.deepEqual(d.delete, []);
    assert.deepEqual(d.keep, [nested]);
  });

  it("never selects a production-named task for deletion", () => {
    const d = decideResidue(
      listing(PROD, "\\CrewRig\\mempalace-mcp", "\\CrewRig\\harness-curator"),
    );
    assert.deepEqual(d.delete, []);
    assert.equal(d.keep.length, 3);
  });
});

describe("runResidue", () => {
  it("exits 0 and deletes nothing when the listing is empty", () => {
    const r = rig([ok("")]);
    assert.equal(runResidue(r.run, r.log), 0);
    assert.deepEqual(r.deleted(), []);
  });

  it("exits 0 when the listing holds no \\CrewRig\\ folder", () => {
    const r = rig([ok(listing("\\Microsoft\\Windows\\Foo"))]);
    assert.equal(runResidue(r.run, r.log), 0);
    assert.deepEqual(r.calls, [["/Query", "/FO", "CSV", "/NH"]]);
  });

  it("reads Task Scheduler's empty-store answer (non-zero exit with the sentence) as clean", () => {
    const r = rig([
      {
        kind: "nonzero",
        status: 1,
        stdout: "INFO: There are no scheduled tasks presently available at your access level.",
        stderr: "",
      },
    ]);
    assert.equal(runResidue(r.run, r.log), 0);
  });

  it("deletes a throwaway leftover with a warning and stays green", () => {
    const leftover = "\\CrewRig\\mempalace-test-42";
    const r = rig([ok(listing(leftover)), ok("")]);
    assert.equal(runResidue(r.run, r.log), 0);
    assert.deepEqual(r.calls[1], ["/Delete", "/TN", leftover, "/F"]);
    assert.ok(r.logs.some((l) => l.startsWith("::warning") && l.includes(leftover)));
    assert.ok(!r.logs.some((l) => l.startsWith("::error")));
  });

  it("deletes every throwaway of both prefixes before the second listing", () => {
    const a = "\\CrewRig\\mempalace-test-1";
    const b = "\\CrewRig\\crewrig-test-2";
    const r = rig([ok(listing(a, b)), ok("")]);
    assert.equal(runResidue(r.run, r.log), 0);
    assert.deepEqual(r.deleted(), [a, b]);
    assert.deepEqual(
      r.calls.map((c) => c[0]),
      ["/Query", "/Delete", "/Delete", "/Query"],
    );
  });

  it("exits 1 when the deletion is refused and the task remains", () => {
    const leftover = "\\CrewRig\\crewrig-test-9";
    const r = rig([ok(listing(leftover)), ok(listing(leftover))], () => refused());
    assert.equal(runResidue(r.run, r.log), 1);
    assert.ok(r.logs.some((l) => l.startsWith("::error") && l.includes(leftover)));
    assert.ok(
      !r.logs.some((l) => l.startsWith("::warning")),
      "a refused deletion is not reported as done",
    );
  });

  it("exits 1 when the second listing still shows a task the deletion reported done", () => {
    const leftover = "\\CrewRig\\mempalace-test-5";
    const r = rig([ok(listing(leftover)), ok(listing(leftover))], () => ok());
    assert.equal(runResidue(r.run, r.log), 1);
    assert.equal(r.calls.filter((c) => c[0] === "/Query").length, 2);
  });

  it("lists a second time after a deletion", () => {
    const r = rig([ok(listing("\\CrewRig\\crewrig-test-1")), ok("")]);
    runResidue(r.run, r.log);
    assert.equal(r.calls[r.calls.length - 1]?.[0], "/Query");
  });

  it("never deletes a production-named task and exits 1", () => {
    const r = rig([ok(listing(PROD))]);
    assert.equal(runResidue(r.run, r.log), 1);
    assert.deepEqual(r.deleted(), []);
    assert.ok(r.logs.some((l) => l.startsWith("::error") && l.includes(PROD)));
  });

  it("deletes the throwaway beside a production task but still exits 1 for the production one", () => {
    const leftover = "\\CrewRig\\mempalace-test-3";
    const r = rig([ok(listing(PROD, leftover)), ok(listing(PROD))]);
    assert.equal(runResidue(r.run, r.log), 1);
    assert.deepEqual(r.deleted(), [leftover]);
    assert.ok(!r.logs.some((l) => l.includes(`${leftover} remains`)));
  });

  it("does not delete names that merely resemble the throwaway patterns", () => {
    const lookalikes = [
      "\\CrewRig\\mempalace-test",
      "\\CrewRig\\xmempalace-test-1",
      "\\CrewRig\\crewrig-testing",
    ];
    const r = rig([ok(listing(...lookalikes))]);
    assert.equal(runResidue(r.run, r.log), 1);
    assert.deepEqual(r.deleted(), []);
    for (const name of lookalikes) assert.ok(r.logs.some((l) => l.includes(`${name} remains`)));
  });

  it("ignores tasks outside \\CrewRig\\ even when they are throwaway-named", () => {
    const r = rig([ok(listing("\\Other\\mempalace-test-1", "\\mempalace-test-2"))]);
    assert.equal(runResidue(r.run, r.log), 0);
    assert.deepEqual(r.deleted(), []);
  });

  it("exits 2 when the first listing fails", () => {
    const r = rig([refused("ERROR: The system cannot find the file specified.")]);
    assert.equal(runResidue(r.run, r.log), 2);
    assert.deepEqual(r.deleted(), []);
    assert.ok(r.logs.some((l) => l.startsWith("::error")));
  });

  it("exits 2 when schtasks cannot start or times out", () => {
    for (const kind of ["absent", "timeout", "error"] as const) {
      const r = rig([{ kind, status: null, stdout: "", stderr: "" }]);
      assert.equal(runResidue(r.run, r.log), 2, kind);
    }
  });

  it("exits 2 when the listing after the deletions fails", () => {
    const r = rig([ok(listing("\\CrewRig\\crewrig-test-1")), refused()]);
    assert.equal(runResidue(r.run, r.log), 2);
  });

  it("passes the task path as one argument, never through a shell string", () => {
    const leftover = "\\CrewRig\\mempalace-test-a b,c";
    const r = rig([ok(listing(leftover)), ok("")]);
    runResidue(r.run, r.log);
    assert.deepEqual(r.calls[1], ["/Delete", "/TN", leftover, "/F"]);
  });
});
