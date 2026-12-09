// iter-label.ts — finds the `iter:<N>` label of a pull request, adding `iter:1` when none exists.
//
// Usage: node iter-label.ts <pr> [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]
//          [--labels-file <file>] [--dry-run] [--json]
//
// The forge, host and repository resolve as in ci-preflight.ts (spec 0317 R1 to R4, R23); a GitHub
// Enterprise host needs --forge github. Finding identifiers are minted from the iteration ordinal
// this label carries, so the label must exist before the first identifier is written. With one
// `iter:<N>` label the script returns that N and changes nothing; with several it returns the highest
// N and warns; with none it adds `iter:1` through the forge's own label write: `gh pr edit
// --add-label` on GitHub, a merge request update on GitLab, and on Gitea the repository label
// (created first when absent, since Gitea refuses an unknown name) attached to the pull request.
// `data` is {iter, applied}. When the label cannot be added the script exits 3 with `data` null:
// state the failure in the verdict and mint no identifier under an assumed number.
// --labels-file reads the labels from a JSON array of names (or of {name}); with an `iter:<N>` in it
// the script makes no call and resolves no forge. With --labels-file, --dry-run spawns no forge CLI:
// it reads the git remote to resolve the host, exits 2 when R4 or R23 cannot resolve it, and prints
// the command; a tea login it cannot look up is printed as `--login <resolved at run time>`. Without
// --labels-file the labels are read from the forge first, as on a live run.
//
// Exit: 0 an ordinal is known, 2 usage error or an unresolvable forge or host, 3 the forge CLI is
// missing, its answer is unusable or the label cannot be added. With --json it prints one
// {ok, data, findings} object on stdout and the human text on stderr.
// Self-contained on purpose: no import, built-ins through process.getBuiltinModule.

