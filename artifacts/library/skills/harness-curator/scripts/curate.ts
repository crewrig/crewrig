// curate.ts — Harness Curator entry point (spec 0258 R13).
//
// Run `node curate.ts --help` for the options. Self-contained on purpose: the
// component build copies this file byte for byte into built trees and user
// directories, so it imports no file and loads built-ins with
// process.getBuiltinModule (it must run under any package "type").

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");
  const os = process.getBuiltinModule("node:os");
  const path = process.getBuiltinModule("node:path");
  const cp = process.getBuiltinModule("node:child_process");
  const crypto = process.getBuiltinModule("node:crypto");
  const isWin = process.platform === "win32";
  const me = process.argv[1] ?? "curate.ts";
  const fail = (code: number, ...lines: string[]) => {
    for (const l of lines) process.stderr.write(`${l}\n`);
    process.exitCode = code;
  };

  // Constant help text: the usage header, `# ` prefixes included.
  const HELP = [
    "# curate.ts — Harness Curator entry point",
    "#",
    '# Reads friction reports from MemPalace `wing="harness-friction"` (or from',
    "# stdin in test mode), clusters them by subcategory/room, composes issue",
    "# bodies, and either prints the result as JSON (`--dry-run`, default) or",
    "# opens one issue per cluster through the forge CLI of its target (`--apply`).",
    "#",
    "# V0 is descriptive-only: the artifact opened is an *issue*, not an MR.",
    "# The actual fix (diff) lands later, either human-authored or via the",
    "# auto-fix mode tracked in #42, and closes the issue.",
    "#",
    "# Usage:",
    "#   node scripts/curate.ts [--dry-run | --apply [--preflight]]",
    "#                          [--from-stdin]",
    "#                          [--target-repo <url>]",
    "#                          [--threshold <n>]",
    "#                          [--max-issues <n>]",
    "#                          [--dedup]",
    "#                          [--since <YYYY-MM-DD>] [--until <YYYY-MM-DD>]",
    "#                          [--deep] [--deep-window <n>]",
    "#                          [--check] [--summary] [--max-malformed-ratio <r>]",
    "#                          [--max-unroutable-ratio <r>] [--json]",
    "#",
    "# Options:",
    "#   --dry-run        Output JSON of clusters that would become issues (default).",
    "#   --apply          Open issues via `gh`, `glab` or `tea`, by each target's forge.",
    "#                    Requires only those CLIs that the targets need, authenticated.",
    "#   --preflight      With --apply only: check what that run needs (the interpreter, the",
    "#                    mempalace package, the palace, the CLI of each target's forge, logged",
    "#                    in to its host) and file, stamp and write nothing. Exit 0 when a run",
    "#                    can proceed; otherwise the exit code of --apply for the same cause.",
    "#   --from-stdin     Read frictions JSON list from stdin instead of MemPalace.",
    "#                    For unit tests and dry-runs without a live wing.",
    "#   --target-repo    Force a single issue target repo (overrides per-friction",
    "#                    provenance routing). For tests / single-fork curation.",
    "#   --threshold      Minimum cluster size to propose an issue (default: 2).",
    "#                    Severity-`high` frictions bypass this and always cluster.",
    "#   --max-issues     Cap the number of clusters emitted in a single run",
    "#                    (default: 0 = unlimited). When the cap fires, clusters",
    "#                    are ranked by severity (high → low), then by cluster",
    "#                    size (desc), then by cluster_key (asc, for stability).",
    "#                    Auto mode uses `--max-issues 5` to bound a sweep.",
    "#   --dedup          Skip clusters whose `cluster_key` already has an open",
    "#                    `harness-feedback` issue on the target repo, or a closed",
    "#                    one citing every drawer (matched on the canonical",
    '#                    "Friction cluster: <key> (" title prefix). Stamps `opened_as`',
    "#                    on the drawers a matching issue cites. Auto mode pairs this",
    "#                    with --apply so re-runs are safe.",
    "#   --since          Keep only drawers filed on or after this day (YYYY-MM-DD, inclusive),",
    "#                    matched on the start of filed_at. With a bound set, a drawer with no",
    "#                    usable filed_at is left out. Incompatible with --deep.",
    "#   --until          Keep only drawers filed on or before this day (YYYY-MM-DD, inclusive).",
    "#                    Incompatible with --deep. --since must not come after --until.",
    "#   --deep           Deep sweep mode: scan wing=transcripts with heuristic",
    "#                    pre-filtering and emit a Markdown review document",
    "#                    instead of clusters/issues. Incompatible with --apply.",
    "#   --deep-window    Maximum number of transcript drawers to scan in --deep",
    "#                    mode (default: 500).",
    "#   --check          Health gate over a dry run: exit 0 when the wing is healthy,",
    "#                    exit 1 when skipped_malformed exceeds --max-malformed-ratio of",
    "#                    total_drawers or the unroutable share of the qualifying clusters",
    "#                    exceeds --max-unroutable-ratio. Unroutable clusters within that",
    "#                    limit are parked: listed, not failed. Prints the verdict; run it",
    "#                    before --apply. Incompatible with --apply/--deep.",
    "#   --summary        Print the run summary (frictions read and skipped, clusters",
    "#                    formed, proposed and parked, routing failures, and the parked",
    "#                    clusters with no canonical) of a dry run.",
    "#   --max-malformed-ratio",
    "#                    Malformed share of drawers above which --check fails (default:",
    "#                    0.25, the share that makes the report warn on stderr).",
    "#   --max-unroutable-ratio",
    "#                    Unroutable share of the qualifying clusters (routed or not) above",
    "#                    which --check fails (default: 0.5). 0 fails on any unroutable cluster.",
    "#   --json           With --check or --summary: print one {ok, data, findings}",
    "#                    object on stdout instead of text. Usage errors keep exit 1.",
  ];

  /** First executable named `name` on PATH (PATHEXT on Windows); never spawns a lookup tool. */
  const which = (name: string): string | undefined => {
    const pathext = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
    const hasExt = pathext.some((e) => name.toLowerCase().endsWith(e.toLowerCase()));
    const exts = isWin ? (hasExt ? ["", ...pathext] : pathext) : [""];
    const hasSep = name.includes("/") || (isWin && name.includes("\\"));
    const dirs = hasSep
      ? [""]
      : (process.env.PATH ?? "").split(path.delimiter).map((d) => d.replace(/^"|"$/g, "") || ".");
    const usable = (f: string): boolean => {
      try {
        if (!isWin) fs.accessSync(f, fs.constants.X_OK);
        return fs.statSync(f).isFile();
      } catch {
        return false;
      }
    };
    for (const d of dirs) {
      for (const e of exts) {
        const f = d === "" ? name + e : path.join(d, name + e);
        if (usable(f)) return f;
      }
    }
    return undefined;
  };

  /** A real calendar date written YYYY-MM-DD (leap years and month lengths checked). */
  const isCalendarDay = (s: string): boolean => {
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(s);
    if (m === null) return false;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const t = new Date(0);
    t.setUTCFullYear(y, mo - 1, d);
    return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
  };

  /** Argument-array launch; a Windows .cmd/.bat goes through cmd.exe only after refusing its metacharacters. */
  const launch = (file: string, args: string[]) => {
    if (isWin && /\.(cmd|bat)$/i.test(file)) {
      if ([file, ...args].some((a) => /["%^&|<>\r\n]/.test(a)))
        throw new Error(`refusing to launch ${file}: an argument holds a cmd.exe metacharacter`);
      const q = (a: string) => (a === "" || /[\s,;=]/.test(a) ? `"${a}"` : a);
      return {
        file: process.env.ComSpec ?? "cmd.exe",
        args: ["/d", "/s", "/c", `"${[file, ...args].map(q).join(" ")}"`],
        verbatim: true,
      };
    }
    return { file, args, verbatim: false };
  };

  const STDIO = {
    capture: ["inherit", "pipe", "inherit"],
    quiet: ["ignore", "pipe", "ignore"],
    feed: ["pipe", "inherit", "inherit"],
  } as const;
  let child: ReturnType<typeof cp.spawn> | undefined;
  const run = (
    file: string,
    args: string[],
    mode: keyof typeof STDIO,
    env: NodeJS.ProcessEnv,
    input?: string,
  ) =>
    new Promise<{ status: number; out: string }>((resolve, reject) => {
      const l = launch(file, args);
      const stdio = [...STDIO[mode]];
      const c = cp.spawn(l.file, l.args, { stdio, env, windowsVerbatimArguments: l.verbatim });
      child = c;
      const bufs: Buffer[] = [];
      c.stdout?.on("data", (d: Buffer) => bufs.push(d));
      if (input !== undefined) {
        c.stdin?.on("error", () => undefined);
        c.stdin?.end(input);
      }
      c.on("error", reject);
      c.on("close", (code, sig) => {
        const status = code ?? 128 + (sig ? (os.constants.signals[sig] ?? 0) : 0);
        resolve({ status, out: Buffer.concat(bufs).toString("utf8") });
      });
    });

  let tmp = "";
  const cleanup = () => {
    if (tmp !== "") fs.rmSync(tmp, { force: true });
  };
  process.on("exit", cleanup);
  for (const s of ["SIGINT", "SIGTERM"] as const) {
    process.on(s, () => {
      child?.kill(s);
      cleanup();
      process.removeAllListeners(s);
      process.kill(process.pid, s);
    });
  }

  const main = async (): Promise<void> => {
    const argv = process.argv.slice(2);
    let dryRun = true;
    let fromStdin = false;
    let target = "";
    let threshold = "2";
    let maxIssues = "0";
    let dedup = false;
    let preflight = false;
    let deep = false;
    let deepWindow = "500";
    let check = false;
    let summary = false;
    let asJson = false;
    let maxMalformed = "0.25";
    let maxUnroutable = "0.5";
    let since: string | undefined;
    let until: string | undefined;
    const valued: Record<string, (v: string) => void> = {
      "--target-repo": (v) => (target = v),
      "--threshold": (v) => (threshold = v),
      "--max-issues": (v) => (maxIssues = v),
      "--deep-window": (v) => (deepWindow = v),
      "--max-malformed-ratio": (v) => (maxMalformed = v),
      "--max-unroutable-ratio": (v) => (maxUnroutable = v),
      "--since": (v) => (since = v),
      "--until": (v) => (until = v),
    };
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] ?? "";
      if (a === "--dry-run") dryRun = true;
      else if (a === "--apply") dryRun = false;
      else if (a === "--from-stdin") fromStdin = true;
      else if (a === "--dedup") dedup = true;
      else if (a === "--preflight") preflight = true;
      else if (a === "--deep") deep = true;
      else if (a === "--check") check = true;
      else if (a === "--summary") summary = true;
      else if (a === "--json") asJson = true;
      else if (a === "--help" || a === "-h") {
        process.stdout.write(`${HELP.join("\n")}\n`);
        return;
      } else if (Object.hasOwn(valued, a)) {
        const v = argv[i + 1];
        if (v === undefined) {
          return fail(1, `Error: ${a} requires a value`, `Run '${me} --help' for usage.`);
        }
        valued[a]?.(v);
        i++;
      } else {
        return fail(1, `Unknown option: ${a}`, `Run '${me} --help' for usage.`);
      }
    }
    if (!/^[0-9]+$/.test(threshold) || Number(threshold) < 1)
      return fail(1, "Error: --threshold must be a positive integer");
    if (!/^[0-9]+$/.test(maxIssues))
      return fail(1, "Error: --max-issues must be a non-negative integer (0 = unlimited)");
    if (deep && !dryRun)
      return fail(
        1,
        "Error: --deep is incompatible with --apply (--deep produces a review document only).",
      );

    const ratio = Number(maxMalformed);
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1)
      return fail(1, "Error: --max-malformed-ratio must be a number between 0 and 1");
    const unroutableRatio = Number(maxUnroutable);
    if (!Number.isFinite(unroutableRatio) || unroutableRatio < 0 || unroutableRatio > 1)
      return fail(1, "Error: --max-unroutable-ratio must be a number between 0 and 1");
    if (since !== undefined && !isCalendarDay(since))
      return fail(1, "Error: --since must be a real calendar date (YYYY-MM-DD)");
    if (until !== undefined && !isCalendarDay(until))
      return fail(1, "Error: --until must be a real calendar date (YYYY-MM-DD)");
    if (since !== undefined && until !== undefined && since > until)
      return fail(1, "Error: --since must not be after --until");
    if (deep && (since !== undefined || until !== undefined))
      return fail(
        1,
        "Error: --since and --until are incompatible with --deep (the review document is not windowed).",
      );
    if ((check || summary) && (!dryRun || deep))
      return fail(
        1,
        "Error: --check and --summary read a dry run; they exclude --apply and --deep.",
      );
    if (asJson && !check && !summary)
      return fail(1, "Error: --json only applies to --check and --summary.");
    if (preflight && dryRun)
      return fail(1, "Error: --preflight is valid only with --apply (it checks an --apply run).");

    // --- Interpreter: MEMPALACE_PYTHON, pipx venv, python3; Windows adds python and `py -3` ---
    const pipx = which("pipx");
    let venvPython: string | undefined;
    if (pipx !== undefined && !process.env.MEMPALACE_PYTHON) {
      let home = "";
      try {
        const r = await run(pipx, ["environment", "--value", "PIPX_HOME"], "quiet", process.env);
        home = r.out.replace(/\n+$/, "");
      } catch {
        // an unusable pipx leaves the home empty, as in the shell
      }
      const venv = `${home}/venvs/mempalace`;
      try {
        if (fs.statSync(venv).isDirectory())
          venvPython = isWin ? `${venv}\\Scripts\\python.exe` : `${venv}/bin/python3`;
      } catch {
        // no pipx venv
      }
    }
    const envPy = process.env.MEMPALACE_PYTHON;
    const primary = envPy ? envPy : (venvPython ?? "python3");
    const cands = [primary];
    if (fromStdin || (isWin && !envPy))
      cands.push("python3", ...(isWin ? ["python", "py -3"] : []));
    let py: { file: string; pre: string[] } | undefined;
    for (const c of cands) {
      const pre = c === "py -3" ? ["-3"] : [];
      const file = which(c === "py -3" ? "py" : c);
      if (file !== undefined) {
        py = { file, pre };
        break;
      }
    }
    if (py === undefined) {
      return fail(
        2,
        `Error: ${fromStdin ? "python3" : primary} not found`,
        "Install MemPalace via pipx: pipx install 'mempalace>=3.12.0,<3.13'",
      );
    }

    // --- Run the curator ---
    if (fromStdin) {
      let data: Buffer = Buffer.alloc(0);
      try {
        data = fs.readFileSync(0);
      } catch {
        // closed or empty stdin reads as empty
      }
      tmp = path.join(os.tmpdir(), `crewrig-curate.${crypto.randomBytes(3).toString("hex")}`);
      fs.writeFileSync(tmp, data, { mode: 0o600, flag: "wx" });
    }
    const dir = path.dirname(fs.realpathSync(me));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      FRICTION_WING: "harness-friction",
      THRESHOLD: threshold,
      MAX_ISSUES: maxIssues,
      TARGET_REPO_OVERRIDE: target,
      FROM_STDIN_FILE: tmp,
      DEEP_MODE: String(deep),
      DEEP_WINDOW: deepWindow,
      SINCE: since ?? "",
      UNTIL: until ?? "",
      ...(isWin ? { PYTHONUTF8: "1" } : {}),
    };
    const r = await run(py.file, [...py.pre, path.join(dir, "curate.py")], "capture", env);
    if (r.status !== 0) return void (process.exitCode = r.status);
    const out = r.out.replace(/\n+$/, "");
    if (check || summary) {
      let rep: {
        stats: Record<string, number>;
        clusters: Record<string, unknown>[];
        routing_failures: { cluster_key: string; frictions: unknown[] }[];
      };
      try {
        rep = JSON.parse(out) as typeof rep;
      } catch {
        return fail(
          1,
          "Error: the curator output is not JSON; run it with --dry-run to inspect it.",
        );
      }
      const st = rep.stats;
      const findings: { rule: string; message: string }[] = [];
      const total = st.total_drawers ?? 0;
      const bad = st.skipped_malformed ?? 0;
      if (total > 0 && bad / total > ratio)
        findings.push({
          rule: "skipped-malformed",
          message: `${bad} of ${total} drawers are malformed (above ${ratio}); read skipped[] and fix the filing source before opening issues.`,
        });
      // Unroutable clusters are parked (healthy) unless their share of the qualifying
      // clusters, routed or not, is strictly above --max-unroutable-ratio.
      const unrouted = st.routing_failures ?? 0;
      const qualifying = (st.clusters_above_threshold ?? 0) + unrouted;
      const share = qualifying > 0 ? unrouted / qualifying : 0;
      if (share > unroutableRatio)
        findings.push({
          rule: "routing-failures",
          message: `${unrouted} of ${qualifying} qualifying clusters have no canonical repository to route to: their share (${share.toFixed(2)}) exceeds --max-unroutable-ratio ${unroutableRatio}. Add canonical: to the frictions, pass --target-repo, or raise --max-unroutable-ratio.`,
        });
      const parked = rep.routing_failures.map((r) => ({
        key: r.cluster_key,
        size: r.frictions.length,
      }));
      const healthy = findings.length === 0;
      const lines: string[] = [];
      if (check)
        lines.push(
          healthy ? "healthy" : "unhealthy",
          ...findings.map((f) => `${f.rule}: ${f.message}`),
          ...parked.map((p) => `parked: ${p.key} (${p.size})`),
        );
      if (summary)
        lines.push(
          `- Frictions read: ${total} (valid ${st.valid_frictions ?? 0}, skipped as malformed ${bad}, already resolved ${st.skipped_resolved ?? 0})`,
          `- Clusters: formed ${st.clusters_formed ?? 0}, above threshold ${st.clusters_above_threshold ?? 0}, parked ${st.clusters_parked ?? 0}, truncated ${st.clusters_truncated ?? 0}`,
          `- Routing failures: ${st.routing_failures ?? 0}`,
          ...parked.map((p) => `- Parked (no canonical): ${p.key} (${p.size})`),
          ...rep.clusters.map(
            (c) =>
              `- Proposed: ${String(c.cluster_key)} (${String(c.cluster_size)}) -> ${String(c.target_repo)}`,
          ),
        );
      const failed = check && !healthy;
      if (asJson) {
        process.stdout.write(
          `${JSON.stringify({ ok: !failed, data: { healthy, stats: st, proposed: rep.clusters.map((c) => c.cluster_key), unroutable: parked.map((p) => p.key) }, findings })}\n`,
        );
        process.stderr.write(`${lines.join("\n")}\n`);
      } else process.stdout.write(`${lines.join("\n")}\n`);
      return void (process.exitCode = failed ? 1 : 0);
    }
    if (deep || dryRun) return void process.stdout.write(`${out}\n`);

    // --apply: one issue per cluster via apply.py; V0 is descriptive-only (issues, not MRs).
    // Only the CLI of each cluster's target forge is required, as apply.py picks it (spec 0323 R7).
    let targets: string[];
    try {
      const rep = JSON.parse(out) as { clusters?: { target_repo?: string }[] };
      targets = (Array.isArray(rep.clusters) ? rep.clusters : []).map((c) => c.target_repo ?? "");
    } catch {
      return fail(1, "Error: the curator output is not JSON; run it with --dry-run to inspect it.");
    }
    /**
     * The host that apply.py's `_detect_forge` reads from a target (spec 0323 R3): `urlsplit` of the target, with `//`
     * in front when it has no `://`, so that an scp-style `git@host:owner/repo` reads `host`. The authority ends at the
     * first `/`, `?` or `#`; its userinfo and its port are dropped; the host is lower-cased. No scheme or no authority
     * gives "", which is a tea target.
     */
    const hostOf = (target: string): string => {
      const text = target.trim();
      let rest = `//${text}`;
      if (text.includes("://")) {
        const colon = text.indexOf(":");
        rest = /^[A-Za-z][A-Za-z0-9+.-]*$/.test(text.slice(0, colon)) ? text.slice(colon + 1) : "";
      }
      if (!rest.startsWith("//")) return "";
      const authority = rest.slice(2).split(/[/?#]/, 1)[0] ?? "";
      const hostinfo = authority.slice(authority.lastIndexOf("@") + 1);
      return (hostinfo.split(":", 1)[0] ?? "").toLowerCase();
    };
    /** The CLI that apply.py runs for a target, as its `_detect_forge` picks it from that host (spec 0323 R3). */
    const cliFor = (target: string): string => {
      const host = hostOf(target);
      const gitlabHosts = (process.env.CREWRIG_GITLAB_HOSTS ?? "")
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter((h) => h !== "");
      // The GitHub hosts are never GitLab, even when CREWRIG_GITLAB_HOSTS lists them (as setup-labels.ts).
      if (host === "github.com" || host === "www.github.com") return "gh";
      if (host === "gitlab.com" || host.startsWith("gitlab.") || gitlabHosts.includes(host))
        return "glab";
      return "tea";
    };
    if (preflight) {
      // Logged in: gh and glab, each to a named host (the host of the target, or a probe of the no-target
      // branch below); tea is checked for presence only. A login check always names its host, since
      // `glab auth status` without one fails when any configured instance does. The status text of those
      // CLIs is read and never printed.
      const loggedIn = async (cli: string, file: string, host: string): Promise<boolean> => {
        if (cli === "tea") return true;
        try {
          return (
            (await run(file, ["auth", "status", "--hostname", host], "quiet", process.env))
              .status === 0
          );
        } catch {
          return false;
        }
      };
      /**
       * The plain host names that a glab login check asks for, in order: gitlab.com, the CREWRIG_GITLAB_HOSTS hosts,
       * then glab's default host from `glab config get host` (a failure or an empty answer adds nothing). The GitHub
       * hosts are never GitLab hosts.
       */
      const glabHosts = async (file: string): Promise<string[]> => {
        const defaultHost = await run(file, ["config", "get", "host"], "quiet", process.env).then(
          (r) => (r.status === 0 ? r.out.trim().toLowerCase() : ""),
          () => "",
        );
        const listed = [
          "gitlab.com",
          ...(process.env.CREWRIG_GITLAB_HOSTS ?? "").split(",").map((h) => h.trim().toLowerCase()),
          defaultHost,
        ];
        const plainHost = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;
        return [...new Set(listed)].filter(
          (h) => plainHost.test(h) && h !== "github.com" && h !== "www.github.com",
        );
      };
      const problems: string[] = [];
      const seen = new Set<string>();
      for (const target of targets) {
        const cli = cliFor(target);
        const host = hostOf(target);
        if (seen.has(`${cli} ${host}`)) continue;
        seen.add(`${cli} ${host}`);
        const file = which(cli);
        if (file === undefined) {
          problems.push(
            `Error: --apply requires the '${cli}' CLI to be installed and authenticated.`,
          );
        } else if (!(await loggedIn(cli, file, host))) {
          problems.push(
            `Error: --apply requires '${cli}' to be logged in to ${host} (run '${cli} auth login --hostname ${host}' in a terminal).`,
          );
        }
      }
      if (targets.length === 0) {
        // No cluster to file: one CLI that passes, tried in the order gh, glab, tea, stopping at the first success.
        let usable = false;
        const asked: string[] = [];
        const ghFile = which("gh");
        if (ghFile !== undefined) {
          asked.push("github.com");
          usable = await loggedIn("gh", ghFile, "github.com");
        }
        const glabFile = which("glab");
        if (!usable && glabFile !== undefined) {
          for (const host of await glabHosts(glabFile)) {
            asked.push(host);
            if (await loggedIn("glab", glabFile, host)) {
              usable = true;
              break;
            }
          }
        }
        if (!usable && which("tea") !== undefined) usable = true;
        if (!usable)
          problems.push(
            `Error: --apply with no cluster to file requires one of the 'gh', 'glab' or 'tea' CLI, installed and authenticated. Hosts asked: ${asked.join(", ") || "none"}. A self-managed GitLab under another name must be listed in CREWRIG_GITLAB_HOSTS.`,
          );
      }
      return fail(problems.length === 0 ? 0 : 3, ...problems);
    }
    const missing = [...new Set(targets.map(cliFor))].filter((cli) => which(cli) === undefined);
    if (missing.length > 0)
      return fail(
        3,
        ...missing.map(
          (cli) => `Error: --apply requires the '${cli}' CLI to be installed and authenticated.`,
        ),
      );
    const applyArgs = [...py.pre, path.join(dir, "apply.py"), ...(dedup ? ["--dedup"] : [])];
    process.exitCode = (await run(py.file, applyArgs, "feed", env, `${out}\n`)).status;
  };

  try {
    await main();
  } catch (e) {
    fail(1, `Error: ${e instanceof Error ? e.message : String(e)}`);
  }
})();
