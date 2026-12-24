// scaffold.ts — writes one component of the organization directory with its universal fields and a body placeholder,
// and nothing else (spec 0320 R10). Run it from the organization directory, the working directory of the session.
// Usage: node <skill-dir>/scripts/scaffold.ts <skill|agent|command|hook> <name> [<event>]
//   <event> is required for a hook and refused for the other types: pre-tool or session-end.
// Exit codes: 0 written; 1 refused, nothing written (an existing component of that name, an unsafe name, a link or a
// file on the way, a directory that cannot be created); 2 usage error, nothing read.
// Self-contained on purpose: no import, the built-in modules through process.getBuiltinModule. A component of the
// same name is never overwritten: each file is created exclusively.

const fs = process.getBuiltinModule("node:fs") as typeof import("node:fs");
const path = process.getBuiltinModule("node:path") as typeof import("node:path");

const TYPES = ["skill", "agent", "command", "hook"] as const;
const EVENTS = ["pre-tool", "session-end"] as const;
const COMPONENT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HOOK_NAME = /^[a-z][a-z0-9-]{0,39}$/;
const USAGE =
  "usage: node <skill-dir>/scripts/scaffold.ts <skill|agent|command|hook> <name> [<event>]; the event (pre-tool or session-end) is required for a hook";

type Type = (typeof TYPES)[number];

function refuse(message: string): never {
  process.stderr.write(`scaffold: ${message}\n`);
  process.exit(1);
}

function usage(): never {
  process.stderr.write(`${USAGE}\n`);
  process.exit(2);
}

function isType(value: string): value is Type {
  return (TYPES as readonly string[]).includes(value);
}

// --help prints the usage and exits 0; the file is written synchronously, so the text survives the exit on every platform.
if (process.argv.slice(2).some((arg) => arg === "--help" || arg === "-h")) {
  fs.writeSync(
    1,
    `${USAGE}\nRun it from the organization directory. Exit codes: 0 written; 1 refused, nothing written; 2 usage.\n`,
  );
  process.exit(0);
}

const [kind = "", name = "", event = ""] = process.argv.slice(2);
if (process.argv.length < 4 || process.argv.length > 5 || !isType(kind)) usage();
if (kind === "hook") {
  if (!(EVENTS as readonly string[]).includes(event) || process.argv.length !== 5) usage();
} else if (process.argv.length !== 4) {
  usage();
}

const valid =
  kind === "hook" ? HOOK_NAME.test(name) : name.length <= 64 && COMPONENT_NAME.test(name);
if (!valid) {
  refuse(
    kind === "hook"
      ? `"${name}" is not a hook name: a lowercase letter, then lowercase letters, digits and hyphens, at most 40 characters`
      : `"${name}" is not a ${kind} name: lowercase letters and digits with single hyphens, at most 64 characters`,
  );
}

/** The directory of the organization that holds the component of `kind` (`artifacts/org/skills`, and so on). */
const FOLDER: Readonly<Record<Type, string>> = {
  skill: "skills",
  agent: "agents",
  command: "commands",
  hook: "hooks",
};

/** Lstat one path of the organization: a link is refused, a missing path is `undefined`. */
function probe(rel: string): import("node:fs").Stats | undefined {
  const abs = path.join(process.cwd(), rel);
  let stat: import("node:fs").Stats;
  try {
    stat = fs.lstatSync(abs);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    refuse(`${rel} cannot be inspected: ${(error as Error).message}`);
  }
  if (stat.isSymbolicLink()) refuse(`${rel} is a link; a component is not written through a link`);
  return stat;
}

/** Create the folders of `artifacts/org/<folder>/<name>` that are missing, each one checked before it is made. */
function folders(dirs: readonly string[]): void {
  let current = "";
  for (const dir of dirs) {
    current = current === "" ? dir : `${current}/${dir}`;
    const stat = probe(current);
    if (stat === undefined) {
      fs.mkdirSync(path.join(process.cwd(), current));
    } else if (!stat.isDirectory()) {
      refuse(`${current} is not a directory`);
    }
  }
}

const folder = FOLDER[kind];
const component = kind === "command" ? `${name}.md` : name;
const ORG = ["artifacts", "org"].join("/");
const dirs = ["artifacts", ORG, `${ORG}/${folder}`];
const target = kind === "command" ? `${ORG}/${folder}/${component}` : `${ORG}/${folder}/${name}`;

for (const dir of dirs) {
  const stat = probe(dir);
  if (stat !== undefined && !stat.isDirectory()) refuse(`${dir} is not a directory`);
}
if (probe(target) !== undefined) refuse(`${target} already exists; choose another name or edit it`);

const frontmatter = (type: Type): string =>
  [
    "---",
    `name: ${name}`,
    "description: TODO one line that says what this component does and when to use it.",
    `type: ${type}`,
    "---",
    "",
    "TODO: the body of the component, written from the reference of the pinned version.",
    "",
  ].join("\n");

/** The files of the component, relative to the organization directory, with their text. */
function filesOf(): Array<{ rel: string; text: string }> {
  if (kind === "skill") return [{ rel: `${target}/SKILL.md`, text: frontmatter("skill") }];
  if (kind === "agent") return [{ rel: `${target}/AGENT.md`, text: frontmatter("agent") }];
  if (kind === "command") return [{ rel: target, text: frontmatter("command") }];
  const manifest = {
    name,
    description: "TODO one line, at most 200 characters, that says what this hook does.",
    event,
    script: `${name}.mjs`,
  };
  return [
    { rel: `${target}/hook.json`, text: `${JSON.stringify(manifest, null, 2)}\n` },
    {
      rel: `${target}/${name}.mjs`,
      text: [
        `// ${name}: objects to nothing. Its input is read and no answer is written, so every call is allowed.`,
        "// Replace this body with the check of the hook, as the hook reference of the format describes.",
        "for await (const chunk of process.stdin) void chunk;",
        "",
      ].join("\n"),
    },
  ];
}

const files = filesOf();
for (const file of files) {
  const parts = file.rel.split("/");
  folders(parts.slice(0, -1));
  if (probe(file.rel) !== undefined) refuse(`${file.rel} already exists; nothing was written`);
}
for (const file of files) {
  fs.writeFileSync(path.join(process.cwd(), file.rel), file.text, { flag: "wx" });
  process.stdout.write(`wrote ${file.rel}\n`);
}
