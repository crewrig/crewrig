# Agent

Read this file after the colleague has chosen an agent. The format of an agent is in the reference of the pinned version;
this file says what to ask, which sections to read and what to check.

## Questions to ask

- What the agent does, what it must not do, and when an assistant should delegate to it. The description says this in
  one line.
- Which tools the agent may use, and whether it only reads, edits files or runs commands. The tools go under
  `metadata.tools`.
- Which kind of model its work needs, if the colleague knows it. The model profile is optional.

Every agent is built for all four CLIs. The format has no key that limits an agent to one of them, so do not offer that
choice.

## Naming rule

The name is also the name of the folder: 1 to 64 characters of lowercase letters and digits, with single hyphens and no
hyphen at either end. An agent may share its name with a skill; the collision rules of the validation section say which
combinations `build` refuses.

## Scaffold

Scaffold it with `scripts/scaffold.ts` (step 3 of the skill), type `agent` and the name. It writes `AGENT.md` in the new
folder, with the name, a description placeholder, the type and a body placeholder.

## Sections of the format to read

- `node crewrig author format --section source-file-format` for the layout of a source file and its frontmatter.
- `node crewrig author format --section universal-fields-required` for the fields that every component carries.
- No emitter reads a `claude:` key of an agent source, so the Claude Code overrides section does not apply to an agent.
- `node crewrig author format --section metadatamodel-optional-agent-sources-only` for the model profile.
- `node crewrig author format --section metadatatools-optional-agent-sources-only` for the tool declaration.
- `node crewrig author format --section build-outputs` for what `build` writes for an agent.
- `node crewrig author format --section validation-rules` for what `build` refuses and skips.

## Checks

Run `node crewrig author check <name>` and correct each finding that is an error. Then run `node crewrig build` and read
its result as step 6 of the skill says.
