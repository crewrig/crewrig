// resolve-logbook-target.ts — decide where a pull request's logbook entry goes.
// Usage: node resolve-logbook-target.ts --body-file <file|-> [--json]
// A closing reference (`Fixes #12`, `closes: #40`) outside code makes the first referenced issue
// the logbook (mode feature-issue). With none, a non-closing anchor reference (`Refs #12`,
// `Related: #7`, `Part of #3`) makes the first one the logbook the same way; with neither, the
// entry needs a standalone logbook issue.
// Exit codes: 0 resolved (feature-issue or standalone), 2 usage error, 3 unreadable body.
// Never exits 1, never touches the network. Contract: references/script-contract.md.
// Self-contained on purpose: no import, built-ins through process.getBuiltinModule.

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");

  const NAME = "resolve-logbook-target.ts";
  const USAGE = `Usage: node ${NAME} --body-file <file|-> [--json]

Reads a pull-request body and reports where its logbook entry goes.

Options:
  --body-file <file|->  the body; "-" reads standard input
  --json                print one JSON object {ok, data, findings} on stdout
  --help                print this text

data: {mode, issue, issues, label_required}
  mode "feature-issue": the body names at least one issue; issue is the first one,
                        issues lists them in order of first appearance, label_required false.
                        Closing references decide when there are any, else anchor references.
  mode "standalone":    no closing or anchor reference; issue null, issues [], label_required true.
A closing reference is a GitHub closing keyword (close, fix, resolve and their s/d forms,
any case) then "#N" or ": #N", outside inline code and fenced code.
An anchor reference is one of ref, refs, references, related, related to, relates to, part of,
tracking, logbook (any case) then "#N" or ": #N", with the same scope.
A bare "#N" or a word such as "see #N" does not count, nor does "owner/repo#N", as either kind.

Exit codes: 0 resolved, 2 usage error, 3 precondition failed.
`;

  interface Finding {
    rule: string;
    message: string;
  }
  const argv = process.argv.slice(2);
  let json = false;
  const emit = (code: number, data: unknown, findings: Finding[], summary: string): void => {
    if (json) {
      process.stdout.write(`${JSON.stringify({ ok: code === 0, data, findings })}\n`);
      process.stderr.write(`${summary}\n`);
    } else (code >= 2 ? process.stderr : process.stdout).write(`${summary}\n`);
    process.exitCode = code;
  };
  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  json = argv.includes("--json");
  const usageError = (message: string): void =>
    emit(2, null, [{ rule: "usage", message }], `${NAME}: ${message}\n${USAGE.split("\n")[0]}`);

  let bodyFile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i] as string;
    if (raw === "--json") continue;
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const key = eq === -1 ? raw : raw.slice(0, eq);
    if (key !== "--body-file")
      return usageError(
        raw.startsWith("-") && raw !== "-" ? `unknown option ${raw}` : `unexpected argument ${raw}`,
      );
    const value = eq !== -1 ? raw.slice(eq + 1) : argv[++i];
    if (value === undefined) return usageError("--body-file needs a value");
    bodyFile = value;
  }
  if (bodyFile === undefined) return usageError("a body is required: --body-file <file|->");

  let body: string;
  try {
    body = fs.readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8");
  } catch (e) {
    emit(
      3,
      null,
      [{ rule: "precondition", message: `cannot read the body: ${(e as Error).message}` }],
      `${NAME}: cannot read the body ${bodyFile === "-" ? "(standard input)" : bodyFile}: ${(e as Error).message}`,
    );
    return;
  }

  /** The text with fenced blocks and inline code spans replaced by a space. */
  const withoutCode = (text: string): string => {
    const lines = text.split("\n");
    const kept: string[] = [];
    let open: { ch: string; len: number } | undefined;
    for (const line of lines) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line.replace(/\r$/, ""));
      if (open === undefined) {
        if (m !== null && !(m[1]?.startsWith("`") && (m[2] ?? "").includes("`")))
          open = { ch: (m[1] as string)[0] as string, len: (m[1] as string).length };
        else kept.push(line);
      } else if (
        m !== null &&
        (m[1] as string)[0] === open.ch &&
        (m[1] as string).length >= open.len &&
        (m[2] ?? "").trim() === ""
      )
        open = undefined;
    }
    const text2 = kept.join("\n");
    let out = "";
    for (let i = 0; i < text2.length;) {
      if (text2[i] !== "`") {
        out += text2[i++];
        continue;
      }
      let j = i;
      while (text2[j] === "`") j++;
      const run = j - i;
      let k = j;
      let end = -1;
      while (k < text2.length) {
        if (text2[k] !== "`") {
          k++;
          continue;
        }
        let e = k;
        while (text2[e] === "`") e++;
        if (e - k === run) {
          end = e;
          break;
        }
        k = e;
      }
      if (end === -1) {
        out += text2.slice(i, j);
        i = j;
      } else {
        out += " ";
        i = end;
      }
    }
    return out;
  };

  /** The numbers a pattern captures from a text: each once, in order of first appearance. */
  const numbersOf = (text: string, pattern: RegExp): number[] => {
    const found: number[] = [];
    for (const m of text.matchAll(pattern)) {
      const n = Number.parseInt(m[1] as string, 10);
      if (!found.includes(n)) found.push(n);
    }
    return found;
  };
  // Closing references first; anchor references only when there is none. The multi-word
  // keywords come before their first word so "related to" is never cut short to "related".
  // Each keyword needs ":?[ \t]+#N" after it, so "owner/repo#N" and a bare "#N" never match.
  const prose = withoutCode(body);
  const closing = numbersOf(
    prose,
    /\b(?:closes|closed|close|fixes|fixed|fix|resolves|resolved|resolve)\b:?[ \t]+#(\d+)\b/gi,
  );
  const issues =
    closing.length > 0
      ? closing
      : numbersOf(
          prose,
          /\b(?:related[ \t]to|relates[ \t]to|part[ \t]of|references|related|refs|ref|tracking|logbook)\b:?[ \t]+#(\d+)\b/gi,
        );
  const feature = issues.length > 0;
  const data = {
    mode: feature ? "feature-issue" : "standalone",
    issue: feature ? (issues[0] as number) : null,
    issues,
    label_required: !feature,
  };
  const verb = closing.length > 0 ? "closes" : "references";
  emit(
    0,
    data,
    [],
    feature
      ? `${NAME}: feature-issue, append the entry to #${data.issue} (${verb} ${issues.map((n) => `#${n}`).join(", ")})`
      : `${NAME}: standalone, open a logbook issue carrying the logbook label`,
  );
})();
