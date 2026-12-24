// post-verdict.ts — posts a review verdict through the transport the forge and the posting identity allow.
//
// Usage: node post-verdict.ts <pr> --event <approve|request-changes|comment> --body-file <file>
//          [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]
//          [--login <name>] [--author <name>] [--dry-run] [--json]
//
// The forge, host and repository resolve as in ci-preflight.ts (spec 0317 R1 to R4, R23); a GitHub
// Enterprise host needs --forge github. The transport depends on the forge and on who is posting:
//   - GitHub, distinct identities (the authenticated login differs from the pull-request author): a
//     formal review, `gh pr review <pr> --approve|--request-changes|--comment --body-file <file>`;
//   - GitHub, the same identity (the usual solo-maintainer case): a plain comment,
//     `gh pr comment <pr> --body-file <file>`, never a review event (GitHub refuses a self-approval);
//   - Gitea, distinct identities: a formal review on the pull request; the same identity: an issue
//     comment with the header rule (spec 0317 R12);
//   - GitLab: always a merge request note, rung `comment`, with the header rule whatever the
//     identities are; it never approves (spec 0317 R13). No identity is looked up on GitLab.
// On GitHub the body goes by file (`--body-file`); on Gitea and GitLab it goes inline in the argv
// (`-d` JSON, `-f body=`), so `data.command` shows the body as a byte count, never as text.
// The body must open with `## Verdict: APPROVE`, `## Verdict: REQUEST CHANGES` or `## Verdict: COMMENT`
// matching --event whenever the rung is `comment`, because that header is the verdict.
// The seat line is placed for the rung before posting, so one draft works for both: on a formal
// review it is the first line, on a comment it is the line right after the `## Verdict: …` header.
// A `seat:` line within the first three non-empty lines is moved there; nothing else changes.
// A body over 12288 bytes is refused whatever the transport: move bulk to a linked artifact.
// When the forge refuses the post, the script exits 3 with `data.rung` "denied": return the
// verdict to the orchestrator, never ask another agent to post it, since that would launder a
// permission this session was denied.
// --login and --author give the two identities and skip their lookups; a lookup that is not given
// is still made on GitHub and Gitea, since the rung depends on it. With both, --dry-run spawns no
// forge CLI: it may read the git remote to resolve the host, and exits 2 when R4 or R23 cannot
// resolve it. --dry-run prints the command and runs no write; a tea login it cannot look up is
// printed as `--login <resolved at run time>`.
// `data` is {rung, command, posted} with rung `review`, `comment` or `denied`.
//
// Exit: 0 posted (or planned under --dry-run), 1 the body is refused, 2 usage error or an
// unresolvable forge or host, 3 the forge CLI is missing, an identity cannot be resolved, the body
// is unreadable, no tea login matches the host or the forge denied the post.
// With --json it prints one {ok, data, findings} object on stdout and the human text on stderr.
// Self-contained on purpose: no import, built-ins through process.getBuiltinModule.

