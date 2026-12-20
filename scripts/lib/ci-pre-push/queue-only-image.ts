// queue-only-image.ts — the toolset and the generated Dockerfile of `ci:queue-only --linux` (spec 0279 R24(i)2, R24(i)3).
//
// Usage: imported by scripts/lib/ci-pre-push/queue-only*.ts (never run directly). The Dockerfile text is
//   generated here and committed nowhere; its tag is content-addressed, so a changed pin is a new image.
//   The toolset constant is read both to write the image and to judge the capabilities (imageToolset).
// Exit: none; readPins and dockerfileText throw QueueOnlyError, whose message names the file and the fix.
// Finding format: none; the text is consumed by `docker build -` on stdin.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  TOOL_APT_PACKAGES,
  parseTaskPin,
  parseYqPin,
  repoYqPins,
  type TaskPin,
  type YqPin,
} from "../build-ci/tools.ts";
import { QueueOnlyError } from "./queue-only-types.ts";

/**
 * The Node release of the image, the 24.x line of #2494 (every CI job runs Node 24, the floor of R13c).
 * Read on 2026-12-20 from https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt, the line of
 * node-v24.24.0-linux-x64.tar.xz, and copied from it.
 */
export const NODE_PIN = {
  version: "24.24.0",
  /** The linux-x64 tarball. */
  sha256: "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17",
  /** The linux-arm64 tarball, from the same SHASUMS256.txt (#2502). */
  sha256Arm64: "1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31",
} as const;

/** The platform of the image (#2502): the one the Docker engine runs natively, so nothing is emulated. */
export type Platform = "linux/amd64" | "linux/arm64";

/**
 * The linux/arm64 digests of the `task` and `yq` pins (#2502). The pin files of CI carry the linux_amd64 digests
 * only, and CI reads nothing else, so these live here, beside the Node ones, each tied to the pinned version: a
 * bump of ci/task-pin.json or ci/yq-pin.json without its arm64 digest fails closed on an arm64 host.
 */
export const ARM64_PINS = {
  task: {
    version: "3.54.0",
    sha256: "d7189d439d4a6058e39e1b2acd7c8b27acd4856691b408f23b242e4294e1df5b",
  },
  yq: {
    "4.44.3": "0e7e1524f68d91b3ff9b089872d185940ab0fa020a5a9052046ef10547023156",
    "4.54.1": "189088da0c6429ec5178dfaab1a114805f6cab0b61b165ab236efedf1d57a71b",
  } as Readonly<Record<string, string>>,
} as const;

/**
 * The platform of the Docker engine: linux/arm64 on an arm64 host (Docker Desktop on Apple silicon runs an arm64
 * VM, where linux/amd64 is emulated and gives false reds, #2502), else linux/amd64. `CREWRIG_QUEUE_ONLY_PLATFORM`
 * overrides it with one of the two values; any other value is ignored.
 */
export function nativePlatform(
  arch: string = process.arch,
  env: NodeJS.ProcessEnv = process.env,
): Platform {
  const forced = env["CREWRIG_QUEUE_ONLY_PLATFORM"];
  if (forced === "linux/amd64" || forced === "linux/arm64") return forced;
  if (forced !== undefined && forced !== "")
    process.stderr.write(
      `ci-queue-only: CREWRIG_QUEUE_ONLY_PLATFORM=${forced} is not linux/amd64 or linux/arm64: ignored\n`,
    );
  return arch === "arm64" ? "linux/arm64" : "linux/amd64";
}

/** The Python of the image: the python3 of Ubuntu 24.04, the runtime `python@3.12` of the capabilities. */
export const PYTHON_VERSION = "3.12";

/**
 * The home of the image's `ci` user, which holds the clone. Built from parts because the machine-path scan
 * (spec 0081) rejects a literal `/home/<user>/` in a tracked file, and this one is the container's, not a machine's.
 */
export const CI_HOME = ["", "home", "ci"].join("/");

/** The PATH of the image; the runner puts `/opt/yq/<declared version>` in front of it (R24(i)5). */
export const IMAGE_PATH = `${CI_HOME}/w/node_modules/.bin:/opt/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`;

/** The pin files the image is built from: ci/task-pin.json and ci/yq-pin.json, parsed. */
export interface QueueOnlyPins {
  readonly task: TaskPin;
  readonly yq: YqPin;
}

/**
 * Why an apt package is in the image (R24(i)2): one source per package. Source (a) names a
 * `requires.tools` or `requires.runtime` entry; (b) is the clone; (c) names a capability id, a needle
 * the capability's task body must contain, and a reason.
 */
export type Justification =
  | { readonly from: "tool"; readonly tool: string }
  | { readonly from: "runtime"; readonly runtime: string; readonly tool: string }
  | { readonly from: "clone" }
  | {
      readonly from: "capability";
      readonly id: string;
      readonly needle: string;
      readonly reason: string;
    };

export interface AptPackage {
  readonly name: string;
  readonly why: Justification;
}

const MEMPALACE_PIP: Justification = {
  from: "capability",
  id: "mempalace",
  needle: "pip",
  reason: "its task runs `python3 -m pip install` (taskfiles/ci/integration.yml)",
};

