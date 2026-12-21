# Pre-push guard

<!-- crewrig-doc: section=reference nav_order=160 published=true title="Pre-push guard" -->

The pre-push guard is an opt-in native git hook that runs the fast tier of the
repository's CI checks on your changeset before `git push` sends anything. It
catches the cheap, deterministic failures (spec lint, Markdown lint, links,
path ownership, drift checks) in seconds instead of after a CI round trip.
It is a convenience, not a gate: CI stays authoritative (spec 0279).

## Enable it

Enablement is explicit and local. The repository setup scripts and
`task install-deps` do **not** enable it, because they also run for adopters
outside a development checkout.

```sh
task ci:hooks-install     # git config --local core.hooksPath .githooks
task ci:hooks-status      # print the current core.hooksPath
task ci:hooks-uninstall   # unset it, only if it is still .githooks
```

- Only the local configuration of this repository is written (`.git/config`,
  shared by its worktrees). Nothing is written globally or under your home
  directory.
- Both install and uninstall are idempotent. A second `install` reports
  `already enabled`.
- When `core.hooksPath` already holds another value, `ci:hooks-install` refuses
  and prints it. Pass `FORCE=true` to overwrite it.
- Outside a CrewRig checkout the tasks refuse with a non-zero exit.

## What runs

On `git push`, `.githooks/pre-push` resolves the checkout it runs in and calls
`task ci:pre-push`, which runs `node scripts/ci-pre-push.ts`. The wrapper:

1. Computes the changeset: the files that differ between `HEAD` and its
   merge-base with the target (`origin/main` by default), unioned over every
   ref being pushed. The checks use the same base: the wrapper hands them the
   merge-base commit SHA of `HEAD` and the target in `BASE_REF`, so when `main`
   advanced after the branch point, its new commits are not part of the checked
   diff and no rebase is needed (see *Choosing the base*).
2. Selects the capabilities of the **fast tier** whose `pull-request` `paths:`
   filter in `ci/capabilities/` matches the changeset. A capability
   without a path filter always runs.
3. Runs the matching `ci:<id>` tasks concurrently with a pool of
   `min(4, available cores)`. Each task's output is buffered and printed only on
   failure; a passing task prints one status line with its duration.

The hook and the wrapper remove every `GIT_*` variable from the environment of
the tasks (spec 0279 R21), because git exports `GIT_DIR` and other
repository-location variables to a hook.

The fast tier is the list in `ci/pre-push-tier.json`, a map from capability id
to its measured time in seconds. A capability is admitted only if it is
deterministic, needs no container, network or secret, and runs in at most 30 s
alone. The target is 60 s of wall-clock on a typical change (at most 20 files);
the wrapper prints a warning, without failing, when a run exceeds it.

### Measured cost

The commands of a capability no longer bundle the checkers' own self-test
suites (spec 0281): each bundling check `<id>` has a sibling `<id>-selftest`
capability with its own `paths:`, so the self-tests run only when the checker's
sources, tests or fixtures change. The fast tier lists 33 entries in
`ci/pre-push-tier.json`.

Measured on 2026-10-24 on a 10-core Mac (`uname -sr`: Darwin 25.6.0),
`ci:pre-push` run on a fixed branch of 16 changed files (8 `taskfiles/*.yml`
except `ci.yml`, plus 8 `docs/*.md`), median of 3 runs. CPU time is the rusage
of the whole run; the earlier table used a different method, so the CPU figures
are not comparable with it.

| Condition | Tasks | Wall-clock | CPU time |
|---|---|---|---|
| Ambient contention (load average 90 to 100 on 10 cores, concurrent agents) | 20 | 25 s (27.4, 25.1, 16.0) | 54 s |
| Same, plus a synthetic load of 20 CPU-bound `node` processes (cores x 2) | 20 | 25 s (25.6, 24.5, 25.3) | 50 s |
| Second changeset that also touches one checker source (`scripts/lib/spec-linter.js`), load average 70 to 120, one run | 23 | 67 s | not recorded |
| Idle machine, light contention, `node:24` Linux container | not re-measured | not re-measured | not re-measured |

