// setup-golden-run.ts — run one golden case in a fresh sandbox and capture its observable result
// (spec 0256 requirement 7, plan v2 step A5). The setups only ever run through
// `createSetupSandbox(...).run(...)`: HOME and USERPROFILE point into the sandbox, PATH is the
// sandbox `bin` (stubs first, then the real tools a case names).

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { Cli, GoldenCase } from "./setup-golden-types.ts";
import type { FzfRecord } from "./setup-stubs.ts";
import { installStubs, PLACEHOLDER_BEARER } from "./setup-stubs.ts";
import {
  baseStubs,
  commonTools,
  seedMempalaceVenv,
  startChromaHeartbeat,
} from "./setup-golden-common.ts";
import { DEFAULT_MCP_PORT, startGoldenDaemon } from "./setup-golden-daemon.ts";
import type { DaemonRequest } from "./setup-golden-daemon.ts";
import { withoutPlaceholderWarnings } from "./placeholder-warning-lines.ts";
import { translateAnswers } from "./setup-golden-answers.ts";
import { createSetupSandbox } from "./setup-sandbox.ts";
import type { Leg } from "./setup-sandbox.ts";
import { bakCountOf, normalize, readTokens, snapshot, treeOf } from "./setup-golden-tree.ts";
import type { Roots, TreeEntry } from "./setup-golden-tree.ts";

/** One call of the stub `curl`: the URL probed and the bearer sent (`<TOKEN>`, `<PLACEHOLDER>` or empty). */
export interface CurlRecord {
  readonly url: string;
  readonly bearer: string;
}

/** Everything a golden fixture stores for one case on one leg; text is already placeholdered. */
export interface CaseResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly tree: readonly TreeEntry[];
  /** `.bak.<STAMP>` files per backed-up target. */
  readonly bakCount: Readonly<Record<string, number>>;
  readonly fzfRecords: readonly FzfRecord[];
  /** The stub `curl` calls, oldest first (the daemon probes). */
  readonly curlRecords: readonly CurlRecord[];
}

/** The method each probe path is made with: the two requests the shell's stub `curl` stood for. */
const PROBE_METHODS: Readonly<Record<string, string>> = { "/healthz": "GET", "/mcp": "POST" };

/**
 * The requests the daemon stand-in received, as the `curl` records the shell stub wrote for the
 * same probe: the URL with the stand-in's real port shown as the fixtures' one, the bearer as
 * `<TOKEN>` (any real bearer), `<PLACEHOLDER>` or empty; a readiness poll that repeats the same
 * request keeps one record (as the shell side does). The shell's records carry no method, so the
 * method is checked here instead of compared: the path implies it (`GET /healthz`, `POST /mcp`, the
 * only two probes the stub `curl` stood for) and a request with another method or path throws
 * (finding review/1335 i1-F22), instead of mapping onto a record that hides the difference.
 */
export function probeRecords(requests: readonly DaemonRequest[], port: McpPortMap): CurlRecord[] {
  const bearers = { none: "", placeholder: "<PLACEHOLDER>", real: "<TOKEN>" } as const;
  for (const r of requests) {
    if (PROBE_METHODS[r.path] !== r.method)
      throw new Error(
        `unexpected daemon probe ${r.method} ${r.path} (expected GET /healthz or POST /mcp)`,
      );
  }
  return requests
    .map((r) => ({
      url: `http://${r.host.replace(`:${port.actual}`, `:${port.shown}`)}${r.path}`,
      bearer: bearers[r.bearer],
    }))
    .filter((r, i, all) => i === 0 || JSON.stringify(r) !== JSON.stringify(all[i - 1]));
}

/** The real tools exposed by default; a case adds more (`python3`) through `GoldenCase.tools`. */
export const DEFAULT_TOOLS: readonly string[] = ["jq", "git"];

/** The entry name of a setup: `setup-claude-interactive`. */
export const entryOf = (cli: Cli): string => `setup-${cli}-interactive`;

