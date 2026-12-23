/*
provenance:
  version: "2.0.0"
  canonical: "${CANONICAL_REPO}"
  feedback: "${CANONICAL_REPO}"
*/
// worktree-git-guard.ts — the pre-tool guard that refuses prohibited whole-tree
// git operations in a shared worktree unless an exclusive claim is held (spec 0248
// R3-R13, R43-R44). It replaces the shell hook of the same name, which stays as a
// forwarding shim for installations still wired to the `.sh` path (R13).
//
// Usage: node hooks/worktree-git-guard.ts [command]   (payload on stdin)
//   [command] fallback command text, used only when the payload carries none.
//
// ENTRY FORM (R10) — do not "tidy" it into an ordinary module:
//  - No top-level `import`/`export` and nothing declared at global scope, so
//    Node.js loads the file as CommonJS and prints no
//    MODULE_TYPELESS_PACKAGE_JSON warning for it. It needs no `node:` built-in.
//  - The first statement removes the `warning` listeners, which silences the
//    entry's own deferred warning (Node.js 24.0.0's type-stripping
//    ExperimentalWarning) and that of the claim modules loaded lazily below.
//  - No `uncaughtException` handler: it would blind the deprecation channel
//    (`--throw-deprecation` in CI), which reports outside this try/catch.
//
// Two phases (R8, R10, R44):
//  - Until a prohibited command has been identified, nothing is read from the
//    disk and every failure allows the command: exit 0 and zero bytes on both
//    streams.
//  - From the match on, the directories the command judges are recognised by
//    scripts/lib/worktree-claim/scope.ts (loaded only then, R11). A recognised
//    tree is refused unless its claim is held. A failure refuses under
//    `.worktrees/` and for a recognised tree, and allows where the tree could not
//    be recognised.
//
// Answer (R9, #2566): a refusal takes the form its payload shape reads as a
// denial. An Antigravity payload (a `toolCall` object) gets one line
// `{"decision":"deny","reason":…}` on stdout with exit 0; a Copilot payload (a
// `toolName` with `toolArgs`) gets one line `{"permissionDecision":"deny",…}` on
// stdout with exit 0; any other payload gets the message on stderr with exit 2.
// The command is read from `toolArgs.command` for a Copilot `bash` or
// `powershell` call, and yields no command for a Gemini tool other than
// `run_shell_command`, so a file written with a phrase in its content is not
// refused (R5).
//
// Allow contract (R10, R39-R42, issue #1489): every allow outcome leaves through
// the single `allow()` below. For an Antigravity payload it writes
// `{"decision": "ask"}` plus a line feed to stdout, exit 0, nothing on stderr:
// `agy` reads an empty stdout as a fail-closed denial, and `ask` defers to its
// standard permission flow where `allow` would widen it. For any other payload an
// allow stays zero bytes.

process.removeAllListeners("warning");

