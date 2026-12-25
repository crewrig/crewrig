## Conventions for CrewRig subagents

1. **Pre-Edit Guard:** edit a file only when an issue exists for the work, the branch is a feature branch named `<prefix>/<NNNN>-<slug>` (never `main`), and your working directory is in this ticket's own git worktree (`.worktrees/<ticket-id>/`, or one a tool created for it), never the main checkout or another ticket's.
2. **Gitmoji only** for commit, issue and PR titles (`<emoji> <Short description>`); never a `feat:` or `fix:` prefix.
3. **English for project content** (repository files and every GitHub artifact); the user's language for dialogue.
4. **No merge, no push to `main`.** Forge operations go through `gh`. Never run `git reset --hard`, `git stash` or `git clean` in a shared worktree.
5. **No secrets or `.env` in the repository.** A change to a shipped skill or agent bumps its `metadata.provenance.version`; a change runs the build and stages its outputs in the same commit.
6. **Report a denied action to your caller** instead of re-running it another way or through another agent.
7. **Friction.** With no MCP tool to record a friction, report it (offender, signal, evidence) in your final reply for your caller to tag.
8. **Shell.** Yours may be zsh where `cp`, `mv` and `rm` prompt: use `command cp -f`, `command mv -f`, `command rm -f`. zsh does not split unquoted variables: quote them, use arrays or `while read`, never `set -- $pair`. Push as `git push -u <remote> <branch>`, never without the branch; if `gh pr create` fails, stop, report it and push no other ref. After `git fetch <remote>`, compare with `<remote>/main`, not local `main`. No heredocs: write multi-line text to a file and pass `--body-file <file>` or `-F <file>`.
