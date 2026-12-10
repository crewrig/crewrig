---
id: "0255"
slug: install-manage-link-typescript
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 2263
version: 1.4.0
---

# Install, manage and link scripts in TypeScript

*Delta 04 of `specs/0255-install-manage-link-typescript.md`. Source: ticket 2263,
finding S3 (severity LOW) of the security pass on pull request 2262. It runs under the
release-branch regime of `specs/0288-distribution-model.md` (epic 1822): its spec-PR
targets `release/1822-distribution`. Requirement 16 requires a copy to "keep file mode
bits", and its implementation, `copyTreeDereferenced` of
`scripts/lib/extension/tree-copy.ts`, applies `chmod(dst, mode & 0o777)` to every file
and directory it creates. A component placed by copy into a CLI home therefore keeps
the group and other write bits of its source: an organization directory unpacked under
a permissive umask (files at `0666`) yields a world-writable `66-org-rules.md` (and its
equivalents on the other CLIs), into which another local user can write instructions
that every CLI session loads. The path is `scripts/lib/setup/steps-rules.ts` →
`installFile` → `placeCopy` → `copyTreeDereferenced`. This delta replaces "keep file
mode bits" by "keep the read and execute bits, drop the group and other write bits".*

*What the rule covers. The amended clause binds `copyTreeDereferenced`, the
dereferencing copy export that requirement 16 itself created, for every file and
directory it writes; that export is the copy half of link-or-copy (`placeCopy` and the
fallback copy of `linkOrCopy` in `scripts/lib/link-or-copy.ts`), the placement used by
setup (`scripts/lib/setup/files.ts`) and by the extension install
(`scripts/lib/install/extension.ts`). Its one other caller,
`scripts/lib/monorepo-release/clone-modules.ts`, copies the production closure of
js-yaml into a release clone, not into a CLI home; it shares the code path, so it gets
the same mask, and no requirement of specs 0254, 0257 or 0240 needs group or other
write bits there. `copyTree`, the `cp -a` twin used by the build (`gemini-render.ts`,
`plugin-claude.ts`, `plugin-common.ts`, `migrate.ts`), never places into a CLI home,
shares no code with the dereferencing export for the mode, and stays untouched, as
requirement 16 already states.*

*Other specs. Spec 0258 delta-03 requirement 41 ("File mode bits (the executable bit
of a script) SHALL be preserved") places a Copilot skill directory through
`installDir`, hence through the copy amended here; its parenthetical names the execute
bit, which the amended requirement 16 keeps, so requirement 41 stays satisfied and
needs no delta. Spec 0254 requirement 14 and spec 0257 delta-02 ("the executable bit
of a file kept where the system has one") govern `copyTree` and the build output, not
this copy. The skill-resource copy of spec 0250 requirement 15 and the `0600` assertions of spec
0263 concern other writers. No other spec under `specs/` requires a copy into a CLI
home to keep its group or other write bits.*

*Version and numbering. The version is a MINOR bump: requirement 16 is narrowed for
the one case it left unsafe (a source with group or other write bits), no in-flight
implementation is invalidated, and the implementation pull request of ticket 2263
updates the shipped code. Delta 03 noted that the next delta recording deviations of
requirement 22 would be 04; requirement 22 as delta 03 left it reserves "the next delta
of this spec that is not already taken", so that reservation now points to delta 05
without an edit. This delta changes no other requirement and opens no question.*

## ADDED

<!-- markdownlint-disable MD029 -->

34. **Regression test of the copy mask.** A test SHALL place a file by copy through
    `placeCopy` of `scripts/lib/link-or-copy.ts` into a temporary directory (never a
    real CLI home) and assert the effective mode (`statSync(dest).mode & 0o777`) for a
    source at `0666` (lands `0644`), a source at `0755` (lands `0755`) and a source at
    `0644` (lands `0644`), and the same mask on a directory copied with a `0777` source
    (lands `0755`). The source mode SHALL be set with `chmodSync` before the run, so the
    assertion does not depend on the process umask. The test runs in the setup suites
    (`scripts/tests/setup-*.test.ts`) and SHALL be skipped on `win32` with the reason
    "NTFS has no POSIX mode bits".

<!-- markdownlint-enable MD029 -->

**Scenario:** A world-writable source lands without group or other write bits

Given an organization rules source file at mode `0666` on a POSIX host
When setup places it by copy into a CLI home
Then the deployed file has mode `0644`, its bytes equal the source's, and the source
keeps mode `0666`.

**Scenario:** An executable script keeps its execute bits

Given a script source file at mode `0755` inside a skill directory on a POSIX host
When setup places the skill directory by copy into a CLI home
Then the deployed script has mode `0755`.

**Scenario:** A source without group or other write bits is unchanged

Given a source file at mode `0644` on a POSIX host
When setup places it by copy into a CLI home
Then the deployed file has mode `0644`.

**Scenario:** A world-writable source directory lands without group or other write bits

Given a source directory at mode `0777` on a POSIX host
When setup places it by copy into a CLI home
Then the deployed directory has mode `0755`.

Added to `## Out of scope`:

- **Link placements.** A placement made as a symbolic link has no mode of its own;
  the source's permissions govern it, and requirement 16 does not apply to links.
- **Copies into a CLI home that do not go through the dereferencing export.** These
  writers keep the source mode too and are not bound by requirement 16:
  `installStampedFile` and `installStampedDir` of `scripts/lib/setup/files.ts` (spec
  0316 requirement 11), `replaceDirectory` and the agents copy of
  `scripts/lib/setup/tier-install.ts`, the skill and agent copies of
  `scripts/lib/setup/antigravity-tier.ts`, and the settings template copy of
  `scripts/lib/setup/steps-copilot.ts`. Extending the mask to them is a separate
  ticket against their own specs.
- **Existing deployed files.** Files already placed with group or other write bits are
  corrected by the next placement, which replaces them through the staged swap; no
  migration pass is added.

## MODIFIED

**Requirement 16 — Link-or-copy: copy semantics.** Original, the opening sentence of
requirement 16:

> A copy SHALL be byte for byte (no CRLF conversion, parent requirement 22), keep file
> mode bits, not preserve mtimes, and dereference symbolic links found inside the source
> (none exist in `artifacts/`, `extensions/` or `dist/` today).

Replacement:

> A copy SHALL be byte for byte (no CRLF conversion, parent requirement 22), keep the
> read and execute bits of the source and drop its group and other write bits, not
> preserve mtimes, and dereference symbolic links found inside the source (none exist
> in `artifacts/`, `extensions/` or `dist/` today). The effective mode of every file
> and directory the copy writes SHALL be `source mode & 0o755`: a `0666` source lands
> as `0644`, a `0755` script keeps `0755`, a `0644` source is unchanged, a `0777`
> directory lands as `0755`; the setuid, setgid and sticky bits stay dropped, as today.
> The mask SHALL be applied by the dereferencing export of `tree-copy.ts`, so every
> caller of that export gets it, and SHALL NOT change `copyTree`. On `win32` the
> behaviour is unchanged: Node.js maps only the owner write bit to the read-only
> attribute there, and the mask keeps that bit.

## REMOVED

None.
