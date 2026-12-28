// agent-output-blocks.ts — the two pieces every compiled agent of the build-components agent suites carries, shared by
// build-components-output-agents.test.ts and its metadata.tools twin (spec 0306 R6, R8).

import { conventionsFragment } from "./build-fixture-tree.ts";

// Spec 0306 R6, R8: every compiled agent ends with a blank line and the fragment; only the Claude
// Code file gains `omitClaudeMd: true` as its last assembled frontmatter line.
export const BLOCK = `\n${conventionsFragment()}`;
export const OMIT = "omitClaudeMd: true\n";
