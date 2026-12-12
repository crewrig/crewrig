// service-bin-stub.ts — the `systemctl` stand-in of a test that runs the Linux service path with an injected spawner.
// `executableFor` (scripts/lib/service/exec.ts) names `systemctl` only at an absolute location: a fixed one, or an
// absolute PATH entry that holds it. A host without one (macOS, a container) would skip the manager, so the stub is
// planted in a temporary directory and named by CREWRIG_TEST_SERVICE_BIN_DIR. It is never run: the spawner answers.

import fs from "node:fs";
import path from "node:path";

/** Create `dir` with an empty `systemctl` in it, and return `dir`: the value of CREWRIG_TEST_SERVICE_BIN_DIR. */
export function plantSystemctl(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "systemctl"), "#!/bin/sh\n", { mode: 0o755 });
  return dir;
}
