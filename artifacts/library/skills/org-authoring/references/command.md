# Command

Read this file after the colleague has chosen a command. The format of a command is in the reference of the pinned
version; this file says what to ask, which sections to read and what to check.

## Questions to ask

- What the command does when the colleague types it, in one line. The description says this.
- Which arguments the command takes, if any, and which tools it needs. The tools go under `claude.allowed-tools`.

Every command is built for all four CLIs. The format has no key that limits a command to one of them, so do not offer
that choice.

## Naming rule

The name is the file name without its `.md` extension: 1 to 64 characters of lowercase letters and digits, with single
hyphens and no hyphen at either end. A command cannot share its name with a skill of the organization; the collision
rules of the validation section say which combinations `build` refuses.

## Scaffold

Scaffold it with `scripts/scaffold.ts` (step 3 of the skill), type `command` and the name. A command is one file, with no
folder of its own: the script writes the file with the name, a description placeholder, the type and a body placeholder.

## Sections of the format to read

- `node crewrig author format --section source-file-format` for the layout of a source file and its frontmatter.
- `node crewrig author format --section universal-fields-required` for the fields that every component carries.
- `node crewrig author format --section build-outputs` for what `build` writes for a command.
- `node crewrig author format --section claude-code-overrides-optional` for `claude.allowed-tools`, the one Claude key a
  command reads. The build always writes `user-invocable: true` for a command, whatever `claude.user-invocable` says.
- `node crewrig author format --section validation-rules` for what `build` refuses and skips.

## Checks

Run `node crewrig author check <name>` and correct each finding that is an error. Then run `node crewrig build` and read
its result as step 6 of the skill says.