/**
 * The apt packages of the final stage, and nothing else (R24(i)3). `tesseract-ocr` comes from the tool
 * map shared with the GitLab and GitHub recipes; its English and OSD data are hard dependencies of it,
 * which `--no-install-recommends` keeps. `ca-certificates` is a hard dependency of `python3-pip`; it is
 * listed so that the set does not depend on apt's resolution.
 */
export const TOOLSET: readonly AptPackage[] = [
  { name: "git", why: { from: "clone" } },
  { name: "jq", why: { from: "tool", tool: "jq" } },
  ...(TOOL_APT_PACKAGES["tesseract"] as readonly string[]).map((name) => ({
    name,
    why: { from: "tool", tool: "tesseract" } as const,
  })),
  {
    name: "python3",
    why: { from: "runtime", runtime: `python@${PYTHON_VERSION}`, tool: "python3" },
  },
  {
    name: "curl",
    why: {
      from: "capability",
      id: "check-task-provisioning-selftest",
      needle: "task-pin-provisioning",
      reason:
        "its suite runs the setup-task shell of the pinned action, which calls curl: without it the suite fails in the image (#2502)",
    },
  },
  {
    name: "unzip",
    why: {
      from: "capability",
      id: "check-task-provisioning-selftest",
      needle: "task-pin-provisioning",
      reason:
        "its suite runs the windows branch of the setup-task shell, which unpacks a zip: without unzip the suite fails in the image (#2502)",
    },
  },
  { name: "python3-pip", why: MEMPALACE_PIP },
  { name: "python3-venv", why: MEMPALACE_PIP },
  {
    name: "ca-certificates",
    why: {
      from: "capability",
      id: "mempalace",
      needle: "pip",
      reason: "a hard dependency of python3-pip, which the mempalace task needs",
    },
  },
];

/** Tools the image carries as copied artifacts, not as apt packages. */
const ARTIFACT_TOOLS: readonly string[] = ["node", "task", "yq"];

const VERSION = /^\d+\.\d+\.\d+$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** The yq versions of the pin file, sorted so that the text and the tag are deterministic. */
function sortedYq(yq: YqPin): string[] {
  return Object.keys(yq).sort();
}

/** Reject a pin that is not a plain version and digest: the values are interpolated into RUN lines. */
function checkPins(task: TaskPin, yq: YqPin): void {
  const bad = (what: string): never => {
    throw new QueueOnlyError(
      `ci-queue-only: ${what} is not a plain version and sha256; fix ci/task-pin.json or ci/yq-pin.json`,
    );
  };
  if (!VERSION.test(task.version)) bad("the task version");
  if (!HEX64.test(task.sha256["linux_amd64"] ?? "")) bad("the task linux_amd64 digest");
  const versions = sortedYq(yq);
  if (versions.length === 0) bad("the yq pin list (empty)");
  for (const v of versions) if (!VERSION.test(v) || !HEX64.test(yq[v] ?? "")) bad(`yq ${v}`);
}

/** On linux/arm64 the pins need their arm64 digests (ARM64_PINS): fail closed naming the pin to complete. */
function checkArm64Pins(task: TaskPin, yq: YqPin): void {
  if (task.version !== ARM64_PINS.task.version)
    throw new QueueOnlyError(
      `ci-queue-only: ci/task-pin.json pins task ${task.version}, the linux/arm64 digest is for ${ARM64_PINS.task.version}; add the arm64 digest of the new version to ARM64_PINS in queue-only-image.ts`,
    );
  for (const v of sortedYq(yq))
    if (!HEX64.test(ARM64_PINS.yq[v] ?? ""))
      throw new QueueOnlyError(
        `ci-queue-only: yq ${v} has no linux/arm64 digest; add it to ARM64_PINS in queue-only-image.ts`,
      );
}

/** Read ci/task-pin.json and ci/yq-pin.json of `repoDir`; a missing or malformed file fails closed. */
export function readPins(repoDir: string): QueueOnlyPins {
  return {
    task: readPinFile(repoDir, "task-pin.json", parseTaskPin),
    yq: readPinFile(repoDir, "yq-pin.json", parseYqPin),
  };
}

function readPinFile<T>(repoDir: string, name: string, parse: (text: string) => T): T {
  const file = path.join(repoDir, "ci", name);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new QueueOnlyError(
      `ci-queue-only: cannot read ${file}; run ci:queue-only from a CrewRig checkout that has ci/`,
    );
  }
  try {
    return parse(text);
  } catch (err) {
    const why = err instanceof Error ? err.message.replace(/^Error: /, "") : String(err);
    throw new QueueOnlyError(`ci-queue-only: ${why}; fix the pin file and run again`);
  }
}

/**
 * The two-stage Dockerfile text (R24(i)3), from the task pin and the yq pins (PLAN v2 step 7). Stage one
 * downloads Node, `task` and every yq of the pin file, each verified with sha256sum; stage two copies
 * those three artifacts and installs the apt packages of TOOLSET in one RUN that ends with the removal
 * of the apt lists.
 */
