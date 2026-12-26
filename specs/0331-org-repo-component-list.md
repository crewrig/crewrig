---
id: "0331"
slug: org-repo-component-list
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2630
version: 1.1.0
---

# List the components that setup installs in the organization repository

## Intent

Someone who opens an organization repository on its forge learns, without
installing anything, every component that `setup` can put on their machine for
each supported CLI, where it comes from and which version it has, and which
CrewRig components are deliberately not shipped. The list cannot silently fall
behind the pinned version or the organization's own components.

## Requirements

1. **R1.** The list SHALL be one Markdown file, `CREWRIG-COMPONENTS.md`, at the
   root of the organization directory, readable on the forge's web page. It
   SHALL state that it is generated and name the command that refreshes it.
2. **R2.** The file SHALL list every component that `setup`, run from the pinned
   version on that organization directory, can install for at least one of
   Claude Code, Gemini CLI, GitHub Copilot CLI and Antigravity CLI. A component
   is a skill, a command, an agent, a rule, a system-context file, a Claude Code
   profile, a hook, an MCP server (those of `mcp-servers.org.json` included), or
   a policy or theme of the organization's own tiers. The team, expertise and
   level choices and the configuration and context documents of the
   organization or of the user (`ORGANIZATION.md`, `TOOLS.md`, `AGENTS.org.md`,
   `SOUL.md`, `PROFILE.md`) are not components and SHALL NOT be listed. Apart
   from the names of R7, the file SHALL list no component that `setup` cannot
   install.
3. **R3.** For each component the file SHALL give its name, its type, its
   version, its origin (CrewRig with the pinned version, or the organization,
   with its tier when it has one), its description, the CLIs that receive it, and
   its installation mode (R4). A component that declares no version or no description
   SHALL show an explicit empty marker.
4. **R4.** Each component SHALL be marked with one of three installation modes:
   by default (installed when every `setup` question keeps its default answer on
   a machine with no earlier CrewRig or CLI configuration); conditional
   (installed without a question only when the machine already holds something,
   which the file names, as for the MemPalace MCP server); or on request (every
   other case). The file SHALL name the cases where an existing configuration
   makes `setup` skip components it installs by default, such as rule files
   already present or a CLI home behind a symbolic link. A component that
   `setup` never installs on an operating system SHALL name that system.
5. **R5.** When the CLIs receive the same component in different forms, or a CLI
   does not receive it, the file SHALL show the difference.
6. **R6.** Each CrewRig component SHALL link to the source file that declares it,
   in the public CrewRig repository on GitHub, at the tag of the pinned version.
   The link SHALL resolve, and SHALL NOT depend on `base_url`, on a base-URL
   override or on `crewrig.config.toml`. An organization component SHALL link to
   its source file in the organization repository.
7. **R7.** The file SHALL name every CrewRig role and lifecycle skill and agent
   of the pinned version that is not shipped to organizations, and give the
   reason (spec 0288 R34).
8. **R8.** When the organization directory holds no component of its own, the
   file SHALL still list the CrewRig components and state that the organization
   has none.
9. **R9.** Text taken from a component SHALL NOT change the structure of the file
   or add content outside the field that shows it.
10. **R10.** Two generations from the same pinned version and the same
    organization directory SHALL give the same bytes on Linux, macOS and
    Windows, with line-feed line endings. The content SHALL NOT depend on the
    date, the machine, the user's home directory, earlier `setup` answers or
    absolute paths.

11. **R11.** A new launcher command, `node crewrig components`, SHALL write the
    file, creating or replacing it. It accepts `--org-dir <path>` at most once,
    with the meaning of spec 0315 R2, and applies the organization directory
    check of spec 0315 R4 first. It SHALL write nothing else in the organization
    directory and nothing under the CLI homes, and SHALL ask no question. This
    amends the closed command list of spec 0315 R1: the entry serves
    `components`, and its message listing the commands names it.
12. **R12.** The command SHALL end with exactly one of the codes 0, 1 and 2, and
    never with a code from 10 to 14 (spec 0314 R10). It exits 0 on success,
    including when the file is already up to date, 2 on a usage error, and 1 on
    any other failure. When the organization directory cannot be listed
    completely (a case that `build` and `setup` refuse, a component that cannot
    be read) or the file cannot be written, it SHALL name the offending file and
    leave any existing list unchanged.
