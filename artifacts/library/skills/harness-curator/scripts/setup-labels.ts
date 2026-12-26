// setup-labels.ts — Bootstrap the labels used by the Harness Curator on GitHub (gh) or on GitLab (glab)
// (spec 0258 R14; spec 0323 R10).
//
// Run `node setup-labels.ts --help` for the usage. Self-contained on purpose:
// the component build copies this file byte for byte into built trees and user
// directories, so it imports no file and loads built-ins with
// process.getBuiltinModule (it must run under any package "type").

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const cp = process.getBuiltinModule("node:child_process");
  const isWin = process.platform === "win32";
  const out = (m: string) => process.stdout.write(`${m}\n`);
  const err = (m: string) => process.stderr.write(`${m}\n`);

  // Usage: the usage header, `# ` prefixes included.
  const USAGE = [
    "# setup-labels.ts — Bootstrap the labels used by the Harness Curator.",
    "#",
    "# `gh issue create --label <name>` fails if the label does not exist on",
    "# the target repo, so every fork that may receive curator output must",
    "# pre-create the 9 labels listed below before the first `--apply` run.",
    "# On a GitLab project the same 9 labels are created through `glab`.",
    "# This script is the one-shot, idempotent bootstrap maintainers run once",
    "# per target repo (or any time the label vocabulary changes — re-runs",
    "# are safe, see `gh label create --force` semantics).",
    "#",
    "# Usage:",
    "#   node scripts/setup-labels.ts [--repo <owner/repo|https://<host>/<owner>/<repo>>] [--dry-run]",
    "#",
    "# Options:",
    "#   --repo <owner/repo>  Target repo on GitHub. Omit to let `gh` resolve from the",
    "#                        current working directory's git remote.",
    "#   --repo https://<host>/<owner>/<repo>",
    "#                        Target project on GitLab, through `glab`: gitlab.com, a host",
    "#                        named gitlab.*, or a host listed in CREWRIG_GITLAB_HOSTS. A",
    "#                        project in a subgroup takes a deeper path, with no empty segment",
    "#                        and no `-`; a path of fewer than two segments is refused.",
    "#   --dry-run            Print the plan (one line per label) without",
    "#                        contacting the forge. Exit 0 unless the args are",
    "#                        malformed.",
    "#",
    "# Exit codes:",
    "#   0   All 9 labels created or updated successfully (or dry-run plan",
    "#       printed).",
    "#   1   Usage error, or the CLI of the target (gh or glab) is not in PATH.",
    "#   2   One or more label calls failed. Every label is attempted before",
    "#       exit — partial failure does not short-circuit.",
    "#",
    "# Idempotence: `gh label create --force` creates the label if absent,",
    "# otherwise updates its color and description in place. On GitLab the",
    "# label is updated, or created when the update fails. Re-running the",
    "# script after a label vocabulary change is the supported upgrade path.",
    "",
  ];
  const usage = () => err(USAGE.join("\n"));

  // Source of truth for the 9 labels the Curator emits: name, colour (6 hex, no #), description.
  const LABELS: [string, string, string][] = [
    ["harness-feedback", "FBCA04", "Auto-curated friction report"],
    ["room:tool", "0E8A16", "Friction category: tool"],
    ["room:prompt", "0E8A16", "Friction category: prompt"],
    ["room:format", "0E8A16", "Friction category: format"],
    ["room:behavior", "0E8A16", "Friction category: behavior"],
    ["room:process", "0E8A16", "Friction category: process"],
    ["severity:low", "C2E0C6", "Friction severity: low"],
    ["severity:med", "FBCA04", "Friction severity: med"],
    ["severity:high", "D93F0B", "Friction severity: high"],
  ];

  /** First executable named `name` on PATH (PATHEXT on Windows); never spawns a lookup tool. */
  const which = (name: string): string | undefined => {
    const lower = name.toLowerCase();
    const pathext = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
    const hasExt = pathext.some((e) => lower.endsWith(e.toLowerCase()));
    const exts = isWin ? (hasExt ? ["", ...pathext] : pathext) : [""];
    const dirs = (process.env.PATH ?? "")
      .split(path.delimiter)
      .map((d) => d.replace(/^"|"$/g, "") || ".");
    for (const d of dirs) {
      for (const e of exts) {
        const f = path.join(d, name + e);
        try {
          if (!fs.statSync(f).isFile()) continue;
          if (!isWin) fs.accessSync(f, fs.constants.X_OK);
          return f;
        } catch {
          // not here
        }
      }
    }
    return undefined;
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

  // GitLab hosts (spec 0323 R3): gitlab.com, a host named gitlab.*, CREWRIG_GITLAB_HOSTS; never github.com or
  // www.github.com, even when listed (spec 0314 R21).
  const gitlabHosts = (process.env.CREWRIG_GITLAB_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h !== "");
  const isGitlab = (host: string) =>
    !["github.com", "www.github.com"].includes(host) &&
    (host === "gitlab.com" || host.startsWith("gitlab.") || gitlabHosts.includes(host));

  type Route =
    | { forge: "github" }
    | { forge: "gitlab"; host: string; project: string }
    | { forge: "invalid"; port: string };

  /**
   * The route of a `--repo` value. An https URL on a GitLab host is GitLab, once one trailing `/` and one `.git`
   * are dropped, when its path has two or more segments, none empty and none `-` (a project in a subgroup has the
   * deeper path), and no port (glab takes the bare host; an explicit :443 is the default port and normalises to
   * none). The project is the whole path, joined with `/`, and is encoded as one name in the API call; any other
   * value keeps gh. `port` is the port named, or "".
   */
  const routeOf = (value: string): Route => {
    if (!/^https:\/\//i.test(value)) return { forge: "github" };
    let url: URL;
    try {
      url = new URL(value.replace(/\/$/, "").replace(/\.git$/, ""));
    } catch {
      return { forge: "github" };
    }
    const host = url.hostname.toLowerCase();
    if (!isGitlab(host)) return { forge: "github" };
    const segments = url.pathname.split("/").slice(1);
    const plain =
      segments.length >= 2 &&
      segments.every((segment) => segment !== "" && segment !== "-") &&
      url.port === "" &&
      url.username === "" &&
      url.password === "" &&
      url.search === "" &&
      url.hash === "";
    return plain
      ? { forge: "gitlab", host, project: segments.join("/") }
      : { forge: "invalid", port: url.port };
  };

  const argv = process.argv.slice(2);
  let repo = "";
  let dryRun = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--repo") {
      const v = argv[i + 1];
      if (v === undefined) {
        err("ERROR: --repo requires a value");
        usage();
        process.exitCode = 1;
        return;
      }
      repo = v;
      i++;
    } else if (a === "--dry-run") {
      dryRun = true;
    } else if (a === "-h" || a === "--help") {
      process.stdout.write(`${USAGE.join("\n")}\n`);
      return;
    } else {
      err(`ERROR: unknown argument: ${a}`);
      usage();
      process.exitCode = 1;
      return;
    }
  }

  // A deeper GitLab path is refused before any forge is contacted, dry run included.
  const route: Route = repo === "" ? { forge: "github" } : routeOf(repo);
  if (route.forge === "invalid") {
    const named =
      route.port === "" ? "" : `: port ${route.port} is named, and glab takes the bare host`;
    err(
      `ERROR: a GitLab --repo must be https://<host>/<owner>/<repo>, or the deeper path of a subgroup project, with no empty segment and no - segment, and without a port, credentials, query or fragment${named}`,
    );
    usage();
    process.exitCode = 1;
    return;
  }

  if (dryRun) {
    for (const [name, color, desc] of LABELS)
      out(`would create: ${name} (color=${color}, description=${desc})`);
    return;
  }

  const cli = route.forge === "gitlab" ? "glab" : "gh";
  const bin = which(cli);
  if (bin === undefined) {
    err(`ERROR: ${cli} CLI is required but not found in PATH`);
    process.exitCode = 1;
    return;
  }

  /** One forge call through the launch helper: true when it exits 0; a refused or failed launch is false. */
  const attempt = (file: string, args: string[]): boolean => {
    try {
      const l = launch(file, args);
      return (
        cp.spawnSync(l.file, l.args, { stdio: "ignore", windowsVerbatimArguments: l.verbatim })
          .status === 0
      );
    } catch {
      return false;
    }
  };
  const ghLabel = (name: string, color: string, desc: string): boolean =>
    attempt(bin, [
      "label",
      "create",
      name,
      "--color",
      color,
      "--description",
      desc,
      "--force",
      ...(repo === "" ? [] : ["--repo", repo]),
    ]);
  // Update the label (PUT) by its name; create it (POST) when the update fails. The label fails only when both do.
  const glabLabel = (
    host: string,
    project: string,
    name: string,
    color: string,
    desc: string,
  ): boolean => {
    const api = ["api", "--hostname", host];
    const labels = `projects/${encodeURIComponent(project)}/labels`;
    const hex = `color=#${color}`;
    const text = `description=${desc}`;
    return (
      attempt(bin, [
        ...api,
        "--method",
        "PUT",
        `${labels}/${encodeURIComponent(name)}`,
        "--raw-field",
        hex,
        "--raw-field",
        text,
      ]) ||
      attempt(bin, [
        ...api,
        "--method",
        "POST",
        labels,
        "--raw-field",
        `name=${name}`,
        "--raw-field",
        hex,
        "--raw-field",
        text,
      ])
    );
  };

  // Every label is attempted before a non-zero exit.
  const failures: string[] = [];
  for (const [name, color, desc] of LABELS) {
    const ok =
      route.forge === "gitlab"
        ? glabLabel(route.host, route.project, name, color, desc)
        : ghLabel(name, color, desc);
    if (ok) out(`ok: ${name}`);
    else {
      err(`FAIL: ${name}`);
      failures.push(name);
    }
  }
  if (failures.length > 0) {
    err("");
    err(`ERROR: ${failures.length} label(s) failed: ${failures.join(" ")}`);
    err(`Re-run after resolving (check ${cli} auth status and repo permissions).`);
    process.exitCode = 2;
    return;
  }
  out("");
  out(`OK: all ${LABELS.length} labels bootstrapped${repo === "" ? "" : ` on ${repo}`}.`);
})();