/**
 * The `node` options that load the skip-clock preload for the delay `ms` (scripts/tests/lib/skip-clock.ts): the
 * setup's own wait of that length passes on a moved clock. The typeless-package warning the preload's own file
 * raises is silenced here, as the launcher's preload silences it, so the stored stderr does not carry it.
 */
export const skipClockArgs = (ms: number): readonly string[] => [
  "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
  "--import",
  `${pathToFileURL(path.join(import.meta.dirname, "skip-clock.ts")).href}?ms=${ms}`,
];

/** First executable regular file named `name` on the real PATH, or undefined. */
function realTool(name: string): string | undefined {
  for (const dir of (process.env["PATH"] ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      if (!fs.statSync(candidate).isFile()) continue;
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // keep scanning
    }
  }
  return undefined;
}

/**
 * Symlink the named real tools into `bin`. A name already present (a stub) wins, so a symlink is
 * never written through; a tool absent from the host PATH is skipped (the suite guards on `jq`).
 */
function exposeTools(bin: string, names: readonly string[]): void {
  for (const name of names) {
    const target = path.join(bin, name);
    if (fs.existsSync(target)) continue;
    const real = realTool(name);
    if (real !== undefined) fs.symlinkSync(real, target);
  }
}

/** The warning the TypeScript setup prints for a pre-answer to a question it never asked (deviation (f)). */
const UNUSED_ANSWER_WARNING = /^Warning: --answer given for a question that was not asked: .*\n?/gm;

/**
 * Run the case on `leg` and return the normalised observable result. Both legs run the TypeScript
 * entry (`shell` through the forwarding shim `scripts/<entry>.sh`, `ts` directly) and get the
 * translated `--answer` arguments (setup-golden-answers.ts); the translation answers every question
 * the setup can ask, so a run that stops early reports the unused answers on stderr: that one warning
 * is dropped (tag (f), the `--answer` flag is new) and the setup runs ONCE, so its daemon probes and
 * its time are those of one run. The placeholder warnings of requirement 47 are dropped too (deviation (v)): the goldens
 * run on the real config/, which a fork fills in, so whether a run prints them depends on the checkout, not on the setup.
 */
export function runCase(c: GoldenCase, leg: Leg, mcpPort?: McpPortMap): CaseResult {
  const only = runOnce(c, leg, translateAnswers(c), mcpPort);
  const stderr = withoutPlaceholderWarnings(only.stderr.replace(UNUSED_ANSWER_WARNING, ""));
  return { ...only, stderr };
}

/** The port the ts leg's daemon stand-in really listens on, and the one the shell fixtures record for it. */
export interface McpPortMap {
  readonly actual: string;
  readonly shown: string;
}

/**
 * The case environment with `<REPO>` in a value replaced by the sandbox repository: a case names a file of the
 * sandbox by an absolute path (`CREWRIG_TLS_CA` refuses a relative one, spec 0319 R10), and the golden
 * normalisation writes that path back as `<REPO>`, so the stored fixtures do not depend on the sandbox location.
 */
function inSandbox(
  env: GoldenCase["env"],
  repo: string,
): Record<string, string | undefined> | undefined {
  if (env === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => [name, value?.split("<REPO>").join(repo)]),
  );
}