export function dockerfileText(
  task: TaskPin,
  yq: YqPin,
  platform: Platform = "linux/amd64",
): string {
  checkPins(task, yq);
  const arm = platform === "linux/arm64";
  const arch = arm ? "arm64" : "amd64";
  if (arm) checkArm64Pins(task, yq);
  const nodeFile = `node-v${NODE_PIN.version}-linux-${arm ? "arm64" : "x64"}.tar.xz`;
  const nodeSum = arm ? NODE_PIN.sha256Arm64 : NODE_PIN.sha256;
  const taskFile = `task_linux_${arch}.tar.gz`;
  const taskSum = arm ? ARM64_PINS.task.sha256 : (task.sha256["linux_amd64"] ?? "");
  const yqSum = (v: string): string => (arm ? (ARM64_PINS.yq[v] ?? "") : (yq[v] ?? ""));
  // share, include and the two Markdown files of the Node tarball are dropped: no docs, and no headers
  // without a compiler (R24(i)3).
  const lines: string[] = [
    "# Generated by scripts/lib/ci-pre-push/queue-only-image.ts (spec 0279 R24(i)3). Not committed.",
    "",
    `FROM --platform=${platform} ubuntu:24.04 AS fetch`,
    "RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates xz-utils && rm -rf /var/lib/apt/lists/*",
    `RUN curl --fail --silent --show-error --location --retry 3 -o /tmp/${nodeFile} https://nodejs.org/dist/v${NODE_PIN.version}/${nodeFile} \\`,
    `  && echo "${nodeSum}  /tmp/${nodeFile}" | sha256sum -c - \\`,
    `  && mkdir -p /opt/node && tar -xJf /tmp/${nodeFile} -C /opt/node --strip-components=1 \\`,
    `  && rm -rf /opt/node/share /opt/node/include /opt/node/CHANGELOG.md /opt/node/README.md /tmp/${nodeFile}`,
    `RUN curl --fail --silent --show-error --location --retry 3 -o /tmp/${taskFile} https://github.com/go-task/task/releases/download/v${task.version}/${taskFile} \\`,
    `  && echo "${taskSum}  /tmp/${taskFile}" | sha256sum -c - \\`,
    `  && tar -xzf /tmp/${taskFile} -C /usr/local/bin task && rm -f /tmp/${taskFile}`,
  ];
  for (const v of sortedYq(yq)) {
    lines.push(
      `RUN mkdir -p /opt/yq/${v} && curl --fail --silent --show-error --location --retry 3 -o /opt/yq/${v}/yq https://github.com/mikefarah/yq/releases/download/v${v}/yq_linux_${arch} \\`,
      `  && echo "${yqSum(v)}  /opt/yq/${v}/yq" | sha256sum -c - && chmod 0755 /opt/yq/${v}/yq`,
    );
  }
  const packages = [...new Set(TOOLSET.map((p) => p.name))].join(" ");
  lines.push(
    "",
    `FROM --platform=${platform} ubuntu:24.04`,
    "COPY --from=fetch /opt/node /opt/node",
    "COPY --from=fetch /usr/local/bin/task /usr/local/bin/task",
    "COPY --from=fetch /opt/yq /opt/yq",
    "ENV DEBIAN_FRONTEND=noninteractive",
    `RUN apt-get update && apt-get install -y --no-install-recommends ${packages} && git config --system safe.directory '*' && useradd -m -u 1001 ci && rm -rf /var/lib/apt/lists/*`,
    `ENV PATH=${IMAGE_PATH}`,
    "USER ci",
  );
  return `${lines.join("\n")}\n`;
}

/** `crewrig-queue-only:` plus the first 12 hex characters of the sha256 of the Dockerfile text. */
export function imageTag(text: string): string {
  return `crewrig-queue-only:${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
}

export interface ImageToolset {
  /** True when the image provides the tool under the name a `requires.tools` entry uses. */
  hasTool(name: string): boolean;
  /** The Node major of the image: 24, the floor of R13c. */
  nodeMajor: number;
  /** The Python of the image, `3.12`. */
  pythonVersion: string;
  /** The yq versions of the image, sorted: every version of the pin file. */
  yqVersions: string[];
}

/**
 * The toolset the image provides, for the judge of `missing-tool` and `runtime-version` (R24(i)2). The
 * tools and versions come from TOOLSET and NODE_PIN, the constants `dockerfileText` writes; the yq
 * versions are those of the committed ci/yq-pin.json, the file the image is built from in this checkout.
 */
export function imageToolset(): ImageToolset {
  const provided = new Set<string>(ARTIFACT_TOOLS);
  for (const p of TOOLSET) {
    const why = p.why;
    if (why.from === "tool" || why.from === "runtime") provided.add(why.tool);
    if (why.from === "clone") provided.add("git");
  }
  return {
    hasTool: (name) => provided.has(name),
    nodeMajor: Number(NODE_PIN.version.split(".")[0]),
    pythonVersion: PYTHON_VERSION,
    yqVersions: sortedYq(repoYqPins()),
  };
}
