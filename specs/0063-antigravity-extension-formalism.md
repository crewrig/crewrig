---
id: "0063"
slug: antigravity-extension-formalism
status: implemented
complexity: small
interaction-mode: AUTO
related-issue: 470
version: 2.0.0
---

# Antigravity extension formalism

## Intent

Extensions in crewrig can be built and installed for Antigravity CLI using the
same manifest-driven workflow that already exists for Claude Code and Gemini
CLI. The `extension.json` schema gains an `antigravity:` section, dedicated
build and install scripts produce a valid Antigravity plugin directory from
any extension source, and the two legacy scripts that misrepresent workspace
artifacts as plugin sources are removed.

## Requirements

R1. `extension.json` SHALL accept an optional top-level `antigravity` object
    with the following optional fields: `pluginName` (string) and
    `contextFileName` (string). A `hooks` field SHALL NOT be admissible in that
    object: hooks are declared once in the generic top-level hook section fixed
    by `specs/0179-extension-neutral-hooks.md`, and a `hooks` key inside the
    `antigravity` object SHALL be rejected as a manifest validation error.

R2. `extension-skeleton/base/extension.json` SHALL include an `antigravity`
    section with placeholder values for `pluginName` and `contextFileName`.

R3. `scripts/build-antigravity-extension.sh` SHALL accept an extension name or
    an extension directory path as its first argument and an optional output
    directory as its second argument.

R4. `scripts/build-antigravity-extension.sh` SHALL resolve a bare name to its
    source directory by searching `extensions/core/`, `extensions/library/`,
    and `extensions/org/` in that order, and SHALL error on a duplicate name
    across tiers.

R5. `scripts/build-antigravity-extension.sh` SHALL read `extension.json` for
    metadata (name, version, description); when `extension.json` is absent it
    SHALL fall back to `gemini-extension.json`.

R6. `scripts/build-antigravity-extension.sh` SHALL write its output to
    `dist-antigravity-plugin/<name>/` by default when no output directory
    is specified.

R7. `scripts/build-antigravity-extension.sh` SHALL generate a `plugin.json`
    at the root of the output directory containing at minimum `name`, `version`,
    and `description`, where `name` is the value of `antigravity.pluginName`
    if present and non-empty, otherwise the extension name from the manifest.

R8. `scripts/build-antigravity-extension.sh` SHALL copy the skills directory
    when `components.skills.enabled` is `true`.

R9. `scripts/build-antigravity-extension.sh` SHALL copy the agents directory
    when `components.agents.enabled` is `true`.

R10. `scripts/build-antigravity-extension.sh` SHALL render commands as skills
     (one `SKILL.md` per command) when `components.commands.convertToSkills` is
     `true`, using the same pivot logic as `build-claude-plugin.sh`.

R11. `scripts/build-antigravity-extension.sh` SHALL copy a context file named
     by `antigravity.contextFileName` to the output root when that field is
     present and the file exists in the extension source directory.

R12. `scripts/build-antigravity-extension.sh` SHALL copy MCP server artifacts
     (`dist/` and `package.json`) when the `mcpServers` field is present in
     the manifest.

