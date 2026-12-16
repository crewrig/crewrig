// state.ts — the explicit state of one check-ci-parity run, replacing the shell's globals.

export interface TriggerRecord {
  kind: string;
  tag: string;
  keys: string[];
  /** `paths` of a mapping trigger: its tag, the string entries, the shell's TLBAD flag. */
  pathsTag: string;
  paths: string[];
  pathsBad: boolean;
  /** True when `paths` is the capability-level list inherited under spec 0283 R3. */
  inherited: boolean;
}

/** What the reference pass decodes per capability (the shell's CAP_* arrays and c_* locals). */
export interface CapRecord {
  id: string;
  /** The `group` field (spec 0287 R11): the stage of the job on both engines; "" when absent. */
  group: string;
  port: string;
  ntrig: number;
  triggers: TriggerRecord[];
  engine: string;
  evidence: string;
  ncmd: number;
  cmds: string[];
  cmdTag: string;
  runtime: string[];
  tools: string[];
  historyDepth: string;
  /** `requires.install` (ci | install | omit-dev | none); "" when omitted (spec 0283 R1). */
  install: string;
  /** `requires.yq` (a ci/yq-pin.json version); "" when omitted (the default version applies). */
  yq: string;
  envTag: string;
  envKeys: string[];
  cacheTag: string;
  cacheFilesCount: number;
  cacheEnvTag: string;
  cacheLen: number;
  cacheFiles: string[];
  /** Capability-level `paths` (spec 0283 R3): tag, string entries, malformed flag. */
  capPathsTag: string;
  capPaths: string[];
  capPathsBad: boolean;
  /** A capability-level `paths-ignore` key, which the reference never accepts. */
  capPathsIgnore: boolean;
}

export interface GhaJob {
  id: string;
  workflow: string;
  /** The job key; for a member of a grouped job (spec 0049 R33) the key of that grouped job. */
  jobKey: string;
  /** The `name:` of the member step of a grouped job; undefined for a job attributed as a whole. */
  step?: string;
}

export interface ParityState {
  repoDir: string;
  reference: string;
  gitlabCi: string;
  workflowsDir: string;
  stdout: string;
  stderr: string;
  code: number;
  failures: string[];
  validityErrors: string[];
  caps: CapRecord[];
  allIds: string[];
  portableIds: string[];
  ghaPresent: boolean;
  gitlabPresent: boolean;
  ghaJobs: GhaJob[];
  ghaExhibited: string[];
  gitlabExhibited: string[];
}

export function newState(repoDir: string): ParityState {
  const r = (p: string): string => `${repoDir}/${p}`;
  return {
    repoDir,
    reference: r("ci/capabilities"),
    gitlabCi: r(".gitlab-ci.yml"),
    workflowsDir: r(".github/workflows"),
    stdout: "",
    stderr: "",
    code: 0,
    failures: [],
    validityErrors: [],
    caps: [],
    allIds: [],
    portableIds: [],
    ghaPresent: false,
    gitlabPresent: false,
    ghaJobs: [],
    ghaExhibited: [],
    gitlabExhibited: [],
  };
}

/** A shape the TypeScript reader cannot reproduce byte-for-byte (yq's own error text). */
export class ParityGap extends Error {
  readonly file: string | undefined;
  constructor(message: string, file?: string) {
    super(message);
    this.file = file;
  }
}

/**
 * Spec 0262 item (j): an input whose shell behaviour the twin does not reproduce
 * (multi-document workflow or `.gitlab-ci.yml`, unparseable `.gitlab-ci.yml`, scalar `.jobs`,
 * explicit `? key` or multi-line key in the comment scanner) ends the run with exactly one
 * `Error: <path>: <reason>` line on stderr and exit 1 (entry.ts prints it).
 */
export function inputGap(file: string, reason: string): never {
  throw new ParityGap(reason, file);
}

/** The shell aborting under `set -e`: the output so far stands, the run ends with `code`. */
export class ShellAbort extends Error {
  readonly code: number;
  constructor(code: number) {
    super(`abort ${code}`);
    this.code = code;
  }
}