- The machine never went below load average 70 during the session, so the idle
  and light-contention rows were not re-measured. The `node:24` container row
  was not re-measured either.
- The first cold run of the 16-file changeset took 51 s.
- The second changeset adds `lint-specs-selftest`, `component-drift-selftest`
  and `frontmatter` to the 20 tasks of the first, and the 60 s target is
  exceeded. The cause is `frontmatter` (27 s alone, kept whole) plus the
  selected self-tests, under heavy load. The target is met for a data-only
  changeset and missed when a checker and `lib/` sources change together under
  heavy load; use `git push --no-verify` when the machine is busy and let CI
  decide.

Capabilities measured alone on the Mac, check then self-test:

| Capability | Check | Self-test |
|---|---|---|
| `lint-specs` | 4 s | 22 s |
| `path-ownership` | 1 s | 16 s |
| `ratchet` | 1 s | 9 s |
| `host-safety` | 1 s | 6 s |
| `lint-typescript` | 5 s | 3 s |
| `check-taskfile-tree` | 2 s | 5 s |
| `check-taskfile-commands` | 1 s | 1 s |
| `docs-index` | 1 s | 2 s |
| `cli-matrix-fresh` | 1 s | 1 s |
| `component-drift` | 1 s | 1 s |
| `test-wiring` | 1 s | 3 s |

`frontmatter` stays whole at 27 s. Every other fast-tier capability is 6 s or
less. All self-tests are within the 30 s admission cap and sit in the tier.

### Capabilities that are not bundles

Spec 0281 R1 lists a candidate inventory; these three are examined and stay
unsplit, each for a stated reason:

- `frontmatter` is in the R1 candidate list. Every command it runs is a
  governance `--test` suite that validates artifacts, with no separate check
  command, so its suites are the check. This is the recorded exclusion.
- `markdown-links` runs one `--test` suite, `governance-suite-markdown-links`,
  which is the check.
- `check-comment-size` runs the guard on an under and an over fixture; the
  guard's self-test is its whole job.

The other fast-tier capabilities without a `--test` line (`repository-scan`,
`lint-markdown`, the `check-*` size and version guards, `check-ci-parity`,
`gitlab-ci-check`) have nothing to split. Bundles outside the fast tier, such as
`build-components-ts`, are a follow-up and out of scope for this slice.

### Choosing the base

The target is `origin/main` by default. Override it with
`CREWRIG_PRE_PUSH_BASE=<ref>`. The base the checks compare against is the
merge-base of `HEAD` and the target, handed to every check as a commit SHA in
`BASE_REF` (spec 0279 R8e). The wrapper prints one line naming it, for example
`ci-pre-push: base: 2b111db9e2a1, merge-base of HEAD and origin/main`. A branch
that is behind an advanced target therefore needs no rebase: the checks compare
it with the commit it was cut from, not with the new tip of the target. When the
target resolves but has no merge-base with `HEAD`, `BASE_REF` is the target name.
When the base cannot be resolved locally the wrapper prints a notice and runs
every capability of the fast tier; it never runs `git fetch` or any other
network command. CI is unaffected: CI never runs the wrapper, and a pull request
run passes its own `BASE_REF`.

### Draft pull requests and spec 0168 R1

Spec 0168 R1 is a merge gate: it fails while a spec's status is still
`draft`-like. Before a PR exists, a spec being pushed is necessarily in that
state, so the hook sets `CREWRIG_PR_DRAFT=true` for the spec linter task
(`lint-specs`) and the skill attestation task (`skill-evals-attestation`,
spec 0290 R52, where a `stale` attestation does not block). Every other rule
still applies.

## Before a pull request is ready

That relaxation holds only while the PR is a draft. CI reads a pull request
that is ready for review as ready, and then enforces what the push relaxed.
Run `task ci:pre-ready` and wait for it to pass before each of three acts
(spec 0279 R23(c)):

