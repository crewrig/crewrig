// profiled-library-agent.ts — the `library` agent that the organization mapping tests recompile (issue #2375).
//
// The framework's `library` tier ships no agent since harness-curator was retired. The tests that need a library agent
// with a model profile (so that a recompile resolves a model, and merges the organization mapping) inject this one
// through `archiveOfVersion`'s `replace` option: its source, and its four compiled outputs as the build writes them.
// The outputs are built once per process in a throwaway fixture tree; the checkout is never written.

import { createFixtureTree } from "./build-fixture-tree.ts";
import { baseEnv, copyFromWorktree } from "./build-sandbox.ts";

/** The name of the injected agent (its source directory and the stem of its compiled files). */
export const PROFILED_AGENT = "profiled-library-agent";

/** The archive path of the injected source. */
const PROFILED_SOURCE = `artifacts/library/agents/${PROFILED_AGENT}/AGENT.md`;

/** The compiled output of the injected agent for each CLI's root (the layout of `dist/library`). */
const PROFILED_OUTPUTS = [
  `dist/library/.claude/agents/${PROFILED_AGENT}.md`,
  `dist/library/.gemini/agents/${PROFILED_AGENT}.md`,
  `dist/library/.github/agents/${PROFILED_AGENT}.md`,
  `dist/library/.agents/agents/${PROFILED_AGENT}.md`,
] as const;

/** A model profile (so a recompile resolves a model) and provenance placeholders (so a recompile reads them back). */
const SOURCE = `---
name: ${PROFILED_AGENT}
description: "A library agent with a model profile, for the organization mapping tests."
type: agent
metadata:
  model:
    intelligence: medium
  provenance:
    canonical: "\${CANONICAL_REPO}"
    feedback: "\${CANONICAL_REPO}"
    version: "1.0.0"
---

# Profiled library agent

A fixture that the organization mapping tests recompile.
`;

const CONFIG = ["crewrig.config.toml", "model-mappings"];

let built: Readonly<Record<string, string>> | undefined;

/**
 * The injected files, keyed by archive path: the source and the four compiled outputs. The outputs come from a build
 * of the source in a fixture tree, with the checkout's configuration and mappings, so they are what `setup` would
 * install from a shipped tier.
 */
export function profiledLibraryFiles(): Readonly<Record<string, string>> {
  if (built !== undefined) return built;
  const tree = createFixtureTree();
  try {
    tree.artifact(PROFILED_SOURCE.slice("artifacts/".length), SOURCE);
    copyFromWorktree(tree, CONFIG);
    const run = tree.run(["--target", "all"], { env: baseEnv() });
    if (run.status !== 0)
      throw new Error(`the profiled library agent does not build: ${run.stderr}`);
    const files: Record<string, string> = { [PROFILED_SOURCE]: SOURCE };
    for (const rel of PROFILED_OUTPUTS) files[rel] = tree.read(rel);
    built = files;
    return files;
  } finally {
    tree.dispose();
  }
}
