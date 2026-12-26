// harness-curator-installed.ts — the sandbox of the tests that run the INSTALLED harness-curator skill (spec 0258
// R13 and R15, spec 0323 R11): a copy of the built skill in a temporary HOME outside any checkout, a stand-in
// `mempalace` package, stand-in forge CLIs and stand-in service managers, all of which record their calls. Nothing
// here reaches the network, a real forge, a real scheduler or a real palace: the child PATH holds only the sandbox
// bin directory and every child environment is built from nothing. POSIX only. Not a test file.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { findTool } from "./harness-curator-observe.ts";

export const REPO = path.resolve(import.meta.dirname, "..", "..", "..");
const SOURCE = path.join(REPO, "artifacts", "library", "skills", "harness-curator");
const BUILT = path.join(REPO, "dist", "library", ".claude", "skills", "harness-curator");

/** A secret that the stand-in CLIs print from `auth status`; it must reach no output of the curator. */
export const AUTH_SECRET = "glpat-FAKE-SECRET-7f3a91";
export const SUBGROUP = "https://gitlab.com/acme/platform/crewrig-config";

function sameScripts(): boolean {
  const names = fs
    .readdirSync(path.join(SOURCE, "scripts"), { recursive: true, encoding: "utf8" })
    .filter((n) => !n.includes("__pycache__") && /\.(ts|py|json)$/.test(n));
  return names.every((n) => {
    const built = path.join(BUILT, "scripts", n);
    return (
      fs.existsSync(built) &&
      fs.readFileSync(built).equals(fs.readFileSync(path.join(SOURCE, "scripts", n)))
    );
  });
}

/** The built library copy of the skill; built (again) when absent or behind the sources. */
export function builtSkill(): string {
  if (!sameScripts()) {
    const build = path.join(REPO, "scripts", "build-components.ts");
    const run = spawnSync(process.execPath, [build], { cwd: REPO, encoding: "utf8" });
    if (run.status !== 0) throw new Error(`build-components.ts failed: ${run.stderr}`);
    if (!sameScripts()) throw new Error("dist/library does not hold the skill's sources");
  }
  return BUILT;
}

export interface Drawer {
  readonly drawer_id: string;
  readonly room: string;
  readonly content: string;
}

/** A valid friction drawer that qualifies alone (severity high) and routes to `target`. */
export function friction(id: string, target: string = SUBGROUP): Drawer {
  return {
    drawer_id: id,
    room: "tool",
    content: [
      `FRICTION: the route misled ${id}`,
      "",
      "writer_agent: test-runner",
      `subcategory: installed-${id}`,
      `feedback: ${target}`,
      "severity: high",
      "evidence:",
      "  - SKILL.md:1",
      "",
    ].join("\n"),
  };
}

/** What the stand-in library answers: the drawers, or the `error` member of a listing or of one drawer read. */
export interface Palace {
  readonly drawers?: readonly Drawer[];
  readonly listError?: string;
  /** By drawer id. */
  readonly getErrors?: Readonly<Record<string, string>>;
}