/** Build a sandbox for the case, run its setup on `leg` with `extra` appended to its args. */
function runOnce(
  c: GoldenCase,
  leg: Leg,
  extra: readonly string[],
  mcpPort?: McpPortMap,
): CaseResult {
  const sb = createSetupSandbox(c.sandbox);
  try {
    const chromaPort = c.env?.["MEMPALACE_CHROMA_PORT"] ?? "";
    const stubs = installStubs(sb.bin, c.stubs);
    exposeTools(sb.bin, c.tools ?? DEFAULT_TOOLS);
    const before = snapshot(sb);
    c.seed?.(sb);
    const res = sb.run(entryOf(c.cli), [...(c.args ?? []), ...extra], {
      leg,
      ...(c.stdin === undefined ? {} : { stdin: c.stdin }),
      ...(c.skipClockMs === undefined ? {} : { nodeArgs: skipClockArgs(c.skipClockMs) }),
      // The TypeScript service layer runs `/usr/bin/systemctl` (not the PATH stub) unless this test seam names
      // the stub directory: a runner with a real systemd would otherwise be driven for real.
      env: { ...inSandbox(c.env, sb.repo), CREWRIG_TEST_SERVICE_BIN_DIR: sb.bin },
    });
    const roots: Roots = {
      root: sb.root,
      repo: sb.repo,
      home: sb.home,
      secrets: readTokens(sb.home, PLACEHOLDER_BEARER),
      literals: [
        ...(/^\d+$/.test(chromaPort) ? ([[chromaPort, "<CHROMA_PORT>"]] as const) : []),
        // The suites of the four CLIs run in parallel: the stand-in takes a free port, shown as the fixtures' one.
        ...(mcpPort === undefined || mcpPort.actual === mcpPort.shown
          ? []
          : ([[mcpPort.actual, mcpPort.shown]] as const)),
      ],
    };
    const tree = treeOf(roots, before);
    const text = (value: string): string => normalize(value, roots);
    const bearerOf = (value: unknown): string => {
      const raw = typeof value === "string" ? value : "";
      return raw === PLACEHOLDER_BEARER ? "<PLACEHOLDER>" : text(raw);
    };
    return {
      status: res.status,
      stdout: text(res.stdout),
      stderr: text(res.stderr),
      tree,
      bakCount: bakCountOf(tree),
      fzfRecords: stubs.fzfRecords().map((r) => ({
        ...r,
        header: text(r.header),
        options: r.options.map(text),
        answer: text(r.answer),
      })),
      // A readiness poll repeats the same probe as often as the wall clock allows: keep one.
      curlRecords: stubs
        .records("curl")
        .map((r) => ({ url: text(String(r["url"] ?? "")), bearer: bearerOf(r["bearer"]) }))
        .filter((r, i, all) => i === 0 || JSON.stringify(r) !== JSON.stringify(all[i - 1])),
    };
  } finally {
    sb.dispose();
  }
}

/**
 * Run a real setup cell: the default stubs of the CLI under the case's own (a case's fzf answers
 * override the defaults per header), the common real tools, the pipx venv seed unless MemPalace is
 * declared missing, and a loopback Chroma heartbeat for `install_chroma_daemon`.
 */
export async function runSetupCase(c: GoldenCase, leg: Leg): Promise<CaseResult> {
  const base = baseStubs(c.cli);
  const stubs = { ...base, ...c.stubs, fzf: { ...base.fzf, ...c.stubs?.fzf } };
  const beat = await startChromaHeartbeat();
  // Both legs run the TypeScript entry, which probes the daemon over real HTTP: a loopback stand-in
  // takes the stub `curl`'s decisions and records what it was asked (setup-golden-daemon.ts); the
  // records replace the stub's `curl` records of the result, so the probe is compared, not exempted.
  const daemon = await startGoldenDaemon({ probe: stubs.probe ?? 0, port: "0" });
  const shown = c.env?.["MEMPALACE_MCP_PORT"] ?? DEFAULT_MCP_PORT;
  try {
    const result = runCase(
      {
        ...c,
        stubs,
        tools: [...commonTools, ...(c.tools ?? [])],
        env: {
          MEMPALACE_CHROMA_PORT: String(beat.port),
          ...c.env,
          MEMPALACE_MCP_PORT: String(daemon.port),
        },
        seed: (sb) => {
          if (stubs.mempalaceMissing !== true) seedMempalaceVenv(sb);
          c.seed?.(sb);
        },
      },
      leg,
      { actual: String(daemon.port), shown },
    );
    const mapped = { actual: String(daemon.port), shown };
    return { ...result, curlRecords: probeRecords(await daemon.requests(), mapped) };
  } finally {
    beat.stop();
    daemon.stop();
  }
}
