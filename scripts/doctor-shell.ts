// doctor-shell.ts — flag the cp, mv and rm aliases of the user's shell that prompt, because an
// agent's tool shell inherits them (issue #2138). Run it as `task doctor-shell`; add `--strict`
// to exit 1 when a warning exists. The logic lives in scripts/lib/doctor-shell.ts.
//
// ENTRY FORM (spec 0243 R5) — as scripts/doctor-mempalace.ts: no top-level `import`/`export`,
// the `warning` listeners removed first, no `uncaughtException` handler, `process.exitCode`
// and never `process.exit`.

process.removeAllListeners("warning");

void (async () => {
  try {
    const { doctorShell } = await import("./lib/doctor-shell.ts");
    process.exitCode = await doctorShell({
      argv: process.argv.slice(2),
      env: process.env,
      platform: process.platform,
      io: {
        out: (line: string) => void process.stdout.write(`${line}\n`),
        err: (line: string) => void process.stderr.write(`${line}\n`),
      },
    });
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${text}\n`);
    process.exitCode = 1;
  }
})();
