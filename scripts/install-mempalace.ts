// install-mempalace.ts — `task install-mempalace` (issue #2382): install or upgrade MemPalace at the pin of
// scripts/lib/mempalace-pin.json, with pipx when it is on PATH and with uv otherwise (the choice is made by
// scripts/lib/mempalace-install-plan.ts). The task runs this entry under scripts/tls-exec.ts, so the installer
// it starts inherits the trust variables of the managed TLS file.
//
// ENTRY FORM (spec 0243 R5) — as scripts/switch-mempalace-http.ts: no top-level import/export, the `warning`
// listeners removed first, no `uncaughtException` handler, `process.exitCode` and never `process.exit`.

process.removeAllListeners("warning");

void (async () => {
  try {
    const { spawnSync } = await import("node:child_process");
    const { existsSync } = await import("node:fs");
    const { planMempalaceInstall } = await import("./lib/mempalace-install-plan.ts");
    const { installSpec, readMempalacePin } = await import("./lib/mempalace-pin.ts");
    const { pipxVenvPython } = await import("./lib/mempalace-python.ts");
    const repoDir = __dirname + "/..";
    const onPath = (tool: string): boolean =>
      spawnSync(tool, ["--version"], { stdio: "ignore", windowsHide: true }).status === 0;
    const venv = pipxVenvPython(process.env);
    const plan = planMempalaceInstall({
      hasPipx: onPath("pipx"),
      hasUv: onPath("uv"),
      venvPython: existsSync(venv) ? venv : undefined,
      spec: installSpec(readMempalacePin(repoDir)),
    });
    if (plan.kind === "refused") {
      process.stderr.write(`ERROR: ${plan.message}\n`);
      process.exitCode = 1;
      return;
    }
    const [program = "", ...args] = plan.argv;
    const run = spawnSync(program, args, { stdio: "inherit", windowsHide: true });
    if (run.error !== undefined) {
      process.stderr.write(`ERROR: cannot run ${program}: ${run.error.message}\n`);
    }
    process.exitCode = run.status ?? 1;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${text}\n`);
    process.exitCode = 1;
  }
})();
