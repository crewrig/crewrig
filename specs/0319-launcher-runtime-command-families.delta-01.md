---
id: "0319"
slug: launcher-runtime-command-families
status: draft
complexity: small
interaction-mode: AUTO
related-issue: 2236
version: 1.1.0
---

# Launcher command families for the runtime operations of fork mode (P-commands, WP14 of epic 1822)

States, after the implementation of the `usage` family (pull request #2314, issue #2236) and the cold review and security pass of that pull request, four things that the parent spec words differently or omits: the working directory of the children of the `usage` family (R3), the set of characters that the writer escapes (R8), the CommonJS twin of the form-deciding function (new R15), and the archive content that the `usage` family needs (R12). Pointers read at `origin/release/1822-distribution` @ `30fcab3b` on 2026-12-12.

Evidence. (a) R3 says every child starts from the version root, and also lets a subcommand derive the checkout identity from the directory it is run in. The `usage` modules read that directory at run time (`process.cwd()` at `scripts/lib/usage-store/declaration.js` line 142 and `scripts/lib/usage-store/mirror.js` line 122): the scope of a declaration and the wing of a record come from the checkout that the command runs in, and a relative `--out` of `usage dashboard` resolves there. A child started from the version root would key every declaration on the version cache. (b) R8 lists U+202A to U+202E and U+2066 to U+2069. The writer of `scripts/lib/crewrig-cli/runtime/writer.ts` escapes, in addition, U+2028, U+2029, U+200E, U+200F and U+061C, which a terminal or a reader may treat as controlling a line or reordering text (security finding of pull request #2313). (c) The usage modules are CommonJS and the ratchet of spec 0238 R3 forbids a new JavaScript file, so the form-deciding function of `scripts/lib/runtime-command.ts` (R11 b) cannot be `require`d by them; the existing `scripts/lib/usage-store/layout.js` holds its twin. (d) R12 names `scripts/lib/usage-wrapper.ts`, `scripts/lib/usage-headless.ts` and `scripts/lib/usage-record-validator.js` as files of the archive; no `usage` subcommand loads them (the closure test of R12 shows it), while `usage inventory` reads `schemas/usage-record/v1.schema.json` from the version root, which the manifest did not ship, and the detached catch-up of the usage mirror after a capture write started `scripts/usage-mirror.ts`, an entry script that the archive does not ship, with the error swallowed.

Cumulative effect: R3, R8 and R12 are amended in place below (one sentence or one clause each) and R15 is added. Every other requirement and scenario of the parent is unchanged. Version: MINOR (`1.0.0` to `1.1.0`), because the change states behaviour that the implementation already has and adds one requirement.

## ADDED

**R15 (the CommonJS twin of the form-deciding function).** `scripts/lib/usage-store/layout.js` SHALL carry the CommonJS twin of `commandForm` and `commandLine` of `scripts/lib/runtime-command.ts`, applying the same rule (R11 b): the launcher form when the version root, found from the module's own location, holds no `Taskfile.yml`, and the task form otherwise, byte for byte as the module printed it before. No JavaScript file SHALL be added for it (spec 0238 R3). A test SHALL pin that the table of the twin and the usage rows of the table of `runtime-command.ts` hold the same rows, spelling for spelling, and that both answer the same for both roots and for arguments (the task form `task usage:price -- --refresh-pricelist` has the launcher form `node crewrig usage price --refresh-pricelist`).

### Scenario "a usage declaration is keyed on the checkout the command ran in"

```text
Given an organization directory that is a git work tree, an archive in the version cache and a fixture home with a usage root inside it
When  the user runs `node crewrig usage task set --task-key 2236 --channel protocol` in the organization directory, then `node crewrig usage task show` in a sub-directory of it, then the same `show` in another directory
Then  the first two runs find the declaration (its scope is the checkout of the organization directory, not the version cache), the third does not, and no run writes beneath the version root.
```

### Scenario "the catch-up of the usage mirror after a write runs from the archive"

```text
Given an archive built from the manifest alone, a fixture home with a usage root inside it, `CREWRIG_USAGE_MIRROR` left at its default and a record written by the capture path, with the MemPalace endpoint pointing at a fixture server
When  the write returns
Then  the detached catch-up has started the shipped module `scripts/lib/usage-store/mirror.js`, the pending marker of the record is drained, and no process was started from `scripts/usage-mirror.ts`.
```

## MODIFIED

### R3, the working directory of the children

Original sentence:

```text
The family SHALL load or start only files that the manifest ships (R12), SHALL start any child Node.js process from the version root with the current Node.js executable and an argument vector (`shell: false`), and SHALL NOT read the configuration of the organization directory, that is `crewrig.config.toml`, `crewrig.pin.json`, `config/`, `artifacts/` or any other file of it: the launcher has already resolved the version from the pin (0314 R7 to R9).
```

Replacement:

```text
The family SHALL load or start only files that the manifest ships (R12), SHALL start any child Node.js process with the current Node.js executable and an argument vector (`shell: false`), from the version root for the families `mempalace`, `history` and `machine` and from the directory that the command was run in for the family `usage` (its modules load from the version root, but the checkout identity of a declaration and of a record, and the resolution of a relative `--out`, come from the run directory), and SHALL NOT read the configuration of the organization directory, that is `crewrig.config.toml`, `crewrig.pin.json`, `config/`, `artifacts/` or any other file of it: the launcher has already resolved the version from the pin (0314 R7 to R9). A child that starts in the run directory SHALL NOT start an executable that is planted there: every program that a subcommand or a module of the family starts by name (`git` among them) SHALL be resolved to an absolute path over the absolute entries of the PATH only, or be started with an explicit working directory outside the run directory, so that on Windows, where the lookup of a bare name checks the working directory first, a file of an untrusted checkout is never run.
```

### R8, the set of escaped characters

Original clause:

```text
and each bidirectional control character (U+202A to U+202E and U+2066 to U+2069) written as `\u` followed by four lower-case hexadecimal digits
```

Replacement:

```text
and each bidirectional or line-separating control character (U+061C, U+200E, U+200F, U+2028, U+2029, U+202A to U+202E and U+2066 to U+2069) written as `\u` followed by four lower-case hexadecimal digits, the line feed itself being written as an escape too in a value that a message echoes after refusing it (a value never starts a second line)
```

The JSON form of the same R8 (the escape `\u` followed by four digits for every character of these classes) applies to the same set.

### R12, the files that the archive holds for the `usage` family

Original clause:

```text
and the files `scripts/lib/usage-wrapper.ts`, `scripts/lib/usage-headless.ts`, `scripts/lib/usage-record-validator.js`, `scripts/lib/doctor-shell.ts` and the `scripts/lib/playwright-mcp*.ts` files.
```

Replacement:

```text
and the files `scripts/lib/doctor-shell.ts`, the `scripts/lib/playwright-mcp*.ts` files and `schemas/usage-record/v1.schema.json`, which `usage inventory` reads from the version root (without it the subcommand SHALL fail with exit code 1 naming the missing schema, and SHALL NOT report an empty confirmation). `scripts/lib/usage-wrapper.ts`, `scripts/lib/usage-headless.ts` and `scripts/lib/usage-record-validator.js` are loaded by no subcommand and are not shipped. The detached catch-up of the usage mirror after a write SHALL start the shipped module `scripts/lib/usage-store/mirror.js`, never the entry script `scripts/usage-mirror.ts`, which stays out of the archive.
```

## REMOVED

(none)

Out of scope.

- The gaps of the task form that the family does not change (the modules `mirror`, `backfill`, `journal` and `prune` ignore an unknown option there; the family table closes them), recorded in the ledger of the epic.
- The effect of `model-prices.org.json` on `usage price` (spec 0320 R14).
- A change of the other families' working directory, which stays the version root.

Open questions: none.
