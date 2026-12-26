---
name: harness-curator
description: 'Reads the friction tags that agents filed in the harness-friction wing, clusters them, and opens one evidence-backed feedback issue per cluster on the repositories named in the components'' provenance, after a health check of the wing. Also sweeps transcripts for untagged frictions (`--deep`) and runs on a schedule. Use when the user explicitly asks to curate, sweep or cluster frictions, to open the feedback issues, to check the health of the friction wing or to schedule the curator. Trigger terms: harness curator, curate frictions, friction wing, feedback issues, deep sweep. Not for tagging a single friction (harness-report) or for ordinary bug reports.'
type: skill
license: Apache-2.0
compatibility: Requires Node.js 24 or later, a forge CLI (setup-labels.ts uses gh, or glab for a GitLab --repo; --apply selects gh, glab, or tea per the target repository's forge and needs only the CLIs of its targets), and the mempalace Python package (pipx install 'mempalace>=3.12.0,<3.13').
metadata:
  provenance:
    canonical: "${CANONICAL_REPO}"
    feedback: "${CANONICAL_REPO}"
    version: "2.7.0"
claude:
  allowed-tools:
    - Read
    - Bash
    - Grep
    - Glob
  user-invocable: true
---

# Harness Curator

Closes the feedback loop: the frictions that agents tagged during real work become one descriptive issue per
cluster, on the repository that owns the offending component. The issue carries evidence, not a fix; the fix
lands later as a human-authored change that closes it.

## When to run it

Only on an explicit request: the user runs `/harness-curator`, asks what frictions the crew has accumulated,
asks for a deep sweep, or a schedule triggers it. During unrelated work, reaching for this skill means you are
off task.

## The script

Reading the wing through MCP would take thousands of calls, so a bundled script reads it with the MemPalace
Python library, parses every `FRICTION:` payload and clusters them. Run it from the installed skill directory as
`node <skill-dir>/scripts/curate.ts <options>` (the examples below write `node scripts/curate.ts`, run from that
directory); `node <skill-dir>/scripts/curate.ts --help` lists every option. It needs no CrewRig checkout.

Exit codes of `curate.ts`: `0` ok, `1` a usage error or an unhealthy `--check`, `2` python or MemPalace not
found, or a palace that cannot be read, `3` `--apply` without the authenticated forge CLI of a target (`gh`, `glab` or `tea`). A usage error prints
`Error:` or `Unknown option` on stderr, which tells it from an unhealthy wing. A missing or unreadable palace
("No palace found", "Backend open failed") is a failure in every mode, not an empty wing: a mistyped
`MEMPALACE_PALACE_PATH` gives the same answer as a machine with no palace. A palace that opens and holds no
friction exits `0`.

Test mode: `--from-stdin` reads a JSON list of drawers (`drawer_id`, `room`, `content`) instead of MemPalace,
so a dry run needs no server and no forge. `assets/sample-frictions.json` is a sample.

## Step 1: dry run and health gate

```sh
node scripts/curate.ts --check
```

It runs a dry run and prints `healthy` or `unhealthy`: exit `0` healthy, exit `1` when `skipped_malformed`
exceeds 25 percent of the drawers (`--max-malformed-ratio` moves the limit) or the unroutable clusters exceed
half of the qualifying ones (`--max-unroutable-ratio` moves the limit; `0` fails on any). A cluster that names
no canonical repository is parked: listed on a `parked:` line, never opened, and not a failure while the share
stays within the limit. An unhealthy wing means the filing source is rotten (payloads missing `writer_agent`
or evidence) or most clusters are unroutable; fix that before opening issues, so that the issues are not
opened blind or partial. To scope a run to dates, add `--since <YYYY-MM-DD>` and `--until <YYYY-MM-DD>`
(inclusive, on the drawers' `filed_at`, not with `--deep`) to `--check`, `--summary` and `--apply`; the gate and
the clusters then see only that window. Without `--check`, `node scripts/curate.ts --dry-run` (the default) prints the full JSON report: `stats`,
`clusters` (each with `cluster_key`, `target_repo`, `title`, `body`, `labels`, `frictions`), `skipped` and
`routing_failures`. Spot-check at least one `body` to see that it reads sensibly.

## Step 2: open the issues

Two equivalent paths; either way open one issue per cluster, because independent clusters deserve
independent triage.

- **The script:** `node scripts/curate.ts --apply` opens one issue per cluster through the forge CLI picked
  from the cluster's repository host (`gh`, `glab` or `tea`), with the three labels from the report.
- **By hand:** iterate the report and run `gh issue create --repo <owner>/<repo> --title <title> --body <body>
  --label <label>` per cluster (the `glab` and `tea` equivalents on GitLab and Gitea). Choose this when you
  want to enrich a body first. Forge access is CLI-only; the framework ships no forge MCP server.

### What the script decides

- A cluster is proposed at 2 or more reports (`--threshold`), or at 1 report of `severity: high`, which
  bypasses the threshold by design.
- The cluster key is the `subcategory`, else the room. The target repository is the most frequent
  `feedback` in the cluster, else the most frequent `canonical` (`--target-repo` forces one).
- Frictions that carry `package`, `extension` or `version` print them in the issue body. A friction is marked
  `possibly fixed` only when its `package` and `extension` are both set and the newest SemVer `version`
  reported in the run for that pair is strictly newer than every comparable version of that pair in its
  cluster; a missing or non-SemVer version is never flagged.
- Labels are `harness-feedback`, `room:<dominant room>` and `severity:<worst>`. The title carries a Gitmoji
  per dominant room (`tool` 🐛, `process` 📝, `behavior` 🚸, `format` 🎨, `prompt` 💬, other 🔧).
- A cluster with no resolvable `feedback` or `canonical` is a routing failure: it is reported with the legacy reason key `missing_canonical` (kept for compatibility, it covers both fields), parked and never opened blind.
- `--max-issues N` keeps the N highest-ranked clusters (severity, then size, then key) and `--dedup` decides each
  cluster against the `harness-feedback` issues of its key, open and closed. A cluster is skipped when a matching
  issue is open, or when a closed one cites every drawer of the cluster; a closed match alone never skips it. Each
  issue body ends with a `<!-- curator-drawers: <ids> -->` trailer listing the drawer ids it cites; an issue without the
  trailer is matched on its friction titles instead. With `--dedup`, the apply step also stamps `opened_as: <url>` on
  each cited drawer that lacks it, using the oldest citing issue, so a plain `--apply --dedup` run backfills existing
  drawers. Closing duplicate issues stays a manual step.

### Organization repositories

In an organization repository (distribution mode), a friction on an organization component carries the
organization's `feedback_repo` as its `feedback`, because the build wrote it into the component's marker. The target
rule above then sends the issue to `feedback_repo`, and a friction on a shipped library component, whose
`feedback` is the upstream repository, still goes upstream. The direct filing of `harness-report`
(`friction.ts forge`, when MemPalace is unreachable) follows the same rule. The forge CLI follows the host of the
target: `gh` for GitHub, `glab` for a GitLab project on gitlab.com, on a host named `gitlab.*`, or on a host listed in
`CREWRIG_GITLAB_HOSTS`. A project in a GitLab subgroup keeps its
whole path (`https://<host>/<group>/<subgroup>/<repo>`). On a self-managed GitLab whose host is not named
`gitlab.*`, set `CREWRIG_GITLAB_HOSTS` wherever the curator runs: without it the target is taken for Gitea.

### Labels must exist first

`--label` fails on a label the target repository does not have. Create the nine labels once per receiving
repository; the script is idempotent and safe to re-run after a vocabulary change:

```sh
node scripts/setup-labels.ts --repo <owner/repo>        # add --dry-run to preview
node scripts/setup-labels.ts --repo https://<host>/<group>/<repo>   # a GitLab project, subgroups included, through glab
```

A GitLab URL with a port or a `-` segment (a page of the project, not the project) is refused: the script exits `1` and contacts no forge. An explicit `:443` is the default port and is accepted.

A missing label shows up as a `failures:` entry of the run summary; create it and retry.

## Deep mode

```sh
node scripts/curate.ts --deep [--deep-window 1000]
```

It scans the most recent transcript drawers (default 500) with a fixed set of heuristic patterns and prints a
Markdown checklist of candidates grouped by pattern, for a human to triage. It never opens issues and
excludes `--apply`. To promote a candidate, tag it with the `harness-report` skill; it joins the next sweep.

## Scheduled mode

`node scripts/schedule-curator.ts --frequency weekly --hour 9` installs a recurring run of
`node scripts/curate.ts --apply --dedup --max-issues 5`: a launchd agent on macOS, a systemd user timer on Linux, a Task
Scheduler entry on Windows. A weekly job fires on Monday. `--dry-run` previews, `--uninstall` removes. It runs on
a user's machine, never in CI, because the MemPalace state is local. Run the same command by hand right after
filing a `severity: high` friction.

**Prerequisites**, checked in the environment the job will have before anything is registered (exit `1` names what
is missing): a Python that imports `mempalace`, a palace it can open, and the forge CLI of each target, logged in
with its own `auth login`. `node scripts/curate.ts --apply --preflight` makes the same checks alone, but in your
shell, so a token variable that the job will not have still counts there. A login that lives only in a token variable does not reach a scheduled job.

**What the job carries:** `PATH`, `CREWRIG_GITLAB_HOSTS` and the settings by which MemPalace picks its Python and
its palace. Install again after changing one. The connection settings of a remote MemPalace backend
(`MEMPALACE_QDRANT_*`, `MEMPALACE_PGVECTOR_*`, `MEMPALACE_MILVUS_*`) can hold a credential, so the installer
refuses to write them.

**What the job names:** this skill directory, by the path you started it with, and the current Node.js
interpreter. An update of the skill in place keeps it valid. Install again after removing that Node.js version.
There is one job per machine: with the skill in several CLIs, it names the copy that installed it last, and
installing from another copy replaces it. If that copy is removed, each run fails and files nothing: the error is in
the log that the installer printed, or, on Windows, only in the last result of the Task Scheduler entry.
`--uninstall` from any other copy removes the job.

With no copy of the skill left, remove the job by hand:

```sh
# macOS
launchctl unload -w ~/Library/LaunchAgents/io.crewrig.harness-curator.plist
rm ~/Library/LaunchAgents/io.crewrig.harness-curator.plist
# Linux
systemctl --user disable --now io.crewrig.harness-curator.timer
rm ~/.config/systemd/user/io.crewrig.harness-curator.timer ~/.config/systemd/user/io.crewrig.harness-curator.service
# Windows
schtasks /Delete /TN "\CrewRig\io.crewrig.harness-curator" /F
```

## Step 3: report the run

```sh
node scripts/curate.ts --summary
```

prints the counts as bullets: frictions read and skipped, clusters formed, proposed and parked, routing
failures and the proposed clusters. Post it, adding the issues opened with their links. Even a zero-issue run
is worth reporting: it tells the user the wing is healthy.

## Friction

If the curation led to a bad cluster, a wrong target or an unactionable issue, tag it with the
`harness-report` skill; the shared rule is in `references/shared-friction-reporting.md`.
