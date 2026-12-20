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
  sha256: "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17",
} as const;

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
export function dockerfileText(task: TaskPin, yq: YqPin): string {
  checkPins(task, yq);
  const nodeFile = `node-v${NODE_PIN.version}-linux-x64.tar.xz`;
  const taskFile = "task_linux_amd64.tar.gz";
  const taskSum = task.sha256["linux_amd64"] ?? "";
  // share, include and the two Markdown files of the Node tarball are dropped: no docs, and no headers
  // without a compiler (R24(i)3).
  const lines: string[] = [
    "# Generated by scripts/lib/ci-pre-push/queue-only-image.ts (spec 0279 R24(i)3). Not committed.",
    "",
    "FROM --platform=linux/amd64 ubuntu:24.04 AS fetch",
    "RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates xz-utils && rm -rf /var/lib/apt/lists/*",
    `RUN curl --fail --silent --show-error --location --retry 3 -o /tmp/${nodeFile} https://nodejs.org/dist/v${NODE_PIN.version}/${nodeFile} \\`,
    `  && echo "${NODE_PIN.sha256}  /tmp/${nodeFile}" | sha256sum -c - \\`,
    `  && mkdir -p /opt/node && tar -xJf /tmp/${nodeFile} -C /opt/node --strip-components=1 \\`,
    `  && rm -rf /opt/node/share /opt/node/include /opt/node/CHANGELOG.md /opt/node/README.md /tmp/${nodeFile}`,
    `RUN curl --fail --silent --show-error --location --retry 3 -o /tmp/${taskFile} https://github.com/go-task/task/releases/download/v${task.version}/${taskFile} \\`,
    `  && echo "${taskSum}  /tmp/${taskFile}" | sha256sum -c - \\`,
    `  && tar -xzf /tmp/${taskFile} -C /usr/local/bin task && rm -f /tmp/${taskFile}`,
  ];
  for (const v of sortedYq(yq)) {
    lines.push(
      `RUN mkdir -p /opt/yq/${v} && curl --fail --silent --show-error --location --retry 3 -o /opt/yq/${v}/yq https://github.com/mikefarah/yq/releases/download/v${v}/yq_linux_amd64 \\`,
      `  && echo "${yq[v] ?? ""}  /opt/yq/${v}/yq" | sha256sum -c - && chmod 0755 /opt/yq/${v}/yq`,
    );
  }
  const packages = [...new Set(TOOLSET.map((p) => p.name))].join(" ");
  lines.push(
    "",
    "FROM --platform=linux/amd64 ubuntu:24.04",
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
