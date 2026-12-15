---
id: "0171"
slug: push-base-ref-test-strays
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 996
version: 2.0.0
---

# Push Event Base Ref Resolution for Test Strays Guard

## Intent

`scripts/check-test-strays.sh` needs no base ref. Push events (such as immediately after merging a pull request) and pull-request events behave identically: the script executes zero suites at runtime and performs only the static syntax pass (spec 0170 delta-01 R9).
It accepts and ignores the former base-ref, cache-directory and job-count options, so an invocation with or without a base ref behaves identically.

## Requirements

1. **R1 — removed** (see #1445).
2. **R2 — removed** (see #1445).
3. `scripts/check-test-strays.sh` SHALL execute zero suites at runtime in every circumstance; after a clean static syntax pass it SHALL exit 0 with exactly one line, `OK: <N> test suites pass the static syntax check; none executed.`, where `<N>` is the number of suites checked.
4. **R4 — removed** (see #1445).
5. **R5 — removed** (see #1445).
6. `scripts/check-test-strays.sh` SHALL accept and ignore the former `--base-ref <ref>`, `--cache-dir <dir>` and `--jobs <n>` options (each with its value) and SHALL NOT read `$GITHUB_BASE_REF`, `$CI_MERGE_REQUEST_TARGET_BRANCH_NAME` or `$CI_COMMIT_BEFORE_SHA`, so that an invocation with or without a base ref behaves identically. Any positional argument or other option remains a usage error (exit 2).

## Scenarios

### Scenario 1: Push event on main

- **Given** a push event on `main`, with or without a base ref available
- **When** `scripts/check-test-strays.sh` runs
- **Then** it performs the static `bash -n` pass only
- **And** executes zero test suites
- **And** exits 0 with the line from Requirement 3

## Out of scope

- Modifying the static syntax check rules (`bash -n`) introduced in Spec 0170.
- Altering the other steps in the `test-wiring` CI job.

## Open questions

- None. Precedence order and fallback behaviors are fully specified.