// The body runs inside a function so that these top-level names stay local to the file.
void (() => {
  const fs = process.getBuiltinModule("node:fs");
  const cp = process.getBuiltinModule("node:child_process");
  const os = process.getBuiltinModule("node:os");
  const path = process.getBuiltinModule("node:path");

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
  }

  const BUDGET = 12288;
  const USAGE =
    "Usage: node post-verdict.ts <pr> --event <approve|request-changes|comment> --body-file <file>\n" +
    "         [--forge <github|gitlab|gitea>] [--remote <name>] [--repo <path>]\n" +
    "         [--login <name>] [--author <name>] [--dry-run] [--json]\n" +
    "  Posts a verdict: a formal review (distinct identities) or a comment (same identity) on GitHub\n" +
    "  and Gitea, always a note on GitLab. Exit 0 posted or planned, 1 body refused, 2 usage error or\n" +
    "  unresolvable forge or host, 3 forge CLI unusable, identity unresolved or post denied.\n" +
    "  A GitHub Enterprise host needs --forge github.\n";

  const EVENTS: Record<string, { flag: string; header: string; review: string }> = {
    approve: { flag: "--approve", header: "## Verdict: APPROVE", review: "APPROVED" },
    "request-changes": {
      flag: "--request-changes",
      header: "## Verdict: REQUEST CHANGES",
      review: "REQUEST_CHANGES",
    },
    comment: { flag: "--comment", header: "## Verdict: COMMENT", review: "COMMENT" },
  };

  const SEAT = /^seat:\s*\S+\s*$/;
  const VERDICT = /^#{2,3}\s*Verdict:/i;

  /** Moves a `seat:` line among the first three non-empty lines to where the rung wants it. */
  function placeSeat(text: string, rung: "review" | "comment"): string {
    const lines = text.split("\n");
    const head: number[] = [];
    for (let i = 0; i < lines.length && head.length < 3; i++)
      if ((lines[i] as string).trim() !== "") head.push(i);
    const seatAt = head.find((i) => SEAT.test((lines[i] as string).replace(/\r$/, "")));
    const verdictAt = head.find((i) => VERDICT.test(lines[i] as string));
    if (seatAt === undefined || verdictAt === undefined) return text;
    if (rung === "comment" ? seatAt < verdictAt : seatAt > verdictAt) {
      const seat = lines[seatAt] as string;
      lines.splice(seatAt, 1);
      if (rung === "comment") {
        lines.splice(verdictAt, 0, seat);
        while (lines[0]?.trim() === "") lines.shift();
      } else {
        lines.unshift(seat, "");
      }
    }
    return lines.join("\n");
  }

  function main(argv: string[]): number {
    let json = false;
    let help = false;
    let dryRun = false;
    let event: string | undefined;
    let bodyFile: string | undefined;
    let repo: string | undefined;
    let forge: string | undefined;
    let remote: string | undefined;
    let login: string | undefined;
    let author: string | undefined;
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
      else if (name === "--event") event = take();
      else if (name === "--body-file") bodyFile = take();
      else if (name === "--repo") repo = take();
      else if (name === "--forge") forge = take();
      else if (name === "--remote") remote = take();
      else if (name === "--login") login = take();
      else if (name === "--author") author = take();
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
    if (error === undefined && positional.length !== 1)
      error = "exactly one pull request number is required";
    if (error === undefined && (event === undefined || !(event in EVENTS)))
      error = "--event must be approve, request-changes or comment";
    if (error === undefined && bodyFile === undefined) error = "--body-file is required";
    if (error !== undefined) {
      process.stderr.write(`post-verdict.ts: ${error}\n${USAGE}`);
      return done(2, null, [{ rule: "usage", message: error }]);
    }
    const pr = positional[0] as string;
    const ev = EVENTS[event as string] as { flag: string; header: string; review: string };
    let resolved: Target | undefined;
    const target = (): Target => (resolved ??= resolve({ forge, repo, remote, pr }));

    let tmpDir: string | undefined;
    const act = (): number => {
      let body: Buffer;
      try {
        body = fs.readFileSync(bodyFile as string);
      } catch (err) {
        throw new Refusal(
          3,
          "precondition",
          `${bodyFile}: ${(err as NodeJS.ErrnoException).code ?? "unreadable"}`,
        );
      }
      if (body.length > BUDGET) {
        const message = `the body is ${body.length} bytes, over the ${BUDGET}-byte budget; move bulk to a linked artifact`;
        human(`post-verdict: ${message}`);
        return done(1, null, [{ rule: "body-size", message }]);
      }
      const t = target();
      let text = body.toString("utf8");
      let file = bodyFile as string;
      const original = file;
      const place = (r: "review" | "comment"): void => {
        const placed = placeSeat(text, r);
        if (placed === text) return;
        text = placed;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "post-verdict-"));
        tmpDir = dir;
        file = path.join(dir, "body.md");
        fs.writeFileSync(file, text);
      };
      const shownBody = `<${body.length} bytes from ${original}>`;
      const repoArgs = t.ghRepo === undefined ? [] : ["--repo", t.ghRepo];
      let same = false;
      let rung: "review" | "comment";
      let args: string[];
      let shown: string[];
      if (t.forge === "gitlab") {
        // GitLab has no request-changes event and no self-approval rule: always a note (R13).
        rung = "comment";
        place(rung);
        const endpoint = `${gitlabProject(t)}/merge_requests/${t.number}/notes`;
        args = ["-X", "POST", endpoint, "-f", `body=${text}`];
        shown = ["-X", "POST", endpoint, "-f", `body=${shownBody}`];
      } else {
        let who = login;
        if (who === undefined) {
          if (t.forge === "github") {
            const r = forgeRun(t, ["api", "user", "--jq", ".login"]);
            if (r.status !== 0 || r.stdout.trim() === "")
              throw new Refusal(
                3,
                "precondition",
                `cannot resolve the authenticated login: ${r.stderr.trim()}`,
              );
            who = r.stdout.trim();
          } else {
            who = String(record(parse(call(t, ["user"]), "user"))["login"] ?? "");
          }
        }
        let by = author;
        if (by === undefined) {
          if (t.forge === "github") {
            const r = forgeRun(t, [
              "pr",
              "view",
              t.number,
              ...repoArgs,
              "--json",
              "author",
              "--jq",
              ".author.login",
            ]);
            if (r.status !== 0 || r.stdout.trim() === "")
              throw new Refusal(
                3,
                "precondition",
                `cannot resolve the pull-request author: ${r.stderr.trim()}`,
              );
            by = r.stdout.trim();
          } else {
            const pull = record(
              parse(call(t, [`repos/${t.path}/pulls/${t.number}`]), "pull request"),
            );
            by = String(record(pull["user"])["login"] ?? "");
          }
        }
        same = who === by;
        rung = same ? "comment" : "review";
        place(rung);
        if (t.forge === "github") {
          args = same
            ? ["pr", "comment", t.number, ...repoArgs, "--body-file", file]
            : ["pr", "review", t.number, ...repoArgs, ev.flag, "--body-file", file];
          shown = args.map((a) => (a === file ? original : a));
        } else if (same) {
          const endpoint = `repos/${t.path}/issues/${t.number}/comments`;
          args = ["-X", "POST", endpoint, "-d", JSON.stringify({ body: text })];
          shown = ["-X", "POST", endpoint, "-d", JSON.stringify({ body: shownBody })];
        } else {
          const endpoint = `repos/${t.path}/pulls/${t.number}/reviews`;
          args = ["-X", "POST", endpoint, "-d", JSON.stringify({ body: text, event: ev.review })];
          shown = [
            "-X",
            "POST",
            endpoint,
            "-d",
            JSON.stringify({ body: shownBody, event: ev.review }),
          ];
        }
      }
      const command = display(t, shown);
      if (rung === "comment") {
        const first = text.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
        if (first.trim() !== ev.header) {
          const why = t.forge === "gitlab" ? "on GitLab" : "with the same identity";
          const spelling = first.includes("REQUEST_CHANGES")
            ? "; write REQUEST CHANGES with a space, not REQUEST_CHANGES"
            : "";
          const message = `${why} the body must open with \`${ev.header}\`, found \`${first.trim().slice(0, 60)}\`${spelling}`;
          human(`post-verdict: ${message}`);
          return done(1, { rung, command, posted: false }, [{ rule: "verdict-header", message }]);
        }
      }
      if (dryRun) {
        const basis =
          t.forge === "github"
            ? same
              ? "same identity"
              : "distinct identities"
            : `${t.forge} ${rung}`;
        human(`post-verdict: ${basis}; would run: ${command}`);
        return done(0, { rung, command, posted: false, dry_run: true }, []);
      }
      const res = forgeRun(t, args);
      if (res.status !== 0) {
        const message = `the forge refused the post (${res.stderr.trim()}); return the verdict to the orchestrator, do not ask another agent to post it`;
        human(`post-verdict: ${message}`);
        return done(3, { rung: "denied", command, posted: false }, [
          { rule: "post-denied", message },
        ]);
      }
      human(`post-verdict: posted as a ${rung}`);
      return done(0, { rung, command, posted: true }, []);
    };

    try {
      return act();
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      human(`post-verdict: ${err.message}`);
      return done(err.code, null, [{ rule: err.rule, message: err.message }]);
    } finally {
      if (tmpDir !== undefined) fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  process.exitCode = main(process.argv.slice(2));
})();
