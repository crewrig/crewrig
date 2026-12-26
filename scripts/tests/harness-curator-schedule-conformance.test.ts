// harness-curator-schedule-conformance.test.ts — the primitives that the scheduled job repeats from the service layer
// (spec 0258 requirement 15: "a test SHALL run the two copies on the same inputs and fail when they differ").
// One case per exported name of schedule/{manager,definitions,windows-task}.ts; an export with no case fails.
// Nothing is registered: every manager call goes to a throwaway stand-in set through the override seam.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";

import * as manager from "../../artifacts/library/skills/harness-curator/scripts/schedule/manager.ts";
import * as definitions from "../../artifacts/library/skills/harness-curator/scripts/schedule/definitions.ts";
import * as winTask from "../../artifacts/library/skills/harness-curator/scripts/schedule/windows-task.ts";
import * as backend from "../lib/service/backend.ts";
import * as exec from "../lib/service/exec.ts";
import * as launchd from "../lib/service/launchd.ts";
import * as names from "../lib/service/names.ts";
import * as programs from "../lib/service/program-install.ts";
import * as schtasks from "../lib/service/schtasks.ts";
import * as systemd from "../lib/service/systemd.ts";
import * as ownership from "../lib/service/task-ownership.ts";
import * as xml from "../lib/service/windows-task-xml.ts";
import * as python from "../lib/mempalace-python.ts";
import { DEFINITIONS, HOSTILE, URI, findTree, staged } from "./lib/harness-curator-conformance.ts";

const posix = process.platform !== "win32";
const rows = HOSTILE.map((s) => [s]);
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-conf-")));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** What a call gave: its value, or the name and message of what it threw. */
function outcome(call: () => unknown): unknown {
  try {
    return { value: call() };
  } catch (error) {
    const e = error as Error;
    return { threw: e.constructor.name, message: e.message };
  }
}

/** The two copies give the same outcome for every row of arguments. */
function same(mine: unknown, theirs: unknown, rows: readonly (readonly unknown[])[]): void {
  for (const row of rows) {
    const call = (fn: unknown) => outcome(() => Reflect.apply(fn as () => unknown, undefined, row));
    assert.deepEqual(call(mine), call(theirs), JSON.stringify(row));
  }
}

/** A stand-in manager behaving as `body` says, set in both copies for the duration of `use`. */
function withManager(body: string | null, use: () => void): void {
  const file = path.join(dir, `mgr-${Math.random().toString(16).slice(2)}`);
  if (body !== null) fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  manager.setExecutableOverride("schtasks", file);
  exec.setExecutableOverride("schtasks", file);
  try {
    use();
  } finally {
    manager.setExecutableOverride("schtasks", null);
    exec.setExecutableOverride("schtasks", null);
  }
}

const PLATFORMS = ["darwin", "linux", "win32", "freebsd", "aix", ""];

