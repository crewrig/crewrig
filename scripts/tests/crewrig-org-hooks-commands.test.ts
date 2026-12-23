// crewrig-org-hooks-commands.test.ts — organization hooks through the real commands (spec 0324 R1 to R3, R7, R8, R10,
// R21; spec 0315 R5, R6, R17). The launcher runs unmodified from the cached version root (org-rig.ts). Four things are
// held here that the pure tests cannot hold: each defect of R7 stops `build` and `setup`, `build` never runs a script,
// the command line `build` previews really runs the installed copy of a hook, and every CLI appears in every preview.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { after, describe, test } from "node:test";

import { writeHookPreview } from "../lib/org-hooks/preview.ts";
import { CLIS, VERDICTS, type Cli, type NeutralEvent } from "../lib/org-hooks/verdict.ts";
import { homeOutsideVersions, snapshot, trackRigs, trackServers } from "./lib/launcher-rig.ts";
import { HOOK_FILES, IGNORE_TEXT, newWorld } from "./lib/org-rig.ts";
import { removeTmp, shellPayload, tmp } from "./lib/org-hook-smoke.ts";
import { invocation, LEGS } from "./lib/windows-invocation.ts";

const rigs = trackRigs();
const servers = trackServers();
after(() => removeTmp(tmp));

/** Writes `files` (relative path to text) under `dir`. */
function put(dir: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

const manifest = (keys: Record<string, unknown>): string =>
  `${JSON.stringify({ description: "A hook of the command tests.", ...keys }, null, 2)}\n`;

const GUARD = "artifacts/org/hooks/guard";
const HOOK_JSON = `${GUARD}/hook.json`;
const GOOD = HOOK_FILES("org", "guard");
const guardManifest = (keys: Record<string, unknown> = {}): string =>
  manifest({ name: "guard", event: "pre-tool", script: "check.mjs", ...keys });

interface Defect {
  readonly kind: string;
  /** What is added to the valid hook; a text of `null` removes the file. */
  readonly files: Record<string, string | null>;
  /** The path the message must name, relative to the organization directory. */
  readonly named: readonly string[];
  readonly reason: RegExp;
  /** A link made at this organization path to a place outside the organization, replacing what stands there. */
  readonly link?: string;
}

const DEFECTS: readonly Defect[] = [
  {
    kind: "hook.json absent",
    files: { [HOOK_JSON]: null },
    named: [HOOK_JSON],
    reason: /is absent/,
  },
  {
    kind: "not JSON",
    files: { [HOOK_JSON]: "{" },
    named: [HOOK_JSON],
    reason: /not valid JSON/,
  },
  {
    kind: "not an object",
    files: { [HOOK_JSON]: "[]" },
    named: [HOOK_JSON],
    reason: /not a JSON object/,
  },
  {
    kind: "unknown key",
    files: { [HOOK_JSON]: guardManifest({ matcher: "x" }) },
    named: [HOOK_JSON],
    reason: /unknown key "matcher"/,
  },
  {
    kind: "missing required key",
    files: { [HOOK_JSON]: manifest({ name: "guard", event: "pre-tool" }) },
    named: [HOOK_JSON],
    reason: /"script" is missing/,
  },
  {
    kind: "value outside R3",
    files: { [HOOK_JSON]: guardManifest({ timeout: 61 }) },
    named: [HOOK_JSON],
    reason: /timeout must be/,
  },
  {
    kind: "name differs from the directory",
    files: { [HOOK_JSON]: guardManifest({ name: "other" }) },
    named: [HOOK_JSON],
    reason: /must equal the directory name/,
  },
  {
    kind: "name used in both tiers",
    files: HOOK_FILES("community", "guard"),
    named: [HOOK_JSON, "artifacts/community/hooks/guard/hook.json"],
    reason: /is used twice/,
  },
  {
    kind: "directory name that is no hook name",
    files: { "artifacts/org/hooks/9lives/hook.json": "{}" },
    named: ["artifacts/org/hooks/9lives"],
    reason: /not a hook name/,
  },
  {
    kind: "script absent",
    files: { [`${GUARD}/check.mjs`]: null },
    named: [`${GUARD}/check.mjs`],
    reason: /is absent/,
  },
  {
    kind: "script that is a directory",
    files: {
      [`${GUARD}/check.mjs`]: null,
      [`${GUARD}/check.mjs/inner.txt`]: "",
    },
    named: [`${GUARD}/check.mjs`],
    reason: /not a regular file/,
  },
  {
    kind: ".js script",
    files: {
      [HOOK_JSON]: guardManifest({ script: "check.js" }),
      [`${GUARD}/check.js`]: "",
    },
    named: [HOOK_JSON],
    reason: /never \.js or \.ts/,
  },
  {
    kind: ".ts script",
    files: {
      [HOOK_JSON]: guardManifest({ script: "check.ts" }),
      [`${GUARD}/check.ts`]: "",
    },
    named: [HOOK_JSON],
    reason: /never \.js or \.ts/,
  },
  {
    kind: ".mjs that does not parse",
    files: { [`${GUARD}/check.mjs`]: "const x = ;\n" },
    named: [`${GUARD}/check.mjs`],
    reason: /does not parse as an ES module/,
  },
  {
    kind: ".cjs that does not parse",
    files: {
      [HOOK_JSON]: guardManifest({ script: "check.cjs" }),
      [`${GUARD}/check.cjs`]: "import x from 'y';\n",
    },
    named: [`${GUARD}/check.cjs`],
    reason: /does not parse as CommonJS/,
  },
  {
    kind: "node_modules",
    files: { [`${GUARD}/node_modules/dep/index.js`]: "" },
    named: [`${GUARD}/node_modules`],
    reason: /holds no node_modules/,
  },
  {
    kind: "more than 1 MiB",
    files: { [`${GUARD}/big.bin`]: "x".repeat(1024 * 1024) },
    named: [GUARD],
    reason: /at most 1 MiB/,
  },
  {
    kind: "file directly in the home",
    files: { "artifacts/community/hooks/README.md": "# hooks\n" },
    named: ["artifacts/community/hooks/README.md"],
    reason: /a file directly in the hooks home/,
  },
];

const LINKS: readonly Defect[] = [
  {
    kind: "file of a hook that is a link leaving the organization",
    files: {},
    link: `${GUARD}/check.mjs`,
    named: [`${GUARD}/check.mjs`],
    reason: /holds no symbolic link/,
  },
  {
    kind: "hooks home that is a link leaving the organization",
    files: {},
    link: "artifacts/org/hooks",
    named: ["artifacts/org/hooks"],
    reason: /is a link that resolves outside/,
  },
];

/** Makes `defect.link`; false only where the platform does not let this process make a symbolic link. */
function makeLink(dir: string, rel: string): boolean {
  const outside = fs.mkdtempSync(path.join(tmp, "outside-"));
  const isFile = rel.endsWith(".mjs");
  const target = isFile ? path.join(outside, "check.mjs") : outside;
  if (isFile) fs.writeFileSync(target, "export {};\n");
  fs.rmSync(path.join(dir, rel), { recursive: true, force: true });
  try {
    fs.symlinkSync(target, path.join(dir, rel), isFile ? "file" : "dir");
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "EPERM" && code !== "EACCES" && code !== "ENOSYS") throw error;
    return false;
  }
}

