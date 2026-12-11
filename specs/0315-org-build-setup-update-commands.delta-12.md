---
id: "0315"
slug: org-build-setup-update-commands
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2236
version: 1.12.0
---

# The `build`, `setup` and `update` commands of the organization config repository (WP4 of epic 1822)

Brings the command list and the environment handling of this spec into line with the new sub-spec `specs/0319-launcher-runtime-command-families.md` (P-commands, WP14 of epic 1822, issue #2236, under spec 0288 delta-03 R32 and R35 b). Pointers read at `origin/release/1822-distribution` @ `e8e7bf29` on 2026-12-11.

Evidence. (a) R1 lists the accepted commands as `build`, `setup` and `update` next to `init`, and the entry point refuses every other command with code 2 (`COMMANDS` and `dispatch` in `scripts/crewrig-cli.ts`); the families of spec 0319 (`mempalace`, `history`, `usage`, `machine`) therefore need one sentence of R1 amended. (b) Delta-01 R12 strips every `CREWRIG_*` variable other than `CREWRIG_RELEASE_BASE_URL` from the environment of the three commands, `CREWRIG_TLS_CA` included, and its scenario "a stripped variable does not fail the command" and the third "Accepted limits" bullet record that corporate authorities are covered by `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE` only. The matrix row `tls-ca` requires `CREWRIG_TLS_CA` to be honoured (R33 and R36 of spec 0288), and in fork mode the TLS step reads it (`scripts/lib/setup/tls-detect.ts`: `BUNDLE_VARIABLES` and `CONTEXT_VARIABLES`). (c) Delta-01 R15 adds to `docs/runbooks/custom-ca-tls-trust.md` the one line that tells an organization user to set `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` "not `CREWRIG_TLS_CA`" (line 95 on the branch). (d) The archive content of R10 and its closure test cover `build`, `setup`, `update` and the hooks, not the modules of the families.

Cumulative effect: R1 is amended in one sentence, the class (a) clause of delta-01 R12 in one clause, the third "Accepted limits" bullet of delta-01 and the scenario "a stripped variable does not fail the command" in place, delta-01 R15 in its line, and R10 and R13 by addition. R48 to R51 are added (delta-10 holds R47; delta-11 of WP13, issue #2235, merges before this delta and its requirement numbers are taken at rebase). The design of the families (the subcommand table, the exit codes, the per-family environment policy, the output rule, the closure test) is owned by spec 0319 and is not repeated here. Every other requirement and scenario of the parent and of delta-01 to delta-11 is unchanged, in particular R2 and R3 for the three commands. Spec 0310 needs no delta: its R3 leaves the archive content to `scripts/lib/framework-release/manifest.txt`, which R51 extends, as delta-05 R29 did.

## ADDED

**R48 (the entry serves the families of spec 0319).** The framework entry point SHALL serve, in addition to `init`, `build`, `setup` and `update`, the four commands `mempalace`, `history`, `usage` and `machine`, whose subcommands, arguments, exit codes (`0`, `1`, `2`, never 10 to 14), environment policy and output rule are those of spec 0319 (R1 to R9). R2 and R3 of this spec govern `build`, `setup` and `update` only; the families take no `--org-dir`, no `--cli` and no `--answer`, and read nothing from the organization directory (spec 0319 R3). The list in the message of an unknown command and of an empty invocation SHALL name the eight commands.

**R49 (`CREWRIG_TLS_CA` is read by the three commands for the TLS step).** `build`, `setup` and `update`, and the run that `update` starts in step (c) of R9, SHALL NOT remove `CREWRIG_TLS_CA` from their environment, and SHALL read it as the TLS step of fork mode reads it, as spec 0319 R10 states (a path used only as a path, a value outside the allowed form or an unreadable file ignored with one warning on standard error that never prints the file's content, no change of the exit code, the standard bundle variables first). Every other variable of the classes of delta-01 R12 stays stripped, in particular `CREWRIG_USAGE_ROOT`, every `CREWRIG_TEST_*` and every `MEMPALACE_*` outside the allowlist, and the allowlist stays closed. The stripping SHALL still run before any module loads, so that no module sees a stripped variable.

**R50 (the runbook line is reversed).** The implementation pull request SHALL replace, in `docs/runbooks/custom-ca-tls-trust.md`, the one line that delta-01 R15 required by exactly one line saying that `CREWRIG_TLS_CA` is honoured under `node crewrig setup`, `update` and the other commands of the launcher, as in a checkout of the framework, and that the launcher's own download of the archive, before any of them runs, reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` only. The existing `CREWRIG_TLS_CA` guidance for a checkout stays.

**R51 (archive content and surfaces).** The archive SHALL contain what spec 0319 R12 requires for the subcommands of the families, and the closure test of R10 SHALL run each subcommand of spec 0319 R2 as spec 0319 R12 states. The implementation pull request SHALL update `docs/adr/0022-distribution-model.md` (*Public surfaces*) in place with one dated change-log line: surface 2, commands, the four families and their subcommands (spec 0319 R2); surface 2, exit codes, `0`, `1` and `2` for the families; surface 2, environment variables, replacing the statement of delta-01 R13 for `CREWRIG_TLS_CA` (read, not stripped) and adding the per-family allowlist of spec 0319 R6. It SHALL add no section.

### Scenario "CREWRIG_TLS_CA reaches the TLS step of setup"

```text
Given a copy of the template with a locally built archive, a fixture home, `CREWRIG_TLS_CA` naming a readable PEM file, none of the other standard bundle variables set, and the answer that consents to the TLS offer
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 0 and `<home>/.crewrig/tls-env.sh` holds the export lines that name that path; the file's content appears in no output line; and `MEMPALACE_MCP_EVICT_CMD`, `CREWRIG_USAGE_ROOT` and `CREWRIG_TEST_SERVICE_PLATFORM`, set in the same environment, still have no effect.
```

### Scenario "a bad CREWRIG_TLS_CA does not fail setup"

```text
Given the environment holds only CREWRIG_TLS_CA=/nonexistent.pem
When  the user runs `node crewrig setup --cli claude`
Then  the command exits 0 as it does without the variable, writes one warning line on standard error that names the variable and says that the file cannot be read, and writes nothing for it to `<home>/.crewrig/tls-env.sh`.
```

### Scenario "the entry lists eight commands"

```text
Given the entry point
When  the user runs `node crewrig deploy`, then `node crewrig`
Then  each run exits 2 and its message names `init`, `build`, `setup`, `update`, `mempalace`, `history`, `usage` and `machine`.
```

## MODIFIED

### R1, first sentence

Original sentence:

```text
The framework entry point SHALL serve the commands `build`, `setup` and `update`, in addition to `init` (0314 R5), and SHALL keep refusing any other command, and an invocation with no command, with exit code 2 and its own message that lists the commands.
```

Replacement:

```text
The framework entry point SHALL serve the commands `build`, `setup` and `update`, and the four families `mempalace`, `history`, `usage` and `machine` of spec 0319, in addition to `init` (0314 R5), and SHALL keep refusing any other command, and an invocation with no command, with exit code 2 and its own message that lists the commands.
```

### Delta-01 R12, the class (a) clause

Original clause:

```text
(a) every variable whose name begins with `CREWRIG_`, other than `CREWRIG_RELEASE_BASE_URL`, which only the launcher reads; this covers `CREWRIG_TLS_CA`, `CREWRIG_USAGE_ROOT` and every `CREWRIG_TEST_*`;
```

Replacement:

```text
(a) every variable whose name begins with `CREWRIG_`, other than `CREWRIG_RELEASE_BASE_URL`, which only the launcher reads, and `CREWRIG_TLS_CA`, which the three commands read for the TLS step only (R49); this covers `CREWRIG_USAGE_ROOT` and every `CREWRIG_TEST_*`;
```

### Delta-01, the scenario "a stripped variable does not fail the command"

The scenario is replaced by the scenario "a bad CREWRIG_TLS_CA does not fail setup" above, which keeps its exit code and adds the warning. The title of the original scenario is retired, because `CREWRIG_TLS_CA` is no longer a stripped variable; the other stripped variables are covered by the scenario "a test seam has no effect on setup" of delta-01, unchanged.

### Delta-01, third "Accepted limits" bullet

Original bullet:

```text
- Corporate certificate authorities remain covered by `NODE_EXTRA_CA_CERTS` and `SSL_CERT_FILE`, which R12 leaves unaffected; only `CREWRIG_TLS_CA` is unavailable (R15).
```

Replacement:

```text
- Corporate certificate authorities are covered by `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `CREWRIG_TLS_CA` (R49). The launcher's own download of the archive reads the first two only (spec 0319, open question 2).
```

### Delta-01 R15, the documentation line

Original requirement text:

```text
The implementation PR SHALL add to `docs/runbooks/custom-ca-tls-trust.md`, next to the `export CREWRIG_TLS_CA=...` example, exactly one line saying that under `crewrig setup` of the organization repository the user sets `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE`, not `CREWRIG_TLS_CA`, because the three commands strip the latter (R12).
```

Replacement:

```text
The line that this requirement added is replaced, as R50 states, by one line saying that `CREWRIG_TLS_CA` is honoured under the commands of the launcher and that only the launcher's own download reads `NODE_EXTRA_CA_CERTS` or `SSL_CERT_FILE` alone.
```

### R10, archive content

One sentence is appended; the original text is byte-identical before it.

Appended sentence:

```text
The archive SHALL also contain what spec 0319 R12 requires for the subcommands of its four families, and the test of this requirement SHALL run each of them as spec 0319 R12 states (R51).
```

### Delta-01 R13, environment row

Original line (as amended by delta-01):

```text
    - surface 2, environment variables: the statement that the three commands add none, that they strip the classes of R12 (so that `CREWRIG_TLS_CA`, `CREWRIG_USAGE_ROOT`, every `CREWRIG_TEST_*` and every `MEMPALACE_*` outside the allowlist have no effect on them) and that they pass through exactly the six variables of the R12 allowlist, replacing "any further variable: WP4 spec, pending";
```

Replacement:

```text
    - surface 2, environment variables: the statement that the three commands add none, that they strip the classes of R12 (so that `CREWRIG_USAGE_ROOT`, every `CREWRIG_TEST_*` and every `MEMPALACE_*` outside the allowlist have no effect on them), that they pass through exactly the six variables of the R12 allowlist, and that they read `CREWRIG_TLS_CA` for the TLS step only (R49), replacing "any further variable: WP4 spec, pending";
```

## REMOVED

(none)

Out of scope.

- Everything that spec 0319 owns: the subcommand table, the exit codes of the families, the per-family environment policy, the output rule, the shipped-instruction rule and the closure test of the families.
- A change of the launcher, and of its download behind a custom authority (spec 0319, open question 2).
- The environment handling of `init` (0314).

Open questions.

- [AUTO-PARKED] Requirement numbering. Delta-11 (WP13, issue #2235) merges first and will take the next free ids. Proposal: renumber R48 to R51 at rebase and tell the coordinator, as the brief says.
