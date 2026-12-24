# Hook

Read this file after the colleague has asked for a hook. A hook is a small script of the organization that runs in the
colleagues' sessions. The format of a hook is in the reference of the pinned version; this file says what to ask, which
sections to read and what to check. The steps of the skill that concern `author check` and `author promote` do not apply
to a hook: `author check` and `author promote` cover skills, agents and commands only, and `build` is the validation of a
hook.

## Questions to ask

- What the hook must watch for, and in which situation: a call of a tool, or the end of a session.
- Its event. The `pre-tool` event runs before each tool call and can refuse it; the `session-end` event runs once when a
  session ends and cannot refuse anything. Read the events section before choosing: a CLI may have no native event for
  one of the two, and `build` then says so.
- For a `pre-tool` hook: whether it watches every tool or only shell calls, and what a failure of the hook should do,
  allow the call or refuse it. Explain the trade-off to the colleague before choosing.
- The description, in one line: the colleagues read it before they accept the hook.

## Naming rule

The name is also the name of the folder: a lowercase letter, then lowercase letters, digits and hyphens, at most 40
characters. A hook name must be unique across the organization and the sandbox tier.

## Scaffold

Scaffold it with `scripts/scaffold.ts` (step 3 of the skill), type `hook`, the name and the event. It writes a folder
`artifacts/org/hooks/<name>/` holding a manifest with the required keys and a script that objects to nothing, so the hook
allows every call until its check is written. Replace the body of the script with the check, reading the sections below.

## Sections of the format to read

- `node crewrig author format --section hook-manifest` for the keys of the manifest, their values and their defaults.
- `node crewrig author format --section hook-events` for the two events and the CLIs that lack one of them.
- `node crewrig author format --section hook-input` for what the script reads on its standard input.
- `node crewrig author format --section hook-answer` for what the script writes to allow or refuse a call.
- `node crewrig author format --section when-a-hook-fails` for what a failing hook does.
- `node crewrig author format --section what-a-hook-can-do-and-what-protects-you` for the limits of the protection.
- `node crewrig author format --section hook-writing-advice` for the practices that keep a hook fast and safe.

## Checks

There is no `author check` for a hook. Run `node crewrig build` and read its result as step 6 of the skill says. A line
that says a hook cannot be wired on a CLI is reported as it is: name the CLIs on which the hook does not run, according to
the events section, and then the hook is done. A rejected hook, or a warning that names its file, is not done.