// The body runs inside a function so that these top-level names stay local to the file.
void (() => {
  const fs = process.getBuiltinModule("node:fs");
  const cp = process.getBuiltinModule("node:child_process");

  // BEGIN forge-resolution block (spec 0317 R15): keep byte-identical in ci-preflight.ts, iter-label.ts and post-verdict.ts.
  type Forge = "github" | "gitlab" | "gitea";
  // The forge a run acts on: its host (R23), its repository path ("" when none), the pull request
  // number, the --repo value gh receives (undefined: gh's own default repository) and the tea remote
  // whose URL names the host (undefined: tea needs a login for the host).
  interface Target {
    forge: Forge;
    host: string;
    path: string;
    number: string;
    fromUrl: boolean;
    ghRepo: string | undefined;
    teaRemote: string | undefined;
  }
  interface Result {
    status: number;
    stdout: string;
    stderr: string;
  }
  // A refusal to go on: exit `code` (2 usage, 3 precondition) with one finding of `rule`.
  class Refusal extends Error {
    code: 2 | 3;
    rule: string;
    constructor(code: 2 | 3, rule: string, message: string) {
      super(message);
      this.code = code;
      this.rule = rule;
    }
  }
  const REPO_PATTERN = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[\w.-]+(?:\/[\w.-]+)+$/;
  const SHAPES =
    "GitHub /<owner>/<repo>/pull/<n>, GitLab /<group>[/<subgroup>...]/<project>/-/merge_requests/<n>, Gitea /<owner>/<repo>/pulls/<n>";
  const GITHUB_PR = /^\/([\w.-]+\/[\w.-]+)\/pull\/([1-9][0-9]*)$/;
  const GITLAB_MR = /^\/(.+)\/-\/merge_requests\/([1-9][0-9]*)$/;
  const GITEA_PR = /^\/([\w.-]+\/[\w.-]+)\/pulls\/([1-9][0-9]*)$/;

  // The forge of a host: the mapping of scripts/lib/forge-detect.ts (spec 0317 R3).
  function forgeOfHost(host: string): Forge {
    const h = host.toLowerCase();
    if (h === "github.com") return "github";
    if (h === "gitlab.com" || h.startsWith("gitlab.")) return "gitlab";
    const allow = (process.env["CREWRIG_GITLAB_HOSTS"] ?? "")
      .split(",")
      .map((x) => x.trim().toLowerCase())
      .filter((x) => x !== "");
    return allow.includes(h) ? "gitlab" : "gitea";
  }

  // The host and repository path of a git remote URL: https, ssh or scp-like.
  function parseRemote(url: string): { host: string; path: string } | undefined {
    const u = url.trim();
    const scheme = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(u);
    const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/)(.+)$/.exec(u);
    const m = scheme ?? scp;
    if (m?.[1] === undefined || m[2] === undefined) return undefined;
    const path = m[2].replace(/\/+$/, "").replace(/\.git$/, "");
    if (!/^[^/]+(\/[^/]+)+$/.test(path)) return undefined;
    return { host: m[1].toLowerCase(), path };
  }

  // The remotes of the checkout that parse, read with one git call; no git or no checkout is none.
  function remotes(): Map<string, { host: string; path: string }> {
    const out = new Map<string, { host: string; path: string }>();
    const res = cp.spawnSync("git", ["config", "--get-regexp", "^remote\\..+\\.url$"], {
      encoding: "utf8",
    });
    if (res.error !== undefined || res.status !== 0) return out;
    for (const line of (res.stdout ?? "").split("\n")) {
      const m = /^remote\.(.+)\.url (.*)$/.exec(line);
      if (m?.[1] === undefined || m[2] === undefined || out.has(m[1])) continue;
      const parsed = parseRemote(m[2]);
      if (parsed !== undefined) out.set(m[1], parsed);
    }
    return out;
  }

  // The forge, host, repository and number of a run (spec 0317 R1 to R4 and R23). Reads the git
  // remotes, never a forge CLI. A usage problem throws a Refusal with code 2.
  function resolve(o: {
    forge: string | undefined;
    repo: string | undefined;
    remote: string | undefined;
    pr: string;
  }): Target {
    if (
      o.forge !== undefined &&
      o.forge !== "github" &&
      o.forge !== "gitlab" &&
      o.forge !== "gitea"
    )
      throw new Refusal(2, "usage", "--forge must be github, gitlab or gitea");
    const flag = o.forge as Forge | undefined;
    const named = o.remote ?? "origin";
    const found = remotes();
    const resolving = found.get(named);
    let host: string | undefined;
    let forge: Forge;
    let number = o.pr;
    let urlPath: string | undefined;
    if (/^https?:\/\//.test(o.pr)) {
      let url: URL;
      try {
        url = new URL(o.pr);
      } catch {
        throw new Refusal(2, "usage", `${o.pr} is not a URL`);
      }
      host = url.hostname.toLowerCase();
      forge = flag ?? forgeOfHost(host);
      const shape = forge === "github" ? GITHUB_PR : forge === "gitlab" ? GITLAB_MR : GITEA_PR;
      const m = shape.exec(url.pathname);
      if (m?.[1] === undefined || m[2] === undefined)
        throw new Refusal(
          2,
          "usage",
          `${o.pr} is not a ${forge} pull request URL; accepted shapes: ${SHAPES}; a GitHub Enterprise host needs --forge github`,
        );
      urlPath = m[1];
      number = m[2];
    } else if (resolving !== undefined) {
      host = resolving.host;
      forge = flag ?? forgeOfHost(host);
    } else {
      forge = flag ?? "github";
      host = forge === "github" ? "github.com" : undefined;
    }
    if (host === undefined)
      throw new Refusal(
        2,
        "usage",
        `no host for the ${forge} forge: give a forge URL, or a checkout whose --remote (default origin) names one; --repo gives the path only`,
      );
    if (urlPath !== undefined && o.repo !== undefined && o.repo !== urlPath)
      throw new Refusal(2, "usage", `--repo ${o.repo} differs from the URL repository ${urlPath}`);
    const path = urlPath ?? o.repo ?? resolving?.path ?? "";
    if (forge !== "github") {
      if (path === "")
        throw new Refusal(
          2,
          "usage",
          `no repository path for the ${forge} forge: give --repo <path>, a forge URL, or a checkout whose remote names one`,
        );
      if (!REPO_PATTERN.test(path) || (forge === "gitea" && path.split("/").length !== 2))
        throw new Refusal(
          2,
          "usage",
          `${path} is not ${forge === "gitea" ? "owner/repo" : "a repository path"}`,
        );
      if (!/^[1-9][0-9]*$/.test(number))
        throw new Refusal(2, "usage", `${forge} needs a numeric number, got ${number}`);
    }
    const ghRepo =
      forge !== "github"
        ? undefined
        : urlPath !== undefined
          ? `${host}/${path}`
          : host === "github.com"
            ? o.repo
            : path === ""
              ? undefined
              : `${host}/${path}`;
    const teaRemote =
      forge !== "gitea"
        ? undefined
        : [named, ...found.keys()].find((n) => found.get(n)?.host === host);
    return {
      forge,
      host,
      path,
      number,
      fromUrl: urlPath !== undefined,
      ghRepo,
      teaRemote,
    };
  }

  // The tea login whose URL names the host, read once per run from `tea login list` (R23).
  let teaLogins: { name: string; host: string }[] | undefined;
  function teaLoginFor(host: string): string {
    if (teaLogins === undefined) {
      const res = spawnCli("tea", ["login", "list", "--output", "json"], process.env);
      if (res.status !== 0)
        throw new Refusal(
          3,
          "precondition",
          `tea login list failed (exit ${res.status}): ${res.stderr.trim().split("\n")[0] ?? ""}`,
        );
      let listed: unknown;
      try {
        listed = JSON.parse(res.stdout) as unknown;
      } catch {
        listed = [];
      }
      const field = (rec: Record<string, unknown>, key: string): unknown => {
        const k = Object.keys(rec).find((x) => x.toLowerCase() === key);
        return k === undefined ? undefined : rec[k];
      };
      teaLogins = (Array.isArray(listed) ? listed : []).flatMap((e) => {
        const rec = record(e);
        const name = field(rec, "name");
        const url = field(rec, "url");
        if (typeof name !== "string" || typeof url !== "string") return [];
        return [
          {
            name,
            host:
              url
                .replace(/^[a-z][a-z0-9+.-]*:\/\//i, "")
                .split(/[/:?#]/)[0]
                ?.toLowerCase() ?? "",
          },
        ];
      });
    }
    const login = teaLogins.find((l) => l.host === host);
    if (login === undefined)
      throw new Refusal(
        3,
        "precondition",
        `no tea login for host ${host}: add one with tea login add, or pass --forge github when the host is a GitHub Enterprise host`,
      );
    return login.name;
  }

  function spawnCli(bin: string, argv: readonly string[], env: NodeJS.ProcessEnv): Result {
    const res = cp.spawnSync(bin, [...argv], { encoding: "utf8", env });
    if (res.error !== undefined) return { status: 127, stdout: "", stderr: res.error.message };
    return { status: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
  }

  // The CLI, argv and environment of one call, bound to the target's host (R23). A tea call whose
  // host has no remote of the checkout takes the login that `login()` names.
  function invocation(
    t: Target,
    args: readonly string[],
    login: () => string,
  ): { bin: string; argv: string[]; env: NodeJS.ProcessEnv } {
    if (t.forge === "github") {
      const argv =
        args[0] === "api" && t.fromUrl
          ? ["api", "--hostname", t.host, ...args.slice(1)]
          : [...args];
      return {
        bin: "gh",
        argv,
        env: t.host === "github.com" ? process.env : { ...process.env, GH_HOST: t.host },
      };
    }
    if (t.forge === "gitlab")
      return { bin: "glab", argv: ["api", "--hostname", t.host, ...args], env: process.env };
    const binding = t.teaRemote === undefined ? ["--login", login()] : ["--remote", t.teaRemote];
    return { bin: "tea", argv: ["api", ...binding, ...args], env: process.env };
  }

  // One forge CLI call, raw. A tea call with no remote for the host looks its login up first.
  function forgeRun(t: Target, args: readonly string[]): Result {
    const inv = invocation(t, args, () => teaLoginFor(t.host));
    return spawnCli(inv.bin, inv.argv, inv.env);
  }

  // The command --dry-run prints: the argv forgeRun would run, a tea login left as a placeholder.
  function display(t: Target, args: readonly string[]): string {
    const inv = invocation(t, args, () => "<resolved at run time>");
    const prefix = t.forge === "github" && t.host !== "github.com" ? `GH_HOST=${t.host} ` : "";
    return `${prefix}${[inv.bin, ...inv.argv].join(" ")}`;
  }

  // The stdout of one forge call; a failed or missing CLI is a precondition refusal (exit 3).
  function call(t: Target, args: readonly string[]): string {
    const res = forgeRun(t, args);
    if (res.status !== 0) {
      const bin = t.forge === "github" ? "gh" : t.forge === "gitlab" ? "glab" : "tea";
      throw new Refusal(
        3,
        "precondition",
        `${bin} ${args.slice(0, 2).join(" ")} failed (exit ${res.status}): ${res.stderr.trim().split("\n")[0] ?? ""}`,
      );
    }
    return res.stdout;
  }

  // A forge answer read as JSON; an answer that is not JSON is a precondition refusal (exit 3).
  function parse(text: string, what: string): unknown {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Refusal(3, "precondition", `${what}: the answer is not JSON`);
    }
  }

  // The object at `v`, or an empty record when it is not an object.
  function record(v: unknown): Record<string, unknown> {
    return typeof v === "object" && v !== null && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  }

  // Every page of a GitLab or Gitea list, read until a page comes back empty (at most 200 pages).
  function pages(t: Target, endpoint: (page: number) => string): unknown[] {
    const out: unknown[] = [];
    for (let page = 1; page <= 200; page++) {
      const batch = parse(call(t, [endpoint(page)]), "list");
      if (!Array.isArray(batch))
        throw new Refusal(3, "precondition", "a list answer is not an array");
      if (batch.length === 0) return out;
      out.push(...(batch as unknown[]));
    }
    throw new Refusal(3, "precondition", "a list has more than 200 pages");
  }

  // The GitLab project of a target, its path percent-encoded as one segment.
  function gitlabProject(t: Target): string {
    return `projects/${encodeURIComponent(t.path)}`;
  }
  // END forge-resolution block (spec 0317 R15).

  interface Finding {
    rule: string;
    message: string;
    severity?: "warning";
  }

  const USAGE =
    "Usage: node iter-label.ts <pr> [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]\n" +
    "         [--labels-file <file>] [--dry-run] [--json]\n" +
    "  Returns the iter:<N> label of a pull request, adding iter:1 when none exists.\n" +
    "  Exit 0 ordinal known, 2 usage error or unresolvable forge or host, 3 forge CLI unusable or\n" +
    "  the label cannot be added. A GitHub Enterprise host needs --forge github.\n";

  function names(raw: unknown): string[] | undefined {
    const list = Array.isArray(raw) ? raw : (raw as { labels?: unknown } | null)?.labels;
    if (!Array.isArray(list)) return undefined;
    return list.map((l) =>
      typeof l === "string" ? l : String((l as { name?: unknown }).name ?? ""),
    );
  }

  function main(argv: string[]): number {
    let json = false;
    let help = false;
    let dryRun = false;
    let repo: string | undefined;
    let forge: string | undefined;
    let remote: string | undefined;
    let labelsFile: string | undefined;
    let error: string | undefined;
    const positional: string[] = [];
    for (let i = 0; i < argv.length; i++) {
      const raw = argv[i] as string;
      const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
      const name = eq === -1 ? raw : raw.slice(0, eq);
      const inline = eq === -1 ? undefined : raw.slice(eq + 1);
      const take = (): string | undefined => {
        if (inline !== undefined) return inline;
        i++;
        const v = argv[i];
        if (v === undefined) error ??= `${name} needs a value`;
        return v;
      };
      if (name === "--json") json = true;
      else if (name === "--help" || name === "-h") help = true;
      else if (name === "--dry-run") dryRun = true;
      else if (name === "--repo") repo = take();
      else if (name === "--forge") forge = take();
      else if (name === "--remote") remote = take();
      else if (name === "--labels-file") labelsFile = take();
      else if (raw.length > 1 && raw.startsWith("-")) error ??= `unknown option ${raw}`;
      else positional.push(raw);
    }
    const human = (s: string): void => {
      (json ? process.stderr : process.stdout).write(`${s}\n`);
    };
    const done = (code: number, data: object | null, findings: Finding[]): number => {
      if (json) process.stdout.write(`${JSON.stringify({ ok: code === 0, data, findings })}\n`);
      return code;
    };
    if (help) {
      process.stdout.write(USAGE);
      return 0;
    }
    if (error === undefined && labelsFile === undefined && positional.length !== 1)
      error = "exactly one pull request number is required";
    if (error === undefined && positional.length > 1)
      error = "at most one pull request number is accepted";
    if (error !== undefined) {
      process.stderr.write(`iter-label.ts: ${error}\n${USAGE}`);
      return done(2, null, [{ rule: "usage", message: error }]);
    }
    const pr = positional[0] ?? "";
    // Resolved only where a forge read or a planned write needs it (R23, laziness of step 4).
    let resolved: Target | undefined;
    const target = (): Target => (resolved ??= resolve({ forge, repo, remote, pr }));

    const act = (): number => {
      let labels: string[] | undefined;
      if (labelsFile !== undefined) {
        let raw: unknown;
        try {
          raw = JSON.parse(fs.readFileSync(labelsFile, "utf8")) as unknown;
        } catch (err) {
          throw new Refusal(
            3,
            "precondition",
            `${labelsFile}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        labels = names(raw);
        if (labels === undefined)
          throw new Refusal(3, "precondition", `${labelsFile}: not a JSON array of labels`);
      } else {
        const t = target();
        if (t.forge === "github") {
          const res = forgeRun(t, [
            "pr",
            "view",
            t.number,
            ...(t.ghRepo === undefined ? [] : ["--repo", t.ghRepo]),
            "--json",
            "labels",
          ]);
          if (res.status === 127)
            throw new Refusal(3, "precondition", `gh could not run: ${res.stderr}`);
          try {
            labels = names(JSON.parse(res.stdout) as unknown);
          } catch {
            labels = undefined;
          }
          if (labels === undefined)
            throw new Refusal(3, "precondition", `gh pr view failed: ${res.stderr.trim()}`);
        } else {
          const endpoint =
            t.forge === "gitlab"
              ? `${gitlabProject(t)}/merge_requests/${t.number}`
              : `repos/${t.path}/pulls/${t.number}`;
          labels = names(parse(call(t, [endpoint]), "labels"));
          if (labels === undefined)
            throw new Refusal(3, "precondition", `${endpoint}: the answer has no label list`);
        }
      }

      const found = labels
        .map((l) => /^iter:([0-9]+)$/.exec(l))
        .filter((m): m is RegExpExecArray => m !== null)
        .map((m) => Number(m[1]));
      if (found.length > 0) {
        const iter = Math.max(...found);
        const findings: Finding[] =
          found.length > 1
            ? [
                {
                  rule: "several-labels",
                  severity: "warning",
                  message: `${found.length} iter labels found; using the highest (iter:${iter})`,
                },
              ]
            : [];
        human(`iter-label: iter:${iter}`);
        for (const f of findings) human(`iter-label: ${f.message}`);
        return done(0, { iter, applied: false }, findings);
      }
      if (pr === "")
        throw new Refusal(2, "usage", "a pull request number is required to add the label");
      const t = target();
      const attach =
        t.forge === "github"
          ? [
              "pr",
              "edit",
              t.number,
              ...(t.ghRepo === undefined ? [] : ["--repo", t.ghRepo]),
              "--add-label",
              "iter:1",
            ]
          : t.forge === "gitlab"
            ? [
                `${gitlabProject(t)}/merge_requests/${t.number}`,
                "-X",
                "PUT",
                "-f",
                "add_labels=iter:1",
              ]
            : [
                "-X",
                "POST",
                `repos/${t.path}/issues/${t.number}/labels`,
                "-d",
                JSON.stringify({ labels: ["iter:1"] }),
              ];
      if (dryRun) {
        const command = display(t, attach);
        human(`iter-label: no iter label; would run: ${command}`);
        return done(0, { iter: 1, applied: false, dry_run: true, command }, []);
      }
      try {
        // Gitea refuses a label name it does not know, so the repository label is created first (R10).
        if (
          t.forge === "gitea" &&
          !(names(pages(t, (p) => `repos/${t.path}/labels?page=${p}&limit=50`)) ?? []).includes(
            "iter:1",
          )
        )
          call(t, [
            "-X",
            "POST",
            `repos/${t.path}/labels`,
            "-d",
            JSON.stringify({ name: "iter:1", color: "#ededed" }),
          ]);
        const res = forgeRun(t, attach);
        if (res.status !== 0)
          throw new Refusal(3, "precondition", res.stderr.trim() || `exit ${res.status}`);
      } catch (err) {
        if (!(err instanceof Refusal)) throw err;
        throw new Refusal(3, "precondition", `could not add iter:1: ${err.message}`);
      }
      human("iter-label: added iter:1");
      return done(0, { iter: 1, applied: true }, []);
    };

    try {
      return act();
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      human(`iter-label: ${err.message}`);
      return done(err.code, null, [{ rule: err.rule, message: err.message }]);
    }
  }

  process.exitCode = main(process.argv.slice(2));
})();
