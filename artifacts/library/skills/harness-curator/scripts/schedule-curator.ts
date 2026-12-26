// schedule-curator.ts — installs, runs and removes the recurring job of harness-curator (spec 0258
// requirement 15; spec 0323 R11). It sits beside curate.ts, curate.py and the modules of schedule/
// and needs no CrewRig checkout: the job names this file by the path it was started by.
//
//   node schedule-curator.ts [--frequency weekly|daily] [--hour <0-23>] [--dry-run]   install
//   node schedule-curator.ts --uninstall                                              remove
//   node schedule-curator.ts --run [--set NAME=value]... [--log-file <path>]          the job's run

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");
  const os = process.getBuiltinModule("node:os");
  const path = process.getBuiltinModule("node:path");
  const cp = process.getBuiltinModule("node:child_process");
  const readline = process.getBuiltinModule("node:readline");
  const settingsMod = await import("./schedule/settings.ts");

  const HELP =
    [
      "# schedule-curator.ts — Install, run or remove the recurring harness-curator job.",
      "#",
      "# Usage:",
      "#   node schedule-curator.ts [--frequency weekly|daily] [--hour <0-23>] [--dry-run]",
      "#       Install (the options, else a prompt on a terminal). --dry-run prints the",
      "#       definitions and registers nothing. One job per machine: the last install wins.",
      "#   node schedule-curator.ts --uninstall      Remove the job; no prerequisite is checked.",
      "#   node schedule-curator.ts --run [--set NAME=value]... [--log-file <path>]",
      "#       The form the job calls: runs `curate.ts --apply --dedup --max-issues 5`.",
      "#",
      "# --set takes CREWRIG_GITLAB_HOSTS, MEMPALACE_PYTHON, MEMPALACE_PALACE_PATH,",
      "# MEMPALACE_PALACE, MEMPAL_PALACE_PATH, MEMPALACE_CONFIG_DIR, MEMPALACE_BACKEND and",
      "# XDG_CONFIG_HOME. The connection settings of a remote MemPalace backend are refused.",
      "",
    ].join("\n") + "\n";
  const CRON_NOTE =
    'Note: a crontab entry from an earlier version (marker "# crewrig-harness-curator") is not removed by this command; remove it manually with "crontab -e".';
  const CURATE_ARGS = ["--apply", "--dedup", "--max-issues", "5"];

  const self = path.resolve(process.argv[1] ?? "schedule-curator.ts");
  let logPath: string | undefined;
  const emit = (stream: { write(text: string): unknown }, lines: readonly string[]): void => {
    for (const line of lines) {
      stream.write(`${line}\n`);
      if (logPath !== undefined) {
        try {
          fs.appendFileSync(logPath, `${line}\n`);
        } catch {
          // the log is best effort: the run's own output still reaches its stream
        }
      }
    }
  };
  const out = (...lines: string[]): void => emit(process.stdout, lines);
  const err = (...lines: string[]): void => {
    emit(process.stderr, lines);
    process.exitCode = 1;
  };

  // --- Arguments (left to right; --help exits at once) ---
  let dryRun = false;
  let uninstall = false;
  let runMode = false;
  let frequency: string | undefined;
  let hourText: string | undefined;
  let logArg: string | undefined;
  const settings: [string, string][] = [];
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--uninstall") uninstall = true;
    else if (arg === "--run") runMode = true;
    else if (arg === "--help" || arg === "-h") {
      process.stdout.write(HELP);
      return;
    } else if (["--frequency", "--hour", "--set", "--log-file"].includes(arg)) {
      const value = argv[++i];
      if (value === undefined) return err(`Error: ${arg} requires a value.`);
      if (arg === "--frequency") {
        if (value !== "weekly" && value !== "daily") {
          return err("Error: --frequency must be 'weekly' or 'daily'.");
        }
        frequency = value;
      } else if (arg === "--hour") {
        if (!/^\d{1,2}$/.test(value) || Number(value) > 23) {
          return err("Error: --hour must be an integer from 0 to 23.");
        }
        hourText = value;
      } else if (arg === "--set") {
        const eq = value.indexOf("=");
        const name = eq < 0 ? value : value.slice(0, eq);
        if (eq < 0) return err(`Error: --set takes NAME=value; ${name} has no value.`);
        if (!settingsMod.SETTINGS.includes(name)) {
          return err(`Error: --set takes only ${settingsMod.SETTINGS.join(", ")}; not ${name}.`);
        }
        settings.push([name, value.slice(eq + 1)]);
      } else logArg = value;
    } else return err(`Unknown option: ${arg}`, `Run '${self} --help' for usage.`);
  }
  if (runMode && (dryRun || uninstall || frequency !== undefined || hourText !== undefined)) {
    return err("Error: --run is the job's form: it takes only --set and --log-file.");
  }
  if (!runMode && (settings.length > 0 || logArg !== undefined)) {
    return err("Error: --set and --log-file belong to --run, the form the job calls.");
  }

  try {
    // --- The job's run: from the user's home, with the settings; the curator's own exit code ---
    if (runMode) {
      logPath = logArg;
      process.chdir(os.homedir());
      for (const [name, value] of settings) process.env[name] = value;
      const curate = path.join(path.dirname(self), "curate.ts");
      if (!fs.existsSync(curate)) return err(`Error: curate.ts not found at ${curate}`);
      const fd = logPath === undefined ? undefined : fs.openSync(logPath, "a");
      const run = cp.spawnSync(process.execPath, [curate, ...CURATE_ARGS], {
        stdio: fd === undefined ? "inherit" : ["ignore", fd, fd],
        cwd: os.homedir(),
        env: process.env,
      });
      if (fd !== undefined) fs.closeSync(fd);
      if (run.error !== undefined)
        return err(`Error: cannot start ${curate}: ${run.error.message}`);
      process.exitCode = run.status ?? 1;
      return;
    }

    const manager = await import("./schedule/manager.ts");
    const platform = manager.servicePlatform();
    const OS = { darwin: "Darwin", linux: "Linux", win32: "Windows" }[platform as string];
    if (OS === undefined) {
      return err(
        `Error: unsupported OS '${platform}' — supported systems are macOS (launchd), Linux (systemd user timer) and Windows (Task Scheduler).`,
      );
    }
    const backendMod = await import("./schedule/backend.ts");
    const namesMod = await import("./schedule/names.ts");
    const home = os.homedir();
    const names = namesMod.curatorNames();
    const backend = await backendMod.selectScheduleBackend(platform);

    if (uninstall) {
      const result = backend.uninstall(names);
      if (!result.ok) return err(`Error: ${result.reason}`);
      if (result.removedPath !== undefined) out(`Removed: ${result.removedPath}`);
      else if (OS === "Darwin") {
        const plist = path.join(home, "Library", "LaunchAgents", `${names.label}.plist`);
        out(`No managed plist at ${plist} — nothing to remove.`);
      } else if (OS === "Linux") {
        const timer = path.join(home, ".config", "systemd", "user", `${names.unit}.timer`);
        out(`No managed systemd timer at ${timer} — nothing to remove.`);
      } else out(`No managed task ${names.taskPath} — nothing to remove.`);
      if (OS === "Linux") out(CRON_NOTE);
      return;
    }

    // --- Refusals and the preflight, before anything is printed or registered ---
    const remote = settingsMod.remoteSetting(process.env);
    if (remote !== undefined) {
      return err(
        `Error: ${remote} is a connection setting of a remote MemPalace backend; a scheduled job cannot hold it, since it can carry a credential. Name the backend in MemPalace's configuration file instead.`,
      );
    }
    if (settingsMod.underVersionCache(self, home)) {
      return err(
        `Error: this copy of the skill lies in the framework's version cache (${self}); the job would stop when that version is dropped. Install from the skill directory of the CLI.`,
      );
    }
    const curate = path.join(path.dirname(self), "curate.ts");
    if (!fs.existsSync(curate)) return err(`Error: curate.ts not found at ${curate}`);
    const jobSettings = settingsMod.jobSettings(process.env);
    const pre = cp.spawnSync(process.execPath, [curate, "--apply", "--preflight"], {
      cwd: home,
      env: settingsMod.jobEnvironment(process.env, jobSettings, OS === "Windows"),
      stdio: "inherit",
    });
    if (pre.error !== undefined || pre.status !== 0) {
      return err(
        "Error: the scheduled run would fail, so nothing was registered. Fix the causes named above and install again.",
      );
    }

    const logFile =
      OS === "Darwin"
        ? path.join(home, "Library", "Logs", "crewrig-harness-curator.log")
        : OS === "Linux"
          ? path.join(
              process.env["XDG_STATE_HOME"] || path.join(home, ".local", "state"),
              "crewrig",
              "harness-curator.log",
            )
          : path.join(
              process.env["LOCALAPPDATA"] || path.join(home, "AppData", "Local"),
              "crewrig",
              "harness-curator.log",
            );
    out("====================================================");
    out("  Harness Curator — schedule installer");
    out("====================================================");
    out("");
    out(`Target OS:  ${OS}`);
    out(`Curator:    ${curate}`);
    out(`Logfile:    ${logFile}`);
    out("Preflight:  ok");
    out("");

    // --- Schedule: the options, else a prompt on a terminal ---
    if (
      (frequency === undefined || hourText === undefined) &&
      !(process.stdin.isTTY && process.stdout.isTTY)
    ) {
      return err(
        "Error: no terminal to prompt on: pass both --frequency weekly|daily and --hour <0-23>.",
      );
    }
    if (frequency === undefined || hourText === undefined) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const ask = (question: string): Promise<string | null> =>
        new Promise((resolve) => {
          rl.once("close", () => resolve(null));
          rl.question(question, resolve);
        });
      while (frequency === undefined) {
        const answer = await ask("Run frequency? [weekly/daily] (weekly): ");
        if (answer === null) break;
        const pick = answer.trim() || "weekly";
        if (pick === "weekly" || pick === "daily") frequency = pick;
      }
      while (frequency !== undefined && hourText === undefined) {
        const answer = await ask("Hour of day (0-23) [09]: ");
        if (answer === null) break;
        const pick = answer.trim() || "09";
        if (/^\d{1,2}$/.test(pick) && Number(pick) <= 23) hourText = pick;
      }
      rl.close();
      if (frequency === undefined || hourText === undefined) {
        out("Cancelled.");
        return;
      }
    }

    // --- The job: this file's path, then the run's arguments (the log file on Windows only) ---
    const spec = {
      frequency: frequency as "weekly" | "daily",
      hour: Number(hourText),
      nodePath: process.execPath,
      entry: self,
      args: [
        "--run",
        ...jobSettings.flatMap(([name, value]) => ["--set", `${name}=${value}`]),
        ...(OS === "Windows" ? ["--log-file", logFile] : []),
      ],
      pathValue: process.env["PATH"] ?? "",
      logFile,
    };
    const tail = (): void => {
      out("");
      out("Reactive trigger (run manually when a severity:high friction is filed):");
      out(`    node ${curate} ${CURATE_ARGS.join(" ")}`);
    };

    if (dryRun) {
      const files = backend.render(names, spec);
      for (const file of files) {
        if (OS !== "Darwin") out(`# ${file.label}`);
        process.stdout.write(file.text);
      }
      tail();
      return;
    }

    const probe = backend.probe();
    if (!probe.ok) return err(`Error: ${probe.capability} is unavailable: ${probe.detail}`);
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const files = backend.render(names, spec);
    const result = backend.install(names, spec);
    if (!result.ok) return err(`Error: ${result.reason}`);
    if (OS !== "Windows") for (const file of files) out(`Wrote: ${file.label}`);
    if (result.detail !== undefined) out(result.detail);
    out(`Registered: ${self}`);
    if (OS === "Linux") out(CRON_NOTE);
    tail();
  } catch (error) {
    err(`Error: ${error instanceof Error ? error.message : String(error)}`);
  }
})();