/** Lays out the two hooks homes of `dir` as the valid hook plus `defect`, from nothing. */
function layHooks(dir: string, defect: Defect["files"]): void {
  for (const tier of ["org", "community"]) {
    fs.rmSync(path.join(dir, "artifacts", tier, "hooks"), {
      recursive: true,
      force: true,
    });
    put(dir, { [`artifacts/${tier}/hooks/.gitkeep`]: "" });
  }
  const files = { ...GOOD, ...defect };
  put(
    dir,
    Object.fromEntries(Object.entries(files).filter((e): e is [string, string] => e[1] !== null)),
  );
}

describe("R7, 0315 R5/R6: each kind of defect stops build and setup with code 1 and the file named", () => {
  test("build exits 1 leaving dist/ byte-identical, and setup installs nothing", async (t) => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({ files: GOOD, gitignore: IGNORE_TEXT });
    const first = await world.run(dir, "build");
    assert.equal(first.code, 0, first.out);
    const previous = snapshot(path.join(dir, "dist"));
    const home = homeOutsideVersions(world.rig);

    for (const defect of [...DEFECTS, ...LINKS]) {
      layHooks(dir, defect.files);
      if (defect.link !== undefined && !makeLink(dir, defect.link)) {
        t.diagnostic(`not run, the platform refuses a symbolic link: ${defect.kind}`);
        continue;
      }
      for (const command of ["build", "setup"] as const) {
        const run =
          command === "build" ? await world.run(dir, "build") : await world.setup(dir, "claude");

        const what = `${command}, ${defect.kind}: ${run.out}`;
        assert.equal(run.code, 1, what);
        const named = run.out.split("\n").filter((line) => defect.reason.test(line));
        assert.ok(named.length > 0, what);
        for (const rel of defect.named) {
          assert.ok(
            named.some(
              (line) => line.startsWith(`crewrig ${command}: ${rel}`) || line.includes(` ${rel}`),
            ),
            what,
          );
        }
        assert.deepEqual(snapshot(path.join(dir, "dist")), previous, what);
        assert.deepEqual(homeOutsideVersions(world.rig), home, what);
      }
    }

    // The control: the same organization, repaired, builds again, so each refusal above was the defect's own.
    layHooks(dir, {});
    const repaired = await world.run(dir, "build");
    assert.equal(repaired.code, 0, repaired.out);
  });
});

