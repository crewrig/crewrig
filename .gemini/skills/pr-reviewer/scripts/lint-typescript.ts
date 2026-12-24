// lint-typescript.ts — TypeScript linter for PR review (spec 0238 R14).
//
// Runs the same Oxlint type-aware pass (R6, R7) and Oxfmt check-mode pass
// (R8) that CI runs, on the *.ts files it is given — CI itself delegates its
// lint and format steps to this script, so both always render the same
// verdict.
//
// Usage: node lint-typescript.ts [--json] [--mode lint|format|both] [--require-tools] <file.ts>...
//   Run it from the repository root (Node >= 24; it runs from its .ts source
//   through Node's built-in type stripping). Non-.ts arguments and files under
//   the built-copy trees are ignored.
//
// Tools resolve from the repository's own node_modules (the working directory, then each parent up to
// the git toplevel), then PATH. The repository's copy is run as the JavaScript entry its package names
// in `bin`, with process.execPath (never a `.cmd`, never a shell). A copy under a node_modules
// directory of the repository is refused, on PATH or not, with the reason, when git tracks anything
// under a node_modules directory or git cannot list its files. A `.cmd` or `.bat` shim on PATH is not
// run either. A missing tool degrades gracefully (exit 0 plus a one-line note that names the reason), like the
// sibling lint-*.sh scripts; with --require-tools a missing tool is a precondition failure (exit 3).
// Exit: 0 clean (max-lines warnings never fail), 1 findings, 2 usage error (unknown option or
// --mode value), 3 an input is not a readable regular file, a tool is missing under
// --require-tools, or oxlint/oxfmt failed to run. With --json it prints one
// {ok, data, findings} object on stdout and the human text on stderr.
//
// Self-contained on purpose: build-components.ts copies it verbatim into the
// four built trees, so it must not import anything from scripts/.

