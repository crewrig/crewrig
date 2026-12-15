---
id: "0170"
slug: efficient-test-strays-guard
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 993
version: 2.0.0
---

# Efficient Test Strays Guard and Elimination of Full-Suite Redundant Execution

## Intent

Stray command detection (a `command not found` error raised inside a test suite) happens once per suite, in the CI job that already executes that suite. The `test-wiring` CI job's `Check Test Strays` step (`scripts/check-test-strays.sh`) executes no test suite at runtime and completes in under two seconds: it only performs fast static syntax validation (`bash -n`) across all test suites in `scripts/tests/test-*.sh`.

Changes to shared non-test scripts or libraries under `scripts/` (e.g. `scripts/lib/**`, `scripts/setup-*.sh`) do not trigger any suite execution in `check-test-strays.sh`; the strays they cause are found by the jobs that own the affected suites.

## Requirements

1. `scripts/check-test-strays.sh` SHALL perform static syntax validation (`bash -n`) across all test suites under `scripts/tests/test-*.sh`. If any suite has a bash syntax error, the check SHALL fail immediately with exit code 1 naming the invalid file.
2. **R2 — removed** (see #1445).
3. **R3 — removed** (see #1445).
4. `scripts/check-test-strays.sh` SHALL NOT execute any suite at runtime, whatever changed, including changes to non-test files under `scripts/` (such as `scripts/lib/**` or root-level scripts). Strays reached through shared scripts are found by the jobs that own the suites.
5. `scripts/check-test-strays.sh` SHALL emit an `OK` confirmation message after a clean static pass.
6. The presence, absence or resolvability of a base ref SHALL change nothing in the behaviour of `scripts/check-test-strays.sh`; it has no full-scan fallback and no associated warning.
7. A stray `command not found` error SHALL fail the job that executes the suite (requirement 11).
8. Regression test suite `scripts/tests/test-check-test-strays.sh` SHALL verify the static pass and that no suite is executed; the chosen carrier and requirements 13 to 15 and 17 each SHALL have regression tests whose deliberate-stray fixtures use their own record.
9. `scripts/check-test-strays.sh` SHALL execute zero suites at runtime in every circumstance (with or without a base ref, cold or warm cache, suite passed explicitly), SHALL keep the static `bash -n` pass over every suite (requirement 1), SHALL NOT require a base ref or merge-base, and SHALL complete in under two seconds.
10. Each registered suite command SHALL be checked for strays by the job that executes it, on every engine, including the exhaustive run `changeset-coverage`. The window is that suite command: a stray raised by any other command of the job (provisioning, setup, other checks) SHALL NOT fail the job, and a reported stray SHALL be attributed to the suite command that raised it.
11. A suite command in which a stray occurs SHALL fail its job even when the suite exits zero, naming the stray command and, where available, the file and line. A guarded command that raised a stray SHALL NOT leave a pass marker in `scripts/ci-cache-guard.sh`, and no marker written before the check was engaged, or before its definition last changed, SHALL certify a later run.
12. The check SHALL NOT change what a suite observes: the shell's not-found message (the phrase `command not found`, written to the same stream), exit status 127 and the exit status of a clean run are preserved. It SHALL need no external binary beyond `bash`, `git` and `grep`, and SHALL leave no file in the checkout (suites assert a clean `git status --porcelain`).
13. A carrier that can be silently inert (the hook) SHALL prove itself live in every job where at least one registered suite command ran, failing with a message distinct from a stray report; an inert check SHALL NOT read as zero strays. A job where no suite command ran (path filter false, all served from cache) SHALL pay nothing for the proof.
14. The classes of stray the chosen carrier cannot see SHALL be documented, and a regression test SHALL pin each as undetected.
15. A carrier that sees strays the suite hides (the hook) SHALL provide a per-invocation exemption, inert when the check is not engaged, recorded in an allowlist with a reason per entry (stale and reasonless entries fail, as in spec 0147 delta-01 requirement 16); a mark covering a whole suite entry is therefore reviewable and rejected. The change SHALL mark the known deliberate probes. A stray the implementation's own CI reveals that is not on the list SHALL be fixed or marked in that same change.
16. The check SHALL be declared once in `ci/ci-capabilities.yml`, derived into the GitLab pipeline by `scripts/build-ci.sh`, and present in the hand-authored GitHub Actions job of every workflow file that executes a suite; `scripts/check-ci-parity.sh` SHALL fail, naming capability and platform, when either engine does not exhibit it.
17. A static check SHALL fail the build when (a) a capability whose commands execute a registered suite does not engage the check, or (b) a suite with an owning capability is matched by the pull-request `paths:` of none of its owners (unless an owner has no `paths:` filter). A suite with no owner and a reasoned entry in `ci/test-wiring-exemptions.txt` passes both.
18. At the median over five comparable runs the check SHALL add at most 2 s to a job in which a suite command ran.
19. The implementation SHALL record its acceptance evidence, and SHALL update every statement that describes the runtime pass or its cache. Known instances: `docs/ci-reference-format.md` (the `cache-guard: false` example and the diff-scoped paragraph), `docs/cli-matrix.md` (test-wiring cache note), the header of `scripts/check-test-strays.sh`, the description in `scripts/ci-changeset-coverage.sh`, the `test-wiring` entry of `ci/ci-capabilities.yml` (name, `cache:`, `history-depth`, the `base-ref-resolve.sh` path) and the preflight comments in `test-usage-storage.sh`, `test-usage-capture.sh` and `test-usage-record-schema.sh`. The acceptance bars, recorded on `ubuntu-latest` on the same event shapes as before the change: `test-wiring` takes at most 13 s; the critical path is no longer than the owning job plus 2 s; a throwaway suite with a stray fails GitHub Actions and the rendered GitLab job run locally in its declared image (the GitLab pipeline is never run live, spec 0048).

The mechanism of requirements 9 to 19 is the plan's choice between a bash not-found hook (`command_not_found_handle` via `BASH_ENV`) and an output scan (a wrapper that tees a suite command's combined output and greps it for `command not found`); the requirements hold for either, and a requirement that applies to one carrier only says so.

## Scenarios

**Scenario:** changeset touches only non-test scripts under `scripts/`
Given a pull request modifying `scripts/setup-claude-interactive.sh` or `scripts/lib/common.sh`
And no files under `scripts/tests/` are modified
When `scripts/check-test-strays.sh` runs
Then static syntax validation passes across all suites in milliseconds
And zero test suites are executed at runtime
And the step completes in less than 2 seconds with an OK status.

**Scenario:** test suite has a syntax error
Given a test suite with a syntax error (e.g. unmatched quote or unbalanced bracket)
When `scripts/check-test-strays.sh` runs
Then static syntax validation fails immediately with exit code 1 naming the syntax error.

**Scenario:** a pull request changes one heavy suite, clean

```text
Given a pull request changing only scripts/tests/test-model-resolution.sh, no stray
When the pipeline runs
Then the owning job runs the suite once, checked for strays, and passes
And check-test-strays.sh in test-wiring executes no suite
And test-wiring completes in the 4 to 13 s band
And a job whose path filter skips it runs no suite, no proof and no wrapper
```

**Scenario:** a visible stray in a throwaway suite fails the owning job

```text
Given a throwaway suite whose nested "bash -c" runs "bogus-xyz" and which exits 0
When its owning job runs on GitHub Actions and, rendered, on GitLab
Then the job fails naming "bogus-xyz" and the suite command
And a later identical run is not served from a cache marker
```

**Scenario:** a stray in a provisioning step does not fail the job

```text
Given a job whose setup command runs a missing command and whose suite is clean
When the job runs
Then the stray is not attributed to the suite and the job is not failed by this check
```

**Scenario:** a syntax error is still rejected in test-wiring

```text
Given a suite with an unbalanced quote
When check-test-strays.sh runs
Then it exits 1 naming the file, before any suite executes
```

**Scenario:** the check is missing on one engine or one capability

```text
Given the reference declares the check for a capability
When the GitHub job or the generated GitLab job does not exhibit it
Then check-ci-parity.sh exits 1 naming the capability and the platform

Given a new capability executing a registered suite without the check
When the static check of requirement 17 runs
Then the build fails naming the capability
```

**Scenario:** hook only. A deliberate probe is exempt, its sibling is not; an inert hook fails

```text
Given a marked invocation of a missing command and an unmarked misspelt one in a suite
When the owning job runs
Then only the unmarked command fails the job

Given a hook path that does not exist
When the job reaches its closing proof
Then it fails with a "detector inactive" message
```

## Out of scope

- Modifying `scripts/check-test-wiring.sh` or the test wiring registry, except where the check of requirement 17 is hosted in `check-test-wiring.sh`.
- Modifying how test suites are executed inside their dedicated functional CI capability jobs, except that those jobs gain the check, otherwise unchanged.
- Introducing external binary dependencies beyond standard bash utilities (`bash`, `git`, `grep`).
- Detection beyond the chosen carrier's declared limits; changing which jobs run which suites or their triggers; speeding up any suite; value checks of job variables across engines; running GitLab live.

## Open questions

- None.
