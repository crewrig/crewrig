// service-process-tree.test.ts — the parent table (spec 0252 requirement 16;
// PLAN v3 D8 *Parent table*): /proc/<pid>/stat, macOS `ps -axo pid=,ppid=` and
// the Windows PowerShell JSON, plus the ancestor and descendant helpers.
//
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/service-process-tree.test.ts

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, test } from "node:test";
import { setInspectRunnerForTests } from "../lib/service/os-inspect.ts";
import {
  ancestorsOf,
  cutStaleLinks,
  descendants,
  hasAncestor,
  parentTable,
  parseProcStat,
  parsePsTable,
  parseWindowsTable,
} from "../lib/service/process-tree.ts";
import { driveStop } from "./lib/process-tree-fixture.ts";

afterEach(() => setInspectRunnerForTests(undefined));

describe("process-tree: Linux /proc/<pid>/stat", () => {
  test("parses pid and ppid, even when the command name holds spaces and parentheses", () => {
    assert.deepEqual(parseProcStat("1234 (node) S 99 1234 1234 0 -1 4194560"), {
      pid: 1234,
      ppid: 99,
    });
    assert.deepEqual(parseProcStat("77 (a (b) c) R 12 77 77 0"), { pid: 77, ppid: 12 });
    assert.equal(parseProcStat("garbage"), null);
    assert.equal(parseProcStat("5 (x) S"), null);
  });
  test("reads a fixture tree and skips unreadable entries", () => {
    const root = mkdtempSync(join(tmpdir(), "crewrig-tree-"));
    try {
      for (const [pid, ppid] of [
        [1, 0],
        [10, 1],
        [11, 10],
      ]) {
        mkdirSync(join(root, String(pid)));
        writeFileSync(join(root, String(pid), "stat"), `${pid} (p) S ${ppid} 0 0`);
      }
      mkdirSync(join(root, "12")); // exited: no stat file
      mkdirSync(join(root, "self"));
      const table = parentTable({ platform: "linux", procRoot: root });
      assert.deepEqual(
        [...(table ?? [])],
        [
          [1, 0],
          [10, 1],
          [11, 10],
        ],
      );
      assert.equal(parentTable({ platform: "linux", procRoot: join(root, "none") }), null);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("process-tree: macOS ps", () => {
  test("parses `pid=,ppid=` lines; a stray line makes the table undeterminable", () => {
    assert.deepEqual(
      [...(parsePsTable("    1     0\n  337     1\n  338   337\n") ?? [])],
      [
        [1, 0],
        [337, 1],
        [338, 337],
      ],
    );
    assert.equal(parsePsTable("  PID PPID\n    1     0\n"), null);
    assert.equal(parsePsTable(""), null);
  });
  test("parentTable calls os-inspect with the macOS platform", () => {
    setInspectRunnerForTests(
      (s) => ({ ok: s.file === "/bin/ps", stdout: "  5 1\n  6 5\n" }) as never,
    );
    assert.equal(parentTable({ platform: "darwin" })?.get(6), 5);
    setInspectRunnerForTests(() => ({ ok: false, reason: "timeout" }));
    assert.equal(parentTable({ platform: "darwin" }), null);
  });
});

describe("process-tree: Windows table", () => {
  const JSON_TEXT = JSON.stringify({
    task: null,
    processes: [
      { pid: 4, ppid: 0 },
      { pid: 700, ppid: 4 },
      { pid: 701, ppid: 700, start: 1760000000000 },
    ],
  });
  test("parses the processes array of the PowerShell JSON", () => {
    assert.equal(parseWindowsTable(JSON_TEXT)?.get(701), 700);
  });
  test("garbage, a missing array or a malformed row is undeterminable", () => {
    assert.equal(parseWindowsTable("not json"), null);
    assert.equal(parseWindowsTable("{}"), null);
    assert.equal(parseWindowsTable('{"processes":[{"pid":"x","ppid":1}]}'), null);
    assert.equal(parseWindowsTable('{"processes":[]}'), null);
  });
  test("parentTable goes through os-inspect and maps a failure to null", () => {
    setInspectRunnerForTests(() => ({ ok: true, stdout: JSON_TEXT }));
    assert.equal(parentTable({ platform: "win32" })?.size, 3);
    for (const reason of ["absent", "refused", "timeout"] as const) {
      setInspectRunnerForTests(() => ({ ok: false, reason }));
      assert.equal(parentTable({ platform: "win32" }), null);
    }
  });
});

describe("process-tree: ancestry", () => {
  const table = new Map([
    [1, 0],
    [10, 1],
    [11, 10],
    [12, 11],
    [20, 1],
    [30, 31],
    [31, 30],
  ]);
  test("hasAncestor is strict, transitive and cycle-safe", () => {
    assert.equal(hasAncestor(table, 12, 10), true);
    assert.equal(hasAncestor(table, 12, 1), true);
    assert.equal(hasAncestor(table, 12, 12), false);
    assert.equal(hasAncestor(table, 12, 20), false);
    assert.equal(hasAncestor(table, 30, 99), false);
    assert.equal(hasAncestor(table, 99, 1), false);
  });
  test("descendants lists the strict subtree, ascending", () => {
    assert.deepEqual(descendants(table, 10), [11, 12]);
    assert.deepEqual(descendants(table, 12), []);
  });
});

// #2460: a Windows process keeps its dead parent's pid as PPID and pids are reused, so a row
// whose recorded parent started strictly AFTER it cannot be that parent's child.
describe("process-tree: cutStaleLinks", () => {
  test("cuts a link whose parent started later; keeps a real one", () => {
    const t = cutStaleLinks([
      { pid: 4, ppid: 0, start: 1 },
      { pid: 10, ppid: 4, start: 100 },
      { pid: 11, ppid: 10, start: 200 }, // real child: parent older
      { pid: 12, ppid: 10, start: 50 }, // stale: pid 10 was reused after 12 started
    ]);
    assert.equal(t.get(11), 10);
    assert.equal(t.get(12), 0);
    assert.equal(t.get(10), 4);
    assert.deepEqual(
      [...t.keys()].sort((a, b) => a - b),
      [4, 10, 11, 12],
    );
  });
  test("equal starts and a missing start on either side keep the link", () => {
    const t = cutStaleLinks([
      { pid: 1, ppid: 0, start: 100 },
      { pid: 2, ppid: 1, start: 100 }, // equal: cannot be refuted
      { pid: 3, ppid: 1 }, // child start missing
      { pid: 5, ppid: 0 },
      { pid: 6, ppid: 5, start: 10 }, // parent start missing
    ]);
    assert.equal(t.get(2), 1);
    assert.equal(t.get(3), 1);
    assert.equal(t.get(6), 5);
  });
  test("a parent absent from the rows keeps its recorded ppid", () => {
    assert.equal(cutStaleLinks([{ pid: 9, ppid: 77, start: 5 }]).get(9), 77);
  });
  test("a cycle terminates", () => {
    const t = cutStaleLinks([
      { pid: 30, ppid: 31, start: 10 },
      { pid: 31, ppid: 30, start: 10 },
    ]);
    assert.deepEqual(ancestorsOf(t, 30), [31]);
    assert.deepEqual(descendants(t, 30), [31]);
  });
  test("the runner chain: wininit -> 704 with a 704 that started later is cut", () => {
    const t = cutStaleLinks([
      { pid: 700, ppid: 0, start: 1 }, // wininit
      { pid: 800, ppid: 704, start: 50 }, // recorded the dead 704
      { pid: 704, ppid: 700, start: 900 }, // pid 704 reused later
    ]);
    assert.deepEqual(descendants(t, 704), []);
    assert.equal(hasAncestor(t, 800, 704), false);
    assert.equal(hasAncestor(t, 704, 700), true);
  });
  test("parseWindowsTable and parentTable return the cut table", () => {
    const text = JSON.stringify({
      task: null,
      processes: [
        { pid: 4, ppid: 0, start: 1 },
        { pid: 700, ppid: 4, start: 500 },
        { pid: 701, ppid: 700, start: 100 },
      ],
    });
    assert.equal(parseWindowsTable(text)?.get(701), 0);
    setInspectRunnerForTests((s) => {
      assert.equal(s.env["CREWRIG_PID_LIST"], "*", "the whole table is asked");
      return { ok: true, stdout: text };
    });
    assert.equal(parentTable({ platform: "win32" })?.get(701), 0);
  });
});

describe("process-tree: ancestorsOf", () => {
  const table = new Map([
    [1, 0],
    [10, 1],
    [11, 10],
    [30, 31],
    [31, 30],
    [40, 99],
  ]);
  test("lists strict ancestors, nearest first, and stops at a root", () => {
    assert.deepEqual(ancestorsOf(table, 11), [10, 1]);
    assert.deepEqual(ancestorsOf(table, 1), []);
  });
  test("stops at a missing parent and for an unknown pid", () => {
    assert.deepEqual(ancestorsOf(table, 40), [99]);
    assert.deepEqual(ancestorsOf(table, 12345), []);
  });
  test("is cycle-safe", () => {
    assert.deepEqual(ancestorsOf(table, 30), [31]);
  });
});

describe("stopChroma win32: never ends itself, its ancestors or a bystander", () => {
  const P = process.pid; // #2460; harness: lib/process-tree-fixture.ts

  test("ends the real tree deepest first and the target last; stale bystanders and the stop's own chain stay", async () => {
    const r = await driveStop(
      [
        { pid: 4, ppid: 0, start: 1 },
        { pid: P, ppid: 4, start: 1000 },
        { pid: 5001, ppid: P, start: 1100 }, // real child
        { pid: 5002, ppid: 5001, start: 1200 }, // real grandchild
        { pid: 5003, ppid: P, start: 1100 }, // real child, same depth as 5001
        { pid: 6001, ppid: P, start: 500 }, // bystander recording the dead former owner of P
        { pid: 6002, ppid: 6001, start: 600 }, // its child: reachable only through the stale link
        { pid: 7001, ppid: P, start: 400 }, // the stop's parent, also a stale link
        { pid: 7002, ppid: 7001, start: 450 }, // the stop itself
      ],
      7002,
    );
    assert.equal(r.status, 0);
    assert.deepEqual([...r.killed].sort(), [P, 5001, 5002, 5003].sort());
    assert.equal(r.killed.at(-1), P, "the target is ended last");
    assert.ok(r.killed.indexOf(5002) < r.killed.indexOf(5001), "deepest first");
    assert.deepEqual(r.out, [`chroma server force-stopped (was PID ${P})`]);
    assert.deepEqual(r.err, []);
    assert.equal(r.kept, false, "the PID file is removed");
  });

  test("a PID file naming the stop command itself: nothing ended, file kept, one WARN, exit 1", async () => {
    const r = await driveStop(
      [
        { pid: 4, ppid: 0, start: 1 },
        { pid: P, ppid: 4, start: 1000 },
        { pid: 5001, ppid: P, start: 1100 },
      ],
      P,
    );
    assert.equal(r.status, 1);
    assert.deepEqual(r.killed, []);
    assert.equal(r.kept, true);
    assert.equal(r.err.length, 1);
    assert.ok(
      r.err[0]?.startsWith(`WARN: PID ${P} in `) &&
        r.err[0].includes("is this stop command or one of its ancestors; nothing was ended."),
      r.err[0],
    );
    assert.ok(!r.out.some((l) => l.includes("force-stopped")));
  });

  test("a PID file naming an ancestor of the stop (the stop runs inside that tree): same refusal", async () => {
    const r = await driveStop(
      [
        { pid: 4, ppid: 0, start: 1 },
        { pid: P, ppid: 4, start: 1000 },
        { pid: 5001, ppid: P, start: 1100 },
        { pid: 5002, ppid: 5001, start: 1200 }, // the stop
        { pid: 5003, ppid: P, start: 1100 }, // a sibling branch: not ended either
      ],
      5002,
    );
    assert.deepEqual([r.status, r.killed, r.kept, r.err.length], [1, [], true, 1]);
  });

  test("an unreadable process table: only the target is ended", async () => {
    const r = await driveStop([], 7002);
    assert.deepEqual([r.status, r.killed, r.err], [0, [P], []]);
  });
});