1. marking the pull request ready for review (`gh pr ready`,
   `glab mr update --ready`);
2. opening a pull request that is not a draft;
3. pushing to a pull request that is already ready for review.

`ci:pre-ready` runs the selection of `ci:pre-push` on `HEAD` (a manual run;
the hook's pushed refs are not read) with the same fast-tier checks, the same
pool and the same fail-closed cases. It differs in one way: no task receives
`CREWRIG_PR_DRAFT=true`, and an ambient value is removed from every task. A
spec still in `status: draft` and a `stale` skill attestation therefore fail
here, before the pull request exists or changes state. The task prints the
same status lines and timing summary as the push, names the failing ids and
exits non-zero. It needs no network and no forge access, and `.githooks/pre-push`
never calls it.

Evidence (#2414): 20 of the 21 fast-tier failures of 2026-12-01 to 2026-12-18
hit a pull request that was already ready for review; one hit the draft to
ready transition.

## Before an enqueue

The merge queue runs every Linux capability, while a pull request run skips
those its changed paths do not select. `task ci:queue-only` runs locally what
the queue adds (spec 0279 R24). `docs/merge-queue.md` (*Before you ask*) tells
an agent to run it before asking to enqueue.

It computes the queue members minus what the pull-request run selects for the
changeset, on the same merge-base basis as `ci:pre-ready` (the merge-base of
`HEAD` and the target, see *Choosing the base*). It reuses the selector CI
calls and adds no second one. An unresolved base fails closed: the complement
has no meaning without a diff.

```sh
task ci:queue-only -- --list      # print the plan, run nothing
task ci:queue-only                # run on the host
task ci:queue-only -- --linux     # run in a Linux container
```

| Option | Effect |
|---|---|
| `--list` | Prints the plan block (base, mode, tree, counts, one line per skip) and exits 0 without running a capability. With `--linux` it builds no image and starts no container. |
| `--linux` | Runs the capabilities in a Linux container (see below). Never chosen automatically: on a host that is not Linux with `docker` on the `PATH`, the plan prints a hint line. |
| `--jobs N` | Size of the pool. Default `min(4, available cores)`. |
| `--timeout S` | Seconds allowed to one capability. Default 900. At expiry it is `failed` with the reason `timeout`. |

Every line starts with `ci-queue-only:`. The plan block comes first. Then one
line per finished capability, `[<done>/<total>] ok <id> <s>s` or
`FAILED <id> <s>s`. A capability's full output goes to a log file under the
temporary directory, never to the console. For each failure, the task prints the
last 40 lines of its log and the log path. The summary reads
`<n> passed, <n> failed, <n> skipped, wall-clock <s>s (sum <s>s)`. Each
capability ends `passed`, `failed` or `skipped`, and a skip names its reason:

| Reason | A capability is skipped when |
|---|---|
| `windows-only` | Its id starts with `windows-`: only the queue runs it, from a Windows host. |
| `no-task` | `task --list-all --json` lists no `ci:<id>` task for it. `pr-scope`, `ci-result` and `push-dedupe` are in that state by decision (they read GitHub Actions context), and `runtime-foundations` until #2506 (its task would widen its `paths:` through the wildcard `scripts/*.ts` and breach the `script-entry` budget class); the detail line states the reason (`NO_TASK_REASONS` in `queue-only-judge.ts`). |
| `missing-tool` | A `requires.tools` entry is not on the `PATH` the task sees, or `yq` is not mikefarah's. With `--linux`, the image toolset is the reference. |
| `tool-version` | Host mode only: it declares a non-default `requires.yq` that differs from the host `yq`. `--linux` carries every pinned `yq`. |
| `runtime-version` | The `requires.runtime` is not met: a `node@M` below the Node floor needs exactly Node M, otherwise Node M or later; `python@X.Y` needs python3 X.Y or later. |
| `network` | Host mode only: its task needs the network or changes your own environment (`mempalace`, whose task runs `pip install`). |
| `shallow-history` | It needs `requires.history-depth: full` and the checkout is shallow. |
| `linux-only-suites` | Decided after the run: it exited 0 but printed the `NOTICE:` block of a golden suite that skipped itself off Linux, so a green exit checked nothing. |

Skips never fail the task. Exit 1 means a capability failed, or a fail-closed
case: an unresolved base, a missing `node_modules`, `task` not on the `PATH`, a
bad option, or a Docker failure with `--linux`.

Budget minutes. A docs-only diff still yields about 86 capabilities to run in
host mode, so run `--list` first to see the plan and its counts. Parallel
capabilities share one worktree, where CI gives each job its own checkout: the
task prints a notice, not a failure, for files a run changed. Ignored paths a host run creates (`build/`, `dist-*`) are removed at the end, with a notice, so they do not fail `lint-markdown` in the next `ci:pre-push`; `node_modules` and ignored paths that existed before are kept.

### Container mode

`--linux` works from any host with Docker, including a Linux one, and gives the
toolset of CI.

- The image is light: Ubuntu 24.04 with Node, `task`, every pinned `yq` and a
  short list of packages, built in two stages. Its platform is the Docker
  engine's native one: `linux/arm64` on Apple silicon, `linux/amd64` elsewhere.
  `CREWRIG_QUEUE_ONLY_PLATFORM=linux/amd64` (or `linux/arm64`) forces the other.
  The plan block prints `node: image <platform>, Node <version>`.
- Its tag, `crewrig-queue-only:<12 hex>`, derives from the text of the generated
  Dockerfile, so a changed pin is a new image. The image is built once per tag,
  never at `--list`.
- The container works on a private clone of the merge result of `HEAD` and the
  target (`HEAD` alone when the target is an ancestor), and runs `npm ci` at each
  run. Uncommitted changes are not in it, and the host tree is never written.
- One container serves the run, with one `docker exec` per capability, and it is
  removed on every exit path (success, failure, error, interruption).
- There is never a host fallback: no `docker`, an unreachable daemon, a failed
  build or a merge conflict exits 1 naming the cause. In this mode a golden suite
  that still skips itself is `failed` (`not-linux`), not skipped.
- The first build and `npm ci` need the network. An `amd64` image on an arm64
  engine is emulated: it is slow and gives false reds (the `packaging-modules-ts`
  golden fails under emulation and passes natively), so it is no longer the
  default (#2502). On an Apple-silicon Mac where the Node.js running the task is an x64 build under Rosetta, the host looks like x64 and gets the emulated image: set `CREWRIG_QUEUE_ONLY_PLATFORM=linux/arm64`. An unknown value of that variable is ignored with a warning.
- The Node.js of the image is pinned (`NODE_PIN`), and the queue resolves
  `node-version: 24` from the runner image, so the two can drift. To realign,
  read the `setup-node` lines (`Found in cache @ .../node/<version>`) of a green
  `merge_group` job log and copy that version, with its two digests from
  nodejs.org `SHASUMS256.txt`, into `NODE_PIN`. A native `arm64` run uses the
  same Node.js version as the queue, not the same CPU: it is evidence, not
  proof, and the queue remains the authority.

A green run is evidence, not proof. A host run on a host that is not Linux
cannot check the golden suites, and a container run differs from the queue in
some details. The queue remains the authority.

## Worktrees

`core.hooksPath` is shared by every worktree of a repository. The hook never
bakes in an install-time path: it runs `git rev-parse --show-toplevel` from the
directory git gives it and runs the checks from that checkout. A fresh worktree
without `node_modules` fails the push with `run task lint-bootstrap`; it never
passes silently.

## Floors and failure modes

- Node 24 or later (the hook tests `process.getBuiltinModule` first and names
  the floor when it is missing).
- Task 3.54 or later (every Taskfile declares `version: '3.54'`).
- `task` missing from `PATH`, a missing `node_modules`, an unreadable
  capability file or any internal error of the wrapper all block the push with
  a message naming the cause and the fix. The hook runs no `npm` command and no
  network command.
- A repository where `taskfiles/ci.yml` is absent (not a CrewRig checkout) is a
  no-op with a notice.

## Known failure: a damaged shared git config

Before this fix, git's `GIT_DIR` (the linked worktree's gitdir) reached the
tasks. A test fixture that ran git in a temporary directory then acted on the
real repository: it rewrote the shared `.git/config` (`core.bare = true`,
`user.name = Test`, `user.email = test@example.com`, `commit.gpgsign = false`)
and moved the worktree `HEAD`. After that, every git command failed with
`fatal: this operation must be run in a work tree`. Spec 0279 R21 fixes it by
scrubbing every `GIT_*` variable.

To repair an already damaged checkout, run these commands in the damaged
worktree:

```sh
git config --local core.bare false
git config --local --unset user.name
git config --local --unset user.email
git config --local --unset commit.gpgsign
git symbolic-ref HEAD refs/heads/<ticket-branch>
```

`core.hooksPath` stays as wanted (`task ci:hooks-status`). Afterwards,
`git config --list --local` should show no `core.bare = true` and no `user.*`.

## Escape hatch

`git push --no-verify` skips the hook. CI stays authoritative, so a skipped
hook only moves the failure to the pull request.

## Same on every CLI

The hook is native git, so it applies identically to Claude Code, Gemini CLI,
GitHub Copilot CLI and Antigravity CLI whenever they run `git push`. There is no
per-CLI script, hook file or wiring (see row 45 of the
[CLI matrix](cli-matrix.md)).

## Interface

| Item | Form |
|---|---|
| Wrapper | `node scripts/ci-pre-push.ts [--ready] [-- <remote> <url>]` |
| Pushed refs (stdin of the hook) | `CREWRIG_PRE_PUSH_REFS` (not read with `--ready`) |
| Base override | `CREWRIG_PRE_PUSH_BASE` |
| Hook management | `node scripts/ci-pre-push.ts hooks install\|uninstall\|status` |
| Entry tasks | `task ci:pre-push` (the push), `task ci:pre-ready` (before a pull request is ready, R23) |
| Queue-only run | `task ci:queue-only -- [--list] [--linux] [--jobs N] [--timeout S]` (before an enqueue, R24); the hook never runs it |

## Add a `ci:<id>` task

Each fast-tier capability `<id>` of `ci/capabilities/` has a task
`ci:<id>` in one of the group files `taskfiles/ci/<group>.yml` (flattened under `ci:` by
`taskfiles/ci.yml`; put the task in the file of its stage group, and keep every file
within 200 lines). The rule is that the task runs **exactly the
capability's command**, so the hook and CI cannot drift:

- Reuse an existing domain task through a colon-anchored call
  (`- task: :lint-markdown`), never an unanchored `- task: lint-markdown`.
  Commands the capability spells out are copied verbatim, with repository paths
  written `{{.REPO_DIR}}/...`.
- A new group file is included from `taskfiles/ci.yml` with `dir: ..`
  (`{ taskfile: ./ci/<group>.yml, flatten: true, dir: .. }`) so its tasks run from the
  repository root; `scripts/tests/ci-taskfile-dir.test.ts` fails when it is missing.
- Provisioning steps (`npm ci`, `npm install`) are not copied. Replace them with
  a precondition that fails with `Run: task lint-bootstrap`.
- Run `node scripts/check-ci-pre-push-parity.ts`. It normalises both sides
  (expands task calls, strips `{{.REPO_DIR}}/` and `{{.CLI_ARGS}}`, drops
  provisioning) and fails when they differ.
- To put the new task in the fast tier, measure it alone, keep it at or under
  30 s, and add its id and time to `ci/pre-push-tier.json`.

See [`docs/ci-reference-format.md`](ci-reference-format.md) for the capability
file format and [`DEVELOPMENT.md`](../DEVELOPMENT.md) for the Taskfile layout.
