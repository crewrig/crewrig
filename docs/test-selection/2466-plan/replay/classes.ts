// classes.ts — the file classes of issue #2466 point 1. First matching rule wins.
export const CLASSES: [string, RegExp][] = [
  ["lockfile", /^(package-lock\.json|package\.json)$/],
  ["ci-capabilities", /^ci\/(capabilities\/|ci-capabilities\.yml$)/],
  ["workflow-ci", /^(\.github\/workflows\/|\.github\/actions\/|ci\/|\.gitlab-ci\.yml$)/],
  ["taskfile", /^(Taskfile\.yml$|taskfiles\/)/],
  [
    "built-output",
    /^(\.claude|\.gemini|\.agents)\/|^\.github\/(skills|agents|prompts|instructions|copilot-instructions\.md)|^docs\/index\.json$|^docs\/cli-matrix(\/|\.md$)/,
  ],
  ["rules", /^(AGENTS\.md|AGENTS\.org\.md|CLAUDE\.md|GEMINI\.md|artifacts\/core\/rules\/)/],
  ["skill-agent", /^artifacts\//],
  ["adr", /^docs\/adr\//],
  ["spec", /^specs\//],
  ["test", /^(scripts\/tests\/|tests\/)|\.test\.(ts|js|mjs)$/],
  ["script", /^(scripts|hooks)\//],
  ["extension", /^(extensions|extension-skeleton)\//],
  ["template", /^templates\/|\.template$/],
  ["docs-prose", /^(docs\/.*\.md|[^/]+\.md|communication\/.*\.md)$/],
  ["docs-data", /^docs\//],
  [
    "config",
    /^(config|model-mappings|schemas|\.crewrig|docker|\.githooks)\/|^[^/]+\.(json|toml|yml|yaml)$|^\.[a-z]+rc(\.json)?$|^\.git(attributes|ignore)$/,
  ],
];
export function classOf(f: string): string {
  for (const [n, re] of CLASSES) if (re.test(f)) return n;
  return "other";
}