void (async () => {
  type Scope = typeof import("../scripts/lib/worktree-claim/scope.ts");
  type Verdict = ReturnType<Scope["judgeDirectory"]>;

  let antigravity = false;
  let copilot = false;
  let matched = false;
  let plainShown = false;
  // The display of the tree that decided the answer, once one has been recognised (R44).
  let shown: string | undefined;

  // The single allow exit (R41).
  const allow = (): void => {
    if (antigravity) process.stdout.write('{"decision": "ask"}\n');
  };

  // The claim tool as the refusal of a checkout prints it (R9, #2566): forward slashes, and one shell word
  // in sh, zsh, cmd and PowerShell. Double quotes hold a path with a space; a path with `"`, `$` or a backquote
  // is single-quoted (literal in sh and PowerShell); a path with both kinds of quote, or a line break, is left
  // for the reader to quote.
  const claimTool = async (): Promise<string> => {
    const file = (await import("node:path")).join(__dirname, "..", "scripts", "worktree-claim.ts");
    const forward = process.platform === "win32" ? file.replaceAll("\\", "/") : file;
    if (!/["$`\r\n]/.test(forward)) return `"${forward}"`;
    if (!/['\r\n]/.test(forward)) return `'${forward}'`;
    return "<path to scripts/worktree-claim.ts, quoted by hand>";
  };

  // The refusal of R9, in the answer form of the payload shape.
  const refuse = async (display: string, plain: boolean): Promise<void> => {
    let checkout = false;
    try {
      checkout = (await import("../scripts/lib/version-root.ts")).isCheckout();
    } catch {
      checkout = false;
    }
    const head = `mempalace-git-guard: prohibited whole-tree operation in shared worktree '${display}' refused (Spec 0114 R2 / Spec 0153 R2). The command did not run.`;
    const note = plain
      ? " The directory is not a worktree of its own: it lies under '.worktrees/' in the main checkout, so run the command from the ticket worktree."
      : "";
    const hint = checkout
      ? ` To run it, take a claim through 'node ${await claimTool()} run --agent <name> -- <command>', which needs a clean tree (an empty 'git status'), and pass quoted text (commit messages, PR bodies) through a file with 'git commit -F' or '--body-file'.`
      : " This installation holds no claim tool, so it cannot take a claim here: run the command in your own terminal.";
    const message = `${head}${note}${hint}`;
    if (antigravity) {
      process.stdout.write(`${JSON.stringify({ decision: "deny", reason: message })}\n`);
    } else if (copilot) {
      process.stdout.write(
        `${JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: message })}\n`,
      );
    } else {
      process.stderr.write(`${message}\n`);
      process.exitCode = 2;
    }
  };

  try {
    // Stream read (`readFileSync(0)` throws EAGAIN on a non-blocking pipe and
    // EOF on a closed or console stdin on Windows). A failed read keeps what
    // was received. An interactive terminal is never read (R4).
    const chunks: Buffer[] = [];
    if (!process.stdin.isTTY) {
      try {
        for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
      } catch {
        // closed or unreadable stdin: fall through with what was read
      }
    }
    const rawPayload = Buffer.concat(chunks).toString("utf8");

    let payload: unknown;
    try {
      payload = JSON.parse(rawPayload);
    } catch {
      payload = undefined;
    }
    const root =
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : undefined;
    const present = (value: unknown): boolean => value !== undefined && value !== null;

    // R39: recognised from the payload bytes only, before anything else.
    const toolCall = root?.["toolCall"];
    antigravity =
      payload === undefined
        ? rawPayload.includes('"toolCall"')
        : typeof toolCall === "object" && toolCall !== null && !Array.isArray(toolCall);
    // R5 (#2566): a Copilot CLI payload names its tool and carries its arguments.
    copilot = root !== undefined && present(root["toolName"]) && present(root["toolArgs"]);

    // One segment of a `jq` path. An intermediate value that cannot be indexed
    // reads as absent (R5, R38(h)), as does `null`.
    const step = (value: unknown, segment: string | number): unknown => {
      if (typeof segment === "number") {
        return Array.isArray(value) ? (value[segment] as unknown) : undefined;
      }
      if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
      return (value as Record<string, unknown>)[segment];
    };

    // The first route whose value is selected by `jq`'s `//`: neither absent,
    // nor `null`, nor `false`. An empty string IS selected. A selected value
    // that is not a string is taken as its JSON text.
    const pick = (
      start: unknown,
      routes: readonly (readonly (string | number)[])[],
    ): string | undefined => {
      for (const route of routes) {
        let value: unknown = start;
        for (const segment of route) value = step(value, segment);
        if (value === undefined || value === null || value === false) continue;
        return typeof value === "string" ? value : JSON.stringify(value);
      }
      return undefined;
    };

    // The command: from the Copilot arguments of a shell tool, nothing for any other
    // Copilot tool or a Gemini tool other than the shell (R5), else the chain (R5).
    let command = "";
    const toolName = root?.["toolName"];
    if (copilot && typeof toolName === "string" && /^(bash|powershell)$/.test(toolName)) {
      let args: unknown = root?.["toolArgs"];
      let raw: string | undefined;
      if (typeof args === "string") {
        const text: string = args;
        try {
          args = JSON.parse(text);
        } catch {
          raw = text;
        }
      }
      command = raw ?? pick(args, [["command"]]) ?? "";
    } else if (
      !copilot &&
      !(
        root?.["hook_event_name"] === "BeforeTool" &&
        present(root["tool_name"]) &&
        root["tool_name"] !== "run_shell_command"
      )
    ) {
      command =
        pick(payload, [
          ["toolCall", "args", "CommandLine"],
          ["toolCall", "args"],
          ["tool_input", "command"],
          ["command"],
          ["tool_input"],
        ]) ?? "";
    }
    if (command === "") command = process.argv[2] ?? "";

    let cwd = pick(payload, [["cwd"], ["workspace_dir"], ["project_dir"], ["workspacePaths", 0]]);
    if (cwd === undefined || cwd === "") cwd = process.cwd();

    // R7: substring tests on the whole text, with the quirks of the shell
    // guard. The stash exemption never applies when a first-group phrase is
    // present and is satisfied by an allowed verb anywhere in the text.
    const wholeTree = [
      "git reset --hard",
      "git checkout -- .",
      "git checkout .",
      "git clean",
      "git worktree remove --force",
      "git worktree remove -f",
    ];
    const stashReads = ["list", "show", "pop", "apply", "drop"];
    const prohibited =
      wholeTree.some((phrase) => command.includes(phrase)) ||
      (command.includes("git stash") &&
        !stashReads.some((verb) => command.includes(`git stash ${verb}`)));
    if (!prohibited) return allow();

    matched = true;
    let scope: Scope | undefined;
    try {
      scope = await import("../scripts/lib/worktree-claim/scope.ts");
    } catch {
      scope = undefined;
    }
    if (scope !== undefined && scope.isClaimRun(command, process.platform)) return allow();

    // A failure on one directory: refused when its `.worktrees/` id is in the literal path, allowed otherwise (R44).
    const inline = (dir: string): Verdict | undefined => {
      const forward = process.platform === "win32" ? dir.replaceAll("\\", "/") : dir;
      const at = forward.lastIndexOf("/.worktrees/");
      if (at === -1) return undefined;
      const id = forward.slice(at + "/.worktrees/".length).split("/")[0] ?? "";
      return id === ""
        ? undefined
        : { kind: "claim", name: id, tree: undefined, display: `.worktrees/${id}` };
    };
    let dirs: string[] = [cwd];
    if (scope !== undefined) {
      try {
        dirs = [...scope.judgedDirectories(command, cwd, process.platform)];
      } catch {
        dirs = [cwd];
      }
    }
    for (const dir of dirs) {
      let verdict: Verdict | undefined;
      if (scope === undefined) {
        verdict = inline(dir);
      } else {
        try {
          verdict = scope.judgeDirectory(dir, process.platform);
        } catch {
          verdict = inline(dir);
        }
      }
      if (verdict === undefined || verdict.kind === "out") continue;
      if (verdict.kind === "plain") {
        shown = verdict.dir;
        plainShown = true;
        await refuse(verdict.dir, true);
        return;
      }
      shown = verdict.display;
      const { readClaimState } = await import("../scripts/lib/worktree-claim/claim-state.ts");
      const claim = readClaimState({
        env: process.env,
        cwd: verdict.tree ?? process.cwd(),
        ticket: verdict.name,
        platform: process.platform,
      });
      if (claim.state !== "claimed") {
        await refuse(verdict.display, false);
        return;
      }
    }
    return allow();
  } catch {
    // Before identification: allow silently (R10). After: refuse a recognised tree (R8, R44).
    if (!matched || shown === undefined) return allow();
    await refuse(shown, plainShown);
  }
})();
