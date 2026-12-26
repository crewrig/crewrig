// harness-curator-definitions.ts — reads the command line and the environment back out of a registered job: a
// launchd plist, a systemd service or a Task Scheduler XML, parsed the way each scheduler reads it. Deliberately
// independent of the renderers under test. Also installs a schedule in a sandbox and starts the registered command
// as its scheduler would. Not a test file.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { friction, SUBGROUP, type Run, type Sandbox } from "./harness-curator-installed.ts";

export const LABEL = "io.crewrig.harness-curator";
export type Platform = "darwin" | "linux";

export interface Registered {
  /** The program and its arguments, as the scheduler would start them. */
  readonly argv: string[];
  /** The variables the definition itself gives the job. */
  readonly env: Record<string, string>;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unescapeXml = (s: string): string =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (_, n: string) => ENTITIES[n]!);

export function parsePlist(text: string): Registered {
  const array = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(text)?.[1] ?? "";
  const dict = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(text)?.[1] ?? "";
  return {
    argv: [...array.matchAll(/<string>([\s\S]*?)<\/string>/g)].map((m) => unescapeXml(m[1]!)),
    env: Object.fromEntries(
      [...dict.matchAll(/<key>([^<]*)<\/key>\s*<string>([\s\S]*?)<\/string>/g)].map((m) => [
        unescapeXml(m[1]!),
        unescapeXml(m[2]!),
      ]),
    ),
  };
}

/** Words of a systemd setting: double quotes, backslash escapes, then `%%` and (ExecStart) `$$`. */
function systemdWords(line: string, dollars: boolean): string[] {
  const words: string[] = [];
  let word: string | undefined;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === "\\") word = (word ?? "") + line[++i]!;
    else if (c === '"') {
      quoted = !quoted;
      word ??= "";
    } else if (c === " " && !quoted) {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else word = (word ?? "") + c;
  }
  if (word !== undefined) words.push(word);
  return words.map((w) => {
    const percent = w.replaceAll("%%", "%");
    return dollars ? percent.replaceAll("$$", "$") : percent;
  });
}

export function parseService(text: string): Registered {
  const exec = /^ExecStart=(.*)$/m.exec(text)?.[1] ?? "";
  const env = /^Environment=(.*)$/m.exec(text)?.[1] ?? "";
  return {
    argv: systemdWords(exec, true),
    env: Object.fromEntries(
      systemdWords(env, false).map((pair) => {
        const at = pair.indexOf("=");
        return [pair.slice(0, at), pair.slice(at + 1)];
      }),
    ),
  };
}

/** The rules of CommandLineToArgvW for the arguments after the program name. */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let arg: string | undefined;
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    let slashes = 0;
    while (line[i] === "\\") {
      slashes++;
      i++;
    }
    const c = line[i];
    if (c === '"') {
      arg = (arg ?? "") + "\\".repeat(Math.floor(slashes / 2));
      if (slashes % 2 === 1) arg += '"';
      else quoted = !quoted;
      continue;
    }
    if (slashes > 0) arg = (arg ?? "") + "\\".repeat(slashes);
    if (c === undefined) break;
    if ((c === " " || c === "\t") && !quoted) {
      if (arg !== undefined) out.push(arg);
      arg = undefined;
    } else arg = (arg ?? "") + c;
  }
  if (arg !== undefined) out.push(arg);
  return out;
}

export function parseTask(xml: string): Registered {
  const element = (name: string): string =>
    unescapeXml(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1] ?? "");
  return { argv: [element("Command"), ...splitCommandLine(element("Arguments"))], env: {} };
}

/** The schedule of one sandbox: install, read the definition back, fire it, and what it left. */
export function scheduling(box: Sandbox) {
  const definition = (platform: Platform): string =>
    platform === "darwin"
      ? path.join(box.home, "Library", "LaunchAgents", `${LABEL}.plist`)
      : path.join(box.home, ".config", "systemd", "user", `${LABEL}.service`);

  return {
    schedule(
      platform: Platform,
      skill: string,
      args: readonly string[],
      env: Record<string, string> = {},
      cwd?: string,
    ): Run {
      return box.run([path.join(skill, "scripts", "schedule-curator.ts"), ...args], {
        env: box.env({ CREWRIG_TEST_SERVICE_PLATFORM: platform, ...env }),
        ...(cwd === undefined ? {} : { cwd }),
      });
    },
    registered(platform: Platform): Registered {
      const text = fs.readFileSync(definition(platform), "utf8");
      return platform === "darwin" ? parsePlist(text) : parseService(text);
    },
    definitionFiles: (): string[] =>
      fs
        .readdirSync(box.home, { recursive: true, encoding: "utf8" })
        .filter((f) => /\.(plist|service|timer)$/.test(f)),
    registrations: (): string[] =>
      box.serviceCalls().filter((c) => / (load|enable|\/Create)\b/.test(c)),
    /** Start the registered command as the scheduler would: elsewhere, with its variables only. */
    fire(job: Registered): Run {
      box.forget();
      box.palace({ drawers: [friction("d1")] });
      const [program, ...args] = job.argv;
      const child = spawnSync(program!, args, {
        cwd: "/",
        env: { HOME: box.home, USER: "tester", TMPDIR: path.join(box.root, "tmp"), ...job.env },
        encoding: "utf8",
        timeout: 90_000,
      });
      const all = `${child.stdout}${child.stderr}`;
      return { status: child.status, stdout: child.stdout, stderr: child.stderr, all };
    },
    /** Exit 1, no definition on disk and no registration asked of a scheduler. */
    assertRefused(run: Run): void {
      assert.equal(run.status, 1, run.all);
      const files = fs.readdirSync(box.home, { recursive: true, encoding: "utf8" });
      assert.deepEqual(
        files.filter((f) => /\.(plist|service|timer)$/.test(f)),
        [],
      );
      assert.deepEqual(
        box.serviceCalls().filter((c) => / (load|enable|\/Create)\b/.test(c)),
        [],
      );
    },
    /** One issue, through glab, on the subgroup project. */
    assertFiled(run: Run): void {
      assert.equal(run.status, 0, run.all);
      assert.deepEqual(
        box.created().map((c) => [c.cli, c.argv[c.argv.indexOf("--repo") + 1]]),
        [["glab", SUBGROUP]],
        run.all,
      );
    },
  };
}
export type Scheduling = ReturnType<typeof scheduling>;
