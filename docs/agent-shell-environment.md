# Agent shell environment

<!-- crewrig-doc: section=adoption nav_order=30 published=true title="Agent shell environment" -->

## The problem

An agent runs its shell commands in a tool shell that inherits your shell's
aliases. Many people alias `cp`, `mv` and `rm` to their `-i` form, so that
they are asked before a file is overwritten or removed. Nobody can answer
that prompt in an agent's tool shell: the command either hangs, or the
empty answer skips the file.

The tool shell may also be zsh. zsh does not split an unquoted variable into
words the way bash does, so a script written for bash can misbehave there
without an error. CrewRig's `developer` and `pr-logbook` agents carry the rules
for both cases in their `Shell hygiene` section
([developer](../artifacts/core/agents/developer/AGENT.md),
[pr-logbook](../artifacts/core/agents/pr-logbook/AGENT.md)).

## Check your shell

```sh
task doctor-shell
```

The task reads the `cp`, `mv` and `rm` aliases that your shell defines
(`$SHELL -ic alias`, with a 10-second limit) and reports each one whose
expansion adds an interactive flag (`-i`, `-I`, `-iv`, `--interactive`):

```text
doctor-shell: warning: cp is aliased to 'cp -i'
doctor-shell: hint: agent tool shells inherit these aliases, so an agent's cp, mv or rm
...
```

- One `warning` line per alias, then one `hint` line.
- A zsh shell also gets an `info` line about word splitting. It is a reminder,
  not a warning.
- The task exits 0 whatever it finds. `task doctor-shell -- --strict` exits 1
  when a warning exists, for a check you run yourself.
- A shell that does not answer in time, or cannot be started, is reported as
  `cannot probe` and nothing is flagged.
- On Windows the task reports that it is not applicable.

It only reads. It sends nothing anywhere and changes no file. A warning in
your own terminal is expected: the aliases are still yours there. To see what
an agent's tool shell sees, set the variable that the agent sets, for example
`CLAUDECODE=1 task doctor-shell`.

## Fix it on your side

Guard the aliases in your shell startup file so that they apply to
interactive use only. Claude Code sets `CLAUDECODE=1` in its tool shell, so
this works for the zsh or bash `rc` file:

```sh
if [[ -z $CLAUDECODE ]]; then
  alias cp='cp -i'
  alias mv='mv -i'
  alias rm='rm -i'
fi
```

For fish, wrap the `alias cp 'cp -i'` lines in `if not set -q CLAUDECODE`
and `end`. Other agent CLIs may set a different variable. To find it, run
`env` in that CLI's tool shell and use the variable that identifies the CLI.

Open a new shell, then run `CLAUDECODE=1 task doctor-shell`. It simulates the
agent's tool shell, and it should report no warning. Your own terminal keeps
the aliases, so a plain `task doctor-shell` there still warns.

## What CrewRig does not do

- It never unaliases your shell. It does not run `unalias`, edit your `rc`
  files, or change your login shell. The aliases are your environment, and
  the fix above is yours to apply.
- It does not run at setup time or at the start of a session, so it adds no
  output to an ordinary session. You run `task doctor-shell` when you want it.
- It checks only `cp`, `mv` and `rm`. Other aliases are not its concern.
- Agents do not need your aliases removed to work. The `developer` and
  `pr-logbook` agents are told to call `command cp -f`, `command mv -f` and
  `command rm -f`, which bypass an alias for one command without changing it.
  Other agents carry no such rule yet.