describe("R1: an organization with no hook behaves as before", () => {
  test("build and setup say nothing about organization hooks and write no hook preview", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: { "artifacts/org/hooks/.gitkeep": "" },
      gitignore: IGNORE_TEXT,
    });

    const build = await world.run(dir, "build");
    const setup = await world.setup(dir, "claude");

    assert.equal(build.code, 0, build.out);
    assert.equal(setup.code, 0, setup.out);
    assert.doesNotMatch(build.out + setup.out, /organization hook/);
    assert.equal(fs.existsSync(path.join(dir, "dist", "org", "hooks")), false);
    assert.equal(fs.existsSync(path.join(world.rig.home, ".crewrig", "org-hooks")), false);
  });
});

describe("R7, R18: build parses a script and never runs it", () => {
  test("neither an .mjs nor a .cjs script runs, whatever NODE_OPTIONS and package.json say", async () => {
    const world = await newWorld(rigs, servers);
    const ran = path.join(tmp, "script-ran.txt");
    const loaded = path.join(tmp, "preload.log");
    const preload = path.join(tmp, "preload.cjs");
    fs.writeFileSync(
      preload,
      `require("node:fs").appendFileSync(${JSON.stringify(loaded)}, JSON.stringify(process.execArgv) + "\\n");\n`,
    );
    const mjs = `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(ran)}, "mjs");\n`;
    const cjs = `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "cjs");\n`;
    const dir = world.makeOrg({
      files: {
        "package.json": '{"type": "commonjs"}\n',
        [HOOK_JSON]: guardManifest(),
        [`${GUARD}/check.mjs`]: mjs,
        [`${GUARD}/package.json`]: '{"type": "commonjs"}\n',
        "artifacts/community/hooks/audit/hook.json": manifest({
          name: "audit",
          event: "session-end",
          script: "audit.cjs",
        }),
        "artifacts/community/hooks/audit/audit.cjs": cjs,
        "artifacts/community/hooks/audit/package.json": '{"type": "module"}\n',
      },
    });

    const run = await world.run(dir, "build", [], {
      env: { NODE_OPTIONS: `--require "${preload.replaceAll("\\", "/")}"` },
    });

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.existsSync(ran), false, "no script of a hook ran");
    const loads = fs.readFileSync(loaded, "utf8").trim().split("\n");
    assert.ok(loads.length > 0, "the NODE_OPTIONS of the test reached the command");
    assert.deepEqual(
      loads.filter((line) => line.includes("--check")),
      [],
      "the parse of a script is run without NODE_OPTIONS",
    );
  });
});

