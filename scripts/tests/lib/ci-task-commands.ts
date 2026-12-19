// ci-task-commands.ts — resolve a migrated capability to its commands (spec 0283 R1).
//
// A migrated capability's `command` is the single line `task ci:<id>`; the commands it runs live
// as the `cmds:` of the task `ci:<id>` in the `ci` Taskfile sub-tree. Wiring tests that assert what a
// capability runs read it through here, so they keep protecting the command text after the move.

import { loadTaskfileTree, taskCmds } from "../../lib/taskfile-tree.ts";
import { ciFileVars, expandFileVars } from "../../lib/ci-pre-push/normalize.ts";
import { REPO } from "./build-fixture-tree.ts";

/** Expand the literal `vars:` of taskfiles/ci.yml one level deep, then strip `{{.REPO_DIR}}/`. */
function expandCmd(vars: ReadonlyMap<string, string>, cmd: string): string {
  return expandFileVars(cmd, vars).replaceAll("{{.REPO_DIR}}/", "");
}

/**
 * The string `cmds:` of task `ci:<id>` (defined in `taskfiles/ci.yml` or any file of the flattened
 * `taskfiles/ci/` sub-tree, found through the loader), with the `{{.REPO_DIR}}/` prefix removed.
 */
export function ciTaskCommands(id: string, repo: string = REPO): string[] {
  const tree = loadTaskfileTree(repo);
  if (!tree.byName.has(id.startsWith("ci:") ? id : `ci:${id}`)) {
    throw new Error(`the Taskfile tree has no task 'ci:${id}'`);
  }
  const vars = ciFileVars(tree);
  return taskCmds(tree, `ci:${id}`).map((c) => expandCmd(vars, c));
}

/** The commands of the root tasks that task `ci:<id>` delegates to with `- task: :<name>`. */
export function ciTaskDelegatedCommands(id: string, repo: string = REPO): string[] {
  const tree = loadTaskfileTree(repo);
  const vars = ciFileVars(tree);
  const def = tree.byName.get(`ci:${id}`)?.definition as { cmds?: unknown[] } | undefined;
  return (def?.cmds ?? [])
    .flatMap((c) => {
      const ref = (c as { task?: unknown } | null)?.task;
      return typeof ref === "string" ? taskCmds(tree, ref.replace(/^:/, "")) : [];
    })
    .map((c) => expandCmd(vars, c));
}

/** A capability's commands: the task body when it is the single `task ci:<id>`, else as declared. */
export function resolveCapabilityCommands(
  command: readonly string[] | undefined,
  repo: string = REPO,
): string[] {
  const list = command ?? [];
  const m = list.length === 1 ? /^task ci:(\S+)$/.exec(list[0] ?? "") : null;
  return m ? ciTaskCommands(m[1] ?? "", repo) : [...list];
}

/** The text of one `ci-job` call's `with:` block for `id`, or undefined when the job does not call it. */
export function ciJobInputs(jobText: string, id: string): Record<string, string> | undefined {
  const m = new RegExp(
    `uses: \\./\\.github/actions/ci-job\\n\\s+with:\\n((?:\\s{10}.+\\n?)+)`,
  ).exec(jobText);
  if (!m) return undefined;
  const inputs: Record<string, string> = {};
  for (const line of (m[1] ?? "").split("\n")) {
    const kv = /^\s+([a-z-]+): (.+)$/.exec(line);
    if (kv) inputs[kv[1] ?? ""] = (kv[2] ?? "").trim();
  }
  return inputs.id === id ? inputs : undefined;
}

const CI_JOB_USES = "uses: ./.github/actions/ci-job";

