// component-index.ts — the index of the framework sources that the release archive does not carry (spec 0331 R6, R7;
// plan step 3). The archive ships `dist/library` and the core rules, not `artifacts/core/skills|agents|commands` nor
// `artifacts/library`, so the component list of an organization repository could not link a component to the file that
// declares it. The index gives, for each skill, agent and command of the `core` and `library` tiers: its type, the name it
// is installed under (the front-matter name the compile reads), its declaring file, and whether the archive ships it
// (R7: CrewRig's role and lifecycle skills and agents are not, spec 0288 R34). `build-main` writes it into the git-ignored
// `dist/reference/`, before the manifest is resolved, and the manifest lists it. Every declaring file must be tracked by git,
// since a link to an untracked file would not resolve at the tag.

import path from "node:path";
import fs from "node:fs";

import { writeFileAtomic } from "../tmp-file.ts";
import { loadDependency } from "../require-dependency.ts";
import { DISTRIBUTION_SKILLS } from "../setup/steps-distribution.ts";
import { tierComponents } from "../setup/tier-components.ts";
import { trackedFiles } from "./manifest.ts";

/** The index's path, relative to the framework root, with forward slashes as the manifest writes it; beneath the git-ignored `dist/`. */
export const COMPONENT_INDEX_PATH = "dist/reference/framework-components.json";

/** One skill, agent or command of the `core` or `library` tier. */
export interface IndexedComponent {
  readonly type: "skill" | "agent" | "command";
  /** The name the compile installs it under (its front-matter `name`). */
  readonly name: string;
  /** The repository path of the file that declares it, forward slashes. */
  readonly source: string;
  /** Whether the release archive ships it to organizations (spec 0288 R34): false for CrewRig's role and lifecycle skills and agents. */
  readonly shipped: boolean;
}

export interface ComponentIndex {
  readonly schema: 1;
  /** The version of the release tag, `X.Y.Z` or `X.Y.Z-next.N`: the tag is `crewrig-v<version>`. */
  readonly version: string;
  /** Sorted by `source` in code-unit order. */
  readonly components: readonly IndexedComponent[];
}

/** The declaring file of a component read by tierComponents: a skill or agent directory's file, or a command file itself. */
function declaringFile(source: string, kind: "skill" | "agent"): string {
  if (source.includes("/commands/")) return source;
  return `${source}/${kind === "agent" ? "AGENT.md" : "SKILL.md"}`;
}

/**
 * Build the index of the framework at `root` for release `version`. Throws, naming the file, when a declaring file is not
 * tracked by git: the release must not ship a link that does not resolve.
 */
export async function buildComponentIndex(root: string, version: string): Promise<ComponentIndex> {
  const yamlNs = await loadDependency("js-yaml");
  const tracked = trackedFiles(root);
  const components: IndexedComponent[] = [];
  for (const tier of ["core", "library"] as const) {
    for (const c of tierComponents(root, tier, yamlNs)) {
      const type = c.source.includes("/commands/") ? "command" : c.kind;
      const source = declaringFile(c.source, c.kind);
      if (!tracked.has(source))
        throw new Error(
          `${source}: the component index names this source, but git does not track it; commit it or remove it`,
        );
      const shipped =
        tier === "library" || (DISTRIBUTION_SKILLS as readonly string[]).includes(c.name);
      components.push({ type, name: c.name, source, shipped });
    }
  }
  components.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0));
  return { schema: 1, version, components };
}

/**
 * Write the index of `root` for `version` to `dist/reference/framework-components.json`, LF line endings, and return its
 * path relative to `root`. The file is written atomically.
 */
export async function writeComponentIndex(root: string, version: string): Promise<string> {
  const index = await buildComponentIndex(root, version);
  const target = path.join(root, COMPONENT_INDEX_PATH);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  writeFileAtomic(target, `${JSON.stringify(index, null, 2)}\n`);
  return COMPONENT_INDEX_PATH;
}