const MCP_SERVER_PY = `import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
WATCHED = ["CREWRIG_GITLAB_HOSTS", "MEMPALACE_PYTHON", "MEMPALACE_PALACE_PATH", "MEMPALACE_PALACE",
           "MEMPAL_PALACE_PATH", "MEMPALACE_CONFIG_DIR", "MEMPALACE_BACKEND", "XDG_CONFIG_HOME"]


def _record(entry):
    with open(os.path.join(HERE, "calls.jsonl"), "a", encoding="utf-8") as log:
        log.write(json.dumps(entry) + "\\n")


_record({"op": "import", "env": {k: os.environ[k] for k in WATCHED if k in os.environ}, "cwd": os.getcwd()})


def _palace():
    with open(os.path.join(HERE, "palace.json"), encoding="utf-8") as handle:
        return json.load(handle)


def tool_list_drawers(wing, limit, offset):
    _record({"op": "list", "wing": wing})
    palace = _palace()
    if palace.get("listError"):
        return {"error": palace["listError"]}
    page = palace.get("drawers", [])[offset:offset + limit]
    return {"drawers": [{"drawer_id": d["drawer_id"], "room": d["room"]} for d in page]}


def tool_get_drawer(drawer_id):
    _record({"op": "get", "id": drawer_id})
    palace = _palace()
    if drawer_id in palace.get("getErrors", {}):
        return {"error": palace["getErrors"][drawer_id]}
    for drawer in palace.get("drawers", []):
        if drawer["drawer_id"] == drawer_id:
            return dict(drawer, metadata={"filed_at": "2026-12-01T00:00:00"})
    return {"error": "Drawer not found: " + drawer_id}


def tool_update_drawer(drawer_id, content):
    _record({"op": "update", "id": drawer_id})
    palace = _palace()
    for drawer in palace.get("drawers", []):
        if drawer["drawer_id"] == drawer_id:
            drawer["content"] = content
    with open(os.path.join(HERE, "palace.json"), "w", encoding="utf-8") as handle:
        json.dump(palace, handle)
    return {"success": True}
`;

// `auth status`: stored hosts (all, none, a list) or a token variable; bare, as glab, any failing instance fails.
const FORGE_JS = `const fs = require("fs"), path = require("path");
const [cli, ...argv] = process.argv.slice(2);
const here = __dirname;
fs.appendFileSync(path.join(here, "forge.jsonl"), JSON.stringify({ cli, argv, cwd: process.cwd() }) + "\\n");
const { hosts, configHost } = JSON.parse(fs.readFileSync(path.join(here, "login-" + cli + ".json"), "utf8"));
const dflt = cli === "gh" ? "github.com" : "gitlab.com";
if (argv.join(" ") === "config get host") process.stdout.write((configHost || dflt) + "\\n");
if (argv[0] === "auth") {
  process.stdout.write("Token: ${AUTH_SECRET}\\n");
  process.stderr.write("Token: ${AUTH_SECRET}\\n");
  const token = cli === "gh" ? process.env.GH_TOKEN : process.env.GITLAB_TOKEN;
  const at = argv.indexOf("--hostname");
  const asked = at > 0 ? [argv[at + 1]] : [dflt, configHost || dflt, ...[].concat(hosts)];
  process.exit(token || hosts === true || asked.every((h) => [].concat(hosts).includes(h)) ? 0 : 1);
}
if (argv[1] === "list") process.stdout.write("[]\\n");
if (argv[1] === "create") process.stdout.write("https://example.invalid/-/issues/1\\n");
`;

export interface ForgeCall {
  readonly cli: string;
  readonly argv: string[];
  readonly cwd: string;
}
export interface PalaceCall {
  readonly op: "import" | "list" | "get" | "update";
  readonly id?: string;
  readonly wing?: string;
  readonly env?: Record<string, string>;
}
export interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly all: string;
}

const jsonl = <T>(file: string): T[] =>
  fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as T)
    : [];