/** A YAML scalar as the test reads it: trimmed, with one pair of surrounding quotes removed. */
const unquote = (v: string): string => v.trim().replace(/^(["'])(.*)\1$/, "$2");

/**
 * The `with:` inputs of the `ci-job` call in `call` (flow `with: {k: v}` or block form), or undefined. A step written
 * as one flow mapping (`- {name: <id>, ..., uses: ./.github/actions/ci-job, with: {...}}`) carries its flow `with:`
 * on the same line, after `uses:`.
 */
function callInputs(call: string): Record<string, string> | undefined {
  const at = call.indexOf(CI_JOB_USES);
  if (at < 0) return undefined;
  const own = call.slice(at);
  const inputs: Record<string, string> = {};
  const flow = /(?:^ *|, )with: \{([^}\n]*)\}/m.exec(own);
  if (flow) {
    for (const pair of (flow[1] ?? "").split(",")) {
      const kv = /^\s*([a-z-]+): (.+)$/.exec(pair);
      if (kv) inputs[kv[1] ?? ""] = unquote(kv[2] ?? "");
    }
    return inputs;
  }
  const lines = own.split("\n");
  const w = lines.findIndex((l) => /^ +with:\s*$/.test(l));
  if (w < 0) return inputs;
  const indent = (lines[w] ?? "").search(/\S/);
  for (const line of lines.slice(w + 1)) {
    if (line.trim() !== "" && line.search(/\S/) <= indent) break;
    const kv = /^\s+([a-z-]+): (.+)$/.exec(line);
    if (kv) inputs[kv[1] ?? ""] = unquote(kv[2] ?? "");
  }
  return inputs;
}

/** The text of the job block `  <key>:`, up to the next line indented at most three spaces, or undefined. */
function jobSection(text: string, key: string): string | undefined {
  const head = new RegExp(`\\n {2}${key}:\\n`).exec(text);
  if (!head) return undefined;
  const start = head.index + 1;
  const end = text.slice(start + 1).search(/\n {0,3}[^ \n]/);
  return end < 0 ? text.slice(start) : text.slice(start, start + 1 + end);
}

/** The `ci-job` call of one capability, as a classic job or as a named step of a grouped job. */
export interface CiMember {
  /** `job`: a classic job `  <id>:`; `step`: a `- name: <id>` step of the grouped job `job`. */
  readonly shape: "job" | "step";
  /** The job that runs the call: the classic job itself, or the grouped job that holds the step. */
  readonly job: string;
  /** The call's own text: the job block (job) or the step item (step). */
  readonly call: string;
  /** The call's own `with:` inputs, in flow or block form. */
  readonly inputs: Record<string, string>;
  /**
   * The node major the call runs on. A classic job: its own `node` (default 24). A grouped step is run with
   * `mode: run`, which reads no node: its host's `mode: setup` step provides it (default 24), so undefined when
   * the host has no preceding setup step.
   */
  readonly node?: string;
  /**
   * The production install (`omit-dev`) before the check. A classic job: its own `install` level (default
   * omit-dev). A grouped step: the host's `mode: setup` step, which always runs `npm ci --omit=dev` (action.yml),
   * so undefined when the host has no preceding setup step. The step's own `install` is its level, not this.
   */
  readonly production?: string;
}

/**
 * The `ci-job` call of capability `id`: a classic job `  <id>:` with a `with:` block (the `ciJobInputs` form),
 * or a named step `- name: <id>` of a grouped job (spec 0049 R33, spec 0287 R2), in flow or block form. A step
 * whose `with.id` is not `id` is not its call. Undefined when no call for `id` exists.
 */
export function ciMemberStep(text: string, id: string): CiMember | undefined {
  const job = jobSection(text, id);
  if (job !== undefined) {
    const raw = ciJobInputs(job, id);
    if (raw) {
      const inputs = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, unquote(v)]));
      return {
        shape: "job",
        job: id,
        call: job,
        inputs,
        node: inputs.node ?? "24",
        production: inputs.install ?? "omit-dev",
      };
    }
  }
  // A step in block form (`- name: <id>` on its own line) or as one flow mapping (`- {name: <id>, ...}`).
  const head = new RegExp(`\\n {6}- (?:name: ${id}\\n|\\{name: ${id}, )`).exec(text);
  const host = [...text.slice(0, head?.index ?? 0).matchAll(/\n {2}([a-z0-9-]+):\n/g)].at(-1)?.[1];
  const section = head && host ? jobSection(text, host) : undefined;
  if (section === undefined) return undefined;
  const items = section.split(/\n(?= {6}- )/);
  const at = items.findIndex(
    (item) => item.startsWith(`      - name: ${id}\n`) || item.startsWith(`      - {name: ${id}, `),
  );
  const inputs = at < 0 ? undefined : callInputs(items[at] ?? "");
  if (!inputs || inputs.id !== id) return undefined;
  const setup = items
    .slice(0, at)
    .filter((item) => callInputs(item)?.mode === "setup")
    .at(-1);
  return {
    shape: "step",
    job: host ?? "",
    call: items[at] ?? "",
    inputs,
    node: setup ? (callInputs(setup)?.node ?? "24") : undefined,
    production: setup ? "omit-dev" : undefined,
  };
}

/** Spec 0283 R3: a trigger's own `paths:` when set, else the capability-level `paths:`. */
export function effectivePaths(
  cap: { paths?: readonly string[] },
  trigger: { paths?: readonly string[] },
): readonly string[] {
  return trigger.paths ?? cap.paths ?? [];
}

const INSTALL_LINE: Record<string, string> = {
  ci: "npm ci",
  install: "npm install",
  "omit-dev": "npm ci --omit=dev --workspaces=false",
};

/**
 * The commands a capability runs, in order, as the pre-migration reference listed them: for a
 * migrated capability the provisioning line its `requires.install` stands for, then the task body;
 * for any other capability its `command:` as declared.
 */
export function logicalCommands(
  cap: { command?: readonly string[]; requires?: { install?: string } },
  repo: string = REPO,
): string[] {
  const body = resolveCapabilityCommands(cap.command, repo);
  const migrated = (cap.command?.length ?? 0) === 1 && /^task ci:/.test(cap.command?.[0] ?? "");
  const line = INSTALL_LINE[cap.requires?.install ?? ""];
  return migrated && line ? [line, ...body] : body;
}
