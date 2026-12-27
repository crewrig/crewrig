// built-tier-probe.ts: the probe test files of crewrig-built-tier.test.ts. A probe is a test file that `node --test` runs as a
// child of the suite's runner. It records the run id that the rig gives it, and it calls ensureTierAt on a shared root with
// no run id, so the rig's default decides the run. The rig is imported by file URL, so the probe runs on Windows too.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { NO_TYPELESS_WARNING } from "./launcher-rig.ts";

/** The file of a shared root that the fake build of a probe appends one line to, per build. */
export const BUILDS = "builds.log";

/** What a probe test file records: the run id of its test run and the pid of its own process. */
export interface Probe {
  runId: number;
  pid: number;
}

/**
 * The source of a probe test file in `root`. It calls ensureTierAt on `root` with no run id and a fake build, which appends a
 * line to BUILDS and creates `dist/library/.claude`, then writes its run id and its own pid to `out`, a file of `root`.
 */
export function probeSource(rigUrl: string, root: string, out: string): string {
  return [
    `import fs from "node:fs";`,
    `import path from "node:path";`,
    `import { ensureTierAt, testRunId } from ${JSON.stringify(rigUrl)};`,
    `const root = ${JSON.stringify(root)};`,
    `ensureTierAt(root, () => {`,
    `  fs.appendFileSync(path.join(root, ${JSON.stringify(BUILDS)}), "built\\n");`,
    `  fs.mkdirSync(path.join(root, "dist", "library", ".claude"), { recursive: true });`,
    `});`,
    `fs.writeFileSync(path.join(root, ${JSON.stringify(out)}), JSON.stringify({ runId: testRunId(), pid: process.pid }));`,
    "",
  ].join("\n");
}

/**
 * Runs `node --test` over `files` in `cwd`, so each file is a child of this runner. Resolves with the runner's pid, its exit
 * code and its output. NODE_TEST_CONTEXT is removed: when it is set, the runner acts as a child of an outer runner and runs
 * no file.
 */
export function runNodeTest(
  cwd: string,
  files: readonly string[],
): Promise<{ pid: number | undefined; code: number | null; output: string }> {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [NO_TYPELESS_WARNING, "--test", ...files], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ pid: child.pid, code, output }));
  });
}

export function readProbe(root: string, file: string): Probe {
  return JSON.parse(fs.readFileSync(path.join(root, file), "utf8")) as Probe;
}
