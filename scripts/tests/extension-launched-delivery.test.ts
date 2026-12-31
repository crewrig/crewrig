// extension-launched-delivery.test.ts — the baseline of spec 0334 R1 (the freeze). It pins the SHA-256 of every
// output the builders write for the four golden subjects, both by the `build-extension` delegate and by the three
// plugin entries of the task form (the builds of fork mode and of the install flow), before the launched-file
// delivery of the install engine touches any builder. A change to the output of `core`, `library` or fork-mode
// builds breaks it. The Windows outputs carry the guarded hook command and are compared by extension-golden.test.ts.

import assert from "node:assert/strict";
import crypto from "node:crypto";
import path from "node:path";
import { describe, test } from "node:test";

import { buildSubjects } from "./lib/extension-trees.ts";
import { collectFiles, extensionRoot, outputDirs } from "./lib/extension-run.ts";
import { runTs } from "./lib/extension-run-ts.ts";

const SUBJECTS = ["hello-world", "full", "minimal", "mcponly"] as const;

/** The task-form entries, each with the target its output directory is named after. */
const STANDALONE: ReadonlyArray<readonly [script: string, label: string, target: string]> = [
  ["build-claude-plugin", "claude-standalone", "claude"],
  ["build-copilot-plugin", "copilot-standalone", "copilot"],
  ["build-antigravity-extension", "antigravity-standalone", "antigravity"],
];

/** `<subject> <output>` to the SHA-256 of the sorted paths, lengths and bytes of that output. */
const PINS: Readonly<Record<string, string>> = {
  "hello-world gemini": "03c3f86a448f4c188515b04163f365ca7fec1dbaa6baafd5e0f15183bbeef6b3",
  "hello-world claude-plugin": "1b1e9ac926a13a59bcbd51585a3f6254c8ec07d0456f60f13786b1dc7c0f0d45",
  "hello-world copilot-plugin": "6c96a838788dd29413f9583da5ace7e8f9e7e5606a519679a614cd29fc885c76",
  "hello-world antigravity-plugin":
    "a8cb1573da9563de1ee0a43249f08341ae49a4c6d523ce2f5ac9fbb6180b35fb",
  "hello-world gaps": "23640505417899795d56a2166a8e9f9a5a13590158153edd7b84e7659e254a1d",
  "hello-world claude-standalone":
    "e29306237f50378e84aed6365d9937259249aa8463707f7fed17613e008bed13",
  "hello-world copilot-standalone":
    "69cd151c3678abf91b96bcdca70fe346d5ee891a7094b112ee530d749ecb4723",
  "hello-world antigravity-standalone":
    "ee1d4989411f42ae30d32a984f148c846efacdbfd290bae9337f5bf758cb325d",
  "full gemini": "e612754188374d771d5f92e915302691d0b37d6bdb10836b018375d46aac74ca",
  "full claude-plugin": "ab34410e3f89877d9cf7cea11c6029c4361fabe103445e747842cae1a506678e",
  "full copilot-plugin": "49b5f714298995e547c1e001c7260fa8e2a7f4f5d32cbc4f8fa14c3136997223",
  "full antigravity-plugin": "5f34f2cf8000fc1df2f5e23e926138c71e6643f6ccd8fb443667d9049279573f",
  "full gaps": "8b3c6b888e17313b6af6d5eb669fe421c394b86cfb62c6d99128ada77793b3a6",
  "full claude-standalone": "73364f48b853f7fbfc8be93dda4b072bc3b948944e114b8e5d9fbfce8ee4e9d0",
  "full copilot-standalone": "20f2d7bbbb7d6224fff3f5dd4207cf4bd95ed4ddc23a1f435db9c3e18db979e1",
  "full antigravity-standalone": "9cc1e7a2ba85e9da2143b89e5ac9b1035d6601610aa3cb5e7c8f909e0940b427",
  "minimal gemini": "bd3ebbf25603f56329552ba27a23aa10398ed28881fd9836f8152fd966dec7cc",
  "minimal claude-plugin": "f5fa0d07c8567ac1a2c4ae90bf3d202af5f538907f88f2d1c40c0390f6ead73f",
  "minimal copilot-plugin": "42c9ecd17b2d3698e1a226452ddac8b7fc079ce4c22e9ca525f3e77adfc5cebe",
  "minimal antigravity-plugin": "42c9ecd17b2d3698e1a226452ddac8b7fc079ce4c22e9ca525f3e77adfc5cebe",
  "minimal gaps": "7b9482d59630262f507a1d860050794d82ebdcd30c4f62d5f56dc3d6e4fc0350",
  "minimal claude-standalone": "f5fa0d07c8567ac1a2c4ae90bf3d202af5f538907f88f2d1c40c0390f6ead73f",
  "minimal copilot-standalone": "42c9ecd17b2d3698e1a226452ddac8b7fc079ce4c22e9ca525f3e77adfc5cebe",
  "minimal antigravity-standalone":
    "42c9ecd17b2d3698e1a226452ddac8b7fc079ce4c22e9ca525f3e77adfc5cebe",
  "mcponly gemini": "d9751ff7b4d720c7cfe3294bad4d41f79678875b346d3efbd16a8f5ecd0cb282",
  "mcponly claude-plugin": "abc97b29b2d2d618de0687985b03c26fe98978aaedf962f02dca925b0aa43816",
  "mcponly copilot-plugin": "2a42417e8d6e1a2c0eb16dd3e041aa67448b2581fc554c6976f5a48768d72243",
  "mcponly antigravity-plugin": "600cecf1eafe8b804d7b3bca5873a1a33d55a3be231621c88ec6cd78cdd29b26",
  "mcponly gaps": "7b9482d59630262f507a1d860050794d82ebdcd30c4f62d5f56dc3d6e4fc0350",
  "mcponly claude-standalone": "abc97b29b2d2d618de0687985b03c26fe98978aaedf962f02dca925b0aa43816",
  "mcponly copilot-standalone": "2a42417e8d6e1a2c0eb16dd3e041aa67448b2581fc554c6976f5a48768d72243",
  "mcponly antigravity-standalone":
    "600cecf1eafe8b804d7b3bca5873a1a33d55a3be231621c88ec6cd78cdd29b26",
};