const CASES: Record<string, () => void | Promise<void>> = {
  // manager.ts — originals in exec.ts and mempalace-python.ts
  servicePlatform: () =>
    same(
      manager.servicePlatform,
      exec.servicePlatform,
      [...PLATFORMS, undefined].map((p) => [{ CREWRIG_TEST_SERVICE_PLATFORM: p }]),
    ),
  setExecutableOverride: () => {
    for (const tool of ["launchctl", "systemctl", "schtasks"] as const) {
      for (const value of ["/x/y", null]) {
        manager.setExecutableOverride(tool, value);
        exec.setExecutableOverride(tool, value);
        assert.equal(
          manager.executableFor(tool, "linux", {}, () => true),
          exec.executableFor(tool, "linux", {}, () => true),
        );
      }
    }
  },
  executableFor: () => {
    const bin = path.join(dir, "seam");
    const envs = [
      {},
      { CREWRIG_TEST_SERVICE_BIN_DIR: bin },
      { CREWRIG_TEST_SERVICE_BIN_DIR: `${bin}///` },
      { CREWRIG_TEST_SERVICE_BIN_DIR: "relative/bin" },
      { SystemRoot: "D:\\Win" },
      { windir: "E:\\W" },
      { PATH: "rel:/opt/nowhere" },
    ];
    const probes = [() => true, () => false, (f: string) => f === "/bin/systemctl"];
    const table = ["launchctl", "systemctl", "schtasks"].flatMap((tool) =>
      PLATFORMS.flatMap((p) => envs.flatMap((e) => probes.map((x) => [tool, p, e, x]))),
    );
    same(manager.executableFor, exec.executableFor, table);
  },
  scrubbedEnv: () =>
    same(manager.scrubbedEnv, exec.scrubbedEnv, [
      [{}],
      [
        {
          A: "1",
          GH_TOKEN: "x",
          my_Secret: "x",
          PASSWORDS: "x",
          Bearer: "x",
          API_KEY: "x",
          "api-key": "x",
          APIKEY: "x",
          AWS_CREDENTIALS: "x",
          KEY: "k",
          U: undefined,
          E: "",
        },
      ],
    ]),
  runManager: () => {
    const bodies: (string | null)[] = [
      `printf 'out %s|' "$@"; printf err >&2`,
      "echo no >&2; exit 3",
      'env | grep -c GH_TOKEN; printf %s "$KEPT"',
      "while :; do :; done",
      "printf 0123456789",
      null,
    ];
    const options = [
      {},
      { env: { GH_TOKEN: "x", KEPT: "yes" } },
      { timeoutMs: 10_000 },
      { maxBufferBytes: 4 },
      { timeoutMs: -1 },
    ];
    bodies.forEach((body, i) => {
      const used = i === 3 ? [{ timeoutMs: 300 }] : options;
      // Past the buffer limit the child is killed or has already ended: its status and the output read so far
      // depend on the scheduler, so only the kind and the code are compared there.
      const settled =
        (run: typeof exec.runManager | typeof manager.runManager) =>
        (...args: Parameters<typeof exec.runManager>): unknown => {
          const result = run(...args);
          return "code" in result && result.code === "ENOBUFS"
            ? { kind: result.kind, code: result.code }
            : result;
        };
      withManager(body, () => {
        same(
          settled(manager.runManager),
          settled(exec.runManager),
          used.map((o) => ["schtasks", ["a b", "&;$x"], o]),
        );
      });
    });
  },
  findOnPath: () => {
    const tree = findTree(dir);
    const table = tree.names.flatMap((name) =>
      tree.env.flatMap((env) =>
        [undefined, { platform: "linux" }, { platform: "win32" }].map((host) => [name, env, host]),
      ),
    );
    same(manager.findOnPath, python.findOnPath, table);
  },
  // definitions.ts — originals in program-install.ts, launchd.ts, systemd.ts, names.ts, backend.ts
  writeStaged: () =>
    assert.deepEqual(
      staged(definitions.writeStaged, path.join(dir, "mine")),
      staged(programs.writeStaged, path.join(dir, "theirs")),
    ),
  plistPathFor: () =>
    same(
      definitions.plistPathFor,
      launchd.plistPathFor,
      HOSTILE.map((s) => [{ label: s }, `/home/${s}`]),
    ),
  unitPathFor: () =>
    same(
      definitions.unitPathFor,
      systemd.unitPathFor,
      HOSTILE.map((s) => [{ unit: s }, `/home/${s}`]),
    ),
  // The message differs on purpose: acceptance and value are compared.
  windowsTaskPath: () => {
    const leaves = [...HOSTILE, "a", "A.b_c-9", ".a", "-a", "a\\b", "a/b", "a b", "x".repeat(128)];
    for (const leaf of [...leaves, "x".repeat(129)]) {
      const call = (fn: (l: string) => string) => {
        const got = outcome(() => fn(leaf)) as { value?: string; threw?: string };
        return got.value ?? got.threw;
      };
      assert.equal(call(definitions.windowsTaskPath), call(names.windowsTaskPath), leaf);
    }
  },
  UnsupportedOsError: () => {
    const [a, b] = [definitions, backend].map((m) => new m.UnsupportedOsError("aix"));
    assert.deepEqual([a!.name, a!.message, a!.platform], [b!.name, b!.message, b!.platform]);
  },
  backendKindFor: () =>
    same(
      definitions.backendKindFor,
      backend.backendKindFor,
      PLATFORMS.map((p) => [p]),
    ),
  // windows-task.ts — originals in windows-task-xml.ts and task-ownership.ts
  xmlEscape: () => same(winTask.xmlEscape, xml.xmlEscape, rows),
  xmlUnescape: () =>
    same(winTask.xmlUnescape, xml.xmlUnescape, [...rows, ["&#x110000;"], ["&#0;&#x41;&amp;lt;"]]),
  quoteArg: () => same(winTask.quoteArg, xml.quoteArg, rows),
  encodeUtf16le: () => same(winTask.encodeUtf16le, xml.encodeUtf16le, rows),
  currentUserId: () =>
    same(winTask.currentUserId, xml.currentUserId, [
      [{}],
      [{ USERNAME: "" }],
      [{ USERNAME: "u" }],
      [{ USERNAME: "u", USERDOMAIN: "" }],
      [{ USERNAME: "u é", USERDOMAIN: "D" }],
    ]),
  normalizeForCompare: () => same(winTask.normalizeForCompare, ownership.normalizeForCompare, rows),
  firstToken: () =>
    same(winTask.firstToken, ownership.firstToken, [...rows, [`  "a b" c`], [`"open`]]),
  descriptionUri: () =>
    same(winTask.descriptionUri, ownership.descriptionUri, [
      ...rows,
      [null],
      [`crewrig:service-task ${URI}`],
      [`crewrig:service-task ${URI} x`],
      ["crewrig:service-task"],
    ]),
  expectationFromDefinition: () =>
    same(
      winTask.expectationFromDefinition,
      ownership.expectationFromDefinition,
      DEFINITIONS.map((d) => [d]),
    ),
  classifyTask: () => {
    const expected = [
      { taskUri: URI, programPath: "c:/a b/x.ts" },
      { taskUri: URI, programPath: "C:\\x.ts" },
      { taskUri: URI, programPath: "" },
    ];
    same(
      winTask.classifyTask,
      ownership.classifyTask,
      DEFINITIONS.flatMap((d) => expected.map((e) => [d, e])),
    );
  },
  readTaskXml: () => {
    for (const body of [`printf '<Task/> %s ' "$@"`, "exit 1", null]) {
      withManager(body, () => same(winTask.readTaskXml, ownership.readTaskXml, [[URI]]));
    }
  },
};