// The body runs inside a function so that these top-level names stay local to the file.
void (() => {
  const cp = process.getBuiltinModule("node:child_process");
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");

  const NAME = "lint-typescript";
  const BUILT_TREES = [".claude/", ".gemini/", ".github/", ".agents/"];

  interface Oxdiag {
    message: string;
    code: string;
    severity: string;
    filename: string;
    line: number | null;
  }

  /** The git binary on PATH, by absolute path: libuv searches the working directory first on Windows. */
  function gitBinary(): string | undefined {
    const win = process.platform === "win32";
    for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
      if (dir === "") continue;
      const full = path.join(dir, win ? "git.exe" : "git");
      try {
        if (!fs.statSync(full).isFile()) continue;
        if (!win) fs.accessSync(full, fs.constants.X_OK);
        return full;
      } catch {
        // try the next directory
      }
    }
    return undefined;
  }

  /** The stdout of `git <args>` in `cwd`; `undefined` when git cannot run or exits non-zero. */
  function git(cwd: string, args: string[]): string | undefined {
    const bin = gitBinary();
    if (bin === undefined) return undefined;
    const res = cp.spawnSync(bin, args, {
      cwd,
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    });
    return res.error === undefined && res.status === 0 ? res.stdout.toString("utf8") : undefined;
  }

  /** Every path git tracks under a node_modules directory in any letter case, and a node_modules entry itself. */
  const TRACKED_NODE_MODULES = [
    ":(icase)node_modules",
    ":(icase,glob)**/node_modules",
    ":(icase,glob)**/node_modules/**",
  ];

  /** A tool to run: `file` with `lead` before the arguments (process.execPath and a JavaScript entry, or a PATH name). */
  type Runnable = { file: string; lead: string[] };
  /** How a tool was located: runnable, or `skip` with the reason it is not run, or `undefined` when absent. */
  type Resolved = Runnable | { skip: string } | undefined;

  /** The real path of `p`, or `p` itself when it cannot be resolved. */
  function realOrSelf(p: string): string {
    try {
      return fs.realpathSync(p);
    } catch {
      return p;
    }
  }

  /** Whether `p` lies under `root` with a node_modules directory between them, in any letter case. */
  function underNodeModules(root: string, p: string): boolean {
    const rel = path.relative(root, p);
    if (rel === "" || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel))
      return false;
    return rel.split(path.sep).some((seg) => seg.toLowerCase() === "node_modules");
  }

  /** Whether the tool at `tool` lies in a node_modules directory of the repository at `root`, by its own path or its real path. */
  function inRepoNodeModules(root: string, tool: string): boolean {
    const roots = [path.resolve(root), realOrSelf(path.resolve(root))];
    const paths = [path.resolve(tool), realOrSelf(path.resolve(tool))];
    return roots.some((r) => paths.some((p) => underNodeModules(r, p)));
  }

  /** Why the repository at `base` may not run a copy from its node_modules: git tracks one, or git cannot list its files. */
  function trackedRefusal(base: string): string | undefined {
    const tracked = git(base, ["ls-files", "-z", "--", ...TRACKED_NODE_MODULES]);
    if (tracked === undefined) return "because git could not list the tracked files";
    const first = tracked.split("\0").find((p) => p !== "");
    return first === undefined
      ? undefined
      : `because node_modules is tracked by git (first: ${first})`;
  }

  /**
   * Why a tool found on PATH may not run: it lies in a node_modules directory of the repository the
   * working directory is in, and that repository's git refuses it. `undefined` when it may run.
   */
  function pathRefusal(tool: string): string | undefined {
    const cwd = process.cwd();
    const top = git(cwd, ["rev-parse", "--show-toplevel"]);
    const root = top === undefined ? cwd : top.trim();
    if (!inRepoNodeModules(root, tool)) return undefined;
    return top === undefined
      ? "because git could not list the tracked files"
      : trackedRefusal(root);
  }

  /**
   * The directories whose node_modules may hold a copy: the working directory, then each parent up to
   * the git toplevel, nearest first. Never above the toplevel; without a toplevel, the working directory.
   */
  function searchDirs(cwd: string, top: string | undefined): string[] {
    const start = realOrSelf(cwd);
    if (top === undefined) return [start];
    const stop = realOrSelf(path.resolve(top.trim()));
    const dirs: string[] = [];
    let d = start;
    for (;;) {
      dirs.push(d);
      if (d === stop) return dirs;
      const up = path.dirname(d);
      if (up === d) return [start];
      d = up;
    }
  }

  /** The copy of `pkg` in `dir`, run as the JavaScript entry its `bin` names `pkg`; a `why` when it may not run. */
  function packageTool(dir: string, pkg: string): Runnable | { why: string } | undefined {
    const pkgDir = path.join(dir, "node_modules", pkg);
    let spec: unknown;
    try {
      spec = (
        JSON.parse(fs.readFileSync(path.join(pkgDir, "package.json"), "utf8")) as { bin?: unknown }
      ).bin;
    } catch {
      return undefined;
    }
    const rel =
      typeof spec === "string"
        ? spec
        : typeof spec === "object" && spec !== null
          ? (spec as Record<string, unknown>)[pkg]
          : undefined;
    if (typeof rel !== "string") return undefined;
    let realPkg: string;
    let entry: string;
    try {
      realPkg = fs.realpathSync(pkgDir);
      entry = fs.realpathSync(path.resolve(pkgDir, rel));
    } catch {
      return undefined;
    }
    if (!entry.startsWith(`${realPkg}${path.sep}`))
      return { why: "because its bin entry lies outside its package" };
    if (!fs.statSync(entry).isFile()) return undefined;
    return { file: process.execPath, lead: [entry] };
  }

  /**
   * The repository's own copy of the package `pkg`, searched from the working directory up to the git
   * toplevel, run as the JavaScript entry its `bin` names. The git checks come first: a copy the pull
   * request could have supplied is never run.
   */
  function localTool(pkg: string): Resolved {
    const cwd = process.cwd();
    const top = git(cwd, ["rev-parse", "--show-toplevel"]);
    const refuse = (why: string): Resolved => ({
      skip: `${pkg} not found on PATH; the repository-local copy was refused ${why}`,
    });
    if (top === undefined) {
      if (!fs.existsSync(path.join(cwd, "node_modules", pkg))) return undefined;
      return refuse("because git could not list the tracked files");
    }
    const refusal = trackedRefusal(top.trim());
    if (refusal !== undefined) return refuse(refusal);
    for (const dir of searchDirs(cwd, top)) {
      const found = packageTool(dir, pkg);
      if (found !== undefined) return "why" in found ? refuse(found.why) : found;
    }
    return undefined;
  }

  /** Every `name<ext>` file on PATH, one per PATH directory in PATH order, as absolute paths. */
  function onPathAll(name: string, ext: string): string[] {
    const found: string[] = [];
    for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
      if (dir === "") continue;
      const full = path.resolve(path.join(dir, `${name}${ext}`));
      try {
        if (fs.statSync(full).isFile()) found.push(full);
      } catch {
        // try the next directory
      }
    }
    return found;
  }

  /**
   * A tool on PATH: the first candidate that may run (POSIX: it answers `--version`; Windows: an
   * absolute `.exe`). A candidate inside a repository's node_modules obeys the guard; a shim is not run.
   */
  function pathTool(name: string): Resolved {
    const win = process.platform === "win32";
    let refusal: string | undefined;
    for (const file of onPathAll(name, win ? ".exe" : "")) {
      const why = pathRefusal(file);
      if (why !== undefined) {
        refusal ??= why;
        continue;
      }
      if (win) return { file, lead: [] };
      const probe = cp.spawnSync(file, ["--version"], { encoding: "utf8" });
      if (probe.error === undefined && probe.status === 0) return { file, lead: [] };
    }
    if (refusal !== undefined) return { skip: `${name} on PATH was refused ${refusal}` };
    if (win && (onPathAll(name, ".cmd").length > 0 || onPathAll(name, ".bat").length > 0))
      return {
        skip: `${name} is on PATH only as a .cmd or .bat shim, which is not run without a shell`,
      };
    return undefined;
  }

  /** The tool to run: the repository's copy first, then PATH; `skip` (with its reason) when neither runs. */
  function resolveTool(name: string): Resolved {
    const local = localTool(name);
    if (local !== undefined && "file" in local) return local;
    const fromPath = pathTool(name);
    if (fromPath !== undefined && "file" in fromPath) return fromPath;
    // a refused PATH copy is named first: the repository's refusal would say the tool is not on PATH
    return fromPath ?? local;
  }

  function field(obj: object, key: string): unknown {
    return (obj as Record<string, unknown>)[key];
  }

  /** Parse Oxlint's JSON report; `null` when the output is not a report. */
  function parseReport(stdout: string): Oxdiag[] | null {
    const start = stdout.indexOf("{");
    if (start === -1) return null;
    let report: unknown;
    try {
      report = JSON.parse(stdout.slice(start));
    } catch {
      return null;
    }
    if (typeof report !== "object" || report === null) return null;
    const diags = field(report, "diagnostics");
    if (!Array.isArray(diags)) return null;
    return diags.flatMap((d: unknown): Oxdiag[] => {
      if (typeof d !== "object" || d === null) return [];
      const labels = field(d, "labels");
      const first: unknown = Array.isArray(labels) ? labels[0] : undefined;
      const span = typeof first === "object" && first !== null ? field(first, "span") : undefined;
      const line = typeof span === "object" && span !== null ? field(span, "line") : undefined;
      return [
        {
          message: String(field(d, "message") ?? ""),
          code: String(field(d, "code") ?? "oxlint"),
          severity: String(field(d, "severity") ?? "error"),
          filename: String(field(d, "filename") ?? ""),
          line: typeof line === "number" ? line : null,
        },
      ];
    });
  }

  interface Finding {
    rule: string;
    message: string;
    severity?: "warning";
  }

  const USAGE =
    "Usage: node lint-typescript.ts [--json] [--mode lint|format|both] [--require-tools] <file.ts>...\n" +
    "  Oxlint type-aware pass and Oxfmt check. Non-.ts arguments are ignored. Exit 0 clean,\n" +
    "  1 findings, 2 usage error, 3 unreadable input, missing tool under --require-tools or a tool failure.\n";

  let jsonMode = false;
  const found: Finding[] = [];
  /** One human line: standard output, or standard error under --json. */
  function say(line: string): void {
    (jsonMode ? process.stderr : process.stdout).write(`${line}\n`);
  }
  function report(rule: string, message: string, line: string, severity?: "warning"): void {
    say(line);
    found.push(severity === undefined ? { rule, message } : { rule, message, severity });
  }

  function lint(tool: Runnable, files: string[]): number {
    const res = cp.spawnSync(tool.file, [...tool.lead, "--type-aware", "--format=json", ...files], {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
    const diags = parseReport(res.stdout ?? "");
    if (diags === null) {
      const message = `oxlint produced no report: ${(res.stderr ?? "").trim() || (res.stdout ?? "").trim()}`;
      report("precondition", message, `${NAME}: ${message}`);
      return 3;
    }
    let status = 0;
    for (const d of diags) {
      const where = d.line === null ? d.filename : `${d.filename}:${d.line}`;
      const message = `${where}: ${d.message}`;
      if (d.severity === "error") {
        report(d.code, message, `${NAME}: ${d.code}: ${message}`);
        status = 1;
      } else {
        report(
          d.code,
          message,
          `warning (non-blocking): ${NAME}: ${d.code}: ${message}`,
          "warning",
        );
      }
    }
    return status;
  }

  function format(tool: Runnable, files: string[]): number {
    const res = cp.spawnSync(
      tool.file,
      [...tool.lead, "--list-different", "--no-error-on-unmatched-pattern", ...files],
      {
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (res.status !== 0 && res.status !== 1) {
      const message = `oxfmt failed: ${(res.stderr ?? "").trim()}`;
      report("precondition", message, `${NAME}: ${message}`);
      return 3;
    }
    const listed = new Set(files);
    const unformatted = (res.stdout ?? "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => listed.has(l));
    for (const file of unformatted) {
      const message = `${file}: not formatted as oxfmt formats it; run \`npx --no-install oxfmt --write ${file}\``;
      report("format", message, `${NAME}: format: ${message}`);
    }
    if (res.status === 1 && unformatted.length === 0) {
      const message = `oxfmt reported unformatted files it did not name: ${(res.stdout ?? "").trim()}`;
      report("format", message, `${NAME}: ${message}`);
    }
    return res.status === 1 ? 1 : 0;
  }

  function finish(code: number, files: string[]): number {
    if (jsonMode) {
      const errors = found.filter((f) => f.severity !== "warning");
      const ok = code === 0;
      const data = code === 2 || code === 3 ? null : { files };
      process.stdout.write(
        `${JSON.stringify({ ok, data, findings: code === 2 || code === 3 ? errors : found })}\n`,
      );
    }
    return code;
  }

  function main(argv: string[]): number {
    let mode = "both";
    let requireTools = false;
    let help = false;
    let usageError: string | undefined;
    const files: string[] = [];
    for (let i = 0; i < argv.length; i += 1) {
      const arg = argv[i] ?? "";
      if (arg === "--json") jsonMode = true;
      else if (arg === "--help" || arg === "-h") help = true;
      else if (arg === "--require-tools") requireTools = true;
      else if (arg === "--mode") mode = argv[++i] ?? "";
      else if (arg.startsWith("--mode=")) mode = arg.slice("--mode=".length);
      else if (arg.startsWith("--")) usageError ??= `unknown option ${arg}`;
      else if (arg.endsWith(".ts") && !BUILT_TREES.some((t) => arg.startsWith(t))) files.push(arg);
    }
    if (help) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (usageError === undefined && !["lint", "format", "both"].includes(mode))
      usageError = `unknown --mode '${mode}' (expected lint, format or both)`;
    if (usageError !== undefined) {
      report("usage", usageError, `${NAME}: ${usageError}`);
      return finish(2, files);
    }
    if (files.length === 0) {
      say(`${NAME}: no *.ts files supplied — nothing to check.`);
      return finish(0, files);
    }
    // every input is checked before anything is linted: an unreadable one wins over a finding
    const unreadable = files.filter((f) => {
      try {
        return !fs.statSync(f).isFile();
      } catch {
        return true;
      }
    });
    if (unreadable.length > 0) {
      for (const f of unreadable)
        report(
          "precondition",
          `${f}: not a readable regular file`,
          `${f}: not a readable regular file`,
        );
      return finish(3, files);
    }
    let status = 0;
    const steps: Array<[string, (tool: Runnable, f: string[]) => number]> = [];
    if (mode !== "format") steps.push(["oxlint", lint]);
    if (mode !== "lint") steps.push(["oxfmt", format]);
    for (const [name, run] of steps) {
      const tool = resolveTool(name);
      if (tool === undefined || "skip" in tool) {
        // every skip names its reason: not installed, or the repository's copy refused (and why)
        const head = tool === undefined ? `${name} not found` : tool.skip;
        const kind = name === "oxlint" ? "lint" : "format";
        if (requireTools) {
          const message =
            tool === undefined
              ? `${head} (run \`task lint-bootstrap\` or \`npm ci\`)`
              : `${head}; run \`task lint-bootstrap\` or \`npm ci\`, or drop --require-tools`;
          report("precondition", message, `${NAME}: ${message}`);
          status = Math.max(status, 3);
        } else {
          const message = `${head} — skipping ${kind} check.`;
          report(
            tool === undefined ? "tool-unavailable" : "tool-refused",
            message,
            `${NAME}: ${message}`,
            "warning",
          );
        }
        continue;
      }
      const code = run(tool, files);
      status = status === 3 || code === 3 ? 3 : Math.max(status, code);
    }
    return finish(status, files);
  }

  process.exitCode = main(process.argv.slice(2));
})();
