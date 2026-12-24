# Step 4: linters

Select the scripts by the extensions in the changed-files list and run each on its matching subset of paths, from the repository root so the tools find the repository's own configuration (`.oxlintrc.json`, `.oxfmtrc.json`, `node_modules/.bin`):

```bash
node scripts/lint-markdown.ts <changed *.md files>
node scripts/lint-skill.ts <changed SKILL.md files>
node scripts/lint-python.ts <changed *.py files>
node scripts/lint-json.ts <changed *.json files>
node scripts/lint-typescript.ts <changed *.ts files>
```

`lint-markdown.ts` runs markdownlint. `lint-skill.ts` checks the SKILL.md frontmatter keys, the version bump against `BASE_REF` and the script citations; it requires only `name` and `description` of an extension skill (a path under `extensions/{core,library,org}/<name>/`), which has no per-component version, and every other skill needs all five keys; it parses the frontmatter with `js-yaml` when resolvable and with a line scan otherwise. `lint-python.ts` runs ruff or flake8 and flags a bare `print(`. `lint-json.ts` runs `JSON.parse` and a trailing-comma heuristic. `lint-typescript.ts` runs Oxlint (type-aware) and Oxfmt.

**Where a tool comes from.** The order differs by linter, and the code is the reference. `lint-markdown.ts` looks for markdownlint on `PATH` first, then runs the repository's own copy (`node_modules/markdownlint-cli`). `lint-typescript.ts` runs the repository's own copies first (`node_modules/oxlint`, `node_modules/oxfmt`), then the ones on `PATH`. A repository's copy is searched in the `node_modules` of the working directory and of each parent up to the git toplevel, never above it. A copy runs as the JavaScript entry that the package's `package.json` names in `bin`, with the Node binary, never through a shell and never as a `.cmd` file from the repository. The guard applies to any copy under a `node_modules` directory of the repository, whether it is found on `PATH` or in the repository: it is refused when git tracks anything under a `node_modules` directory (in any letter case, at any depth, a symbolic link named `node_modules` included) or when git cannot list its tracked files, because the pull request under review may have supplied it. `lint-skill.ts` loads `js-yaml` under the same guard, and only when it resolves from a `node_modules/js-yaml` directory. A skip always says which case it was: the tool is not installed, a copy on `PATH` was refused and why, the repository's copy was refused and why, or git could not list the files. Quote that reason in the verdict; a skip is never a pass. On Windows, `lint-markdown.ts` runs a `.cmd` shim from `PATH` through `cmd.exe` and refuses any argument `cmd.exe` would interpret; `lint-typescript.ts` does not run a `.cmd` or `.bat` shim from `PATH` and says so in its note.

`lint-skill.ts` reads the base version at `git merge-base <BASE_REF> HEAD`, so a base that moved on after the branch point does not fail a bump; without a merge-base it compares with `BASE_REF` and says so.

An untracked `node_modules` is trusted. If a pull request changed the manifest it was installed from, that install already ran the pull request's lifecycle scripts, so the linters add no exposure there.

A missing optional tool prints a note and exits `0`; `--require-tools` turns that into exit `3`, for every reason. An unreadable input exits `3` before anything is linted.

Exit `0` means no finding, `1` means findings, `2` means a usage mistake of yours, `3` means an input was unreadable or, with `--require-tools`, a tool is missing. Quote the stdout of any script that exited `1` verbatim in the verdict; do not paraphrase it.

Treat a missing optional tool as "tool unavailable, skipped" and say so in the verdict, never as a finding. `lint-typescript.ts` needs Node 24 or newer to run its `.ts` source: on an older Node the interpreter fails before the script can print its own `lint-typescript:` line, so a non-zero exit with no such line, or a Node version below 24, means the same: skipped.
