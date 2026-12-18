// service-exec.test.ts — scripts/lib/service/exec.ts (spec 0252 requirements 5
// and 27): argument arrays without a shell, a timeout, captured output, no
// token in the child environment, and no path to the inspection tools.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  executableFor,
  servicePlatform,
  launchDaemon,
  runManager,
  scrubbedEnv,
  setExecutableOverride,
} from "../lib/service/exec.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "service-exec-"));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
afterEach(() => {
  setExecutableOverride("systemctl", null);
  setExecutableOverride("launchctl", null);
  setExecutableOverride("schtasks", null);
});

function fake(name: string, body: string): string {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return file;
}

test("service managers resolve to the operating system's own path, never a bare name on Windows", () => {
  assert.equal(
    executableFor("schtasks", "win32", { SystemRoot: "D:\\Win" }),
    "D:\\Win\\System32\\schtasks.exe",
  );
  assert.equal(executableFor("schtasks", "win32", {}), "C:\\Windows\\System32\\schtasks.exe");
  assert.equal(executableFor("launchctl", "darwin"), "/bin/launchctl");
  assert.equal(
    executableFor("systemctl", "linux", {}, (f) => f === "/bin/systemctl"),
    "/bin/systemctl",
  );
  assert.equal(
    executableFor("systemctl", "linux", {}, () => false),
    undefined,
    "no systemctl at an absolute location is no program, never the bare name",
  );
  setExecutableOverride("schtasks", "/seam/schtasks");
  assert.equal(executableFor("schtasks", "win32", {}), "/seam/schtasks");
  setExecutableOverride("schtasks", null);
});

test(
  "CREWRIG_TEST_SERVICE_PLATFORM replaces the platform on POSIX only",
  { skip: process.platform === "win32" },
  () => {
    assert.equal(servicePlatform({ CREWRIG_TEST_SERVICE_PLATFORM: "darwin" }), "darwin");
    assert.equal(servicePlatform({ CREWRIG_TEST_SERVICE_PLATFORM: "linux" }), "linux");
    assert.equal(servicePlatform({ CREWRIG_TEST_SERVICE_PLATFORM: "bogus" }), process.platform);
    assert.equal(servicePlatform({}), process.platform);
  },
);

test(
  "CREWRIG_TEST_SERVICE_BIN_DIR wins over the OS path, yields to the override seam",
  { skip: process.platform === "win32" },
  () => {
    const env = { CREWRIG_TEST_SERVICE_BIN_DIR: "/stubs" };
    const has = (f: string): boolean => f === "/stubs/launchctl";
    assert.equal(executableFor("launchctl", "darwin", env, has), "/stubs/launchctl");
    assert.equal(executableFor("systemctl", "linux", env, has), undefined);
    setExecutableOverride("launchctl", "/seam/launchctl");
    assert.equal(executableFor("launchctl", "darwin", env, has), "/seam/launchctl");
    setExecutableOverride("launchctl", null);
  },
);

test(
  "CREWRIG_TEST_SERVICE_BIN_DIR: unset gives the system path, relative is ignored, absolute is used",
  { skip: process.platform === "win32" },
  () => {
    const has = (f: string): boolean => f === "/stubs/launchctl" || f === "./launchctl";
    assert.equal(executableFor("launchctl", "darwin", {}, has), "/bin/launchctl");
    for (const relative of [".", "stubs", "../stubs", "./stubs"]) {
      assert.equal(
        executableFor(
          "launchctl",
          "darwin",
          { CREWRIG_TEST_SERVICE_BIN_DIR: relative },
          () => true,
        ),
        "/bin/launchctl",
        `relative ${relative} is ignored`,
      );
    }
    assert.equal(
      executableFor("launchctl", "darwin", { CREWRIG_TEST_SERVICE_BIN_DIR: "/stubs" }, has),
      "/stubs/launchctl",
    );
  },
);

test("the seam replaces the executable and can be removed", () => {
  // Off Linux there is no systemctl program, so `real` may be undefined; the seam must still come back to it.
  const real = executableFor("systemctl");
  if (real !== undefined) assert.match(real, /systemctl$/);
  setExecutableOverride("systemctl", "/x/fake");
  assert.equal(executableFor("systemctl"), "/x/fake");
  setExecutableOverride("systemctl", null);
  assert.equal(executableFor("systemctl"), real);
});

