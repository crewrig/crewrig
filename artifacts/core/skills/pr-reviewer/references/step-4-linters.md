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

A missing optional tool prints a note and exits `0`; `--require-tools` turns that into exit `3`. An unreadable input exits `3` before anything is linted.

Exit `0` means no finding, `1` means findings, `2` means a usage mistake of yours, `3` means an input was unreadable or, with `--require-tools`, a tool is missing. Quote the stdout of any script that exited `1` verbatim in the verdict; do not paraphrase it.

Treat a missing optional tool as "tool unavailable, skipped" and say so in the verdict, never as a finding. `lint-typescript.ts` needs Node 24 or newer to run its `.ts` source: on an older Node the interpreter fails before the script can print its own `lint-typescript:` line, so a non-zero exit with no such line, or a Node version below 24, means the same: skipped.