/** The command of a wiring entry, whatever the schema of its CLI puts around it. */
function commandOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  for (const [key, child] of Object.entries(value)) {
    if (key === "command" && typeof child === "string") return child;
    const found = commandOf(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

interface Preview {
  readonly event: NeutralEvent;
  readonly digest: string;
  readonly wiring: Record<string, { entry?: unknown; gap?: string; refused?: string }>;
}

const previewOf = (file: string): Preview => JSON.parse(fs.readFileSync(file, "utf8")) as Preview;

/** Runs a previewed command line as its CLI would: `sh -c`, or on Windows the interpreter of docs/cli-matrix.md. */
function runLine(cli: Cli, command: string, input: string, marker: string) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ORG_HOOK_TEST_MARKER: marker,
  };
  delete env["NODE_OPTIONS"];
  const key = Object.keys(env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";
  env[key] = `${path.dirname(process.execPath)}${path.delimiter}${env[key] ?? ""}`;
  const interpreter = LEGS.find((leg) => leg.cli === cli)?.interpreter ?? "git-bash";
  const inv =
    process.platform === "win32"
      ? invocation(interpreter, command)
      : { file: "/bin/sh", args: ["-c", command], verbatim: false };
  const result = spawnSync(inv.file, inv.args, {
    cwd: tmp,
    env,
    input,
    encoding: "utf8",
    timeout: 60_000,
    windowsVerbatimArguments: inv.verbatim,
  });
  return {
    status: result.status,
    stdout: result.stdout.replaceAll("\r\n", "\n").trim(),
    stderr: result.stderr,
  };
}

const REASON = "blocked by the pattern list";
const GUARD_SCRIPT = `import fs from "node:fs";
const patterns = fs.readFileSync(new URL("./lists/patterns.txt", import.meta.url), "utf8").split("\\n").filter(Boolean);
const input = JSON.parse(fs.readFileSync(0, "utf8"));
fs.appendFileSync(process.env.ORG_HOOK_TEST_MARKER, JSON.stringify(input) + "\\n");
if (patterns.some((p) => input.tool.command.includes(p)))
  process.stdout.write(JSON.stringify({ decision: "deny", reason: "${REASON}" }));
`;
const AUDIT_SCRIPT = `const fs = require("node:fs");
fs.appendFileSync(process.env.ORG_HOOK_TEST_MARKER, fs.readFileSync(0, "utf8") + "\\n");
`;

describe("R8, R9: the command line that build previews runs a copy of the hook", () => {
  test("the runner of the version root accepts the previewed digest and gives the script's verdict", async () => {
    const world = await newWorld(rigs, servers);
    const dir = world.makeOrg({
      files: {
        [HOOK_JSON]: guardManifest({ "on-error": "deny" }),
        [`${GUARD}/check.mjs`]: GUARD_SCRIPT,
        [`${GUARD}/lists/patterns.txt`]: "forbidden\n",
        "artifacts/community/hooks/audit/hook.json": manifest({
          name: "audit",
          event: "session-end",
          script: "audit.cjs",
        }),
        "artifacts/community/hooks/audit/audit.cjs": AUDIT_SCRIPT,
      },
    });
    const built = await world.run(dir, "build");
    assert.equal(built.code, 0, built.out);
    // A space in the path where the CLI's form quotes it; cmd.exe (Antigravity on Windows) writes it bare.
    const homes = fs.realpathSync.native(tmp);
    const spaced = path.join(homes, process.platform === "win32" ? "copies" : "installed copies");

    let ranPreTool = 0;
    let ranSessionEnd = 0;
    for (const [tier, name] of [
      ["org", "guard"],
      ["community", "audit"],
    ] as const) {
      const preview = previewOf(path.join(dir, "dist", tier, "hooks", name, "crewrig-wiring.json"));
      for (const cli of CLIS) {
        const previewed = commandOf(preview.wiring[cli]?.entry);
        if (previewed === undefined) continue;
        const copy = path.join(spaced, cli, name);
        fs.cpSync(path.join(dir, "artifacts", tier, "hooks", name), copy, {
          recursive: true,
        });
        const command = previewed.replaceAll("<install-dir>", copy.replaceAll("\\", "/"));
        const marker = path.join(homes, `${cli}-${name}.log`);
        const what = `${cli} ${name}: ${command}`;

        if (preview.event === "session-end") {
          const end = runLine(cli, command, JSON.stringify({ cwd: tmp, session_id: "s" }), marker);
          assert.equal(end.status, 0, `${what}: ${end.stderr}`);
          assert.equal(end.stderr, "", what);
          const got = JSON.parse(fs.readFileSync(marker, "utf8").split("\n")[0] ?? "") as {
            event: string;
            cli: string;
          };
          assert.deepEqual([got.event, got.cli], ["session-end", cli], what);
          ranSessionEnd += 1;
          continue;
        }

        const denied = runLine(cli, command, shellPayload(cli, tmp, "run forbidden"), marker);
        assert.equal(denied.status, 0, `${what}: ${denied.stderr}`);
        assert.equal(denied.stdout, VERDICTS[cli].deny(REASON).trim(), `${what}: ${denied.stderr}`);
        const allowed = runLine(cli, command, shellPayload(cli, tmp, "ls"), marker);
        assert.equal(allowed.stdout, VERDICTS[cli].allow.trim(), `${what}: ${allowed.stderr}`);
        assert.equal(allowed.stderr, "", what);
        assert.equal(fs.readFileSync(marker, "utf8").trim().split("\n").length, 2, what);

        // The control: one changed byte of a nested file, and the same line refuses without running the script.
        fs.appendFileSync(path.join(copy, "lists", "patterns.txt"), "x\n");
        const altered = runLine(cli, command, shellPayload(cli, tmp, "ls"), marker);
        assert.match(altered.stderr, /does not match its digest/, what);
        assert.equal(fs.readFileSync(marker, "utf8").trim().split("\n").length, 2, what);
        ranPreTool += 1;
      }
    }
    assert.deepEqual([ranPreTool, ranSessionEnd], [3, 3], "three CLIs take each event");
  });
});

describe("R8, R10: every preview names the four CLIs, as an entry, a gap or a refusal", () => {
  /** A preview of one hook of each event against a version root whose directory is named `rootName`. */
  function preview(rootName: string, platform: NodeJS.Platform) {
    const base = fs.mkdtempSync(path.join(tmp, "preview-"));
    const versionRoot = path.join(base, rootName);
    const orgDir = path.join(base, "org");
    put(versionRoot, { "hooks/org-hook-runner.cjs": "" });
    put(orgDir, {
      ...HOOK_FILES("org", "guard"),
      ...HOOK_FILES("community", "audit", "session-end"),
    });
    const outDirs = [path.join(base, "one"), path.join(base, "two")];
    const runs = outDirs.map((outDir) => ({
      lines: writeHookPreview({ orgDir, outDir, versionRoot, platform }),
      files: snapshot(outDir),
    }));
    assert.deepEqual(runs[1], runs[0], "two runs on unchanged sources are identical");
    const outcomes = (
      [
        ["org", "guard"],
        ["community", "audit"],
      ] as const
    ).map(([tier, name]) => {
      const file = path.join(base, "one", "dist", tier, "hooks", name, "crewrig-wiring.json");
      const { wiring } = previewOf(file);
      assert.deepEqual(Object.keys(wiring), [...CLIS]);
      return CLIS.map((cli) => Object.keys(wiring[cli] ?? {}).join(","));
    });
    return { outcomes, lines: runs[0]?.lines ?? [] };
  }

  test("on a plain path each event is wired on three CLIs and is a gap on the fourth", () => {
    const { outcomes, lines } = preview("version", process.platform);
    assert.deepEqual(outcomes, [
      ["entry", "entry", "gap", "entry"],
      ["entry", "entry", "entry", "gap"],
    ]);
    assert.equal(lines.length, 2);
  });

  test("a version root no shell can quote refuses every wired pair by name, and keeps the gaps", () => {
    const { outcomes, lines } = preview("ver$ion", process.platform);
    assert.deepEqual(outcomes, [
      ["refused", "refused", "gap", "refused"],
      ["refused", "refused", "refused", "gap"],
    ]);
    assert.equal(lines.length, 8);
    for (const line of lines)
      assert.match(line, /^crewrig build: organization hook (guard|audit) .* for \w+ is /);
  });

  test("a version root with a space on Windows refuses Antigravity CLI alone", () => {
    const { outcomes, lines } = preview("ver sion", "win32");
    assert.deepEqual(outcomes, [
      ["entry", "entry", "gap", "refused"],
      ["entry", "entry", "entry", "gap"],
    ]);
    assert.equal(lines.length, 3);
  });
});

describe("R3, R8: the timeout of a manifest reaches the previewed entry", () => {
  test("with the 15 seconds the runner needs, in the field and the unit each CLI reads", () => {
    const base = fs.mkdtempSync(path.join(tmp, "timeout-"));
    put(base, {
      "version/hooks/org-hook-runner.cjs": "",
      "org/artifacts/org/hooks/guard/hook.json": guardManifest({ timeout: 40 }),
      "org/artifacts/org/hooks/guard/check.mjs": "export {};\n",
      "org/artifacts/org/hooks/audit/hook.json": manifest({
        name: "audit",
        event: "session-end",
        script: "check.mjs",
        timeout: 7,
      }),
      "org/artifacts/org/hooks/audit/check.mjs": "export {};\n",
    });
    writeHookPreview({
      orgDir: path.join(base, "org"),
      outDir: path.join(base, "out"),
      versionRoot: path.join(base, "version"),
      platform: process.platform,
    });
    const timeouts = (name: string): Record<string, string[]> => {
      const file = path.join(base, "out", "dist", "org", "hooks", name, "crewrig-wiring.json");
      return Object.fromEntries(
        Object.entries(previewOf(file).wiring).map(([cli, { entry }]) => [
          cli,
          JSON.stringify(entry ?? null).match(/"timeout\w*":\d+/g) ?? [],
        ]),
      );
    };
    assert.deepEqual(timeouts("guard"), {
      claude: ['"timeout":55'],
      gemini: ['"timeout":55000'],
      copilot: [],
      antigravity: ['"timeout":55'],
    });
    assert.deepEqual(timeouts("audit"), {
      claude: ['"timeout":22'],
      gemini: ['"timeout":22000'],
      copilot: ['"timeoutSec":22'],
      antigravity: [],
    });
  });
});