R13. — removed (see #1005).

R14. `scripts/install-antigravity-extension.sh` SHALL accept an extension name,
     invoke `build-antigravity-extension.sh` into a temporary output directory,
     and then invoke `agy plugin install <output-dir>`.

R15. `scripts/build-antigravity-plugin.sh` and `scripts/install-antigravity-plugin.sh`
     (introduced by spec 0057, patched by spec 0062) SHALL be removed from the
     repository.

R16. `docs/cli-matrix.md` row 13 (extension build) and row 14 (extension
     install) SHALL be updated to reflect Antigravity CLI support via the new
     scripts.

R17. `docs/cli-matrix.md` row 17 (per-CLI extension manifest) SHALL note the
     `antigravity:` section in `extension.json`.

R18. An extension that declares a hook SHALL continue to receive an
     Antigravity `hooks.json` in its build output, produced from the generic
     hook declaration fixed by `specs/0179-extension-neutral-hooks.md` rather
     than from a per-CLI manifest key, so that no interval exists in which an
     extension can declare a hook and receive no Antigravity output. An
     extension that declares no hook SHALL receive no `hooks.json`.

R19. The generation step formerly mandated by requirement 13 SHALL NOT be
     retained in a form that reads an absent per-CLI key, produces no file, and
     reports success. A retained step of that shape SHALL be a violation of
     this requirement, whether or not any extension currently declares the key.

R20. The row of the per-CLI key allowlist that admitted `antigravity.hooks` by
     deferral SHALL NOT exist, so a re-introduced `antigravity.hooks` key is
     rejected as a manifest validation error rather than admitted by a row
     whose deferral has expired.

## Scenarios

**Scenario:** build a named extension for Antigravity

Given an extension named `hello-world` exists under `extensions/core/`
  and its `extension.json` declares `components.skills.enabled: true`
When  `scripts/build-antigravity-extension.sh hello-world` is executed
Then  `dist-antigravity-plugin/hello-world/plugin.json` is generated with
      `name`, `version`, and `description` populated from the manifest,
      and `dist-antigravity-plugin/hello-world/skills/` contains the
      extension's skill files.

**Scenario:** pluginName override

Given an extension whose `extension.json` contains
      `"antigravity": {"pluginName": "hw-agy"}` under the `antigravity` key
When  `scripts/build-antigravity-extension.sh hello-world` is executed
Then  `plugin.json` at the output root contains `"name": "hw-agy"`.

**Scenario:** install an extension via Antigravity CLI

Given `agy` is available on PATH
  and `hello-world` resolves to a valid extension source directory
When  `scripts/install-antigravity-extension.sh hello-world` is executed
Then  the script calls `build-antigravity-extension.sh` into a temp directory
      and subsequently calls `agy plugin install <temp-dir>`.

**Scenario:** commands converted to skills

Given an extension with `components.commands.convertToSkills: true`
  and a `commands/greet.md` source file
When  `scripts/build-antigravity-extension.sh <extension>` is executed
Then  `skills/greet/SKILL.md` is present in the output directory.

**Scenario:** duplicate extension name across tiers

Given an extension named `conflict` exists in both `extensions/core/`
  and `extensions/library/`
When  `scripts/build-antigravity-extension.sh conflict` is called
Then  the script exits with a non-zero status and prints an error message
      naming the duplicate.

**Scenario:** extension name not found

Given no extension named `nonexistent` exists under any tier
When  `scripts/build-antigravity-extension.sh nonexistent` is called
Then  the script exits with a non-zero status and prints a not-found error.

**Scenario:** extension.json absent, gemini-extension.json present

Given an extension directory containing `gemini-extension.json` but no `extension.json`
When  `scripts/build-antigravity-extension.sh <extension>` is executed
Then  `name`, `version`, and `description` in `plugin.json` are read from
      `gemini-extension.json`.

## Out of scope

- Changes to the Gemini or Claude Code extension build pipelines.
- Validation of `agy` binary version or feature parity between Antigravity CLI
  versions.
- Introducing a new complexity tier or manifest schema version mechanism; the
  `extension.json` schema evolves in-place.
- Migrating existing extensions to add an `antigravity:` section; each
  extension is updated independently by its author.
- The `scripts/build-components.sh` orchestrator; it is not updated as part of
  this spec and continues to invoke the legacy Antigravity scripts until a
  follow-on spec removes the dependency.
- The `extension-skeleton` new-extension generator script; updating the
  skeleton's `extension.json` is sufficient.
- The neutral hook vocabulary itself — the event names, the matcher
  abstraction, the per-target structural translation, the time-unit
  conversion, the extension-root token, and the per-event gap policy —
  belongs to `specs/0179-extension-neutral-hooks.md` (issue #1005); this spec
  does not restate what replaces the per-CLI hook key.
- The `components.*` toggle references that survive in requirements 8, 9 and
  10 of this spec. Their subject is the enablement model, re-specified by spec
  0173 and cleared by the migration sub-spec S5 (issue #1008); they are left
  exactly as written.

## Open questions

- None.
