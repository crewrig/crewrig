---
id: "0315"
slug: org-build-setup-update-commands
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2288
version: 1.8.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Extends the refusal of an escaping link of R16 (delta-04) and R32 (delta-06) to `crewrig.config.toml`, after the security review of PR #2287 (finding S3, LOW, issue #2288). Pointers read at `origin/release/1822-distribution` @ `29cb372a` on 2026-12-11.

Evidence. `scripts/crewrig-cli.ts:44` calls `checkOrgDir` for `build`, `setup` and `update` before it dispatches; `scripts/lib/crewrig-cli/org-dir.ts:33-36` reads `path.join(dir, CONFIG_FILE)` with `fs.readFileSync`, which follows links and checks none. `build` reads the same file a second time: `compileOrganization` (`scripts/lib/crewrig-cli/compile.ts:67-83`, `roots.source` is the organization directory, no injected config) reaches `scripts/lib/build-components/main.ts:137` (`sourceDir = roots?.source`) and `:166` (`loadConfig(sourceDir, ...)`), then `scripts/lib/build-components/config.ts:57-65` (`joinRoot(..., "crewrig.config.toml")`, `isFile`, `readFileSync`, links followed); the placeholders are stamped into `dist/`. `setup` reads it through the same compile, then a third time: `scripts/lib/setup/steps-rules.ts:201-205` (`configDir: ctx.org?.dir ?? ctx.repoDir`) feeds `scripts/lib/setup/rule-stamp.ts:45` (`loadConfig(ctx.configDir, ...)`), and the values are stamped into the CLI rules home. `crewrig.config.toml` is not a row of `OVERLAY_CLASSES` (`scripts/lib/setup/org-roots.ts:46-69`), so `refuseEscapingLink` (`org-roots.ts:159`) never judges it. A committed `crewrig.config.toml -> <dotenv-style file outside the organization directory>` whose key names match core-rule placeholders thus leaks values into the CLI rules home (`setup`) or `dist/` (`build`); the messages leak too: `config.ts:69-71` echoes an invalid key and `toml-read.ts` echoes a repeated key name.

Cumulative effect: R4 of the parent is extended by R38 in one respect only, the check of the organization directory that every one of the three commands runs first: it now also refuses an escaping `crewrig.config.toml`. The meaning of "escaping" is that of R16 and R32, unchanged. Every other requirement and scenario of the parent and of delta-01 to delta-07 is unchanged, in particular the format of the file, the "missing" message for an absent file, and the checkout run.

## ADDED

**R38 (the configuration file is not exempt).** In a two-root run (`node crewrig build`, `setup` or `update`), `crewrig.config.toml` at the root of the organization directory SHALL be refused under the same rule as the overlay paths of R16 (delta-04) and R32 (delta-06): when it is, or passes through, a symbolic link (or a Windows junction) that resolves outside the organization directory. "Escaping" has the meaning of R16: the file itself or a link in its path counts, a dangling link is judged by the place it names, a link that loops is refused. The refusal SHALL happen at the organization-directory check of R4 of the parent, which every one of the three commands runs first, so before anything else is read or written: the command exits 1 with a message naming the path (control characters escaped), nothing is read through the link, and nothing is written (no `.gitignore` change in `build`, no `dist/`, nothing in the CLI homes for `setup`, no pull for `update`). A dangling escaping link SHALL be reported as the escaping-link refusal, never as "crewrig.config.toml is missing". A link that resolves inside the organization directory (for instance `crewrig.config.toml -> shared/crewrig.config.toml`) SHALL be accepted and read as a regular file; an absent file keeps its existing "is missing" message. A dangling link whose target stays inside the organization directory is not an escaping link: `refuseEscapingLink` accepts it, the read then fails, and the command exits 1 with the existing "is missing" message, as for an absent file. The check SHALL use the existing `refuseEscapingLink` of `scripts/lib/setup/org-roots.ts`; no second link check SHALL be added. The single-root (checkout) run is unchanged. Regression tests SHALL cover, in the suites that already cover links and junctions (`scripts/tests/crewrig-org-roots.test.ts`, `scripts/tests/crewrig-org-preflight.test.ts`): a POSIX symbolic link outside (refused, code 1, path named, nothing written), a link inside (accepted), a dangling escaping link (refused as escaping), and, where those suites already run a junction case, a Windows junction outside (refused).

### Scenario "setup refuses a configuration file linked outside"

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `/tmp/outside/secrets.env`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `crewrig.config.toml`, reads nothing through the link, and writes nothing into the CLI rules home or the rest of the CLI configuration.
```

### Scenario "build refuses a configuration file linked outside"

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `/tmp/outside/secrets.env`
When  the user runs `node crewrig build`
Then  the command exits 1 naming `crewrig.config.toml`, `.gitignore` is unchanged and no `dist/` is created or modified.
```

### Scenario "a link that stays inside the organization directory is accepted"

```text
Given an organization directory whose `crewrig.config.toml` is a symbolic link to `shared/crewrig.config.toml`, a regular file of the same directory
When  the user runs `node crewrig build`
Then  the command reads the file as it would a regular file and exits 0.
```

### Scenario "a dangling escaping link is refused, not reported missing"

```text
Given an organization directory whose `crewrig.config.toml` is a dangling symbolic link to `/nonexistent/outside/crewrig.config.toml`
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 1 naming `crewrig.config.toml` as an escaping link, prints no "is missing" line, and writes nothing.
```

### Scenario "a dangling link inside the organization directory is reported missing"

```text
Given an organization directory whose `crewrig.config.toml` is a dangling symbolic link to `shared/absent.toml`, a path inside the same directory
When  the user runs `node crewrig build`
Then  the command is not refused as escaping, exits 1 with the existing "is missing" message for `crewrig.config.toml`, and writes nothing.
```

### Scenario "an organization directory reached through a link is not refused"

```text
Given a regular organization directory `/real/org` with a regular `crewrig.config.toml`, and the command run with `--org-dir /link/org`, a symbolic link to `/real/org`
When  the user runs `node crewrig build`
Then  the command is not refused: the organization directory is resolved physically and only a link beneath it that leaves it is judged, so `crewrig.config.toml` is inside and the command exits 0.
```

### Scenario "a checkout run is unchanged"

```text
Given a CrewRig checkout (single-root run) whose `crewrig.config.toml` is a symbolic link to a file elsewhere
When  the maintainer runs the checkout build (`node scripts/build-components.ts`) or the checkout `setup` of the CLI
Then  the behavior is what it was before this delta: `loadConfig` of the repository root judges no link.
```

## MODIFIED

### R4 of the parent, the check of the organization directory

Original sentence:

```text
Before reading anything else, each command SHALL check that the organization directory exists, that it holds `crewrig.config.toml`, and that the file is valid TOML with the two string keys of 0314 R16.
```

Replacement:

```text
Before reading anything else, each command SHALL check that the organization directory exists, that its `crewrig.config.toml` is not an escaping link under R38 (delta-08), that it holds `crewrig.config.toml`, and that the file is valid TOML with the two string keys of 0314 R16.
```

The rest of R4 is unchanged.

## REMOVED

(none)

Out of scope.

- The format and content of `crewrig.config.toml` (spec 0314 R16).
- `sync-from-upstream` (`scripts/lib/sync-from-upstream/run.ts:43`), which runs on a checkout only.
- Ticket-pickup and any other overlay path: R16 and R32 already cover them.

Open questions.

(none)
