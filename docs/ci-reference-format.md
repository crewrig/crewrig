# CI capability reference format

<!-- crewrig-doc: section=reference nav_order=60 published=true title="CI capability reference format" -->

This document is the **normative description** of the shape of
`ci/capabilities/` — the platform-neutral CI capability reference
mandated by [spec 0047](../specs/0047-ci-capability-reference.md) and decided
in [ADR-0012](adr/0012-ci-reference-contract.md). It is contract **C1**: a
candidate reference is judged valid or invalid against the rules below, and a
further continuous-integration engine is supported by describing only its
mapping of these capabilities — never by altering a capability definition
(spec 0047 R7).

The traceability convention (**C2**) — how a pipeline job in any engine is
attributed to exactly one capability — is pinned in *Traceability* below,
with the exact, tested `yq` extraction expressions sub-spec C relies on.

## Purpose and scope

The reference is **one** platform-neutral enumeration of every
continuous-integration capability the project relies on, at the granularity of
one job. It is a *description*, not a generator and not a drift check:

- It does **not** generate any engine's pipeline — that is sub-spec B (#372).
- It does **not** check divergence between the reference and the engines —
  that is sub-spec C (#373). To run that check and reconcile what it reports,
  follow the [drift check runbook](runbooks/ci-drift-check.md).
- It does **not** execute any pipeline on a live engine.

It exists so that, before any engine's pipeline is derived or checked, there
is one agreed answer to "what does this project's CI do", independent of any
engine.

## File location and ownership

- **Path:** `ci/capabilities/` — one reference per repository, a directory of YAML
  files (see *Layout of `ci/capabilities/`* below).
- **Layer:** core, sync policy `strict` (upstream-owned; a local modification
  halts the upstream sync). Registered in
  [`docs/layers.md`](layers.md) and `.crewrig/core-paths.txt`.
- **Format:** YAML, chosen because `yq` (mikefarah) is already a CI dependency
  (`.github/workflows/build.yml`); no new validation toolchain is introduced.

## Layout of `ci/capabilities/`

The reference is a directory, not one file (spec 0309 R2, ADR-0021 amendment
2026-11). The old single file `ci/ci-capabilities.yml` no longer exists; a copy
left beside the directory fails the checks.

- **Group files.** A capability whose `group` field names a group lives in
  `<group>.yml` or, when the per-file limit requires it, in
  `<group>-<part>.yml`. The groups are `gate`, `modules`, `governance`,
  `extensions`, `integration` and `windows`.
- **Capabilities without a `group`** (the jobs of the standalone workflows)
  live in `standalone-<part>.yml`. They are never forced into a group file.
- **One file per capability id, content unchanged.** A capability's group is its
  `group` field, never its file name alone. Every file starts with one comment
  line (`# CI capabilities: group <group>[, part <part>] (format: ...)`) and
  `capabilities:`.
- **Reading order.** The shared reader returns files in the byte order of their
  names, and entries in file order within each file. Hand-authored files stay
  within the per-file limit of `scripts/tests/ci-file-limit.test.ts` (500 lines).

### The parts rule

`ci/capability-parts.json` fixes the placement. Per group (and `standalone` for
the capabilities without one) it lists ordered parts, each with `ids`, a list of
id globs; the first part whose glob matches takes the capability, and the last
part of a group is `*`, so a new id goes to its first matching part, else to the
catch-all. A group with a single part and no `part` name keeps the file name
`<group>.yml`. A part that holds nothing writes no file. `scripts/ci-split.ts`
applies the rule; a new capability is added by hand to the file the rule names.

### Generated GitLab output: no include split

`.gitlab-ci.yml` stays one generated file. No `include:` split per group is
applied (spec 0309 R4): generated files are excluded from the per-file limit by
their generated-file marker, so a split would add generated files for no
measured benefit. Both engines are checked alike; no gap is accepted for this
choice.

### The shared header (moved)

The comment that headed the single file is kept here once, not copied into each
file:

> Platform-neutral CI capability reference (spec 0047). One entry per
> continuous-integration job, identified by a stable `id` that IS the pipeline
> job's YAML key on every engine (contract C2). The shape is described normatively
> in this document (contract C1); the decision is recorded in
> `docs/adr/0012-ci-reference-contract.md`. Portable capabilities are generated
> into every engine's pipeline. Engine-specific capabilities carry an
> `exception` with evidence that the mechanism has no faithful equivalent on the
> other supported engines (spec 0047 R5); they are hand-authored, never
> generated. The reference DESCRIBES existing jobs; it generates nothing, runs no
> drift check and executes no pipeline.

## Capability entry schema

The reference is a YAML document with a single top-level key `capabilities:`
whose value is a **list** of capability entries. Each entry is a mapping with
these keys:

| Key | Required | Type | Constraint |
|---|---|---|---|
| `id` | always | string | The stable traceability identifier. Unique across the reference. Equals the pipeline job's YAML key (see *Traceability*). |
| `name` | always | string | Human-readable label for the capability. |
| `trigger` | always | list | One or more trigger objects (see *Neutral trigger vocabulary*). |
| `portability` | always | enum | `portable` or `specific` (see *Portability and exceptions*). |
| `exception` | iff `specific` | mapping | `{engine, evidence}` (see *Portability and exceptions*). |
| `command` | iff `portable` | list of strings | The business invocation command(s) that realize the job (see *Invocation command and execution requirements*). |
| `requires` | iff `portable` | mapping | The engine-agnostic execution requirement: `{runtime, tools, history-depth, install, yq}` (see *Invocation command and execution requirements*). |
| `env` | optional | mapping | Optional dictionary of job-scoped environment variable keys and string values (spec 0131). |
| `cache` | optional | mapping | The cache key-derivation **need**: `{files, env}` (see *Cache*). |
| `select` | optional | mapping | The shadow test selection `{mode: shadow, reads: [...]}`: the data-read audit of spec 0325 (see *`select` — the shadow test selection*). |
| `cache-guard` | optional | boolean | Whether the job's hermetic `node … scripts/<tool>.ts` commands are wrapped in the coarse `scripts/ci-cache-guard.ts` (default `true`). Set `false` when a command manages its own fine-grained cache (see *Cache*). |
| `changeset-gated` | optional | boolean | `true` marks a capability whose `command` list is executed by the exhaustive run (`changeset-coverage`, `scheduled` and `manual`; spec 0147 R21), regardless of what changed. It no longer feeds a pull-request-time fail-safe: path ownership is decided by `scripts/check-path-ownership.ts` (see *Path ownership and the exemption lists*). |

**Granularity — one capability is exactly one job (spec 0047 R1).** The steps
*inside* a job are an implementation detail of that one capability, **not**
separate capabilities. For example the former `check-components` job ran
roughly two dozen steps; it was one capability, not two dozen. A candidate
reference is not invalid for collapsing a job's steps into a single entry —
that is the required shape. Spec 0147 decomposes that one capability into
several focused, changeset-gated capabilities (each still exactly one job),
each with a `paths:` filter and a `changeset-gated: true` marker. Three
capabilities with no `paths:` filter complete the decomposition: the
`path-ownership` check, which runs on every change and fails when a tracked
file is owned by none of the focused capabilities and exempted by no list
(spec 0147 R11); the `repository-scan` capability, which is not
changeset-gated and runs the repository-wide scans on every pull request and
every push to `main` and `release/**` (spec 0251, see *What a capability's
filter must cover*); and the `changeset-coverage` exhaustive run, which
executes the commands of every changeset-gated capability on a schedule and on
demand, never on a pull request (spec 0147 R21).

## Neutral trigger vocabulary

Each `trigger` entry is a mapping with an `on:` kind drawn from a **closed**
set, optionally qualified by **portable filters**.

**Trigger kinds (closed set, spec 0047 R2):**

| Kind | Meaning |
|---|---|
| `push` | A push to a branch. |
| `pull-request` | A pull-or-merge request (the neutral name; GHA `pull_request`, GitLab `merge_request_event`). |
| `tag` | A tag push. |
| `scheduled` | A time-scheduled run. |
| `manual` | A manually or out-of-band initiated run. An issue/review comment (bot mention) is modeled as `manual`. |

A trigger whose `on:` kind is **not** one of these five makes the reference
invalid (see *Validity rules*, Scenario 2).

**Portable filters (normalized trigger attributes, spec 0047 R3):**

| Filter | Applies to | Meaning |
|---|---|---|
| `branches` | `push`, `pull-request` | The branch set the trigger qualifies on. |
| `paths` | `push`, `pull-request` | The path set the trigger qualifies on. |
| `tag-pattern` | `tag` | A glob qualifying the matched tag. Absent → matches any tag. |

`trigger` is a **list** so that a capability firing on both `push` and
`pull-request` (the real `build` / `lint-markdown` jobs) is **one** capability
with two trigger objects — not two capabilities. A filter key outside the set
above is invalid.

## Portability and exceptions

`portability` marks whether a capability crosses engines (spec 0047 R4):

- **`portable`** — faithfully expressible on every supported engine. Sub-spec
  B generates it into each engine's pipeline.
- **`specific`** — tied to a single engine. Hand-authored per engine; never
  generated.

Every `specific` capability **SHALL** carry an `exception` (spec 0047 R5):

| Field | Required | Meaning |
|---|---|---|
| `engine` | yes | The engine id where the capability lives (e.g. `github-actions`). |
| `evidence` | yes | A statement that the mechanism has **no faithful equivalent** on the other supported engines. |

`evidence` accepts any of: a **quoted sentence**, a **command + its output**,
or a **URL** — mirroring the gap-acceptance evidence discipline of
[`docs/cli-matrix-maintenance.md`](cli-matrix-maintenance.md). A `specific`
capability with **no** `exception`, or with an empty `evidence`, makes the
reference invalid (see *Validity rules*, Scenario 3).

**Bot-mention rule (spec 0047 R5).** A bot-mention trigger — an issue comment
or a pull-request review comment that dispatches an assistant (e.g. a
workflow started by an `@`-mention in a comment) — **SHALL** be treated as
engine-specific, **never** portable, regardless of how its `trigger` is
modeled.

**Windows capabilities (spec 0283 R9).** The 24 `windows-*` capabilities stay `specific` (GitLab has
no Windows runner) but carry `command: [task ci:<id>]` like every migrated capability: their GitHub
job is a checkout plus `./.github/actions/ci-job` on `windows-latest`, and the task lives in
`taskfiles/ci.yml`. `windows-hook-probe` keeps its own portable shape.

**Windows trap for adopters.** On `windows-latest` a Git Bash step puts its own `PATH` and `HOME` in
front of the proofs, and a bare `bash` can then resolve to the WSL stub (`C:\Windows\System32\bash.exe`,
"Windows Subsystem for Linux has no installed distributions"). For that reason `ci-job` runs the final
`task ci:<id>` step from `pwsh` on Windows; the other steps (gate, installs) stay `bash`.

## Invocation command and execution requirements

A `portable` capability is not merely *described* by the reference — its
pipeline on any supported engine is **derived** from the reference alone. Two
fields carry the derivable content: `command` (the work) and `requires` (the
environment that work needs). Both are mandatory on a `portable` capability
and absent on a `specific` one.

### `command` — the business invocation (spec 0047 R10)

`command` is the **list of business commands** that realize the job — the work
the job performs, distinct from any engine-specific setup boilerplate
(checkout, runtime install). It is a **list of strings** so that a capability
composed of several ordered steps (e.g. the former `check-components` ran
roughly two dozen shell-script invocations) stays **one** capability
with an ordered command list, never split into several — preserving the
*Granularity — one capability is exactly one job* rule above. A derivation maps
the list one-to-one onto the engine's step sequence (GitLab `script:`, a GHA
job's `run:` steps). Spec 0147 splits that one capability into focused
capabilities, each with a smaller `command:` list and a `paths:` filter.

- A `portable` capability **SHALL** declare `command` (spec 0047 R10). A
  `portable` capability with no `command` makes the reference **invalid** (see
  *Validity rules*, Scenario 5).
- A `specific` capability **SHALL NOT** be required to declare `command`
  (spec 0047 R11); its body stays hand-authored under its evidence-backed
  exception.

### `requires` — the engine-agnostic execution requirement (spec 0047 R12)

`requires` declares **the need, not the mechanism**: the runtime and version,
the additional tools, and the source-history depth the `command` needs to run.
The engine-specific setup boilerplate that *satisfies* the requirement (a
Docker `image`, a `before_script` tool install, a clone-depth flag) is produced
by the derivation and is **never stored in the reference** (spec 0047 R12).

The requirement is a closed-vocabulary mapping mirroring R12's own enumeration:

| Key | Type | Meaning | Example |
|---|---|---|---|
| `runtime` | string, or list of strings | The language runtime(s) and version, as `<name>@<version>`. A capability whose command genuinely needs more than one language (e.g. a job that runs both `bash`/`python3` test scripts and a `node --test` suite) declares each; the FIRST entry is the primary runtime the GitLab derivation bases the job's Docker `image:` on, and any further entry is installed alongside it via `before_script` (never replacing the image). | `node@22`, `python@3.12`, `[python@3.12, node@24]` |
| `tools` | list of strings | Additional tools the command needs on `PATH`. | `[yq]`, `[task]`, `[jq]` |
| `history-depth` | enum | `full` when the command needs the complete source history (e.g. a base-ref diff); omitted otherwise. | `full` |
| `yq` | string | The pinned yq version (a key of `ci/yq-pin.json`) the GitLab recipe installs and the GitHub `ci-job` `yq` input must equal; requires `yq` under `tools`. Omitted means `4.54.1`. | `"4.44.3"` |
| `tools` apt mapping | n/a | A `tools` entry that is an apt package (`tesseract`) maps to the GitHub `ci-job` `apt` input (`tesseract-ocr`); a secondary `runtime` entry `python@<x.y>` maps to the `python` input. Both are checked by `scripts/check-ci-parity.ts`. | `[task, tesseract]` |
| `install` | enum | The dependency provisioning the job input carries when `command:` is the single entry `task ci:<id>` (a migrated capability, spec 0283 R1): `ci` (`npm ci`), `install` (`npm install`), `omit-dev` (`npm ci --omit=dev --workspaces=false`) or `none`. Omitted means `none`. A not yet migrated capability keeps its provisioning lines as the first `command:` entries and omits the key. | `ci` |

Every sub-key is optional **inside** `requires`: a capability whose
command needs only POSIX shell may omit `requires`
entirely. What is *not* optional is consistency — a command that invokes a tool
or runtime it does not declare is rejected:

- A `portable` capability whose `command` needs a runtime or tool that the
  capability does not declare under `requires` makes the reference **invalid**
  (see *Validity rules*, Scenario 6). The execution requirement must be present
  before the capability is accepted as derivable (delta-02 Scenario 2).
- A `specific` capability gains no `requires` (R12 scopes the obligation to
  portable capabilities, consistent with spec 0047 R11).

### `env` — job-scoped environment variables (spec 0131)

`env` defines an optional mapping of environment variable keys to string values.
When declared on a portable capability, `scripts/build-ci.ts` emits them into the
job's `variables:` section in `.gitlab-ci.yml`, and `scripts/check-ci-parity.ts`
verifies that the environment variables are exhibited by the attributed GitHub Actions
job and matched on GitLab.

### `cache` — the cache key-derivation need (spec 0147 R6/R7)

`cache` declares **the need, not the mechanism**: which files and which
environment variables the job's cache key is derived from. It is a mapping with
two keys:

| Key | Type | Meaning |
|---|---|---|
| `files` | list of strings | The file paths/globs whose contents the cache key is derived from. A change to any of them invalidates the cache. |
| `env` | list of strings | The environment variable names whose values the cache key is derived from. May be empty (`[]`) when no env var feeds the key. |

The engine-specific cache syntax that *satisfies* the need — GHA
`hashFiles(...)` in an `actions/cache` key, GitLab `cache:key:files` — is the
**mechanism** and is **never written into the reference** (the R12
need-vs-mechanism boundary). The portable `scripts/ci-cache-guard.ts` is the
real correctness gate: it recomputes a content-addressed key from the declared
`files` + `env` and re-executes on a miss even if the engine cache restores a
stale directory. `scripts/check-ci-parity.ts` asserts the engines' cache key
inputs agree **semantically** with the reference's `cache.files` (same declared
inputs, not string equality).