test("on Linux systemctl is a fixed location, else an absolute PATH entry that holds it, else no program: never a bare name", () => {
  // Temporary directories only, planted executables only: no real systemctl is probed or started.
  const none = (): boolean => false;
  const plant = (where: string): string => {
    fs.mkdirSync(where, { recursive: true });
    const file = path.join(where, "systemctl");
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    return file;
  };
  const absolute = plant(path.join(dir, "linux-abs-bin"));
  const empty = path.join(dir, "linux-empty");
  fs.mkdirSync(empty, { recursive: true });

  // A fixed location wins over the PATH.
  assert.equal(
    executableFor(
      "systemctl",
      "linux",
      { PATH: path.dirname(absolute) },
      (f) => f === "/bin/systemctl",
    ),
    "/bin/systemctl",
  );
  // Else the absolute PATH entry that holds it.
  assert.equal(
    executableFor("systemctl", "linux", { PATH: [empty, path.dirname(absolute)].join(":") }, none),
    absolute,
  );
  // Relative and empty PATH entries are never searched: the current directory and `rel` both hold one, and neither is found.
  const cwd = path.join(dir, "linux-cwd");
  plant(cwd);
  plant(path.join(cwd, "rel"));
  const was = process.cwd();
  process.chdir(cwd);
  try {
    assert.equal(
      executableFor("systemctl", "linux", { PATH: ["", ".", "rel"].join(":") }, none),
      undefined,
    );
  } finally {
    process.chdir(was);
  }
  // No program at any absolute location: undefined, which the callers read as an absent manager.
  assert.equal(executableFor("systemctl", "linux", { PATH: empty }, none), undefined);
  // systemctl is a Linux program only.
  assert.equal(
    executableFor("systemctl", "darwin", { PATH: path.dirname(absolute) }, none),
    undefined,
  );
});

test(
  "captures stdout, stderr and status; arguments arrive verbatim, unexpanded",
  { skip: process.platform === "win32" },
  () => {
    setExecutableOverride("systemctl", fake("ok", 'printf "%s|" "$@"; echo err >&2; exit 3'));
    const result = runManager("systemctl", ["--user", "$HOME;touch x", "a b", "*"]);
    assert.equal(result.kind, "nonzero");
    assert.equal(result.status, 3);
    assert.equal(result.stdout, "--user|$HOME;touch x|a b|*|");
    assert.equal(result.stderr, "err\n");
    assert.equal(fs.existsSync(path.join(process.cwd(), "x")), false);
  },
);

test("exit status 0 is ok", { skip: process.platform === "win32" }, () => {
  setExecutableOverride("launchctl", fake("zero", "exit 0"));
  assert.equal(runManager("launchctl", ["list"]).kind, "ok");
});

test(
  "a call that outlives its bound is killed and reported as a timeout",
  { skip: process.platform === "win32" },
  () => {
    setExecutableOverride("systemctl", fake("slow", "sleep 5"));
    const started = Date.now();
    const result = runManager("systemctl", [], { timeoutMs: 200 });
    assert.equal(result.kind, "timeout");
    assert.ok(Date.now() - started < 3000);
  },
);

test("a missing program is absent, never a throw", () => {
  setExecutableOverride("systemctl", path.join(dir, "does-not-exist"));
  const result = runManager("systemctl", []);
  assert.equal(result.kind, "absent");
  assert.equal(result.status, null);
});

test(
  "secret-looking environment variables never reach the child",
  { skip: process.platform === "win32" },
  () => {
    setExecutableOverride("systemctl", fake("env", "env"));
    const result = runManager("systemctl", [], {
      env: {
        PATH: "/usr/bin:/bin",
        MEMPALACE_MCP_TOKEN: "s3cret",
        GH_TOKEN: "s3cret",
        KEEP: "yes",
      },
    });
    assert.ok(result.stdout.includes("KEEP=yes"));
    assert.ok(!result.stdout.includes("s3cret"));
    assert.deepEqual(scrubbedEnv({ A: "1", MY_API_KEY: "x", Password: "x" }), { A: "1" });
  },
);

test(
  "launchDaemon starts the program detached and logs to the file",
  { skip: process.platform === "win32" },
  async () => {
    const log = path.join(dir, "daemon.log");
    const { pid } = launchDaemon(fake("daemon", "echo launched"), [], { logFile: log });
    assert.equal(typeof pid, "number");
    for (let i = 0; i < 100 && !(fs.existsSync(log) && fs.statSync(log).size > 0); i++) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.equal(fs.readFileSync(log, "utf8"), "launched\n");
    assert.equal((fs.statSync(log).mode & 0o777).toString(8), "600");
  },
);

test("exec.ts has no code path to the inspection tools and no shell", () => {
  const source = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../lib/service/exec.ts"),
    "utf8",
  );
  for (const banned of [
    /netstat/i,
    /powershell/i,
    /\bps\b/,
    /\blsof\b/,
    /\bss\b/,
    /\bexec\(/,
    /execSync/,
    /shell:\s*true/,
  ]) {
    assert.doesNotMatch(source, banned);
  }
  const spawned = [...source.matchAll(/\bspawn(?:Sync)?\(\s*([^,]+),/g)].map((m) => m[1]?.trim());
  assert.deepEqual(spawned, ["program", "program"]);
  // Both spawns take the program that the manager lookup resolved, and runManager resolves it only through executableFor.
  assert.match(source, /const program = executableFor\(tool\);/);
});