function digest(files: Map<string, Buffer>): string {
  const hash = crypto.createHash("sha256");
  for (const rel of [...files.keys()].sort()) {
    const bytes = files.get(rel) ?? Buffer.alloc(0);
    hash.update(`${rel}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex");
}

/** The digest of every output of one subject. */
function digestsOf(name: string): Record<string, string> {
  const files = buildSubjects()[name];
  const out: Record<string, string> = {};
  const tree = extensionRoot({ [name]: files });
  try {
    const run = runTs(tree, "build-extension", ["--target", "all", name]);
    assert.equal(run.status, 0, run.stderr);
    for (const [label, dir] of Object.entries(outputDirs(tree, name))) {
      out[`${name} ${label}`] = digest(collectFiles(dir));
    }
  } finally {
    tree.dispose();
  }
  for (const [script, label, target] of STANDALONE) {
    const fresh = extensionRoot({ [name]: files });
    try {
      const outDir = path.join(fresh.root, "fork-out", target, name);
      const run = runTs(fresh, script, [path.join(fresh.root, "extensions", "core", name), outDir]);
      assert.equal(run.status, 0, run.stderr);
      out[`${name} ${label}`] = digest(collectFiles(outDir));
    } finally {
      fresh.dispose();
    }
  }
  return out;
}

function pinsOf(name: string): Record<string, string> {
  return Object.fromEntries(Object.entries(PINS).filter(([key]) => key.startsWith(`${name} `)));
}

describe(
  "the builders' output for the golden subjects is pinned before the delivery change (spec 0334 R1)",
  {
    skip:
      process.platform === "win32"
        ? "the Windows outputs are compared by extension-golden.test.ts"
        : false,
  },
  () => {
    for (const name of SUBJECTS) {
      test(name, () => {
        assert.deepEqual(digestsOf(name), pinsOf(name));
      });
    }
  },
);