13. **R13.** A successful `init` SHALL create the file, identical to what
    `node crewrig components` writes in the same directory. This amends the
    closed list of spec 0314 R15.
14. **R14.** `build`, `setup` and `update` SHALL NOT create or change the file.
15. **R15.** `node crewrig author check`, run without a component name, SHALL
    compare an existing file with what the command would write, including when
    the organization has no component of its own. A difference SHALL be an
    error, with or without `--strict`, whose message names
    `node crewrig components`. When the list cannot be computed (R12), the error
    SHALL name the offending file instead. This amends spec 0320 R11: an
    organization with no component still says so, and exits 1 when this
    comparison fails.
16. **R16.** An absent file SHALL be reported as a notice that names the command,
    and SHALL NOT change the exit code, with or without `--strict`.
17. **R17.** A file that differs only by its line endings SHALL count as up to
    date.
18. **R18.** `author check` SHALL NOT write the file. Run with component names,
    it SHALL NOT check it.
19. **R19.** The check SHALL reach an existing organization repository whose
    pipeline runs `author check`, without any change to its pipeline file
    (spec 0314 R23).

20. **R20.** The command, its option, its exit codes, the file path and the check
    of R15 and R16 SHALL be added to the public surfaces of ADR-0022. The content
    and layout of the file are not part of the surface.
21. **R21.** The organization manual, `templates/org-repo/README.md`, SHALL
    explain the file, how to refresh it after a change of pin or of an
    organization component, and how to do so on an automated pin-update pull
    request such as the Renovate one. The next steps that `author promote`
    prints and the authoring steps of the `org-authoring` skill SHALL include
    that refresh. This amends spec 0320 R15. The implementation pull request
    SHALL record every amendment this spec declares in the amended spec itself,
    in place.
22. **R22.** An automated test SHALL compare, for each of the four CLIs, the components
    (R2) that `setup` installs from the release archive and from a test organization
    directory with the entries the file marks for that CLI, leaving out on an
    operating system the entries that name it as excluded (R4): a run with
    default answers on a machine with no earlier configuration against the entries installed by default, to which the conditional
    ones are added when the machine meets their condition, and a run requesting
    everything against all of them. It SHALL fail on any difference. The names
    of R7 are not entries of this comparison.

## Scenarios

### Happy path: a new organization repository

- **Given** an empty repository created from the organization template,
- **When** a maintainer runs `node crewrig init` and pushes the result,
- **Then** `CREWRIG-COMPONENTS.md` on the forge names every CrewRig component
  `setup` can install, with its source link at the pinned tag, and names the role
  and lifecycle components that are not shipped.

### Happy path: a new pin

- **Given** a repository whose list is up to date,
- **When** a maintainer changes the pin and runs `node crewrig components`,
- **Then** the diff of the file shows the components added, removed or updated,
  and `author check` passes.

### Failure path: outdated list

- **Given** a repository that holds the list,
- **When** an organization skill is added without refreshing the list and CI runs
  `author check`,
- **Then** the job fails and the message names `node crewrig components`.

### Existing repository without the list

- **Given** a repository created before this change, with no list,
- **When** its pin moves to a version that has the command and CI runs,
- **Then** `author check` prints a notice naming the command and the job does not
  fail for that reason.

### Failure path: the list cannot be complete

- **Given** an organization component that has the name of a CrewRig component,
- **When** `node crewrig components` runs,
- **Then** it exits with code 1, names the component and leaves the existing file
  unchanged.

## Out of scope

- Copying the shipped components into the organization repository, including a
  read-only copy for auditing.
- Team, expertise and level choices, and the configuration and context
  documents named in R2.
- Components installed by the `extension` command rather than by `setup`.
- Settings, permission entries, shell or environment edits that `setup` writes,
  other than the MCP servers it registers, and third-party software that it
  offers to install.
- Refreshing the file automatically from `build`, `setup` or `update`, or
  rewriting an existing pipeline file.
- Browsing sources on a mirror or a private forge.
- The list in a CrewRig checkout or in a fork-mode repository.

## Open questions
