# [Organization name] CrewRig configuration

> **Organization author, edit this once after `node crewrig init`:** replace every
> `[Organization name]` and `<repository URL>` in this file with your own values, then
> delete this note.

This repository holds the AI assistant configuration of [Organization name]: its
skills, its agents and the files that describe the organization. It is run through the
launcher `crewrig`, which fetches the CrewRig version named by `crewrig.pin.json`, so
everybody in the organization uses the same version. Its address is
`<repository URL>`.

What `setup` installs on your machine is listed in `CREWRIG-COMPONENTS.md`, at the root of
this repository: see [The component list](#the-component-list).

## Use it on your machine

### Prerequisites

- Node.js 24 or later. On an older major version the launcher prints one sentence,
  exits with code 10 and downloads nothing.
- git.
- One supported AI CLI: `claude`, `gemini`, `copilot` or `antigravity`.

### Set up

1. Clone the repository and go to its root:
   `git clone <repository URL>`.
2. Run `node crewrig setup --cli <name>`, where `<name>` is `claude`, `gemini`,
   `copilot` or `antigravity`. With `antigravity`, first read the exception about
   `AGENTS.md` under [Keep or refresh the rule files](#keep-or-refresh-the-rule-files).
3. Answer the questions. `setup` is interactive and needs a terminal. It installs
   CrewRig and the organization's skills and agents for that AI CLI in your home
   directory and the CLI's configuration. It writes nothing into the clone, and you can
   run it again at any time. Setup asks whether to install the organization's skills and
   agents; `yes` is the default, and a run without a terminal passes `--answer overlay.org=yes`.
   When the organization has hooks, setup lists them and asks whether to install them;
   `no` is the default, and `--answer overlay.hooks=yes` accepts them. A hook is a script
   of your organization that runs with your own privileges in every session. Answer `no`
   at a later run to remove them.
4. Restart any running session of the AI CLI so that it picks up what `setup`
   installed.

Without a terminal, `setup` stops and asks for the answers on the command line, as
`--answer <id>=<value>`, repeated once per question; for example
`--answer validation.backend=internal`.

The first run downloads the pinned CrewRig version and caches it, so it needs network
access. Later runs use the cache.

### Keep or refresh the rule files

Rule files are the instruction files that your AI CLI loads in every session. When
`setup` finds some already in place, even ones you wrote before using CrewRig, it asks
`keep` or `refresh`:

- `keep` leaves every rule file as it was. Changes to `config/ORGANIZATION.md`,
  `config/TOOLS.md`, `AGENTS.org.md`, your personal files or the CrewRig core rules are
  not installed. Skills and agents are still installed.
- `refresh` installs them, in place of the rule files that CrewRig installed before. It
  then asks for your team, expertise and level again.

`refresh` leaves your own rule files where they are, and they keep loading. `setup` names
those that match the pattern below, at the top level of the directory. Delete the ones
you no longer want yourself.

| AI CLI | Directory | Files checked |
| --- | --- | --- |
| Claude Code | `~/.claude/rules/` | `*.md` |
| Gemini CLI | `~/.gemini/` | `[0-9][0-9]_*.md` (names starting with two digits and `_`) |
| Copilot CLI | `~/.copilot/instructions/` | `*.instructions.md` |
| Antigravity CLI | `~/.gemini/antigravity-cli/` | `[0-9][0-9]_*.md` |

Before it replaces a file that you edited, `setup` copies it to
`~/.crewrig/backups/<cli>/<date>/` and prints both paths. If the copy fails, `setup` stops
and deletes nothing. To restore a file, copy it back to its first path. To keep it from
being replaced again, give it a name of your own that matches the pattern. With Gemini
CLI, also add that name to the `context.fileName` list of `~/.gemini/settings.json`: Gemini
CLI loads only the files listed there, and `setup` keeps the names you add. `setup` never
deletes backups: remove the ones you no longer need.

- The first `refresh` after an upgrade from a version without backups copies every CrewRig
  rule file once, because `setup` cannot tell yet which ones you edited.
- An installed file that you did not edit is replaced without a copy, except your personal
  `SOUL.md` and `PROFILE.md` when they differ from those of the clone. So commit your
  changes to `config/`: if you delete a clone that holds uncommitted ones, the next
  `refresh` removes their last copy.

With Antigravity CLI, every `setup` and `update`, whatever you answer, rewrites
`~/.gemini/config/AGENTS.md` from the numbered files in `~/.gemini/antigravity-cli/`. Text
you wrote there is backed up first, but no longer loads. Put it in a numbered file of your
own in `~/.gemini/antigravity-cli/`, such as `70_MINE.md`, and run `setup` again.

Without a terminal, answer with `--answer rules-action=refresh` or
`--answer rules-action=keep`. `refresh` also needs an `--answer` for each later question:
the CrewRig rule files are deleted before those are asked, so a run that stops on a
missing answer has already deleted them. The error names the missing answer; run `setup`
again with it to install them.

### Make the assistant yours

Two personal files live in the `config/` directory of the clone: `config/SOUL.md`
(the personality and tone of the assistant) and `config/PROFILE.md` (who you are and how
you work). Git ignores both once the organization's `.gitignore` lists them, so they
stay on your machine.

1. Start your AI CLI from the root of the clone.
2. Run `/init-soul` and answer its questions. It writes `config/SOUL.md`.
3. Run `/init-personal-profile` and answer its questions. It writes `config/PROFILE.md`.

Gemini CLI offers them as slash commands only, so start them from the shell:
`gemini "/init-soul"`. For the other CLIs: `copilot -i "/init-soul"`,
`agy -i "/init-soul" --new-project` (Antigravity; the flag ties the session to the
current directory) and `/init-soul` inside Claude Code. The same forms work for
`/init-personal-profile`.

If a command says the pinned version is not cached, run `node crewrig setup --cli <name>`
first.

Both files take effect only once `setup` has installed them. Run
`node crewrig setup --cli <name>` again and answer `refresh`: see
[Keep or refresh the rule files](#keep-or-refresh-the-rule-files).

### Stay up to date

Run `node crewrig update --cli <name>`. It pulls the latest commits of your current
branch (`git pull --ff-only`, which never merges, rebases or resets), then runs `setup`
again with the CrewRig version that the pull brought. It accepts the same `--answer`
options as `setup`.

`setup` then asks whether to
[keep or refresh the rule files](#keep-or-refresh-the-rule-files). With `keep`, an
update brings new skills and agents but no rule file change.

It needs a branch that has an upstream. If the pull fails, because your branch has
diverged, local changes are in the way or the remote is unreachable, `update` exits with
code 1 and does not run `setup`. `node crewrig setup --cli <name>` still installs the version
that is already pinned.

### Install an extension

An extension adds commands, skills, agents or an MCP server to your assistants. CrewRig
ships the core extension `hello-world`; its library tier ships none today. `setup` never
installs a core or library extension: you ask for each one. The organization's own extensions
are offered by `setup` itself, as described below.

```sh
node crewrig extension list
node crewrig extension install hello-world
node crewrig extension install all --cli claude --cli gemini
```

- `extension list` prints, for each extension, its tier, name and version, and for each
  assistant one of `installed`, `not installed`, `not present` (the assistant is not on
  this machine) or `unknown` (the assistant's own `plugin list` gave nothing readable).
  It changes nothing and exits with 0.
- `extension install <name>...` takes one or more extension names, or the single word
  `all`. `--cli <claude|gemini|copilot|antigravity>` may repeat; without it every assistant
  present on the machine is used. It prints `[INSTALLED]`, `[SKIPPED]` (the assistant is
  not present) or `[FAILED]` per assistant. Running it twice is harmless. It exits with 0
  (success, also when no assistant is present or the library is empty), 1 (failure, for
  example an unknown extension, which installs nothing) or 2 (usage error).
- It needs Node.js and the CLI of each assistant only: no `task`, no clone of CrewRig and
  no network access beyond the pinned download. The extensions come from the pinned
  version.

This command family is internal and unstable: it may change without a SemVer promise,
and it is not one of the commands in the Reference below. In a clone of the CrewRig
framework itself (fork mode) the way to install an extension is still
`task install-extension-all`.

Where it installs matters if you also use fork mode on the same machine:

- Claude Code and Copilot CLI get an entry of their own, apart from the one fork mode
  makes (for Claude Code a marketplace named `crewrig-launcher` under
  `~/.crewrig/claude-marketplace`; for Copilot CLI a direct install from
  `~/.crewrig/extensions/copilot`). Using both modes gives two entries. Pick one mode per
  machine. What Claude Code does with two copies that declare the same MCP server name
  is untested.
- Gemini CLI (`~/.gemini/extensions/<name>`) and Antigravity
  (`~/.gemini/config/plugins/<name>`) use the same place as fork mode. For Gemini CLI the
  last install wins. For Antigravity the flow runs `agy plugin install`, then resolves the
  tokens of its `mcp_config.json`.

#### Choose organization extensions in setup

`setup` shows the organization extensions of the lock for the assistant it configures as one checklist.
A forced extension is ticked and stays ticked. An installed one starts ticked, and the others start
unticked. Answer with their numbers or names, separated by commas, with `none` for no optional
extension, or with an empty line to keep the list as shown. Each optional extension you tick asks for
its consent, default no, after the lines that say what it declares. An installed extension you untick
is removed from that assistant only; the hand edits of its files are saved under
`~/.crewrig/org-extensions/saved/`, and the run says where. GitHub Copilot CLI cannot unregister such a
plugin: its files are deleted, but the extension stays listed as disabled, and the run says so.

Without a terminal, give the answers in advance: `--answer extensions=<names>` or
`--answer extensions=none`, and `--answer extension-consent.<name>=yes` or `=no` for each optional
extension. `update` names the other assistants that still hold an older copy of an extension, with
the command that updates each one.

#### Install an organization extension

An extension your organization publishes is listed in `extensions/org/crewrig-extensions.lock.json`.
`extension list` shows it after the core and library extensions, with the locked version and the
state of each assistant. `extension install <name>` installs the locked version, and nothing else:

```sh
node crewrig extension install <name>...
node crewrig extension install <name> --allow-code
```

- The artifact is downloaded from the release the lock names, with `gh`, `glab`, or for a Gitea
  place `gt` (2.3.0 or later) or `tea`, whichever is logged in for the declared host. It is
  checked against the lock's SHA-256 before anything is extracted, and kept in
  `~/.crewrig/org-extensions/cache/`; a cached artifact installs with no forge tool and no network.
- A token variable (`GH_TOKEN`, `GITLAB_TOKEN`, `GITEA_TOKEN` and their enterprise forms) reaches the
  tool only for a host that your environment names: `GH_HOST`, `GITLAB_HOST` or `GITEA_INSTANCE_URL`,
  the CI's own server variables, or a login of the tool for that host. `github.com` and `gitlab.com` need
  no variable. The declared host never designates one: a token for any other host stops the run before
  its first call, naming the variable to set. `author publish` follows the same rule.
- Each extension is built for every assistant it supports before anything is written. A refusal
  of any build, or of any check, writes nothing.
- Each optional organization extension asks, on each run, with `no` as the default, because installing it runs
  its publisher's code with your privileges. The question prints what the extension declares: its hooks with the
  commands they launch, and its MCP and language servers with their launch commands. The list is not exhaustive,
  since skills, agents, commands and settings may run commands too. `--allow-code` gives the answer without the
  question; a run with no terminal needs it, and otherwise exits with 2. A refused extension is left out and the
  others are installed. The consent informs; it does not sandbox. The barrier is the review of this repository and
  of its lock, described in *Protect the repository* below.
- A change you made by hand to an installed copy is saved under `~/.crewrig/org-extensions/saved/`
  before the copy is replaced, and the flow says where. A copy it cannot check is named as such.
- A plugin of the same name that Claude Code or Copilot CLI installed by another route stops the
  install before any write, with the command that removes it.
- The records of the installed copies are in `~/.crewrig/org-extensions/records/`, one file per
  assistant. Removing an extension is not yet part of the flow.

This is the same internal, unstable family as above; it may change without a SemVer promise.

### Propose a skill or an agent

A skill is a folder `artifacts/org/skills/<name>/` holding a `SKILL.md`. An agent is a
folder `artifacts/org/agents/<name>/` holding an `AGENT.md`. Each file starts with a
front matter block; the smallest one that builds is:

```markdown
---
name: <name>
description: <one sentence: what it does and when to use it>
type: skill
---
```

Use `type: agent` in an `AGENT.md`.

`setup` installs the library skill `org-authoring` at user scope. Ask your assistant to write a skill,
an agent, a command or a hook: the skill reads the format of your pinned version, scaffolds the folder,
runs the checks and `build`, and promotes a component only when you ask.

The full format, the one `build` checks, is the reference of your pinned version:
`node crewrig author format` prints it, `--section <slug>` prints one section and `--path`
its file. It is generated with the pinned version, so it cannot go stale in this
repository. Read its sections "Source File Format", "Field Reference" and "Build Outputs".

Follow the steps below.

1. Create a branch.
2. Add the component under `artifacts/org/skills/<name>/` or
   `artifacts/org/agents/<name>/`.
3. Run `node crewrig build`, then `node crewrig components`, which refreshes
   [the component list](#the-component-list).
4. Run `node crewrig author check`, and fix what `build` and `author check` report. They
   name the file that fails. Look at the result in `dist/`.
5. Commit and push the branch.
6. Open a pull request in this repository, as for any other change.

Once the pull request is merged, everybody receives the component with
`node crewrig update --cli <name>`.

## Maintain the organization repository

This part is for the people who own this repository.

### Initialize it, once

Run these steps once, in the repository created from the template, before anybody
else uses it.

1. Run `node crewrig init` at the root of the repository. `init` takes the repository
   that receives feedback on your organization's components from the `origin` remote,
   when it is one of the [accepted addresses](#repository-addresses-that-init-accepts) and
   not the CrewRig upstream repository. Otherwise, pass it:
   `node crewrig init --feedback-repo <url>`, for example
   `https://github.com/acme/crewrig-config`. It also writes a
   [CI pipeline](#the-ci-pipeline) for GitHub or GitLab, and says which file it wrote.
   If it wrote none and you want one, copy the file as that section says: `init` runs
   once.
2. Replace the placeholders in this file and delete the note at its top.
3. Edit `config/ORGANIZATION.md`, `config/TOOLS.md` and the files under `config/teams/`.
   They describe the organization and are installed on every colleague's machine by
   `setup`; `setup` stops when `config/ORGANIZATION.md` or `config/TOOLS.md` is missing.
   It warns when one of them still holds a placeholder line of its template, or when the
   team picked is still an unedited CrewRig sample such as `ATLAS`.
4. Run `node crewrig build` once. It adds `config/SOUL.md`, `config/PROFILE.md` and
   `dist/` to `.gitignore`, creating the file if needed. Without those lines, `setup`
   prints a warning that names the missing ones.
5. Review what `init` and `build` created, then commit it.
6. If you will collect feedback with the skill `harness-curator`, create its nine labels in
   the repository that receives the feedback: see
   [Create the feedback labels](#create-the-feedback-labels).

`init` creates `config/`, `artifacts/org/skills/`, `artifacts/org/agents/`,
`artifacts/community/hooks/`, `CREWRIG-COMPONENTS.md`, `crewrig.config.toml` and at most one
pipeline file. It
refuses, with exit code 1 and nothing written, when `crewrig.config.toml` already exists
or when the directory holds a file or directory the template does not provide. Without
`--feedback-repo` and without a usable `origin`, it exits with code 2 and writes nothing.

The directories `artifacts/community/hooks/` and `artifacts/org/hooks/` hold the hooks of
your organization, one directory for each hook. A hook is a small script that runs in every
colleague's AI sessions: before a tool call, which it can refuse, or when a session ends.
`node crewrig author format --section hooks` prints the format. `node crewrig build` checks
the hooks and writes a preview of them under `dist/`. `setup` lists them, asks each
colleague for consent, and installs them. A file that is not part of a hook makes `build`
and `setup` stop with exit code 1, except one whose name starts with a dot. `author check` and
`author promote` do not cover hooks; `build` is the check for them.

A hook runs with the colleague's own privileges, and nothing in the framework checks what it
does: review every change to these directories as you review code that you run yourself.

#### Repository addresses that init accepts

| Host | Address |
| --- | --- |
| Any | `https://<host>/<owner>/<repo>` |
| github.com | also `git@github.com:<owner>/<repo>`, as `origin` only |
| GitLab | also `git@<host>:<owner>/<repo>`, as `origin` only, and a project in a subgroup in both forms, such as `https://gitlab.com/acme/platform/crewrig-config` |

A GitLab host is `gitlab.com`, a host whose name starts with `gitlab.`, or a host that you
list in the environment variable `CREWRIG_GITLAB_HOSTS`, separated by commas. `github.com` is
never one, even when you list it. A path with a segment `-`, such as `/-/issues`, is a page of
a project and is refused. An `ssh://` origin selects the pipeline, but `init` does not take the
feedback repository from it: pass `--feedback-repo`.

```sh
CREWRIG_GITLAB_HOSTS=git.acme.example node crewrig init
```

`init` writes the `https` form in `crewrig.config.toml`, as `feedback_repo`. The skills that
file feedback read the same variable: set it on every machine that runs them, otherwise they
take the host for a Gitea forge.

#### The CI pipeline

`init` looks at the host of `origin`, even when you give `--feedback-repo`:

| Host of `origin` | File |
| --- | --- |
| github.com | `.github/workflows/crewrig.yml` |
| a GitLab host, as defined above | `.gitlab-ci.yml` |
| any other, or no `origin` | none |

`--ci github`, `--ci gitlab` or `--ci none` decides instead. Use it for a self-managed forge
with another name.

The pipeline runs `node crewrig build`, then `node crewrig author check`, on each pull
request or merge request and on each push to the default branch, and fails when one of
them fails. It needs no secret. It downloads the pinned CrewRig version, from `base_url`
when the pin has one, and keeps it in the CI cache; the runner needs access to that
address, and on GitLab to the image `node`. One check does not run there: that a component
you changed also has a new `metadata.provenance.version`. Run it on your machine, against
the branch you will merge into: `node crewrig author check --base origin/main`.

On GitHub, a push starts the pipeline on `main` and `master` only. If your default branch has
another name, change the list `branches` in the file.

The file is yours from then on. No CrewRig command changes, compares or removes it, and a new
pin does not update it. To add the pipeline to a repository that `init` created without one,
or to take a later version of it, copy the file of your pinned version, 1.1.0 or later:

```sh
# GitHub
curl -fsSL --create-dirs -o .github/workflows/crewrig.yml https://raw.githubusercontent.com/crewrig/crewrig/crewrig-v<version>/templates/org-ci/github.yml
# GitLab
curl -fsSL -o .gitlab-ci.yml https://raw.githubusercontent.com/crewrig/crewrig/crewrig-v<version>/templates/org-ci/gitlab-ci.yml
```

#### Create the feedback labels

The skill `harness-curator`, which `setup` installs, opens issues in your feedback
repository with nine labels. Create them once, from a machine where `setup` has run and where
the CLI of your forge, `gh` or `glab`, is logged in with the right to manage labels.
`--dry-run` prints them and changes nothing. With Claude Code:

```sh
node ~/.claude/skills/harness-curator/scripts/setup-labels.ts --repo <address> --dry-run
node ~/.claude/skills/harness-curator/scripts/setup-labels.ts --repo <address>
```

`<address>` is `<owner>/<repo>` on github.com and the full `https` address on GitLab. For
a GitLab host other than `gitlab.com` or `gitlab.*`, set `CREWRIG_GITLAB_HOSTS` for these
commands, even if `init` worked without it: otherwise the script calls `gh`, and `--dry-run`
does not show the difference.

The other AI CLIs hold the skill in `~/.gemini/skills/` (Gemini CLI), `~/.copilot/skills/`
(Copilot CLI) or `~/.gemini/config/skills/` (Antigravity CLI). You can run the command again without harm.
On another forge, such as Gitea, create by hand the nine labels that `--dry-run` lists.

#### Schedule the feedback run

`harness-curator` can also run every week on one person's machine, never in CI, because it
reads the friction reports in that machine's shared memory. That machine needs MemPalace
with a palace it can open, and the forge CLI of each target logged in with its own `auth
login`: a login held only by a token variable does not reach the job. The first command
checks these prerequisites and shows what it would install, the second checks them and
installs the job, and the last one removes it. The job keeps the value that
`CREWRIG_GITLAB_HOSTS` has at the time: install it again after a change.

These checks cover the targets of the reports pending at that moment. When none is pending, one
working forge CLI is enough, whichever forge it serves: check yourself that the CLI of your
feedback repository is logged in.

```sh
node ~/.claude/skills/harness-curator/scripts/schedule-curator.ts --frequency weekly --hour 9 --dry-run
node ~/.claude/skills/harness-curator/scripts/schedule-curator.ts --frequency weekly --hour 9
node ~/.claude/skills/harness-curator/scripts/schedule-curator.ts --uninstall
```

### The component list

`CREWRIG-COMPONENTS.md` lists every skill, command, agent, rule, hook and MCP server that
`setup` can install from the pinned version and from this repository, for each AI CLI. It
gives the version of each one that declares a version, says whether it is installed by
default, conditionally or on request, and links each CrewRig component to its source on
GitHub, also when you use a mirror. It also names the CrewRig role and lifecycle skills and
agents that organizations do not receive.

The file is generated: do not edit it. Refresh it and commit it after a change of pin or of
an organization component:

```sh
node crewrig components
```

`node crewrig author check`, which the CI pipeline runs, fails when the file does not match.
A repository without the file only gets a notice; run the command once to adopt it. After a
change of pin, the diff of the file shows what was added, removed or updated.

### Add skills and agents

Put them under `artifacts/org/skills/<name>/` and `artifacts/org/agents/<name>/`, as
described in "Propose a skill or an agent". Colleagues can propose them through pull
requests; you review and merge them.

`node crewrig build [--org-dir <path>]` compiles them into `dist/`, a preview that git
ignores. `setup` compiles them itself, so a colleague never needs to run `build`. When a
component fails validation, `build` exits with code 1, names the source file and leaves
the previous `dist/` as it was. When the organization has no component yet, it exits with
code 0 and says so.

`build` only warns about a component whose `name` it cannot read, for example because the
front matter is not valid YAML, and leaves it out. Run `node crewrig author check` as well: it
exits with code 1 for such a component. It also exits with code 1 for errors that `build`
accepts, such as a description over 1024 characters, a `metadata.provenance.version` that is
not `MAJOR.MINOR.PATCH` or a file larger than 1 MiB. Its quality findings on a skill are mostly
warnings, except when the skill ships `evals/evals.json`: they are then errors, in your
pipeline too. Neither command sees a folder that holds no `SKILL.md` or `AGENT.md` under that
exact name.

### Optional overlays

Beside `artifacts/org/`, the repository may hold these paths. Each one is optional:
a missing one is simply not applied, and `build` and `setup` name the missing ones in one
line. A present one that is not valid stops the command with exit code 1 and names it.

| Path | What it does |
| --- | --- |
| `AGENTS.org.md` | The organization's rules, installed as rule file `66` of each AI CLI. |
| `mcp-servers.org.json` | MCP servers, under `mcpServers`, added to the MCP configuration of each AI CLI. |
| `model-prices.org.json` | The organization's model prices; `build` and `setup` check it, and `node crewrig usage price` prices with it (`--org-dir <path>`, else the working directory). |
| `model-mappings/<cli>.org.yml` | The models of one AI CLI (`claude`, `gemini`, `copilot` or `antigravity`), merged over CrewRig's. |
| `artifacts/org/`, `artifacts/community/` | The two tiers of components: `skills/`, `agents/`, `commands/`, `policies/`, `mcp-servers/` and `themes/`. `setup` asks once per tier. |
| `extensions/org/` | Organization extensions, each in `extensions/org/<name>/`, with the declarations `crewrig-extensions.json` and the lock `crewrig-extensions.lock.json` beside them. The `author` commands read them; `build` and `setup` do not (see *Organization extensions*). |

When a component or a server leaves the repository, the next `setup` removes the copy it
had installed and prints one line for it. It removes only what it installed itself, as
listed in a record it keeps under `~/.crewrig/`, and leaves a copy you changed in place.

### Move to a new CrewRig version

Changing the pin is a reviewed edit of `crewrig.pin.json`, made in a pull request.

1. Open the page of the release you want, under
   <https://github.com/crewrig/crewrig/releases>.
2. Set `version` to its version, the tag without the `crewrig-v` prefix.
3. Set `sha256` to the SHA-256 digest of its `crewrig-<version>.tgz` asset. With the
   GitHub CLI, this command prints `sha256:<hex>`; the pin takes the hex only:

   ```sh
   gh release view crewrig-v<version> --repo crewrig/crewrig --json assets --jq '.assets[].digest'
   ```

4. Commit the change and open a pull request.

The reviewer checks the digest against the release page again, then merges. Colleagues
pick the new version up with `node crewrig update --cli <name>`. `update` never edits
the pin.

#### Let Renovate propose the new version

[Renovate](https://docs.renovatebot.com/) can open that pull request for you, on GitHub and
on GitLab (a merge request there). When a new stable CrewRig version is released, it changes
`version` and `sha256` together and reads the digest that GitHub publishes for the asset.
Dependabot is not covered: it reads fixed file formats, and this file is not one of them.

1. Run Renovate on this repository. On GitHub, install the
   [Renovate app](https://github.com/apps/renovate). On GitLab, follow
   [its GitLab page](https://docs.renovatebot.com/modules/platform/gitlab/).
2. Add this file as `renovate.json` at the root, after `node crewrig init`, which refuses a
   directory that already holds it. If you have a Renovate configuration, merge
   `customDatasources`, `customManagers` and `packageRules` into it. Put the rule for the pin
   last in `packageRules`: Renovate applies the rules in order, so a later rule that enables
   automatic merging would win over it.

```json
{
  "$schema": "https://docs.renovatebot.com/renovate-schema.json",
  "customDatasources": {
    "crewrig": {
      "defaultRegistryUrlTemplate": "https://api.github.com/repos/crewrig/crewrig/releases?per_page=100",
      "transformTemplates": [
        "{\"releases\": [$[$contains(tag_name, /^crewrig-v/)].{\"version\": $substringAfter(tag_name, \"crewrig-v\"), \"digest\": $substringAfter(assets[$contains(name, /^crewrig-.*\\.tgz$/)].digest, \"sha256:\"), \"releaseTimestamp\": published_at, \"changelogUrl\": html_url}[digest]]}"
      ]
    }
  },
  "customManagers": [
    {
      "customType": "regex",
      "managerFilePatterns": [
        "/^crewrig\\.pin\\.json$/"
      ],
      "matchStrings": [
        "\"version\":\\s*\"(?<currentValue>[^\"]+)\"[^}]*?\"sha256\":\\s*\"(?<currentDigest>[0-9a-f]{64})\""
      ],
      "depNameTemplate": "crewrig",
      "datasourceTemplate": "custom.crewrig",
      "versioningTemplate": "semver"
    }
  ],
  "packageRules": [
    {
      "matchDatasources": [
        "custom.crewrig"
      ],
      "automerge": false,
      "prBodyNotes": [
        "Before you merge, compare `version` and `sha256` with the digest of the archive on the [release page](https://github.com/crewrig/crewrig/releases)."
      ]
    }
  ]
}
```

Renovate changes the pin only, so `author check` fails on its pull request until the
[component list](#the-component-list) is refreshed. Check out its branch, run
`node crewrig components`, commit and push. Renovate then
[stops updating that branch](https://docs.renovatebot.com/updating-rebasing/): merge it, or
close it under another title so that Renovate opens a new one.

Review its pull request as you review a change made by hand: compare `version` and `sha256`
with the digest of the asset on the
[release page](https://github.com/crewrig/crewrig/releases), then merge. Do not enable
automatic merging for this file: that check is what protects you from a wrong digest.

- **Order of the members.** Keep `version` before `sha256` in `crewrig.pin.json`, as the
  template writes them. In the other order Renovate finds no pin and proposes nothing,
  without an error.
- **Limit.** GitHub lists the 100 most recent releases of the CrewRig repository, extensions
  included. When the latest CrewRig version is older than those, Renovate proposes nothing,
  without an error. Change the pin by hand then.
- **No GitHub account needed.** GitHub answers 60 requests an hour from one address without a
  token, and a run makes one. If your runners share an address that exceeds this, give
  Renovate a github.com token with no permission, in `RENOVATE_GITHUB_COM_TOKEN`.
- **Mirror.** Renovate reads the release list on api.github.com and leaves `base_url` as it is.
  Copy the archive to your mirror before you merge: the launcher downloads it from there and
  checks it against the same digest.
- **No access to github.com.** Serve a copy of the release list, the answer of the address in
  `defaultRegistryUrlTemplate`, from your mirror and put its address there. Refresh the copy
  with each archive. Without a copy, change the pin by hand.

## Reference

### Commands

`node crewrig <command> [arguments...]` runs the pinned CrewRig version in your working
directory with your arguments unchanged and returns its exit code. The commands are
`init`, `build`, `setup`, `update`, `components` and the optional `author` commands, and the `usage price` form of the `usage` family
that reads this directory; any other command exits with code 2, except the families `usage`, `mempalace`, `history`,
`machine` and the internal `extension` family described in "Install an extension".

| Command | Options |
| --- | --- |
| `init` | `--feedback-repo <url>`, `--ci <github\|gitlab\|none>` |
| `build` | `--org-dir <path>` |
| `setup` | `--cli <claude\|gemini\|copilot\|antigravity>` (required), `--org-dir <path>`, `--answer <id>=<value>` (repeatable) |
| `update` | the same as `setup` |
| `components` | `--org-dir <path>`, at most once |
| `usage price` | `--org-dir <path>`, at most once; the working directory when absent |

`--org-dir` names the organization repository when you run the command from another
directory. Once started, `build`, `setup`, `update` and `components` exit with 0 (success), 1 (failure) or 2 (usage
error: unknown option, missing or unknown `--cli`).

### Authoring commands (optional)

These commands serve whoever writes a component. Each one is optional: `build`, `setup`
and `update` do not need them.

| Command | Status | What it does |
| --- | --- | --- |
| `node crewrig author format [--path \| --section <slug>]` | optional | Prints the format reference of the pinned version, its path, or one of its sections. |
| `node crewrig author check [<name>...] [--strict] [--json] [--base <ref>]` | optional | Runs the quality, description-length, version and metadata checks on the components of `artifacts/org/` and `artifacts/community/`. |
| `node crewrig author evals <skill> --mock` | optional | Checks the wiring of a skill's evals offline; a real run is not offered from this repository in this version. |
| `node crewrig author promote <skill\|agent\|command> <name> [--dry-run]` | optional | Moves a component from `artifacts/community/` to `artifacts/org/` after the checks; the move is then reviewed in a pull request. |
| `node crewrig author pack [<name>...]` | optional | Writes the archive `dist/extensions/<name>-<version>.tgz` of each organization extension, or of each one when none is named. Run it after `build`. |
| `node crewrig author lock <name>...` | optional | Records in `extensions/org/crewrig-extensions.lock.json` the archive of each named extension, after `author pack`. |
| `node crewrig author publish [--dry-run \| --propose]` | optional | Publishes each organization extension as a release of the publication place, with its archive as the asset, then records the digest the forge holds in the lock. `--propose` also commits the lock to the branch `crewrig/extension-lock` and opens the request that merges it. `--dry-run` prints the plan and writes nothing. |

### Organization extensions

An organization extension is a directory `extensions/org/<name>/` that holds an `extension.json` in the format of the
`core` and `library` extensions, a `package.json` with the same version, and the files the extension launches. The
commands below read them; nothing runs the extension's own code.

- `extensions/org/crewrig-extensions.json` declares where the organization publishes its extensions:
  `schemaVersion` (`1`), `publication` (`forge` `github`, `gitlab` or `gitea`, `host`, and `repository`, the path on
  that host, with two segments on GitHub and Gitea and at least two on GitLab), and optionally `assistants` (the
  assistants the extensions support, `claude`, `gemini`, `copilot` or `antigravity`; absent means all four),
  `forced` (the extensions that every colleague receives) and `removal` (`default` and `byName`, each `report`,
  `ask` or `auto`, for an extension that the lock no longer holds). It is required once an extension exists.
- `extensions/org/crewrig-extensions.lock.json` records what colleagues receive: `schemaVersion` (`1`) and, for each
  extension, its `version`, `tag` (`<name>-v<version>`), `asset` (the archive file name) and `sha256` (the digest of the
  archive). An extension the lock does not hold is not offered to colleagues.
- Order: `node crewrig build`, then `node crewrig author pack`, then `node crewrig author lock <name>...`. `build`
  replaces `dist/`, so an archive written before it is lost; `author lock` names the archive it cannot find.
- `node crewrig author check` checks the declarations, the lock and each extension, and `author pack` and
  `author lock` refuse to write while one of them has an error.
- A launched file is `node` followed by one file of the extension, written as `${extensionRoot}/<file>`, for an MCP
  server, a language server (`claude.lsp`) or a hook. Every module that the launched file imports must be built into
  Node.js or be a file of the extension, so a dependency is bundled into the file (for example with esbuild) and a
  bare package name or a `#` import is refused. A file that a launched file loads through a relative path is packed
  with it. A launched file that no installer delivers yet (a language server, a hook file outside `hooks/`, an MCP
  entry point outside `dist/`) is packed, but it does not run for a colleague until the delivery of a later slice.
- A hook command is one line: `node`, then one file of the extension written as `${extensionRoot}/<file>`, then its
  arguments. A backslash, `%`, `^`, a backtick, `$(`, a double quote inside single quotes, or a shell operator (`;`, `&`,
  `|`, `<`, `>`, `(` or `)`) that is not inside double quotes is refused, these being forms that a POSIX shell and `cmd`
  read differently. The check does not promise that every command it accepts reads alike in both (spec 0332 R11).

#### Publish the extensions

`node crewrig author publish` runs in the continuous integration of the organization repository, not on a workstation.
It runs every check of `author pack` first and refuses before it writes anything on the forge. Then it publishes each
version that is not yet released as a release tagged `<name>-v<version>`, with the archive as its one asset. A release
is never replaced, deleted or moved. It then reads each asset back from the forge and records its digest in the lock.
With `--propose`, it commits the lock alone to the branch `crewrig/extension-lock` as one commit on the default branch,
and opens the request that merges it, or leaves the open one as it is. Publishing a version and proposing its lock are
two steps: a release that is published while the request is refused stays published, and the run exits 1 and says how
to propose the lock by hand.

The framework ships three example pipelines, one per forge, in `templates/org-ci/`: `github-publish.yml`,
`gitlab-publish.yml` and `gitea-publish.yml`. No command copies them. To use one, copy it from the CrewRig release that
the pin names into `.github/workflows/` (GitHub), into `.gitlab/` and include it from `.gitlab-ci.yml` (GitLab), or into
`.gitea/workflows/` (Gitea), then edit it. Each one runs `author check --base` on every pull or merge request, so a
changed extension whose version did not change is refused before it is merged, and runs `author publish --propose`
after a push to the default branch.

The rights and the secret each one needs:

- **GitHub.** The secret `CREWRIG_PUBLISH_TOKEN`, a personal access token or a GitHub App token with contents write and
  pull requests write on this repository. Without it the job uses its own token, but a request that token opens starts
  its workflow runs only after a maintainer approves them. On GitHub Enterprise Server, `gh` takes its token from
  `GH_ENTERPRISE_TOKEN` rather than `GH_TOKEN`, so the example sets both.
- **GitLab.** The variable `CREWRIG_PUBLISH_TOKEN` is required: a project or group access token with the scopes `api`
  and `write_repository`, of the Developer role, masked and protected. `CI_JOB_TOKEN` cannot start the pipeline of a
  pushed branch. Every script of the publication job receives the variable.
- **Gitea.** The secret `CREWRIG_PUBLISH_TOKEN` is required: the access token of a bot user with write access to this
  repository. Gitea 1.26 or later is needed for the `concurrency` of its file.

A colleague receives a version only after the lock request is merged. Until then the released archive exists on the
forge, and `node crewrig build` and `node crewrig setup` of a colleague ignore it. Configure the default branch so that
a request must be up to date with it before it merges (*require branches up to date*): two requests then cannot merge
the same version. When you delete an organization extension, run `node crewrig author lock <name>`: it removes that
name from the lock, and the request that removes it is reviewed like any other.

#### Protect the repository

A colleague who consents to an organization extension runs its publisher's code, and the consent only informs them:
nothing in the framework checks that code. Protect the default branch of this repository so that the review of
`extensions/org/` and of the lock is the barrier: no direct push, and every change reaches the branch through a request
that a second person approves (*require a review*, with at least one approval from a reviewer other than its author).
The lock is part of that review: a colleague's install checks each archive against the digest that the lock holds
(spec 0334 R7, R11).

### The pin

`crewrig.pin.json` is a JSON object with these members:

| Member | Content |
| --- | --- |
| `version` | The exact CrewRig version, without the `crewrig-v` prefix. |
| `sha256` | The SHA-256 digest of the release asset: 64 lowercase hexadecimal characters. |
| `base_url` | Optional. The base URL to download from; see "Using a mirror". |

The launcher refuses an archive whose digest differs from `sha256`.

### Cache

The first run downloads the release, checks it against `crewrig.pin.json` and caches it
under `~/.crewrig/versions/<version>/`, in the home directory of the user who runs the
launcher. Later runs of the same version need no network access.

### Using a mirror

To fetch the release from your own mirror, set the member `base_url` in
`crewrig.pin.json` to the base URL of the mirror. The mirror must serve the GitHub
Releases layout: `<base>/crewrig-v<version>/crewrig-<version>.tgz`. The default base is
`https://github.com/crewrig/crewrig/releases/download`. A base URL is an `http:` or
`https:` URL with a host and no query string, no fragment and no credentials. For a
single invocation, the environment variable `CREWRIG_RELEASE_BASE_URL` overrides
`base_url`; an empty value makes `base_url` apply again. The launcher verifies the digest
the same way for every base URL.

### Launcher exit codes

| Code | Meaning |
| --- | --- |
| 10 | Node.js is older than version 24. Nothing is downloaded. |
| 11 | The pin file, the base URL or `CREWRIG_RELEASE_BASE_URL` is defective. |
| 12 | The download failed: HTTP error, stalled or interrupted transfer, file too large, or too many redirects. |
| 13 | The digest of the download differs from `sha256`. |
| 14 | The extraction, the version descriptor or the cache failed. |

The launcher can end any command with these codes before the command starts, for
example when the pinned version cannot be downloaded. Once `update` is running, it exits
only with 0 or 1: when the launcher fails during the `setup` step that `update` starts,
`update` reports the launcher's code and exits with 1.