Because a cache hit skips the guarded command, `cache.files` of a cache-guarded
check covers the same set of files as its trigger filter (see *What a
capability's filter must cover*, the cache corollary).

By default, when a capability declares `cache:`, `scripts/build-ci.ts` wraps
each hermetic `node … scripts/<tool>.ts` command in `scripts/ci-cache-guard.ts` so a
cache hit skips re-execution. A capability MAY set `cache-guard: false` to
opt out of that coarse wrapping — used when a command manages its own
fine-grained, content-addressed cache, so that the coarse key neither
invalidates it needlessly nor skips it. With `cache-guard: false`, the command
is emitted bare (identical to the GitHub Actions step) while the engine
`cache:` block is still emitted, so the engine cache persists the command's own
cache directory across runs. An illustrative entry (not an entry of the
reference):

```yaml
  - id: self-caching-check
    cache:
      files: ["scripts/lib/**"]
      env: []
    cache-guard: false
    command:
      - node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/some-self-caching-check.ts
```

Which capabilities currently use the opt-out is read from the reference
itself (`grep -rn 'cache-guard:' ci/capabilities/`); this document does
not list them, so the list cannot go stale here.

A command that matches the wrapped-command pattern of `scripts/lib/build-ci/render-job.ts` is wrapped whatever it is,
including a stray-scanned suite command; the two guards then nest, the cache
guard outside and the scan inside (see *Stray scan of registered test suites*).

### Capability-level `paths` (spec 0283 R3)

A capability entry MAY declare a capability-level `paths:` list, next to
`trigger:`. It is the one authority for the path set of the capability:

- **Inheritance.** A `pull-request` trigger that declares no `paths:` of its own
  takes the capability-level list. A trigger-level `paths:` stays accepted and
  wins. Other trigger kinds never inherit, and a `push` trigger inherits nothing
  (see *Push form*).
- **Effective path set.** The effective path set of a trigger is its own
  `paths:`, else the capability-level `paths:` for a `pull-request` trigger,
  else none, and a trigger with none is an unfiltered event. Every
  reader of the reference uses this one rule (the parity harness, the pre-push
  selection, the path-ownership check and the GitLab generator).
- **Generated paths.** A pull-request path that ends with the comment `# gap` was added by the glob gap listing
  (`scripts/test-select-replay.ts --gap-globs --write`), which may remove it again; a path without it is written by hand and
  no tool changes it. The comment is not part of the value, so no reader of the reference sees it. Do not add or remove it
  by hand ([`test-selection.md`](test-selection.md#generated-paths-spec-0325-r21), spec 0325 R21).
- **`cache.files` default.** When `cache:` is declared without `files:`, the
  capability-level `paths:` is the key file list. An explicit `cache.files:`
  wins.
- **No `paths-ignore:`.** The reference has no exclusion form. A
  capability-level `paths-ignore:` is rejected by the generator and reported as
  a reference-validity error by the parity harness, and a trigger-level one is
  already outside the filter keys above.
- **Conversion.** The reference was converted once, mechanically, by the committed
  one-shot `scripts/convert-ci-paths.ts`: a capability whose `pull-request` and `push`
  lists were identical carries one capability-level `paths:`; a capability whose two
  lists differ keeps trigger-level lists; `cache.files` was dropped only where equal
  to the paths. The conversion was proven equivalent against a frozen snapshot, since deleted
  with the `dorny/paths-filter` removal. `scripts/tests/ci-paths-push-trigger.test.ts` holds
  the reverse invariant of the push form: the `push` path set of every `ci-job` job of
  `build.yml` is empty (spec 0309 R1(d), R6).
- **Push form (spec 0309 R6).** On a push to `main` or `release/**` every
  capability with a `push` trigger runs with no path filter, on both engines, whatever
  the push changed. A `push` trigger therefore inherits no capability-level `paths:`: the
  capability-level list is the pull-request filter only, beside an unfiltered `push`
  trigger of the same capability. A `push` trigger that declares `paths:` of its own is a
  filter and needs a `side-effect` entry in the exemption file. The parity reader, the
  runtime gate and the generator read this one meaning; the generated GitLab push rule has
  no `changes:`. Standalone workflows under `.github/workflows/` carry no `paths:` or
  `paths-ignore:` on `on.push` either, unless the file is exempted. At the time of this
  change, 124 of the 135 capabilities have a `push` trigger: one push to `main` starts 123
  GitHub jobs (`pages-deploy`, which kept its own push filter, was not counted; issue #2321 removed it) and 99 GitLab jobs.
- **Exemption file `ci/push-main-exemptions.txt`.** One `kind<TAB>id<TAB>reason` line per
  entry, reasons non-empty, printed in full by the wiring test. `no-push` names a
  capability with no `push` trigger on those branches (pull-request-only, scheduled, tag- or
  release-only, engine-specific). `side-effect` names a deploy or publish capability that
  must not run again on every push and keeps its push filter (none today); it is
  rejected for a capability whose task closure reaches a test under `scripts/tests/` or a
  `check-*` script. A stale entry fails.
- **Wiring test.** `scripts/tests/ci-push-unfiltered.test.ts`, run by the `ci-push-unfiltered`
  capability over `scripts/lib/ci-push/`, asserts offline cases (a) to (h) of delta-02 R6 on
  the reference, the workflow files, `.gitlab-ci.yml` and the exemption file, and the
  regression for `skill-size-budgets.test.ts` (R7).
- **Cache invariance (h).** `cache.files` defaults to the capability-level `paths:` and never
  falls back to a trigger, so moving the list off a push trigger leaves the effective
  `cache.files` and `cache.env` of every capability, and the GitLab `cache:key:files` output,
  unchanged; the wiring test asserts it on a fixture.

The GitLab generator emits a list that appears twice in one job (the two rules'
`changes:` lists, or the cache key `files:` equal to them) once under a YAML
anchor and then by alias. Anchor names are built from the job id and are unique
per job. The parity reader resolves such aliases through the `resolve` accessor
of `scripts/lib/yq-accessors`.

### `select` — the shadow test selection (spec 0325 R1, R4)

An optional mapping `select: {mode: shadow, reads: [<glob>, ...]}` records the
data-read audit of a capability. On a pull request, the `shadow` block of
`paths-plan` (`scripts/ci-paths-gate.ts --all`) selects the capability when a
changed file lies in the import closure of one of its entries, matches one of
its `reads` globs, or when its own definition changed. `select` does not change
the job decision: `paths:` still decides, `selected` is unchanged, and the build
(`scripts/build-ci.ts`) ignores the key, so the generated `.gitlab-ci.yml` does
not change because of it.

- `reads:` is required. `reads: []` is allowed for a capability that reads no
  repository data beyond its imports. No default is inherited from `paths:`.
- `mode:` must be `shadow`. `mode: closure` is refused: no tier grants the
  closure authority (spec 0325 R17); a grant is an amendment under R18.
- The keys are `mode` and `reads` only, and the key is declared once. Each
  `reads` entry is a glob that `scripts/lib/glob-engine.ts` supports.
- A capability without `select` is still shadowed, with the reason `unaudited`.
- The flow form `select: {mode: shadow, reads: []}` and the block form parse
  alike; the validity rules are in `scripts/lib/ci-parity/select-field.ts`.

### `group` — the stage of a job on both engines (spec 0287 R11, R15)

An optional scalar naming the stage of the capability: one of `gate`, `modules`,
`governance`, `extensions`, `integration`, `windows`. It is the single source of
truth for the callee workflow file `.github/workflows/_ci-<group>.yml` that holds the
job on GitHub and for the `stage:` of the generated job on GitLab. A capability run
on the GitHub engine by `build.yml` or a `_ci-*.yml` callee MUST carry it; the
parity check fails on a missing group, on a value outside the six names, and (once a
`_ci-*.yml` exists) on a job whose file does not match its group. The generator emits
`stages:` in the order above and `needs: []` on `windows` jobs only.

Accepted gap: GitLab stages are sequential barriers, so `modules`, `governance` and
`extensions` run one after the other there, whereas GitHub runs them in parallel after
`gate`. Only `windows` is exempt. GitLab wall-clock is not an objective and the output is
verified by the generator equality check, not on a live runner.

### GitLab generation

The GitLab pipeline generator `scripts/build-ci.ts` (spec 0048) is the
reference's consumer: it reads `command` + `requires` for every `portable`
capability and produces `.gitlab-ci.yml` at the repo root. For each capability
it emits one job keyed by the capability `id` (the C2 primary path below), with
`requires` translated into the GitLab setup boilerplate — `runtime`'s FIRST
entry → `image:`, any further `runtime` entry AND every `tools` entry →
`before_script:` installs, `history-depth: full` →
`variables: { GIT_DEPTH: "0" }` — and `command` becoming the job's `script:`.
`requires.install` becomes the matching provisioning line at the end of `before_script:` (after the tool installs), and a migrated capability's `script:` is the single `task ci:<id>` entry. The GitHub Actions `ci-job` step must pass an `install` input equal to `requires.install` (omitted means `none`; the action's own default is `omit-dev`, so a job relying on it fails the parity check when the reference omits the key). The boilerplate is the generator's own output; it is never written back into
the reference (the R12 need-vs-mechanism boundary). Engine-specific
capabilities are skipped with no placeholder (spec 0048 R4), and the existing
GitHub Actions workflows are **not** regenerated (spec 0048 R5) — they stay
hand-authored and are only *described* here.

## Path ownership and the exemption lists

Spec 0147 replaces the former pull-request-time fail-safe (a
roughly 40-minute full suite whenever a changed file fell outside every
focused `paths:` set) with a static check that costs seconds, and keeps the
full suite as an exhaustive run. This section is the normative description of
that mechanism.

### The rules

- **Ownership.** A tracked file is *owned* when it matches a glob in the
  `paths:` of any `pull-request` trigger of any capability in
  `ci/capabilities/`. A `push`-only `paths:` confers no ownership, and a
  capability with no `paths:` filter confers none either (it runs on every
  change, so it owns nothing in particular).
- **Evaluation.** `scripts/check-path-ownership.ts` evaluates **every** tracked
  file (one `git ls-files -z`), reads the `paths:` from the reference at check
  time (no embedded copy), and depends on no base ref, merge-base or
  CI-provided revision variable (R12, R13).
- **Exemption.** A file that no check exercises is declared in
  `ci/path-ownership-exemptions.txt`, one `<glob><TAB><reason>` entry per line;
  blank lines and `#` lines are ignored (R14). An exemption is used only for a
  file that no check exercises, or that a capability with **no** `paths:`
  filter exercises on every change (the reason then names that capability);
  it is never used to silence a file that a `paths:`-filtered capability
  exercises, which belongs in that capability's `paths:` (R17).
- **Failure.** The check exits `1` when a tracked file is neither owned nor
  exempt, listing each file and naming the two remedies: extend the `paths:`
  of the capability whose checks exercise the file (and mirror the glob in that
  job's GitHub path filter), or add a reasoned entry to the exemption list
  (R15). It also exits `1` on an entry with an empty reason or a line without a
  TAB, and on a *stale* entry, i.e. a glob that matches no tracked file (R16).
  An entry whose every match is also owned is *redundant*: it is reported
  with a `note:` line and never changes the exit code. Exit `2` is a wiring
  fault (unreadable or malformed reference, an unsupported glob, no `git`).
- **Success.** The check prints `path-ownership: OK: evaluated <N> tracked
  files, owned <O>, exempt <E>` and exits `0` (R18). A file both owned and
  exempt counts as owned, so `O + E = N`.

### What a capability's filter must cover (spec 0251)

`path-ownership` proves that some filter owns each tracked file. It never
proves that a check reacts to a change of the files it reads. That gap let a
violation pass green on its own pull requests and fail on a later, unrelated
push (the `check-no-machine-paths.ts` incident fixed by #1503 and #1505).
Spec 0251 R14 closes it with the following trigger rule.

- **A check with a finite input.** A check whose input is a known, finite set
  of files is triggered by a `paths:` filter that covers every file of that
  set. The set includes every helper the check sources, imports or executes,
  directly or transitively, because a change to a helper changes the check's
  verdict as surely as a change to its data. For a drift check, the set also
  includes every committed output the check compares against its sources.
- **A check with an unbounded input.** A check whose input is the whole
  repository, or a set of files that cannot be listed in advance, runs in a
  capability with no `paths:` filter. In this repository that capability is
  `repository-scan`. It runs `scripts/check-no-machine-paths.ts`,
  `scripts/check-markdown-links.ts` and `scripts/check-core-paths.ts` on every
  pull request and every push to `main` and `release/**`, and runs no test
  suite, so that the cost added to every change is that of the scans alone.
- **The exception: a shipped-source scan.** A fast check that reads only the
  source trees shipped to the host CLIs (such as `artifacts/`, `config/` and
  `extensions/`), with no test suite and no dependency installation, may run in
  `repository-scan` although its input is finite (spec 0251 R3 and R14). Today
  the only one is `scripts/check-cli-tool-names.ts`. Any other check with a
  finite input keeps its `paths:` filter.
- **The cache corollary.** When the check is cache-guarded (its capability
  declares `cache:`), `cache.files` covers the same set as the trigger filter.
  Otherwise a change to an uncovered file starts the job, produces the same
  cache key, hits the cache, and skips the check.
- **No catch-all filter.** A `**` glob is never the way to make a check run on
  every change: it makes every tracked file count as owned, and
  `path-ownership` could then never find an unowned file. Use a capability
  with no `paths:` filter instead.

### What the matcher implements

The check ships its own small matcher (`scripts/lib/glob-engine.ts`) rather
than the shell's `[[ == ]]`, whose `*` crosses `/` and whose `**/` requires a slash
(R13). It implements exactly:

| Form | Meaning |
|---|---|
| `*` | Zero or more characters other than `/`. |
| `**/` | Zero or more directory levels, including none. |
| trailing `**` | Everything below the preceding directory, at any depth. |

Dotfiles are matched like any other name. Every other syntax fails closed
with exit `2`: any of `{ } [ ] ( ) ? +`, a leading `!`, `/` or `./`, and a
`**` that is not a whole path segment (for example `a**b`). A future `{a,b}`
or `[x]` in a `paths:` is therefore a loud failure and never a wrong answer.

`?` and `+` are rejected because the engines do not agree on them:
`picomatch` (the engine behind the retired `dorny/paths-filter` jobs) reads `?` as one
character, whereas GitHub's native workflow-level `on.pull_request.paths`
matcher is recalled to give `?` (zero or one of the preceding character) and
`+` (one or more) regex-like meaning. That recollection is an **assumption to
verify** against GitHub's filter documentation; it has not been re-fetched.
No `paths:` or `cache.files` glob in the reference uses either character today,
so the rejection costs nothing and the question stays moot: the path-filter
comparison (see *GitHub path filters are compared*) never interprets a glob, it
compares spellings.

**What is verified and what is assumed.** The matcher was cross-checked
against `picomatch@4` with `dot: true` (the engine behind the GitHub path
filter) on every (glob, tracked file) pair formed by the distinct `paths:` and
`cache.files` globs of the reference and the tracked files: no difference
(measured at implementation on 245 globs and 1,518 tracked files, i.e. 371,910
pairs; the counts are a point-in-time record, not maintained). Its
equivalence with GitLab `changes:` matching is an **assumption to verify**,
not a claim: GitLab may treat a `**` that is not followed by `/` like `*`,
which would make `dir/**` own one level only on GitLab. The trailing-`**` form goes beyond the two rules R13 states and rests
on the `picomatch` cross-check alone.

### The exemption lists

- **Core list** `ci/path-ownership-exemptions.txt`: a core-layer path,
  registered in `docs/layers.md` and, as `strict`, in
  `.crewrig/core-paths.txt` (R24). Because it is `strict`, an adopter edit
  halts the upstream sync.
- **Organization overlay** `ci/org/path-ownership-exemptions.txt`: read in
  addition to the core list with the same format and hygiene rules (R14 to
  R17); absent is not an error. `ci/org/` is `excluded` from sync, so the
  overlay never flows back upstream. The check evaluates the overlay like any
  tracked file, so an adopter MUST list the overlay in itself (first line of
  the file): `ci/org/path-ownership-exemptions.txt<TAB><reason>`. An implicit
  exemption of the two list files was rejected because the spec does not state
  it.
- **Stale core entries, present remedy.** An adopter that removed a file the
  core list exempts gets a red `path-ownership` (R16 fails an entry that
  matches no tracked file, and the core list is `strict`, so the adopter
  cannot edit it). Seven exempted files are in no `core-paths.txt` entry, so
  adopters are free to delete them: `.oxfmtrc.json`, `.oxlintrc.json`,
  `tsconfig.json`, `crewrig.config.toml.template`, `config/*.md.template`,
  `config/claude/settings.json.template`, `.agents/settings.local.json.example`.
  Until the spec grows a better answer, **the remedy is to restore the file,
  even as an empty placeholder.** The gap in the requirements (the overlay
  cannot neutralise a core entry) is routed to the deferred-findings ledger
  ([#961](https://github.com/crewrig/crewrig/issues/961), see
  `docs/retroactive-loop.md`) for a later spec delta.

### The exhaustive run

`changeset-coverage` is a portable capability with `scheduled` and `manual`
triggers and no `pull-request` trigger. It runs
`scripts/ci-changeset-coverage.ts`, which executes the `command` list of every
`changeset-gated: true` capability unconditionally. It computes no diff and
resolves no base ref. It exits `1` when any command failed and `2` when `yq`
or the reference is missing. Its regression test,
`scripts/tests/ci-changeset-coverage.test.ts`, stays on the pull-request path
through the separate `changeset-coverage-test` capability (no `paths:`
filter).

The exhaustive run scans strays too. It executes each reference command with
`eval`, and every registered suite command is declared in the scanned form
(see *Stray scan of registered test suites*), so the daily run checks every
suite for strays through the commands it already runs, with no extra code.
`check-test-strays.ts` was not diff-scoped: it executed no suite and
formerly only ran `bash -n` over the suites (spec 0170 R9), so the exhaustive
run adds nothing for that command and needs nothing from it.

| Engine | `scheduled` | `manual` |
|---|---|---|
| GitHub Actions | Dedicated workflow `.github/workflows/changeset-coverage.yml`, `on.schedule` (daily, `17 3 * * *` UTC). A scheduled run uses the default branch `main` (GitHub behaviour, assumption to verify on the first run). | `workflow_dispatch` on the same workflow. |
| GitLab CI | The generated job carries `rules: - if: '$CI_PIPELINE_SOURCE == "schedule"'`; the schedule itself is a CI/CD pipeline schedule created outside the pipeline file. | The generated job ends with `- when: manual`. |

A dedicated workflow file is used on GitHub because a `schedule:` trigger on
`build.yml` would start every one of its jobs on the cron. A failure is a
red workflow run or pipeline on the ref it ran against; it is never reported
only in a log (R22).

A red scheduled run is also reported to a human (spec 0284). The `alert` job of
that workflow runs `task ci:alert-scheduled-failure` when the gated job fails on
the `schedule` event only, never on a manual dispatch. It opens one issue titled
`Scheduled run failed: <workflow name>` whose body starts with the marker
`<!-- crewrig:scheduled-failure workflow="<workflow name>" -->`, or comments on
the open issue carrying that title and marker. The job is the `specific`
capability `alert-scheduled-failure` (exception engine `github-actions`, no
GitLab job): the neutral format has no failure-conditional construct, and
GitLab adopters rely on GitLab's native pipeline-failure notification to the
schedule owner. `alert-scheduled-failure-check` guards the wiring.

### Operational prerequisites

These four items live outside the repository's files; they are recorded here
and in the body of the pull request that introduced the check.

1. **GitHub schedule.** Nothing to configure: the cron is in the workflow
   file. The file must be on `main` for `workflow_dispatch` to be offered; a
   manual run on a `release/**` branch needs the file on that branch too (merge
   `main` into it). Both are GitHub behaviours to verify in the first run.
2. **GitLab pipeline schedule.** The maintainer of an adopting GitLab project
   creates a CI/CD schedule with **target ref `main`**: a GitLab schedule runs
   on the ref in its definition, and the neutral `scheduled` kind has no branch
   attribute. In this repository the generated `.gitlab-ci.yml` is produced and
   drift-checked but not executed on a live GitLab, so this item is
   documentation here, not an action.
3. **Required status check on `main-protected`.** A repository admin adds
   `path-ownership` to the ruleset `main-protected` **after** the change
   merges to `main` (adding the context before the job exists would block every
   PR). A check that can never be skipped but is not required can still be
   ignored at merge. Pull requests into `main` that were opened before the
   context was added must be brought up to date (`gh pr update-branch`, or a
   rebase on `main`) so that the job runs on them; until then the context
   waits for a job that the old branch does not have.
4. **Required status check on `release-protected`, deferred.** The admin adds
   `path-ownership` to ruleset `release-protected` **only once `main` (with
   this change) has been merged into every live `release/**` branch** and the
   job is confirmed to exist there (the branch's `build.yml` shows
   `path-ownership:`, or the sync pull request shows a green `path-ownership`
   run). Before that, the release branch has no such job, so a required context
   would never report and every pull request into that branch would wait
   forever. Cost of deferring it indefinitely: unowned files can accumulate on
   the release branch unchecked and surface only at the release-to-`main`
   merge, where the check finally runs on the combined tree.

### GitHub path filters are compared

The check reads ownership from the reference, but the GitHub trigger of each
job is hand-written. `scripts/check-ci-parity.ts` therefore compares, for every
portable capability that has an attributed GitHub job, the reference `paths` of
its `pull-request` and `push` triggers with the path filter GitHub applies to
that job (spec 0049 R12 to R24; the `push` half is superseded by the unfiltered push form
above, so a push trigger is compared as unfiltered). A glob added to the reference and
forgotten in the workflow, or the reverse, is a failure of the harness, not a
silent gap.

**What is compared.** `on.pull_request.paths` and `on.push.paths` of the
workflow file that holds the job, each compared separately with the `paths` of
the matching reference trigger (dedicated-workflow filter). A job that uses
`ci-job` with its own id and whose workflow declares no `paths` has no
GitHub-side list: the runtime path gate reads the reference. A plain-step job of
one of the four later-stage callees (`_ci-modules.yml`, `_ci-governance.yml`,
`_ci-extensions.yml`, `_ci-integration.yml`) whose job-level `if:` carries the
selection predicate of spec 0287 R28 has none either, since the planner selects
it from the reference: the check requires its single
`contains(inputs.selected, ',<id>,')` operand to name the job's own capability
and the capability's globs to be supported (spec 0049 R34, shape D). A job that carries
a `dorny/paths-filter` step fails (spec 0285 R4): the runtime gate replaced
every such step, so a re-added one would be a second, unchecked filter.

**How.** The comparison is a set equality on the decoded textual entries: order,
repetition and YAML quoting do not matter, but no glob is normalised, so
`dir/**` and `dir/**/*` are a divergence. An absent event, an event declared
without a filter, and a reference trigger without `paths` all carry the empty
set, so a filtered event facing an unfiltered one is a divergence and two
unfiltered sides agree. Only `paths` is compared; `branches`, `tag-pattern` and
the cache-key lists keep their own treatment.

**What is reported.** One block per mismatch, naming the capability, the
platform, the event and the reference trigger compared,
then two labelled lists, either of which may read `(none)`:

```text
  DRIFT: capability '<id>' (github-actions): path filters diverge on event 'push', reference trigger 'push' (R14)
    only in the reference:
      - <entry>
    only on the GitHub side:
      (none)
```

**What fails closed.** A GitHub-side entry with a leading `!`, and a
`paths-ignore` under a comparable event, cannot be expressed in the reference:
each is reported with its entries (R16) and the remaining entries are still
compared. A `dorny/paths-filter` step in the job is reported and the capability is
compared no further. A workflow `paths` that is not a list of strings, or whose
list holds a non-string entry, is reported with its cause and the capability is
compared no further (R17); a workflow file with several YAML documents fails
likewise. A reference `paths`
that is not a list of strings fails the same way.

**What is out of scope.** `branches`, `tag-pattern` and glob semantics (the engines' matchers can differ on
the same spelling). The `hashFiles(...)` lists of an `actions/cache` key and the
`--key-files` lists remain mirrored by hand: whoever extends a cache-guarded
capability's `cache.files` mirrors them there.

## Stray scan of registered test suites

A *stray* is a command line of a test suite that does not exist and whose
failure nothing consumed: the shell prints `<cmd>: command not found` and, unless
`set -e` is active, the suite carries on and may exit 0. Spec 0170
detects strays **once per suite, in the job that already runs it**, instead of
running every changed suite a second time in `test-wiring`.

**The scanned command form.** Every registered suite command is declared, in
the reference and in the matching hand-authored GitHub Actions step, as:

```text
node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-cache-guard.ts --stray-scan -- node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/<suite>.test.ts
```

GitLab gets the same line from `scripts/build-ci.ts`; in a capability that
declares `cache:` the generator adds its cache layer around it
(`node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-cache-guard.ts --cache-dir … -- node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/ci-cache-guard.ts --stray-scan -- node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test …`),
so the scan runs inside the cache guard and a stray leaves no pass marker.
`scripts/check-ci-parity.ts` fails, naming the capability and the platform, when
a GitHub step does not match the declared command.

**The two modes of the guard.** `scripts/ci-cache-guard.ts` has two mutually
exclusive modes; combining `--stray-scan` with `--cache-dir`, `--key-files` or
`--key-env` is a usage error (exit 2).

| Mode | Invocation | Effect |
|---|---|---|
| Cache (spec 0147) | `--cache-dir … --key-files … --key-env … -- <command>` | Skips the command on a cache hit, runs it on a miss and writes a marker only on success. |
| Stray scan (spec 0170) | `--stray-scan -- <command>` | Runs the command exactly once with its output passed through unchanged, and fails when the command's output contains `command not found`. The verdict window is that one command. |

The exit codes (70 stray, 71 detector inactive, the command's own status
otherwise) and the classes of stray the scan cannot see are documented in the
header of `scripts/ci-cache-guard.ts` and pinned by its regression tests; read
them there rather than here. A job whose path filter is false, or whose command
is served from the cache, runs no scan and pays nothing for it.

**The wiring check (R17).** `scripts/check-stray-scan-wiring.ts` runs in the
`path-ownership` capability, which has no `paths:` filter. It fails the build
when (a) a capability `command` or a workflow `run:` line executes a registered
suite without the scan, or (b) a suite that has an owning capability is matched
by the pull-request `paths:` of none of its owners (an owner with no `paths:`
filter always matches). A suite with no owner is left to
`scripts/check-test-wiring.ts` and `ci/test-wiring-exemptions.txt`.

**When a suite prints the phrase.** A suite that prints `command not found` on
purpose (an echo, an assertion on it) fails the scan with exit 70, because the
scan matches the text and cannot tell a message from a quotation. The remedy is
to **reword the suite** so its output no longer contains the phrase; there is no
exemption switch. This is why the preflight messages of the `test-usage-*` suites
are worded around it.

## Traceability (contract C2)

**The capability `id` IS the pipeline job's YAML key, on every engine.** A
pipeline job named `lint-markdown` in any engine is, by that fact, attributed
to the capability whose `id` is `lint-markdown`. There is no separate
annotation to keep in sync — the id is the job's name in the structured
document, so it is directly addressable in `yq`'s data model. Renaming a job
and renaming its capability become the same act; they cannot silently
disagree.

**Uniqueness (spec 0047 R6).** Each `id` is unique across the reference, so a
job key attributes to **exactly one** capability. A missing or duplicated `id`
makes the reference invalid (see *Validity rules*, Scenario 4).

**Untraceable jobs.** A pipeline job whose key is **not** an `id` in the
reference (and which carries no fallback annotation, below) is *untraceable*.
Sub-spec C's drift harness fails closed on it.

### Tested extraction expressions

Sub-spec C relies on these exact `yq` (mikefarah v4.x) access paths. Each is
shown with a passing sample.

**GitHub Actions — list every job's capability id (primary path):**

```console
$ yq '.jobs | keys' .github/workflows/build.yml
- build
- component-drift
- extension-render
- extension-manifest
- extension-install
- core-paths
- ci-parity
- docs-index
- figure-labels
- mempalace
- test-wiring
- chroma-mcp
- e2e
- setup
- misc
- frontmatter
- markdown-links
- changeset-coverage
- lint-markdown
- lint-specs
- test-harness-curate
- check-skill-versions
- check-spec-id-reserved
- check-agents-size
- check-rules-size
- check-feedback-routing
- gitlab-ci-check
- check-ci-parity
```

The GHA job keys are already valid id syntax and unique by the schema's own
rule, so the ids fall straight out of the data model.

**GitLab CI — list job ids (top-level keys minus the reserved keyword set):**

GitLab pipelines place jobs at the top level, alongside reserved keywords
(`stages`, `workflow`, `default`, `include`, `variables`, `image`,
`before_script`, `after_script`, `cache`, `services`, `pages`). The
extraction **MUST bind the key before testing membership** — binding it with
`as $k` first, so the reserved-set membership test runs against the key and
not against a pipe-rebound `.`:

```console
$ yq '[ keys[] as $k | $k
        | select(["stages","workflow","default","include","variables",
                  "image","before_script","after_script","cache","services",
                  "pages"] | contains([$k]) | not) ]' .gitlab-ci.yml
- lint-markdown
- check-skill-versions
```

> **Do not** use the form `select([reserved] | contains([.]) | not)`. Inside
> `select(...)` the pipe in `[reserved] | contains([.])` rebinds `.` to the
> reserved **array**, so `[.]` wraps the array rather than the current key;
> the predicate never matches, `not` is always true, and **every reserved key
> leaks through unfiltered**. The `keys[] as $k | $k | … contains([$k])` form
> above binds the key before the pipe and filters correctly.

### Reserved-name fallback annotation

Where an engine **forces** a job key that cannot equal the capability id —
GitLab reserves `pages`, and a descriptive id like `alert-scheduled-failure`
deliberately differs from the GHA job key `alert` — the job carries a **trailing
key-comment** binding it to its capability:

```yaml
# GitLab CI (.gitlab-ci.yml, authored by sub-spec B)
pages: # ci-capability: pages-deploy
  stage: deploy
  script: [...]
```

retrieved with (passing sample):

```console
$ yq '.pages | key | line_comment' .gitlab-ci.yml
ci-capability: pages-deploy
```

This trailing key-comment placement **is** addressable in yq's data model
(`key | line_comment`), unlike an own-line comment placed as the first child
of the job map, for which `line_comment` / `head_comment` / `foot_comment`
all return empty on the job node. The fallback is used only for
reserved-or-forced job names; the primary contract remains id == job key.

### The complete harvest

To attribute every job, sub-spec C harvests the set of capability ids as:

> **(top-level job keys − reserved keywords) ∪ (reserved-named jobs bearing a
> `# ci-capability: <id>` trailing key-comment, mapped to their `<id>`).**

The second clause is what keeps a reserved-named deploy job (e.g. GitLab
`pages`) from being silently dropped as untraceable. The combined harvest,
proven against a realistic GitLab document containing the reserved keywords,
two portable job keys, and a `pages: # ci-capability: pages-deploy` job:

```console
$ yq '
  [ keys[] as $k | $k
      | select(["stages","workflow","default","include","variables","image",
                "before_script","after_script","cache","services","pages"]
               | contains([$k]) | not) ]
  + [ .[] | select(key | line_comment | test("^ci-capability: "))
          | (key | line_comment | sub("^ci-capability: ", "")) ]
' .gitlab-ci.yml
- lint-markdown
- check-skill-versions
- pages-deploy
```

On GitHub Actions the harvest is the same primary ∪ fallback union, scoped
under `.jobs`. Most job keys already equal their capability `id`, so the
primary clause (`yq '.jobs | keys'`) attributes them directly. But where a
descriptive `id` deliberately differs from the job key — the `alert-scheduled-failure`
capability versus the `alert` job in `.github/workflows/changeset-coverage.yml` (see
*Reserved-name fallback annotation* above) — that job carries a
`# ci-capability: alert-scheduled-failure` trailing key-comment, and the fallback clause
resolves it:

```console
$ yq '.jobs | (.[]
        | select(key | line_comment | test("^ci-capability: "))
        | key | line_comment | sub("^ci-capability: ", ""))' \
    .github/workflows/changeset-coverage.yml
alert-scheduled-failure
```

The fallback clause is therefore exercised on GitHub Actions **today**, not
only where a future engine forces a reserved job name: sub-spec C's harness
applies the same primary ∪ fallback harvest to both engines. (Use the
`select(key | line_comment | …)` form above, which binds the job **key**; the
form `select(.value | key | line_comment …)` binds the job *body* and silently
matches nothing.)

## Validity rules (judgeability)

A candidate reference is **valid** iff every entry satisfies the schema above.
The conditions below map one-to-one onto the spec 0047 scenarios; sub-spec C's
checker implements against them.

1. **Portable capability resolves (Scenario 1, valid).** An entry with a
   unique `id` and a `trigger` whose every `on:` kind is in the neutral
   vocabulary is **accepted**; its `id` and trigger resolve, and any pipeline
   job whose key (or fallback annotation) equals that `id` attributes to
   exactly that capability.
2. **Unknown trigger (Scenario 2, invalid).** Any `trigger` whose `on:` kind
   is not one of `push`, `pull-request`, `tag`, `scheduled`, `manual` (or any
   filter outside `branches`, `paths`, `tag-pattern`) makes the reference
   **invalid**, naming the unrecognized trigger.
3. **Engine-specific without evidence (Scenario 3, invalid).** A capability
   marked `portability: specific` that carries no `exception`, or whose
   `exception.evidence` is empty, makes the reference **invalid** — the
   evidence is required before the capability is accepted as a known
   exception.
4. **Missing or duplicate id (Scenario 4, invalid).** If two capabilities
   share one `id`, or any capability has none, the reference is **invalid** —
   the traceability id must be present and unique.
5. **Portable without command (delta-01 Scenario 2, invalid).** A capability
   marked `portability: portable` that declares no `command` makes the
   reference **invalid** — the invocation command is required before the
   capability is accepted as portable (spec 0047 R10).
6. **Portable with an unmet execution requirement (delta-02 Scenario 2,
   invalid).** A capability marked `portability: portable` whose `command`
   needs a runtime or tool it does not declare under `requires` makes the
   reference **invalid** — the execution requirement must be present before the
   capability is accepted as derivable (spec 0047 R12). In practice the
   derivation enforces this: `scripts/build-ci.ts` has exactly one
   GitLab install recipe per declarable tool, so a command invoking an
   undeclared tool produces no `before_script` line for it, and the generator
   fails closed when asked to translate a requirement it has no mapping for.

## Task provisioning and the pin

Every CI job that needs `task` gets it from one pinned release, `ci/task-pin.json` (spec 0282). The
file is pretty-printed JSON, one key per line: `version` and `sha256` (one hex checksum per
platform). It has three carriers and no others: the file itself, the generated `.gitlab-ci.yml`
(rendered by `scripts/build-ci.ts` from the pin) and the composite action
`.github/actions/setup-task/action.yml`, which reads the pin at run time and holds neither the
checksum nor the version. The archive is verified against the pinned SHA-256 before it is
unpacked, and a `task --version` check ends the install. Linux uses `task_linux_amd64.tar.gz`;
Windows (Git Bash) uses `task_windows_amd64.zip`, unpacked with the system `tar.exe` (Git Bash's GNU
`tar` cannot read zip) into `$RUNNER_TEMP/task-bin`, added to `$GITHUB_PATH`; any other platform
without a pinned checksum fails closed.

To bump the pin by hand: pick the release, copy the `task_linux_amd64.tar.gz` and `task_windows_amd64.zip` lines of its
`task_checksums.txt`, download each archive and confirm the same value with `sha256sum`, edit
`ci/task-pin.json` (the version must stay at or above the `version:` floor of the root
`Taskfile.yml`), then run `node scripts/build-ci.ts` and commit the regenerated
`.gitlab-ci.yml`. The `check-task-provisioning` step (grouped job `docs-and-provisioning` of `_ci-governance.yml`) installs
the pinned Task end to end on both engines for any pin or action change, so a wrong checksum fails there; no Renovate manager is
configured because it cannot compute the checksum. `scripts/check-task-provisioning.ts` enforces
all of this.

## Adding a further engine

A new continuous-integration engine is supported by describing **only** its
mapping of the existing neutral vocabulary (spec 0047 R7, R9):

- It names each portable job by the capability's existing `id` (the C2
  contract), or carries the `# ci-capability: <id>` trailing key-comment where
  the engine forces a reserved job name.
- It maps each neutral trigger kind to the engine's own trigger syntax (e.g.
  `pull-request` → GHA `on: pull_request`, GitLab `rules:` on
  `$CI_PIPELINE_SOURCE == "merge_request_event"`).
- It hand-authors the `specific` capabilities whose `exception` names that
  engine, and skips those whose exception names another engine.

It **never** edits a capability definition. The capability set and the neutral
vocabulary are the stable contract; each engine is one mapping over them.

## Capabilities that keep their own command (spec 0283 R2)

A recorded exception to `command: [task ci:<id>]` is a `portability: specific` capability with
evidence (spec 0283 R2). These capabilities keep their own command, or none; a test
(`scripts/tests/ci-parity-ci-job.test.ts`) pins this list equal to the `specific` capabilities
whose `command:` is absent or is not `task ci:<id>`:

- `integration-inertness`: the R39 check of spec 0288 (issue #2360), whose own `run:` step
  posts on epic #1822 and gates itself, with no `task` command.
- `pr-scope`: the spec-only classifier of `build.yml` (spec 0287 R22), whose own `run:` step
  must not go through `ci-job` because a failure there runs `cancel-on-failure`. Its second
  output is `tier` (spec 0287 R35), one of `draft`, `ready`, `queue`, `push` or `full`. The tiers
  are GitHub-only run conditions with no GitLab equivalent (spec 0287 R26; ADR-0021, fourth
  amendment).
- `paths-plan`: the path decision of every capability, the only job of `_ci-gate.yml` (spec 0287 R28, R37),
  whose own `run:` step must not go through `ci-job` for the same reason: a failure there would run
  `cancel-on-failure` and cancel the run that the fail-open rule keeps alive.
- `ci-result`: the aggregate required check of `build.yml` (spec 0287 R32), which runs after every other job and
  whose own `run:` steps must not go through `ci-job`, for the reason of `pr-scope`: a failed needed job must not run
  `cancel-on-failure` before the verdict reads it.
- `push-dedupe`: the push dedupe of `build.yml` (spec 0287 R34), which looks for a green merge_group run of the same
  tree and writes the `deduped` and `run-id` outputs read by the `if:` of `gate` and `windows`; its own `run:` step
  must not go through `ci-job`, for the reason of `pr-scope`: a failure there would run `cancel-on-failure`, and the
  job must fail open instead.
- `release-framework-prerelease`: the tag-triggered framework prerelease workflow (spec 0310 R6), with
  no command.
- `release-framework-stable`: the manually dispatched framework stable release workflow (spec 0310 R7),
  with no command.

Other capabilities whose command is not `task ci:<id>` are `portable` and not yet migrated: they are
not exceptions.

## The path decision of the gate stage (spec 0287 R28)

`paths-plan` (group `gate`, GitHub only, `exception` engine `github-actions`) is the leading job of
`_ci-gate.yml`. It runs `scripts/ci-paths-gate.ts --all --json` once for every capability. The script prints one
JSON document (`selected`, `event`, `failOpen` when it failed open, `decisions`) and appends `selected=<value>` to
`$GITHUB_OUTPUT`. The job exports the value through the `selected` output of `_ci-gate.yml`. `build.yml` passes it as
`with: selected:` to the four later-stage callees (`modules`, `governance`, `extensions`, `integration`), and each of
those declares `inputs.selected` with `default: 'all'`.

The value is one of two shapes:

- `all` when every capability runs. It is also the value of every fail-open: a git failure, an unreadable reference,
  bad input, and a `push` or any other non-pull-request event.
- otherwise a comma-delimited list `,<id>,<id>,`: one leading comma, then each selected capability id followed by a
  comma, for example `,docs-only,always,`. With nothing selected the value is a lone `,`. Capability ids match
  `[a-z0-9-]+` (the script refuses any other id, so a comma or a space can never appear inside an id), and
  `contains(inputs.selected, ',<id>,')` matches a whole id only: `,check-a-selftest,` does not contain `,check-a,`.
  Commas, not spaces, keep the value intact through every whitespace-trimming hop.

The job checks out with `fetch-depth: 2`, the depth the path-gate jobs reach through the deepening of `ci-job`: a pull
request needs `HEAD^1` only. The script fetches a push base outside that depth (`fetch --depth=1 origin <before>`), and
an unfetchable base fails open. The `paths-plan` job has no `cancel-on-failure` step, so a failure of the job does not
cancel the run. It also sets `continue-on-error: true`, so a failure does not fail the `gate` caller and skip every
later-stage caller (their `needs` default to `success()`): the failure stays visible as a red `gate / paths-plan`, and
the callees read the missing output as `all`. This is the one job of the gate stage with `continue-on-error`.

The job-run predicate of a later-stage job, with one `contains` per member capability `<m>` of the job (a grouped job
lists every member):

```text
github.event_name != 'pull_request' || inputs.selected == '' || inputs.selected == 'all' || contains(inputs.selected, ',<m1>,') || ...
```

- A later-stage job with no sibling `needs` runs on `if: ${{ <predicate> }}`.
- A lane successor, a job with exactly one sibling `needs` (spec 0287 R29), runs on
  `if: ${{ !cancelled() && (<predicate>) }}`. The status function removes the implicit `success()`, so a skipped
  predecessor or a failed one whose cancel was refused does not hide the successor.
- A lane head with a member that has no pull-request `paths:` is always selected, so it carries no `if:`. A lane
  successor with such a member keeps the form above, because that member is listed in `selected` on a pull request.
- A pull-request-only job (every member has only pull-request triggers) ends its lane, because a successor would run
  after a job that a push skips. Its `if:` is `${{ !cancelled() && github.event_name == 'pull_request' }}`, with no
  selection predicate, and no other job `needs` it (issue #2321 step 8c, spec 0287 R28).
- A Windows lane successor has no selection, because a Windows job carries no path predicate: it runs on
  `if: ${{ !cancelled() }}`. The six successors of `_ci-windows.yml` (spec 0287 R33) are `windows-service-task`,
  chained after `windows-history-import`, and the five queue-only jobs; none carries a selection predicate
  (issue #2321 step 8c).
- `ratchet`, `lint-typescript` and the gate-stage jobs carry no selection predicate. The `windows` caller keeps its
  own condition (spec 0287 R23) and does not read `selected`.

On a `push` the first operand is true, so every job runs as before. The per-member gate of `ci-job`
(`ci-paths-gate.ts --capability <id>`) stays as the second safety net: a member whose own gate says no still skips its
own steps inside a job that runs.

The `if:` lines are written by hand in each callee. `scripts/lib/ci-paths-gate/plan.ts` (`selectionPredicate`,
`laneCondition`) gives the expected text, and the push checker (`scripts/lib/ci-push/gha-if.ts`) evaluates
`inputs.<name>`, `contains()`, `cancelled()` and `failure()`, so a job condition outside that grammar still fails closed.

GitLab generates no job for `paths-plan` (it is specific); the GitLab pipeline keeps its own `rules:changes`.

## The `ci-job` thin job (spec 0283 R5, R6)

A migrated GitHub job is a checkout plus `uses: ./.github/actions/ci-job`. The job key is the
capability id and the `id` input MUST equal it (spec 0049 R27a, checked by
`scripts/check-ci-parity.ts`). Inputs: `id` (required in mode `full` and `run`, not read in mode `setup`),
`mode` (`full` by default, `setup` or `run`; see the grouped job below), `node` (default 24), `install` (`ci`,
`install`, `omit-dev`, `none`; default `omit-dev`), `task` (default true), `cache` (default false),
`yq` (default empty: none), `apt` (default empty: none), `python` (default empty: none) and `gate`
(default true). `gate: false` skips the path gate and the production install that only feeds it, and
the action still decides to run; the parity guard fails it for a capability that has `paths:`
(spec 0285 R7). With `gate: false` and `install: omit-dev` the install runs once.

The `yq` input is a version key of `ci/yq-pin.json` (a flat map of version to the sha256 of
`yq_linux_amd64`; today `4.44.3` and `4.54.1`). The step runs before `setup-task`, only when the gate
says run: it reads the pinned sha256, downloads the release binary, verifies the sha256 before
installing it to `/usr/local/bin/yq`, and fails on an invalid version, a missing pin entry or a
mismatch. A job using `yq: "<version>"` must declare `tools: [yq]`; the GitLab `yq` recipe
(`scripts/lib/build-ci/tools.ts`) reads `ci/yq-pin.json` and installs the version of the optional
`requires.yq` key (default `4.54.1`) with its pinned sha256. The `yq` input MUST equal that version;
`scripts/check-ci-parity.ts` fails a `ci-job` job whose `yq` differs from the version GitLab installs
for the same capability, so the two engines never run different yq releases.

The `apt` input is an explicit, space-separated list of Debian package names (no wildcard). A step that runs
only when the gate says run validates it against the anchored pattern
`^[a-z0-9][a-z0-9+.-]*( [a-z0-9][a-z0-9+.-]*)*$` (the value reaches the script through `env`, never
interpolated), then runs `sudo apt-get update && sudo apt-get install -y --no-install-recommends <packages>`
before `task ci:<id>`. The list MUST equal the packages implied by the capability's `requires.tools`
(`TOOL_APT_PACKAGES` in `scripts/lib/build-ci/tools.ts`, the same map the GitLab recipe reads; today
`tesseract` to `tesseract-ocr`); `scripts/check-ci-parity.ts` fails a `ci-job` job whose `apt` differs.

The `python` input is a `x.y` version (anchored `^[0-9]+\.[0-9]+$`, validated through `env`) provisioned
with `actions/setup-python@v5`. It MUST equal the version of the capability's secondary `runtime` entry
`python@<version>`; `scripts/check-ci-parity.ts` fails a mismatch in either direction. The GitLab side only
installs the Debian `python3` of the node image (3.11 on node:24, bookworm) for a secondary python runtime
(`secondaryRuntimeInstallLines`) and the generator fails for any other secondary `python@<version>`, so a
version the GitLab image cannot provide is never silently approximated. GitLab output is not verified on a
live runner: a green parity check is not a live-runner proof (spec 0285 R6).

Steps, in order: a first step that deepens a shallow checkout to two commits (`git fetch --depth=2`
of the current `HEAD`, skipped on a full clone; each attempt is bounded by a 45 s watchdog and a low-speed
limit, and up to three attempts are made with a short back-off, so a stalled github.com ends in about
2.5 minutes instead of failing after the 300 s git connect timeout, #2455), `setup-node`, the path gate (`scripts/ci-paths-gate.ts`), an optional pinned `yq`, the optional `apt` install and `setup-python`, `setup-task` when
`task` is true, the dependency install, the Node floor guard when `node` is 24, the cache step when
`cache` is true (key from `scripts/ci-cache-guard.ts --capability <id> --print-key`), `task ci:<id>`,
and cancel-on-failure. Every step after the gate runs only when the decision is `true`, so a job
the gate skips finishes green.

Template (the defaults carry the common case; set an input only when it differs, such as
`install: omit-dev`, `yq`, `apt` or `python`):

```yaml
  <capability-id>:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/ci-job
        with:
          id: <capability-id>
```

### The grouped job (spec 0049 R33, spec 0283 R5)

Several capabilities may share one GitHub job, each as a named step, so the job takes one runner slot
for its setup instead of one per capability (spec 0047 R1). The job key is a free name. Each member step
carries `name: <capability id>`, and the harness attributes the member by that step `name` (spec 0049 R7).
The shape is fixed: a checkout, then one `mode: setup` step, then one `mode: run` step per member, then one
`cancel-on-failure` step at the end. A job without a `mode: setup` step is an ordinary job with its own
rules. A `mode: run` step outside a grouped job fails the harness.

- `mode: setup` provisions once for every member: `setup-node`, the production install the path gate
  needs, `yq`, `apt`, `python`, `setup-task` and the Node floor guard. It runs no gate and no `task`.
- `mode: run` runs the path gate for its own `id`, then the install it adds (`ci` runs the full `npm ci`;
  `omit-dev` and `none` add nothing, since the setup step already made the production install), then its
  cache and `task ci:<id>`. It never cancels the run, so a failing member does not hide a sibling step,
  which is why each run step carries `if: ${{ !cancelled() }}`. The install levels of the members ascend
  along the steps: `none`, then `omit-dev`, then `ci`.
- The members share the setup exactly: the node major, `yq`, `python` and `apt` of the setup step equal
  the requirements of every member, with no superset. Each member's requirements come from its `requires`
  and `tools`, as for an ordinary job.
- At most one member declares a cache. Environment is step-scoped: the job and the setup step set none, and
  a member's `env:` applies to its own step only.
- Each member keeps its own path gate: the `paths:` of its capability, or `gate: false` for a capability
  with none. A grouped job whose members share no `paths:` is not an error.
- A member's `with:` may be one flow mapping on a line, `with: {mode: run, id: <id>, install: none}`. The parser
  reads both forms the same way, and the flow form keeps a callee within the 500-line limit of `ci-file-limit`.
- A grouped job may set `timeout-minutes` as a hang guard, with its reason in a comment beside it. A hung member
  otherwise holds its runner slot until the six-hour default.

```yaml
  <group-key>:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ./.github/actions/ci-job
        with:
          mode: setup
      - name: <capability-a>
        id: <capability-a>
        if: ${{ !cancelled() }}
        uses: ./.github/actions/ci-job
        with:
          mode: run
          id: <capability-a>
          install: none
      - name: <capability-b>
        id: <capability-b>
        if: ${{ !cancelled() }}
        uses: ./.github/actions/ci-job
        with:
          mode: run
          id: <capability-b>
          install: omit-dev
      - uses: ./.github/actions/cancel-on-failure
        if: failure()
```

A grouped job is the one exception to the 15-line limit of the thin job; each of its steps still fits the
template. `scripts/check-ci-parity.ts` checks each member step against its capability (spec 0049 R3, R4,
R27) and the job-wide rules above (spec 0049 R33). The Task guard (spec 0282 R6) counts the `mode: setup`
step as the one provisioning step of the job.

Events: the gate filters `pull_request` and `push` only. Any other event (a `workflow_dispatch` or a `merge_group`) runs the job, so a
manual dispatch runs every job. Concern 6 treats a `ci-job` job with no filter as shape A (id and glob checks only).
