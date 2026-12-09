// check-references.ts — check that the code references of a pull-request body or a logbook entry
// name something the repository holds: a path, an identifier, a task, a make target or an npm
// script. Usage: node check-references.ts --body-file <file|-> [options]
// Options: --head <rev>    the revision of the change (default HEAD)
//          --base <rev>    the base revision, e.g. origin/main; a name that the branch added and
//                          then removed resolves through the commits base..head
//          --allow <text>  a span or fenced line accepted unchecked, matched whole (repeatable)
//          --json          one JSON object {ok, data, findings} on stdout, text on stderr
//          --help          this text on stdout, exit 0
// Exit codes: 0 no unresolved reference, 1 at least one, 2 usage error, 3 precondition failed
// (unreadable body, no git repository, git missing, a revision that does not resolve).
// Reads git only: no network call, nothing written. Contract: references/script-contract.md.
// Self-contained on purpose: no import, built-ins through process.getBuiltinModule.

process.removeAllListeners("warning");

void (async () => {
  const fs = process.getBuiltinModule("node:fs");
  const cp = process.getBuiltinModule("node:child_process");

  const NAME = "check-references.ts";
  const USAGE = `Usage: node ${NAME} --body-file <file|-> [options]

Checks the code references of a pull-request body or a logbook entry against the repository.
A reference is an inline code span outside fenced blocks, or a line of a shell fenced block
(empty, sh, bash, shell, zsh or console). Paths, identifiers, and task, make and npm run
targets are checked; placeholders, URLs, options, versions and spans under three characters
are skipped. Run it from the repository, with the change's branch checked out.

Options:
  --body-file <file|->  the body; "-" reads standard input
  --head <rev>          the revision of the change (default HEAD)
  --base <rev>          the base revision, e.g. origin/main; a path or name that the branch
                        added and then removed resolves through the commits base..head
  --allow <text>        a span or fenced line accepted unchecked, matched whole (repeatable)
  --json                print one JSON object {ok, data, findings} on stdout
  --help                print this text

data: {checked, resolved, skipped, unresolved: [{text, kind, line}]}
  kind "path", "identifier" or "target"; line is the body line where the reference starts.
Exit codes: 0 no unresolved reference, 1 unresolved reference, 2 usage error,
3 precondition failed (unreadable body, no git repository, git missing, unknown revision).
`;

  interface Finding {
    rule: string;
    message: string;
  }
  interface Item {
    text: string;
    line: number;
  }
  interface Tree {
    rev: string;
    files: string[];
    fileSet: Set<string>;
    dirs: Set<string>;
    bases: Set<string>;
    tasks?: Set<string>;
    makefiles?: string[];
    scripts?: Set<string>;
  }
  class Failure extends Error {}
  const fail = (message: string): never => {
    throw new Failure(message);
  };

  const argv = process.argv.slice(2);
  let json = false;
  const emit = (code: number, data: unknown, findings: Finding[], summary: string): void => {
    if (json) {
      process.stdout.write(`${JSON.stringify({ ok: code === 0, data, findings })}\n`);
      process.stderr.write(`${summary}\n`);
      if (code === 1) for (const f of findings) process.stderr.write(`  ${f.rule}: ${f.message}\n`);
    } else {
      const out = code >= 2 ? process.stderr : process.stdout;
      out.write(`${summary}\n`);
      if (code === 1) for (const f of findings) out.write(`  ${f.rule}: ${f.message}\n`);
    }
    process.exitCode = code;
  };
  const usageError = (message: string): void =>
    emit(2, null, [{ rule: "usage", message }], `${NAME}: ${message}\n${USAGE.split("\n")[0]}`);
  const precondition = (message: string): void =>
    emit(3, null, [{ rule: "precondition", message }], `${NAME}: ${message}`);

  if (argv.includes("--help") || argv.includes("-h")) {
    process.stdout.write(USAGE);
    return;
  }
  json = argv.includes("--json");

  // ---- arguments
  let bodyFile: string | undefined;
  let headRev = "HEAD";
  let baseRev: string | undefined;
  const allow = new Set<string>();
  const takesValue = new Set(["--body-file", "--head", "--base", "--allow"]);
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i] as string;
    if (raw === "--json") continue;
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const key = eq === -1 ? raw : raw.slice(0, eq);
    if (!takesValue.has(key))
      return usageError(
        raw.startsWith("-") && raw !== "-" ? `unknown option ${raw}` : `unexpected argument ${raw}`,
      );
    let value: string | undefined;
    if (eq !== -1) value = raw.slice(eq + 1);
    else {
      value = argv[++i];
      if (value === undefined) return usageError(`${key} needs a value`);
    }
    if (key === "--body-file") bodyFile = value;
    else if (key === "--head") headRev = value;
    else if (key === "--base") baseRev = value;
    else allow.add(value);
  }
  if (bodyFile === undefined) return usageError("a body is required: --body-file <file|->");

  try {
    // ---- input
    let body = "";
    try {
      body = fs.readFileSync(bodyFile === "-" ? 0 : bodyFile, "utf8");
    } catch (e) {
      fail(
        `cannot read the body ${bodyFile === "-" ? "(standard input)" : bodyFile}: ${(e as Error).message}`,
      );
    }

    // ---- git (read-only plumbing, run from the repository top level)
    const gitRun = (
      args: string[],
      dir: string,
    ): { status: number; stdout: string; stderr: string } => {
      const res = cp.spawnSync(
        "git",
        ["-c", "color.ui=never", "-c", "log.showSignature=false", ...args],
        { cwd: dir, encoding: "utf8", maxBuffer: 1024 * 1024 * 512 },
      );
      if (res.error !== undefined) fail(`git is not available: ${res.error.message}`);
      return { status: res.status ?? -1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" };
    };
    const detected = gitRun(["rev-parse", "--show-toplevel"], process.cwd());
    if (detected.status !== 0)
      fail(`no git repository was found from the working directory: ${detected.stderr.trim()}`);
    const top = detected.stdout.replace(/\n$/, "");
    const git = (args: string[]): { status: number; stdout: string; stderr: string } =>
      gitRun(args, top);
    const must = (args: string[]): string => {
      const r = git(args);
      if (r.status !== 0) fail(`git ${args[0]} failed: ${r.stderr.trim()}`);
      return r.stdout;
    };
    const nul = (text: string): string[] => text.split("\0").filter((s) => s !== "");
    const baseName = (file: string): string => file.slice(file.lastIndexOf("/") + 1);
    const addDirs = (into: Set<string>, file: string): void => {
      for (let i = file.indexOf("/"); i !== -1; i = file.indexOf("/", i + 1))
        into.add(file.slice(0, i));
    };
    const resolveCommit = (rev: string): string => {
      const r = git(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
      if (r.status !== 0) fail(`revision ${rev} does not resolve to a commit`);
      return r.stdout.trim();
    };
    const headSha = resolveCommit(headRev);
    const baseSha = baseRev === undefined ? undefined : resolveCommit(baseRev);
    const range = baseSha === undefined ? undefined : `${baseSha}..${headSha}`;

    const loadTree = (rev: string): Tree => {
      const files = nul(must(["ls-tree", "-r", "-z", "--name-only", "--full-tree", rev]));
      const tree: Tree = { rev, files, fileSet: new Set(files), dirs: new Set(), bases: new Set() };
      for (const f of files) {
        tree.bases.add(baseName(f));
        addDirs(tree.dirs, f);
      }
      return tree;
    };
    const trees: Tree[] = [loadTree(headSha)];
    if (baseSha !== undefined) trees.push(loadTree(baseSha));

    // Local and remote-tracking branch names: refs/remotes/<r>/x gives "<r>/x" and "x".
    const branches = new Set<string>();
    for (const ref of must([
      "for-each-ref",
      "--format=%(refname)",
      "refs/heads",
      "refs/remotes",
    ]).split("\n")) {
      if (ref.startsWith("refs/heads/")) branches.add(ref.slice("refs/heads/".length));
      else if (ref.startsWith("refs/remotes/")) {
        const rest = ref.slice("refs/remotes/".length);
        const slash = rest.indexOf("/");
        if (slash === -1 || rest.endsWith("/HEAD")) continue;
        branches.add(rest);
        branches.add(rest.slice(slash + 1));
      }
    }

    let history: { paths: Set<string>; dirs: Set<string> } | undefined;
    const historyOf = (): { paths: Set<string>; dirs: Set<string> } => {
      if (history === undefined) {
        const paths = new Set<string>();
        const dirs = new Set<string>();
        const names = must([
          "log",
          "-z",
          "--no-renames",
          "--name-only",
          "--format=",
          range ?? "",
          "--",
        ]);
        for (const f of nul(names)) {
          paths.add(f);
          addDirs(dirs, f);
        }
        history = { paths, dirs };
      }
      return history;
    };

    const GLOB = /[*?]|\[.*\]/;
    const globRegExp = (glob: string): RegExp => {
      let re = "";
      for (let i = 0; i < glob.length;) {
        const c = glob[i] as string;
        const close = c === "[" ? glob.indexOf("]", i + 2) : -1;
        if (c === "*" && glob[i + 1] === "*" && glob[i + 2] === "/") {
          re += "(?:.*/)?";
          i += 3;
        } else if (c === "*" && glob[i + 1] === "*") {
          re += ".*";
          i += 2;
        } else if (c === "*") {
          re += "[^/]*";
          i += 1;
        } else if (c === "?") {
          re += "[^/]";
          i += 1;
        } else if (close !== -1) {
          const body = glob
            .slice(i + 1, close)
            .replace(/\\/g, "\\\\")
            .replace(/^!/, "^");
          re += `[${body}]`;
          i = close + 1;
        } else {
          re += c.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
          i += 1;
        }
      }
      return new RegExp(`^${re}$`);
    };

    const pathOk = (p: string): boolean => {
      if (branches.has(p)) return true;
      const q = p.replace(/^\.\//, "").replace(/\/+$/, "");
      if (q === "") return false;
      const bare = !q.includes("/");
      const glob = GLOB.test(q) ? globRegExp(q) : undefined;
      for (const tree of trees) {
        if (tree.fileSet.has(q) || tree.dirs.has(q)) return true;
        if (bare && tree.bases.has(q)) return true;
        if (glob !== undefined && tree.files.some((f) => glob.test(bare ? baseName(f) : f)))
          return true;
      }
      if (range !== undefined) {
        const h = historyOf();
        if (h.paths.has(q) || h.dirs.has(q)) return true;
      }
      return false;
    };

    const identCache = new Map<string, boolean>();
    const identOk = (id: string): boolean => {
      const cached = identCache.get(id);
      if (cached !== undefined) return cached;
      let found = false;
      for (const tree of trees) {
        const r = git(["grep", "-q", "-F", "-I", "-e", id, tree.rev, "--"]);
        if (r.status === 0) {
          found = true;
          break;
        }
        if (r.status !== 1) fail(`git grep failed: ${r.stderr.trim()}`);
      }
      if (!found && range !== undefined)
        found = must(["log", `-S${id}`, "--format=%H", "-n", "1", range, "--"]).trim() !== "";
      identCache.set(id, found);
      return found;
    };

    // ---- declared targets, read per tree on first use
    const taskKeys = (text: string): string[] => {
      const keys: string[] = [];
      let inTasks = false;
      let indent = -1;
      for (const raw of text.split("\n")) {
        const line = raw.replace(/\r$/, "");
        if (/^tasks:(\s|$)/.test(line)) {
          inTasks = true;
          indent = -1;
          continue;
        }
        if (/^[^\s#]/.test(line)) {
          inTasks = false;
          continue;
        }
        if (!inTasks || /^\s*(#|$)/.test(line)) continue;
        const cur = line.length - line.trimStart().length;
        if (indent === -1) indent = cur;
        if (cur !== indent) continue;
        const key = yamlKey(line.slice(cur));
        if (key !== undefined) keys.push(key);
      }
      return keys;
    };
    // The text before the YAML separator (a colon followed by whitespace or the end of the line),
    // quotes stripped, so a key such as build:base keeps its colon.
    const yamlKey = (s: string): string | undefined => {
      if (s === "-" || s.startsWith("- ")) return undefined;
      const q = s[0];
      if (q === '"' || q === "'") {
        const end = s.indexOf(q, 1);
        if (end === -1 || !/^\s*:(\s|$)/.test(s.slice(end + 1))) return undefined;
        return s.slice(1, end) || undefined;
      }
      const sep = s.search(/:(\s|$)/);
      if (sep === -1) return undefined;
      return s.slice(0, sep).trim() || undefined;
    };
    const taskNames = (tree: Tree): Set<string> => {
      if (tree.tasks === undefined) {
        const names = new Set<string>();
        const hits = git([
          "grep",
          "-l",
          "-z",
          "-I",
          "-E",
          "^tasks:",
          tree.rev,
          "--",
          "*.yml",
          "*.yaml",
        ]);
        if (hits.status !== 0 && hits.status !== 1) fail(`git grep failed: ${hits.stderr.trim()}`);
        for (const hit of nul(hits.stdout)) {
          const file = hit.startsWith(`${tree.rev}:`) ? hit.slice(tree.rev.length + 1) : hit;
          for (const key of taskKeys(must(["cat-file", "blob", `${tree.rev}:${file}`])))
            names.add(key);
        }
        tree.tasks = names;
      }
      return tree.tasks;
    };
    const MAKE_NAMES = new Set(["Makefile", "makefile", "GNUmakefile"]);
    const makefileTexts = (tree: Tree): string[] => {
      if (tree.makefiles === undefined)
        tree.makefiles = tree.files
          .filter((f) => MAKE_NAMES.has(baseName(f)) || baseName(f).endsWith(".mk"))
          .map((f) => must(["cat-file", "blob", `${tree.rev}:${f}`]));
      return tree.makefiles;
    };
    const npmScripts = (tree: Tree): Set<string> => {
      if (tree.scripts === undefined) {
        const names = new Set<string>();
        for (const f of tree.files) {
          if (baseName(f) !== "package.json") continue;
          const text = must(["cat-file", "blob", `${tree.rev}:${f}`]);
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            continue;
          }
          const scripts = (parsed as { scripts?: unknown } | null)?.scripts;
          if (typeof scripts === "object" && scripts !== null && !Array.isArray(scripts))
            for (const k of Object.keys(scripts)) names.add(k);
        }
        tree.scripts = names;
      }
      return tree.scripts;
    };
    const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
    // A task name resolves through the full target or any suffix after one of its colons.
    const suffixes = (name: string): string[] => {
      const out = [name];
      for (let i = name.indexOf(":"); i !== -1; i = name.indexOf(":", i + 1))
        out.push(name.slice(i + 1));
      return out.filter((s) => s !== "");
    };

    // ---- classification
    const IDENT = /^[A-Za-z_][A-Za-z0-9_.:@-]*$/;
    const NAME_SHAPE = /^[A-Za-z0-9_][A-Za-z0-9_.:@+/-]*$/;
    const PATH_EXT = /\.[A-Za-z0-9]*[A-Za-z][A-Za-z0-9]*$/;
    // A number, a version or a figure such as 4/4 is not a reference: figures are not checked.
    const skipped = (t: string): boolean =>
      /<[^<>]+>/.test(t) ||
      t.includes("...") ||
      t.includes("://") ||
      t.startsWith("/") ||
      t.startsWith("~") ||
      t.startsWith("-") ||
      /^(?:#|v)?\d+(?:[./]\d+)*$/.test(t) ||
      [...t].length < 3;
    const location = (t: string): string => t.replace(/(?::\d+(?:-\d+)?|#L\d+.*)$/, "");
    const pathShaped = (t: string): boolean => t.includes("/") || PATH_EXT.test(t);

    let checked = 0;
    let resolved = 0;
    let skippedCount = 0;
    const unresolved: (Finding & { kind: string; text: string; line: number })[] = [];
    const treeScope =
      baseRev === undefined ? `the tree at ${headRev}` : `the trees at ${headRev} and ${baseRev}`;
    const pathScope =
      baseRev === undefined ? treeScope : `${treeScope}, and the commits ${baseRev}..${headRev}`;
    const miss = (
      rule: string,
      kind: string,
      text: string,
      line: number,
      message: string,
    ): void => {
      unresolved.push({ rule, kind, text, line, message: `line ${line}: ${message}` });
    };

    // An environment assignment (NAME=value) is classified by its value, as a path only.
    const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;
    const checkToken = (word: string, line: number, command: boolean): void => {
      const assign = ASSIGN.exec(word);
      const token = assign === null ? word : word.slice(assign[0].length);
      const asCommand = command || assign !== null;
      if (token === "" || /\s/.test(token)) return;
      if (skipped(token)) {
        skippedCount++;
        return;
      }
      const loc = location(token);
      if (pathShaped(loc)) {
        checked++;
        if (pathOk(loc)) {
          resolved++;
          return;
        }
        if (!loc.includes("/") && IDENT.test(loc) && !asCommand && identOk(loc)) {
          resolved++;
          return;
        }
        miss(
          "unresolved-path",
          "path",
          token,
          line,
          `path "${token}" is not a tracked path, directory, glob or branch in ${pathScope}`,
        );
        return;
      }
      if (!asCommand && IDENT.test(token)) {
        checked++;
        if (identOk(token)) resolved++;
        else
          miss(
            "unresolved-identifier",
            "identifier",
            token,
            line,
            `identifier "${token}" occurs in no tracked file of ${pathScope}`,
          );
      }
    };

    const checkTarget = (tool: string, name: string, line: number): void => {
      if (skipped(name) || !NAME_SHAPE.test(name)) {
        skippedCount++;
        return;
      }
      checked++;
      let declared = false;
      let source = "";
      if (tool === "task") {
        const names = suffixes(name);
        declared = trees.some((t) => names.some((n) => taskNames(t).has(n)));
        source = "Taskfile key under tasks:";
      } else if (tool === "make") {
        const rule = new RegExp(`^${escapeRe(name)}[ \\t]*:(?!=)`, "m");
        declared = trees.some((t) => makefileTexts(t).some((text) => rule.test(text)));
        source = "Makefile rule";
      } else {
        declared = trees.some((t) => npmScripts(t).has(name));
        source = "package.json scripts entry";
      }
      if (declared) {
        resolved++;
        return;
      }
      miss(
        "unresolved-target",
        "target",
        name,
        line,
        `${tool} target "${name}" is declared by no tracked ${source} in ${treeScope}`,
      );
    };

    // The words of a command, one array per segment. Quotes group a word and are removed, a
    // backslash escapes the next character, and && || | ; end a segment.
    const shellSegments = (text: string): string[][] => {
      const segments: string[][] = [];
      let words: string[] = [];
      let word: string | undefined;
      const endWord = (): void => {
        if (word !== undefined && word !== "") words.push(word);
        word = undefined;
      };
      const endSegment = (): void => {
        endWord();
        if (words.length > 0) segments.push(words);
        words = [];
      };
      for (let i = 0; i < text.length; i++) {
        const c = text[i] as string;
        if (c === "'") {
          const close = text.indexOf("'", i + 1);
          const end = close === -1 ? text.length : close;
          word = (word ?? "") + text.slice(i + 1, end);
          i = end;
        } else if (c === '"') {
          let quoted = word ?? "";
          let j = i + 1;
          for (; j < text.length && text[j] !== '"'; j++) {
            if (text[j] === "\\" && j + 1 < text.length) j++;
            quoted += text[j];
          }
          word = quoted;
          i = j;
        } else if (c === "\\" && i + 1 < text.length) {
          word = (word ?? "") + (text[i + 1] as string);
          i++;
        } else if (/\s/.test(c)) endWord();
        else if (c === "&" && text[i + 1] === "&") {
          endSegment();
          i++;
        } else if (c === "|") {
          endSegment();
          if (text[i + 1] === "|") i++;
        } else if (c === ";") endSegment();
        else word = (word ?? "") + c;
      }
      endSegment();
      return segments;
    };
    // A command segment: each path-shaped word is a path, and the target after task, make,
    // npm run, pnpm run or yarn run is a declared target. Other words are not read.
    const firstArg = (words: string[], from: number): number => {
      for (let j = from; j < words.length; j++) if (!(words[j] as string).startsWith("-")) return j;
      return -1;
    };
    const checkCommand = (words: string[], line: number): void => {
      let w = 0;
      while (w < words.length && ASSIGN.test(words[w] as string)) w++;
      const word = words[w] ?? "";
      let at = -1;
      let tool = "";
      if (word === "task" || word === "make") {
        at = firstArg(words, w + 1);
        tool = word;
      } else if ((word === "npm" || word === "pnpm" || word === "yarn") && words[w + 1] === "run") {
        at = firstArg(words, w + 2);
        tool = `${word} run`;
      }
      words.forEach((tok, j) => {
        if (j !== at) checkToken(tok, line, true);
      });
      if (at !== -1) checkTarget(tool, words[at] as string, line);
    };

    // ---- code references of the body: inline spans outside fences, then fenced shell lines
    const SHELL = new Set(["", "sh", "bash", "shell", "zsh", "console"]);
    const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
    const fenced: Item[] = [];
    const prose: string[] = [];
    let open: { ch: string; len: number; read: boolean } | undefined;
    body.split("\n").forEach((raw, idx) => {
      const line = raw.replace(/\r$/, "");
      const m = FENCE.exec(line);
      if (open === undefined) {
        if (m !== null && !((m[1] as string).startsWith("`") && (m[2] ?? "").includes("`"))) {
          const info = ((m[2] ?? "").trim().split(/\s+/)[0] ?? "").toLowerCase();
          open = {
            ch: (m[1] as string)[0] as string,
            len: (m[1] as string).length,
            read: SHELL.has(info),
          };
          prose.push("");
        } else prose.push(line);
        return;
      }
      prose.push("");
      if (
        m !== null &&
        (m[1] as string)[0] === open.ch &&
        (m[1] as string).length >= open.len &&
        (m[2] ?? "").trim() === ""
      ) {
        open = undefined;
        return;
      }
      if (!open.read) return;
      const text = line.replace(/^\s*\$ /, "").trim();
      if (text !== "" && !text.startsWith("#")) fenced.push({ text, line: idx + 1 });
    });

    const prosed = prose.join("\n");
    const lineAt = (index: number): number => {
      let n = 1;
      for (let i = 0; i < index; i++) if (prosed[i] === "\n") n++;
      return n;
    };
    const ESCAPABLE = /[!-\/:-@\[-`{-~]/;
    const spans: Item[] = [];
    for (let i = 0; i < prosed.length;) {
      const c = prosed[i] as string;
      if (c === "\\" && ESCAPABLE.test(prosed[i + 1] ?? "")) {
        i += 2;
        continue;
      }
      if (c !== "`") {
        i++;
        continue;
      }
      let j = i;
      while (prosed[j] === "`") j++;
      const run = j - i;
      let k = j;
      let close = -1;
      while (k < prosed.length) {
        if (prosed[k] !== "`") {
          k++;
          continue;
        }
        let e = k;
        while (prosed[e] === "`") e++;
        if (e - k === run) {
          close = k;
          break;
        }
        k = e;
      }
      if (close === -1) {
        i = j;
        continue;
      }
      let content = prosed.slice(j, close).replace(/\n/g, " ");
      if (
        content.length > 2 &&
        content.startsWith(" ") &&
        content.endsWith(" ") &&
        content.trim() !== ""
      )
        content = content.slice(1, -1);
      spans.push({ text: content.trim(), line: lineAt(i) });
      i = close + run;
    }

    for (const item of [...spans, ...fenced].sort((a, b) => a.line - b.line)) {
      if (item.text === "") continue;
      if (allow.has(item.text)) {
        skippedCount++;
        continue;
      }
      const segments = shellSegments(item.text);
      const only = segments.length === 1 ? segments[0] : undefined;
      if (only !== undefined && only.length === 1) checkToken(only[0] as string, item.line, false);
      else for (const words of segments) checkCommand(words, item.line);
    }

    // ---- result
    const findings: Finding[] = unresolved.map((u) => ({ rule: u.rule, message: u.message }));
    const data = {
      checked,
      resolved,
      skipped: skippedCount,
      unresolved: unresolved.map((u) => ({ text: u.text, kind: u.kind, line: u.line })),
    };
    const summary =
      findings.length === 0
        ? `${NAME}: no finding (${checked} checked, ${skippedCount} skipped)`
        : `${NAME}: ${findings.length} unresolved reference(s) of ${checked} checked`;
    emit(findings.length === 0 ? 0 : 1, data, findings, summary);
  } catch (e) {
    if (!(e instanceof Failure)) throw e;
    precondition(e.message);
  }
})();
