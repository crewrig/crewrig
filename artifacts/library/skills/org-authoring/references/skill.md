# Skill

Read this file after the colleague has chosen a skill. The format of a skill is in the reference of the pinned version;
this file says what to ask, which sections to read and what to check.

## Questions to ask

- What the skill does and when an assistant should use it. The answer becomes the description, in one line.
- Whether the skill runs a script, reads reference material or fills templates. Each kind of file has its own folder
  inside the skill: `scripts`, `references` and `assets`.
- Whether the colleague invokes the skill directly with `/name`, or only another component of the organization does. The
  answer sets `claude.user-invocable`.

## Naming rule

The name is also the name of the folder: 1 to 64 characters of lowercase letters and digits, with single hyphens and no
hyphen at either end. A skill cannot share its name with a command of the organization. The collision rules of the
validation section say which combinations `build` refuses.

## Scaffold

Scaffold it with `scripts/scaffold.ts` (step 3 of the skill), type `skill` and the name. It writes `SKILL.md` in the new
folder, with the name, a description placeholder, the type and a body placeholder.

## Sections of the format to read

- `node crewrig author format --section source-file-format` for the layout of a source file and its frontmatter.
- `node crewrig author format --section universal-fields-required` for the fields that every component carries.
- `node crewrig author format --section build-outputs` for what `build` writes for a skill.
- `node crewrig author format --section claude-code-overrides-optional` for the Claude Code keys that a skill reads:
  `user-invocable`, `disable-model-invocation`, `context`, `agent` and `allowed-tools`.
- `node crewrig author format --section skill-resource-subfolders-scripts-references-assets` for the folders the skill
  may carry.
- `node crewrig author format --section validation-rules` for what `build` refuses and skips.

## Checks

Run `node crewrig author check <name>` and correct each finding that is an error. Then run `node crewrig build` and
read its result as step 6 of the skill says.