/** Exported values that are not functions, with their originals. */
const CONSTANTS: Record<string, unknown> = {
  DEFAULT_TIMEOUT_MS: exec.DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_BUFFER_BYTES: exec.DEFAULT_MAX_BUFFER_BYTES,
  WINDOWS_TASK_FOLDER: names.WINDOWS_TASK_FOLDER,
  UNSUPPORTED_OS_MESSAGE: backend.UNSUPPORTED_OS_MESSAGE,
  TASK_MARKER: xml.TASK_MARKER,
  GROUP_POLICY_SENTENCE: schtasks.GROUP_POLICY_SENTENCE,
};

/** Cases that start a `sh` stand-in or read POSIX modes. */
const NEEDS_SH = new Set(["runManager", "findOnPath", "readTaskXml"]);

describe("the job's copies behave as the service layer's originals", () => {
  for (const [name, run] of Object.entries(CASES))
    test(name, { skip: !posix && NEEDS_SH.has(name) ? "POSIX stand-ins" : false }, run);

  test("every exported function and constant of the three modules is compared", () => {
    const exported = [manager, definitions, winTask].flatMap((m) => Object.entries(m));
    const functions = exported.filter(([, v]) => typeof v === "function").map(([k]) => k);
    const values = exported.filter(([, v]) => typeof v !== "function");

    assert.deepEqual(functions.sort(), Object.keys(CASES).sort());
    assert.deepEqual(Object.fromEntries(values), CONSTANTS);
  });
});
