// ci-preflight.ts — classifies the checks of a pull request before a review is written.
//
// Usage: node ci-preflight.ts <pr> [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]
//          [--seat-ticket <N>] [--required] [--wait <attempts>] [--interval <seconds>]
//          [--checks-file <file>] [--merge-state <state>] [--json]
//
// <pr> is a number or the URL of the pull request. The forge is --forge, else the host of the URL,
// else the host of the git remote --remote names (default origin), else GitHub. A GitHub Enterprise
// host is declared with --forge github: an unlisted host otherwise reads as Gitea. Each forge CLI
// (gh, glab, tea) is bound to the host, so a default login of the machine is never used.
// GitLab reads the head pipeline's jobs and bridges (a bridge takes its downstream pipeline's
// status); Gitea reads the latest commit status per context of the head commit.
//
// Each check is `pass`, `fail` (a cancelled check counts as failing) or `pending` (a skipped check
// counts as passing). `data` is {overall, checks: [{name, bucket}], verdict_ceiling}: `overall` is
// `fail` when any check fails, else `pending` when any is pending, else `pass`; `verdict_ceiling`
// is the strongest verdict the review may reach: REQUEST CHANGES (with a space, the spelling of the
// verdict heading) when failing, COMMENT when pending, APPROVE when passing.
// With --wait the query is repeated while the result is pending, at most <attempts> times,
// <interval> seconds apart (default 30); the result reported is always that of the last, direct
// query, never of a background signal. With --checks-file the checks come from a JSON array of
// {name, bucket[, link][, run]} (or the output of `gh pr checks --json name,bucket,link`) and no
// forge call is made unless --seat-ticket is given.
// --seat-ticket <N> (spec 0317 R16) reads the head branch, title and body first and passes when the
// branch carries N as a decimal token (a branch under spec/ does not count), or the title or body
// names #N or an issue URL ending /issues/N. Otherwise it exits 3 with the rule seat-mismatch and
// runs no check query.
// --required applies to GitHub only; elsewhere it is ignored and a warning finding says so.
//
// Ghost check (GitHub only for a live query; a --checks-file run decides from its file alone, on any
// remote, with no call): a check still `pending` although its workflow run is `completed/success`
// is a `ghost` (bucket `ghost`) and counts as resolved when the merge state of the pull request is
// `CLEAN`. It is reported on its own in `data.ghosts` (present only when there is one), never
// lumped with the pending checks. The run is read from the check's `run` field ("completed/success")
// or, for a gh query, from `gh run view <id>` with the id taken from the check's link; the merge
// state from `--merge-state` or `gh pr view --json mergeStateStatus`. Both are queried only when a
// check is pending. A pending check whose run is unknown, unfinished or unsuccessful stays pending.
//
// Exit: 0 every check passes, 1 a check fails or is pending (one finding per such check), 2 usage
// error or a forge or host that cannot be resolved, 3 the forge CLI is missing or its answer is not
// usable, no tea login matches the host, or the seat ticket does not match (seat-mismatch). With
// --json it prints one {ok, data, findings} object on stdout and the human text on stderr.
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
  interface Check {
    name: string;
    bucket: "pass" | "fail" | "pending" | "ghost";
    link?: string;
    run?: string;
  }

  const USAGE =
    "Usage: node ci-preflight.ts <pr> [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]\n" +
    "         [--seat-ticket <N>] [--required] [--wait <attempts>] [--interval <seconds>]\n" +
    "         [--checks-file <file>] [--merge-state <state>] [--json]\n" +
    "  Classifies the checks of a pull request. Exit 0 all pass, 1 a check fails or is pending,\n" +
    "  2 usage error or unresolvable forge or host, 3 forge CLI unusable or seat-mismatch.\n" +
    "  A GitHub Enterprise host needs --forge github.\n";

  const BUCKETS: Record<string, "pass" | "fail" | "pending"> = {
    pass: "pass",
    skipping: "pass",
    fail: "fail",
    cancel: "fail",
    pending: "pending",
  };

  function classify(raw: unknown): Check[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const out: Check[] = [];
    for (const item of raw) {
      if (typeof item !== "object" || item === null) return undefined;
      const rec = item as Record<string, unknown>;
      const bucket = BUCKETS[String(rec["bucket"] ?? "")] ?? "pending";
      const check: Check = { name: String(rec["name"] ?? ""), bucket };
      if (typeof rec["link"] === "string") check.link = rec["link"];
      if (typeof rec["run"] === "string") check.run = rec["run"];
      out.push(check);
    }
    return out;
  }

  // GitLab job and bridge statuses (spec 0317 R6): a failed one passes when it allows failure.
  function gitlabBucket(status: string, allowFailure: boolean): "pass" | "fail" | "pending" {
    if (status === "success" || status === "skipped" || status === "manual") return "pass";
    if (status === "failed") return allowFailure ? "pass" : "fail";
    if (status === "canceled") return "fail";
    return "pending";
  }

  // The checks of a GitLab merge request: its head pipeline's jobs, then its bridges (R6). A bridge
  // takes the status of its downstream pipeline, or its own status when it has none.
  function gitlabChecks(t: Target): Check[] {
    const mr = record(
      parse(call(t, [`${gitlabProject(t)}/merge_requests/${t.number}`]), "merge request"),
    );
    const head = record(mr["head_pipeline"] ?? mr["pipeline"]);
    if (head["id"] === undefined || head["id"] === null) return [];
    const pipeline = `${gitlabProject(t)}/pipelines/${String(head["id"])}`;
    const jobs = pages(t, (p) => `${pipeline}/jobs?per_page=100&page=${p}`).map((j) => {
      const r = record(j);
      return {
        name: String(r["name"] ?? ""),
        bucket: gitlabBucket(String(r["status"] ?? ""), r["allow_failure"] === true),
      };
    });
    const bridges = pages(t, (p) => `${pipeline}/bridges?per_page=100&page=${p}`).map((b) => {
      const r = record(b);
      const downstream = record(r["downstream_pipeline"])["status"];
      const status = typeof downstream === "string" ? downstream : String(r["status"] ?? "");
      return {
        name: String(r["name"] ?? ""),
        bucket: gitlabBucket(status, r["allow_failure"] === true),
      };
    });
    return [...jobs, ...bridges];
  }

  // Gitea commit statuses (spec 0317 R7): the latest per context, by highest id.
  function giteaBucket(status: string): "pass" | "fail" | "pending" {
    if (status === "success" || status === "warning") return "pass";
    if (status === "failure" || status === "error") return "fail";
    return "pending";
  }

  function giteaChecks(t: Target): Check[] {
    const pr = record(parse(call(t, [`repos/${t.path}/pulls/${t.number}`]), "pull request"));
    const sha = String(record(pr["head"])["sha"] ?? "");
    if (sha === "") throw new Refusal(3, "precondition", "the pull request names no head commit");
    const latest = new Map<string, { id: number; created: number; status: string }>();
    for (const item of pages(
      t,
      (p) => `repos/${t.path}/commits/${sha}/statuses?page=${p}&limit=50`,
    )) {
      const s = record(item);
      const context = String(s["context"] ?? "");
      const entry = {
        id: Number(s["id"] ?? 0),
        created: Date.parse(String(s["created_at"] ?? "")) || 0,
        status: String(s["status"] ?? ""),
      };
      const cur = latest.get(context);
      if (
        cur === undefined ||
        entry.id > cur.id ||
        (entry.id === cur.id && entry.created > cur.created)
      )
        latest.set(context, entry);
    }
    return [...latest].map(([name, e]) => ({ name, bucket: giteaBucket(e.status) }));
  }

  // The head branch, title and body of the pull request, from the resolved forge (R16).
  function readSeat(t: Target): { branch: string; title: string; body: string } {
    if (t.forge === "gitlab") {
      const r = record(
        parse(call(t, [`${gitlabProject(t)}/merge_requests/${t.number}`]), "merge request"),
      );
      return {
        branch: String(r["source_branch"] ?? ""),
        title: String(r["title"] ?? ""),
        body: String(r["description"] ?? ""),
      };
    }
    if (t.forge === "gitea") {
      const r = record(parse(call(t, [`repos/${t.path}/pulls/${t.number}`]), "pull request"));
      return {
        branch: String(record(r["head"])["ref"] ?? ""),
        title: String(r["title"] ?? ""),
        body: String(r["body"] ?? ""),
      };
    }
    const repo = t.ghRepo === undefined ? [] : ["--repo", t.ghRepo];
    const res = forgeRun(t, ["pr", "view", t.number, ...repo, "--json", "headRefName,title,body"]);
    if (res.status !== 0)
      throw new Refusal(3, "precondition", `gh pr view failed: ${res.stderr.trim()}`);
    const r = record(parse(res.stdout, "gh pr view"));
    return {
      branch: String(r["headRefName"] ?? ""),
      title: String(r["title"] ?? ""),
      body: String(r["body"] ?? ""),
    };
  }

  // The seat check (spec 0317 R16): the head branch carries the ticket as a decimal token (leading
  // zeros allowed, a spec/ branch excluded), or the title or body names #N or an issue URL /issues/N.
  function seatMatches(
    ticket: string,
    seat: { branch: string; title: string; body: string },
  ): boolean {
    const token = new RegExp(`(^|[^0-9])0*${ticket}(?![0-9])`);
    const named = new RegExp(`#${ticket}(?![0-9])`);
    const issue = new RegExp(`https?://\\S*/issues/${ticket}(?![0-9])`);
    const text = `${seat.title}\n${seat.body}`;
    return (
      (!seat.branch.startsWith("spec/") && token.test(seat.branch)) ||
      named.test(text) ||
      issue.test(text)
    );
  }

  function main(argv: string[]): number {
    let json = false;
    let help = false;
    let required = false;
    let repo: string | undefined;
    let forge: string | undefined;
    let remote: string | undefined;
    let seatTicket: string | undefined;
    let checksFile: string | undefined;
    let mergeState: string | undefined;
    let wait = 1;
    let interval = 30;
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
      else if (name === "--required") required = true;
      else if (name === "--repo") repo = take();
      else if (name === "--forge") forge = take();
      else if (name === "--remote") remote = take();
      else if (name === "--seat-ticket") {
        seatTicket = take();
        if (seatTicket !== undefined && !/^[1-9][0-9]*$/.test(seatTicket))
          error ??= "--seat-ticket needs a positive integer";
      } else if (name === "--checks-file") checksFile = take();
      else if (name === "--merge-state") mergeState = take();
      else if (name === "--wait" || name === "--interval") {
        const v = take();
        if (v !== undefined && /^[1-9][0-9]*$/.test(v)) {
          if (name === "--wait") wait = Number(v);
          else interval = Number(v);
        } else if (v !== undefined) error ??= `${name} needs a positive integer`;
      } else if (raw.length > 1 && raw.startsWith("-")) error ??= `unknown option ${raw}`;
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
    if (error === undefined && checksFile === undefined && positional.length !== 1)
      error = "exactly one pull request number is required";
    if (error === undefined && checksFile !== undefined && positional.length > 1)
      error = "at most one pull request number is accepted";
    if (error === undefined && seatTicket !== undefined && positional.length === 0)
      error = "--seat-ticket needs a pull request number";
    if (error !== undefined) {
      process.stderr.write(`ci-preflight.ts: ${error}\n${USAGE}`);
      return done(2, null, [{ rule: "usage", message: error }]);
    }
    const pr = positional[0] ?? "";
    // Resolved at the first forge call, or where a ghost check or --required needs the forge (R23).
    let resolved: Target | undefined;
    const target = (): Target => (resolved ??= resolve({ forge, repo, remote, pr }));

    const query = (): Check[] | string => {
      if (checksFile !== undefined) {
        try {
          const parsed = classify(JSON.parse(fs.readFileSync(checksFile, "utf8")));
          return parsed ?? `${checksFile}: not a JSON array of {name, bucket}`;
        } catch (err) {
          return `${checksFile}: ${err instanceof Error ? err.message : String(err)}`;
        }
      }
      const t = target();
      if (t.forge === "gitlab") return gitlabChecks(t);
      if (t.forge === "gitea") return giteaChecks(t);
      const repoArgs = t.ghRepo === undefined ? [] : ["--repo", t.ghRepo];
      const res = forgeRun(t, [
        "pr",
        "checks",
        t.number,
        ...repoArgs,
        ...(required ? ["--required"] : []),
        "--json",
        "name,bucket,link",
      ]);
      if (res.status === 127) return `gh could not run: ${res.stderr}`;
      if (/no checks reported/i.test(res.stderr)) return [];
      try {
        return classify(JSON.parse(res.stdout)) ?? "gh returned an unexpected answer";
      } catch {
        return `gh pr checks failed: ${res.stderr.trim() || res.stdout.trim()}`;
      }
    };

    const act = (): number => {
      if (seatTicket !== undefined) {
        const t = target();
        const seat = readSeat(t);
        if (!seatMatches(seatTicket, seat)) {
          const message = `pull request ${t.number} (head branch ${seat.branch}) does not reference seat ticket ${seatTicket}; post nothing and return the mismatch`;
          human(`ci-preflight: ${message}`);
          return done(3, { pr: t.number, head_branch: seat.branch, seat_ticket: seatTicket }, [
            { rule: "seat-mismatch", message },
          ]);
        }
      }
      const notes: Finding[] = [];
      // The forge of the warning below. A --checks-file run names no pull request, so only --forge and
      // the remote decide it (spec 0317 R1); the run makes no forge call either way (spec 0317 R8).
      const knownForge = (): Forge => {
        if (checksFile === undefined) return target().forge;
        if (forge === "github" || forge === "gitlab" || forge === "gitea") return forge;
        const found = remotes().get(remote ?? "origin");
        return found === undefined ? "github" : forgeOfHost(found.host);
      };
      if (required) {
        const at = knownForge();
        if (at !== "github")
          notes.push({
            rule: "required-ignored",
            severity: "warning",
            message: `--required applies to GitHub only; it is ignored on ${at}`,
          });
      }

      let checks: Check[] | string = query();
      for (
        let attempt = 1;
        attempt < wait && Array.isArray(checks) && checks.some((c) => c.bucket === "pending");
        attempt++
      ) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, interval * 1000);
        checks = query();
      }
      if (typeof checks === "string") {
        human(`ci-preflight: ${checks}`);
        return done(3, null, [{ rule: "precondition", message: checks }]);
      }
      // Ghost resolution: only when a check is pending, and only if the merge state is CLEAN. A live
      // query asks gh, so it is GitHub only (spec 0317 R8). A --checks-file run decides from the file
      // alone (its run field and --merge-state), with no call, so it resolves no forge on any remote.
      if (
        checks.some((c) => c.bucket === "pending") &&
        (checksFile !== undefined || target().forge === "github")
      ) {
        const ghcall = (args: string[]): string | undefined => {
          const t = target();
          const repoArgs = t.ghRepo === undefined ? [] : ["--repo", t.ghRepo];
          const res = forgeRun(t, [...args, ...repoArgs]);
          return res.status !== 0 ? undefined : res.stdout;
        };
        let state = mergeState;
        if (state === undefined && checksFile === undefined) {
          const out = ghcall(["pr", "view", target().number, "--json", "mergeStateStatus"]);
          try {
            state = String(
              (JSON.parse(out ?? "") as Record<string, unknown>)["mergeStateStatus"] ?? "",
            );
          } catch {
            state = undefined;
          }
        }
        if (state === "CLEAN") {
          for (const c of checks) {
            if (c.bucket !== "pending") continue;
            let run = c.run;
            if (run === undefined && checksFile === undefined) {
              const id = /\/actions\/runs\/([0-9]+)/.exec(c.link ?? "")?.[1];
              const out =
                id === undefined
                  ? undefined
                  : ghcall(["run", "view", id, "--json", "status,conclusion"]);
              try {
                const rec = JSON.parse(out ?? "") as Record<string, unknown>;
                run = `${String(rec["status"])}/${String(rec["conclusion"])}`;
              } catch {
                run = undefined;
              }
            }
            if (run === "completed/success") c.bucket = "ghost";
          }
        }
      }
      const ghosts = checks.filter((c) => c.bucket === "ghost");
      const failing = checks.filter((c) => c.bucket === "fail");
      const pending = checks.filter((c) => c.bucket === "pending");
      const overall = failing.length > 0 ? "fail" : pending.length > 0 ? "pending" : "pass";
      const ceiling =
        overall === "fail" ? "REQUEST CHANGES" : overall === "pending" ? "COMMENT" : "APPROVE";
      const findings: Finding[] = [
        ...notes,
        ...failing.map((c) => ({
          rule: "check-failing",
          message: `check \`${c.name}\` is failing; the verdict cannot approve`,
        })),
        ...pending.map((c) => ({
          rule: "check-pending",
          message: `check \`${c.name}\` is pending; the verdict is deferred until it resolves`,
        })),
      ];
      human(`ci-preflight: ${overall} (${checks.length} checks, verdict ceiling ${ceiling})`);
      for (const n of notes) human(`ci-preflight: ${n.message}`);
      for (const g of ghosts)
        human(
          `ci-preflight: ghost check \`${g.name}\` (run completed/success, merge state CLEAN) counts as resolved`,
        );
      for (const f of findings.slice(notes.length)) human(`ci-preflight: ${f.message}`);
      return done(
        overall === "pass" ? 0 : 1,
        {
          overall,
          checks,
          verdict_ceiling: ceiling,
          ...(ghosts.length > 0 ? { ghosts: ghosts.map((g) => g.name) } : {}),
        },
        findings,
      );
    };

    try {
      return act();
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      human(`ci-preflight: ${err.message}`);
      return done(err.code, null, [{ rule: err.rule, message: err.message }]);
    }
  }

  process.exitCode = main(process.argv.slice(2));
})();