export function script(file: string, body: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`);
  fs.chmodSync(file, 0o755);
}

export interface Sandbox {
  readonly root: string;
  readonly home: string;
  readonly bin: string;
  /** The stand-in service managers (`CREWRIG_TEST_SERVICE_BIN_DIR`). */
  readonly svc: string;
  /** An interpreter that imports the stand-in `mempalace`; also `bin/python3`. */
  readonly python: string;
  /** An interpreter that imports no `mempalace` at all. */
  readonly bare: string;
  palace(palace: Palace): void;
  palaceCalls(): PalaceCall[];
  /** Install the stand-in of `cli`, logged in to every host, none or those listed; `configHost` is its `host` key. */
  forge(cli: "gh" | "glab", hosts?: boolean | readonly string[], configHost?: string): void;
  forgeCalls(): ForgeCall[];
  created(): ForgeCall[];
  serviceCalls(): string[];
  forget(): void;
  /** Copy the built skill to `<home>/<relative>`, replacing what is there; returns its directory. */
  install(relative?: string): string;
  env(extra?: Readonly<Record<string, string>>): Record<string, string>;
  run(
    argv: readonly string[],
    options?: { env?: Record<string, string>; cwd?: string; nodeArgs?: string[] },
  ): Run;
  cleanup(): void;
}

export function makeSandbox(): Sandbox {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "crewrig-hci-")),
  );
  const at = (...p: string[]): string => path.join(root, ...p);
  const [home, bin, svc, lib, tmp] = ["home", "bin", "svc", "pylib", "tmp"].map((d) => {
    fs.mkdirSync(at(d));
    return at(d);
  }) as [string, string, string, string, string];
  const pkg = path.join(lib, "mempalace");
  fs.mkdirSync(pkg);
  fs.writeFileSync(path.join(pkg, "__init__.py"), "");
  fs.writeFileSync(path.join(pkg, "mcp_server.py"), MCP_SERVER_PY);
  const python3 = findTool("python3");
  if (python3 === undefined) throw new Error("python3 not found: these suites need it");
  const python = path.join(bin, "python3");
  script(python, `PYTHONPATH='${lib}' PYTHONDONTWRITEBYTECODE=1 exec '${python3}' "$@"`);
  const bare = at("bare-python");
  script(bare, `unset PYTHONPATH\nPYTHONDONTWRITEBYTECODE=1 exec '${python3}' -S "$@"`);
  script(path.join(bin, "node"), `exec '${process.execPath}' "$@"`);
  fs.writeFileSync(at("forge.cjs"), FORGE_JS);
  for (const tool of ["launchctl", "systemctl", "schtasks"]) {
    script(path.join(svc, tool), `echo "${tool} $*" >> '${at("service.log")}'`);
  }

  const env = (extra: Readonly<Record<string, string>> = {}): Record<string, string> => ({
    HOME: home,
    PATH: bin,
    TMPDIR: tmp,
    LANG: "C.UTF-8",
    USERNAME: "tester",
    CREWRIG_TEST_SERVICE_BIN_DIR: svc,
    ...extra,
  });
  const palace = (value: Palace): void =>
    fs.writeFileSync(path.join(pkg, "palace.json"), JSON.stringify(value));
  palace({ drawers: [] });
  const forgeCalls = (): ForgeCall[] => jsonl<ForgeCall>(at("forge.jsonl"));

  return {
    root,
    home,
    bin,
    svc,
    python,
    bare,
    palace,
    palaceCalls: () => jsonl<PalaceCall>(path.join(pkg, "calls.jsonl")),
    forge(cli, hosts = true, configHost) {
      fs.writeFileSync(at(`login-${cli}.json`), JSON.stringify({ hosts, configHost }));
      script(path.join(bin, cli), `exec '${process.execPath}' '${at("forge.cjs")}' ${cli} "$@"`);
    },
    forgeCalls,
    created: () => forgeCalls().filter((c) => c.argv[0] === "issue" && c.argv[1] === "create"),
    serviceCalls: () =>
      fs.existsSync(at("service.log"))
        ? fs.readFileSync(at("service.log"), "utf8").split("\n").filter(Boolean)
        : [],
    forget() {
      for (const f of [at("forge.jsonl"), at("service.log"), path.join(pkg, "calls.jsonl")])
        fs.rmSync(f, { force: true });
    },
    install(relative = ".claude/skills/harness-curator") {
      const dir = path.join(home, relative);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.cpSync(builtSkill(), dir, {
        recursive: true,
        filter: (source) => path.basename(source) !== "__pycache__",
      });
      return dir;
    },
    env,
    run(argv, options = {}) {
      const child = spawnSync(process.execPath, [...(options.nodeArgs ?? []), ...argv], {
        cwd: options.cwd ?? root,
        env: options.env ?? env(),
        encoding: "utf8",
        timeout: 90_000,
      });
      return {
        status: child.status,
        stdout: child.stdout,
        stderr: child.stderr,
        all: `${child.stdout}${child.stderr}`,
      };
    },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}
