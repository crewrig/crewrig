// crewrig-org-roots.test.ts — the path-class table of a two-root run (spec 0315 delta-04 R16, R24; R28 row
// `model-mappings-org` and `ext-org` are not flipped here). The table is the one place that decides which root a source
// path is read from: a class added to it needs no code of its own, every overlay the framework names is matched by it,
// and a link that leads out of the organization directory is refused for the overlay classes that refuse it. The
// link cases use real symbolic links, and on win32 a real junction (`symlinkSync` with type `junction`); on the other
// platforms a junction request is a symbolic link, so the junction case there checks the same refusal.

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { checkOrgDir } from "../lib/crewrig-cli/org-dir.ts";
import type { SetupCtx } from "../lib/setup/context.ts";
import {
  OVERLAY_CLASSES,
  OverlayLinkError,
  overlayClassOf,
  overlayPath,
  overlayTiersOf,
  refuseEscapingLink,
  sourceRoot,
  tierRoot,
  type OverlayClass,
} from "../lib/setup/org-roots.ts";

const REPO = path.resolve(import.meta.dirname, "..", "..");
const SCAN_DIRS = [
  "scripts/lib/setup",
  "scripts/lib/crewrig-cli",
  "scripts/lib/build-components",
  "scripts/lib/model-resolve",
];
type Ctx = Pick<SetupCtx, "repoDir" | "org">;

let scratch: string;
let orgDir: string;
let outside: string;
let counter = 0;

/** A fresh organization directory and a directory outside it, both under the scratch root. */
function fresh(): void {
  counter += 1;
  orgDir = path.join(scratch, `org-${counter}`);
  outside = path.join(scratch, `outside-${counter}`);
  fs.mkdirSync(path.join(orgDir, "model-mappings"), { recursive: true });
  fs.mkdirSync(path.join(orgDir, "artifacts", "org", "skills", "x", "scripts"), {
    recursive: true,
  });
  fs.mkdirSync(path.join(orgDir, "artifacts", "community", "skills"), {
    recursive: true,
  });
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "rules.md"), "outside\n");
}

const twoRoot = (): Ctx => ({
  repoDir: REPO,
  org: { dir: orgDir, staging: path.join(scratch, "staging") },
});
const checkout = (): Ctx => ({ repoDir: REPO, org: undefined });

before(() => {
  scratch = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-org-roots-")));
});

after(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

describe("R16: one table of path classes decides the root of every overlay", () => {
  test("a path class added to the table resolves to the organization directory with no other change", () => {
    fresh();
    const added: OverlayClass = {
      name: "policies",
      pattern: /^policies\.yml$/,
      refuseEscapingLinks: true,
    };
    assert.equal(
      sourceRoot(twoRoot(), "policies.yml"),
      REPO,
      "before the row is added, the framework root",
    );
    OVERLAY_CLASSES.push(added);
    try {
      assert.equal(sourceRoot(twoRoot(), "policies.yml"), orgDir);
      assert.equal(sourceRoot(checkout(), "policies.yml"), REPO, "a checkout reads the repository");
    } finally {
      OVERLAY_CLASSES.splice(OVERLAY_CLASSES.indexOf(added), 1);
    }
    assert.equal(sourceRoot(twoRoot(), "policies.yml"), REPO, "the removed row no longer applies");
  });

  test("every overlay that the setup and build modules name is matched by the table", () => {
    const named = new Set<string>();
    for (const dir of SCAN_DIRS) {
      for (const entry of fs.readdirSync(path.join(REPO, dir))) {
        if (!/\.(ts|js)$/.test(entry)) continue;
        const text = fs.readFileSync(path.join(REPO, dir, entry), "utf8");
        for (const match of text.matchAll(/\b[\w-]+\.org\.(?:md|json|yml|yaml|ts|js)\b/g))
          named.add(match[0]);
      }
    }
    assert.ok(named.has("AGENTS.org.md"), "the scan finds AGENTS.org.md");
    assert.ok(named.has("mcp-servers.org.json"), "the scan finds mcp-servers.org.json");
    const unmatched = [...named].filter((name) => overlayClassOf(name) === undefined);
    assert.deepEqual(unmatched, [], "every name read by the framework is a class of the table");
  });

  test("the framework's own placeholders and counterparts are not overlays of the table", () => {
    assert.equal(overlayClassOf("model-mappings/claude.yml"), undefined, "the core mapping");
    assert.equal(overlayClassOf("config/ORGANIZATION.md.template"), undefined);
    assert.equal(overlayClassOf("config/SOUL.md.template"), undefined);
    assert.equal(overlayClassOf("config/SOUL.md")?.name, "organization-owned");
    assert.equal(overlayClassOf("model-mappings/claude.org.yml")?.name, "overlay file");
    assert.equal(
      overlayClassOf("nested/AGENTS.org.md"),
      undefined,
      "an overlay file is at the root or in model-mappings",
    );
  });

  test("a checkout resolves every path, overlay or not, to the repository root", () => {
    fresh();
    for (const rel of [
      "AGENTS.org.md",
      "config/teams",
      "artifacts/org/skills",
      "extensions/org/x.ts",
    ]) {
      assert.equal(sourceRoot(checkout(), rel), REPO, rel);
      assert.equal(overlayPath(checkout(), rel), path.join(REPO, rel), rel);
    }
  });

  test("in a two-root run, an overlay class resolves to the organization directory and framework paths do not", () => {
    fresh();
    for (const rel of [
      "config/ORGANIZATION.md",
      "config/teams/acme.md",
      "AGENTS.org.md",
      "mcp-servers.org.json",
      "model-prices.org.json",
      "model-mappings/claude.org.yml",
      "artifacts/community/skills/x/SKILL.md",
      "artifacts/org/agents/y/AGENT.md",
      "extensions/org/z.ts",
    ])
      assert.equal(sourceRoot(twoRoot(), rel), orgDir, rel);
    for (const rel of [
      "artifacts/core/rules/60-tools.md",
      "model-mappings/claude.yml",
      "config/TOOLS.md.template",
    ])
      assert.equal(sourceRoot(twoRoot(), rel), REPO, rel);
  });

  test("R18: overlayTiersOf offers community and org, both rooted in the organization's compile", () => {
    assert.deepEqual(overlayTiersOf(twoRoot(), ["library", "community", "org"]), [
      "community",
      "org",
    ]);
    assert.deepEqual(overlayTiersOf(checkout(), ["community", "org"]), ["community", "org"]);
    for (const tier of ["community", "org"])
      assert.equal(tierRoot(twoRoot(), tier), twoRoot().org?.staging, tier);
    assert.equal(
      tierRoot(twoRoot(), "library"),
      REPO,
      "the framework tiers stay under the version root",
    );
  });
});

describe("R16: a link that leads out of the organization directory is refused", () => {
  test("a symbolic link at the top level of an overlay is refused and named", () => {
    fresh();
    fs.symlinkSync(path.join(outside, "rules.md"), path.join(orgDir, "AGENTS.org.md"));
    assert.throws(
      () => overlayPath(twoRoot(), "AGENTS.org.md"),
      (error: unknown) =>
        error instanceof OverlayLinkError &&
        error.file === "AGENTS.org.md" &&
        error.message.includes("AGENTS.org.md"),
    );
  });

  test("a symbolic link nested under artifacts/org is refused and named", () => {
    fresh();
    fs.symlinkSync(outside, path.join(orgDir, "artifacts", "org", "skills", "x", "scripts", "y"));
    const rel = "artifacts/org/skills/x/scripts/y";
    assert.throws(() => refuseEscapingLink(orgDir, rel), OverlayLinkError);
    assert.throws(
      () => refuseEscapingLink(orgDir, `${rel}/rules.md`),
      (error: unknown) => error instanceof OverlayLinkError && error.file === `${rel}/rules.md`,
    );
  });

  test("a junction (a directory link) nested under artifacts/community is refused and named", () => {
    fresh();
    const junction = path.join(orgDir, "artifacts", "community", "skills", "junction");
    fs.symlinkSync(outside, junction, "junction");
    assert.throws(
      () => overlayPath(twoRoot(), "artifacts/community/skills/junction/rules.md"),
      (error: unknown) =>
        error instanceof OverlayLinkError &&
        error.message.includes("artifacts/community/skills/junction/rules.md"),
    );
  });

  test("a link that resolves inside the organization directory is accepted", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "artifacts", "org", "skills", "inside"));
    fs.symlinkSync("../inside", path.join(orgDir, "artifacts", "org", "skills", "alias"), "dir");
    assert.doesNotThrow(() => refuseEscapingLink(orgDir, "artifacts/org/skills/alias"));
  });

  test("a missing path is not a refused link: it is the absent case of R17", () => {
    fresh();
    assert.doesNotThrow(() => overlayPath(twoRoot(), "artifacts/org/skills/none/SKILL.md"));
    assert.equal(
      overlayPath(twoRoot(), "mcp-servers.org.json"),
      path.join(orgDir, "mcp-servers.org.json"),
    );
  });

  test("the extensions/org directory resolves to the organization directory and is never walked for content", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "extensions", "org"), { recursive: true });
    fs.symlinkSync(outside, path.join(orgDir, "extensions", "org", "escape"));
    assert.equal(sourceRoot(twoRoot(), "extensions/org/escape/rules.md"), orgDir);
    assert.throws(() => overlayPath(twoRoot(), "extensions/org/escape/rules.md"), OverlayLinkError);
  });

  test("an organization-owned entry that is a link out is refused like every other class (R32)", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "config"), { recursive: true });
    fs.symlinkSync(outside, path.join(orgDir, "config", "teams"));
    assert.throws(() => overlayPath(twoRoot(), "config/teams"), OverlayLinkError);
  });
});

describe("R32: no row of the table is exempt from the refusal of an escaping link", () => {
  /** A name that the pattern of a row is meant to match: the shapes of the overlay files of R20 to R23. */
  const PATTERN_PROBES = [
    "AGENTS.org.md",
    "mcp-servers.org.json",
    "model-prices.org.json",
    "model-mappings/claude.org.yml",
  ];

  /** The representative paths of a row: each of its entries, and the probe names its pattern matches. */
  function pathsOf(row: OverlayClass): string[] {
    const probes = PATTERN_PROBES.filter((name) => row.pattern?.test(name) ?? false);
    return [...(row.entries ?? []), ...probes];
  }

  for (const row of OVERLAY_CLASSES) {
    test(`row "${row.name}": every representative path that is a link to a file outside is refused`, () => {
      const paths = pathsOf(row);
      assert.notEqual(
        paths.length,
        0,
        `no representative path for the row "${row.name}"; extend PATTERN_PROBES`,
      );
      for (const rel of paths) {
        fresh();
        assert.equal(overlayClassOf(rel), row, `${rel} belongs to the row "${row.name}"`);
        const link = path.join(orgDir, rel);
        fs.mkdirSync(path.dirname(link), { recursive: true });
        fs.rmSync(link, { recursive: true, force: true });
        fs.symlinkSync(path.join(outside, "rules.md"), link);

        assert.throws(() => overlayPath(twoRoot(), rel), OverlayLinkError, `${rel} is refused`);
      }
    });
  }

  test("a path beneath a catalogue directory of class (i) is refused when it is, or passes through, an escaping link", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "config", "teams"), { recursive: true });
    fs.symlinkSync(path.join(outside, "rules.md"), path.join(orgDir, "config", "teams", "ops.md"));
    fs.symlinkSync(outside, path.join(orgDir, "config", "level"), "dir");

    assert.throws(() => overlayPath(twoRoot(), "config/teams/ops.md"), OverlayLinkError);
    assert.throws(() => overlayPath(twoRoot(), "config/level/JUNIOR.md"), OverlayLinkError);
  });

  test("a class (i) link that stays inside the organization directory is accepted", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "config"), { recursive: true });
    fs.mkdirSync(path.join(orgDir, "shared"), { recursive: true });
    fs.writeFileSync(path.join(orgDir, "shared", "tools.md"), "# tools\n");
    fs.symlinkSync("../shared/tools.md", path.join(orgDir, "config", "TOOLS.md"));

    assert.equal(
      overlayPath(twoRoot(), "config/TOOLS.md"),
      path.join(orgDir, "config", "TOOLS.md"),
    );
  });

  test("a single-root run judges no link: a class (i) link out resolves to the repository root", () => {
    fresh();
    fs.mkdirSync(path.join(orgDir, "config"), { recursive: true });
    fs.symlinkSync(path.join(outside, "rules.md"), path.join(orgDir, "config", "TOOLS.md"));

    assert.equal(
      overlayPath({ repoDir: REPO, org: undefined }, "config/TOOLS.md"),
      path.join(REPO, "config", "TOOLS.md"),
    );
  });
});

describe("R23: the price store takes the resolved path of model-prices.org.json; the checkout default is unchanged", () => {
  type PriceTable = {
    entries: Record<string, unknown>;
    copilot: Record<string, unknown>;
  };
  const store = createRequire(import.meta.url)(
    path.join(REPO, "scripts", "lib", "usage-price", "store.js"),
  ) as {
    orgTablePath(resolved?: string): string;
    loadOrgTable(resolved?: string): PriceTable;
  };

  test("orgTablePath returns the path it is given, and the repository's file when given none", () => {
    assert.equal(
      store.orgTablePath("/somewhere/model-prices.org.json"),
      "/somewhere/model-prices.org.json",
    );
    assert.equal(store.orgTablePath(), path.join(REPO, "model-prices.org.json"));
  });

  test("loadOrgTable reads the resolved file and nothing else", () => {
    fresh();
    const file = path.join(orgDir, "model-prices.org.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        entries: { "acme-model": { input_cost_per_token: 1 } },
        copilot: { plan: "current-billing" },
      }),
    );
    const table = store.loadOrgTable(file);
    assert.deepEqual(Object.keys(table.entries), ["acme-model"]);
    assert.deepEqual(table.copilot, { plan: "current-billing" });
  });

  test("an absent or malformed resolved file gives the inert table, as before", () => {
    fresh();
    assert.deepEqual(store.loadOrgTable(path.join(orgDir, "absent.json")), {
      entries: {},
      copilot: {},
    });
    const broken = path.join(orgDir, "broken.json");
    fs.writeFileSync(broken, "{");
    assert.deepEqual(store.loadOrgTable(broken), { entries: {}, copilot: {} });
  });

  test("the checkout default reads the repository's model-prices.org.json", () => {
    const committed = JSON.parse(
      fs.readFileSync(path.join(REPO, "model-prices.org.json"), "utf8"),
    ) as PriceTable;
    assert.deepEqual(store.loadOrgTable(), {
      entries: committed.entries,
      copilot: committed.copilot,
    });
  });
});

describe("R16: a dangling link is judged by the place its target names, at every read", () => {
  test("overlayPath refuses a dangling overlay whose parent leads out, before and after the target appears", () => {
    fresh();
    const outside = path.join(scratch, `read-time-${counter}`);
    fs.symlinkSync(outside, path.join(orgDir, "sub"), "dir");
    fs.symlinkSync("sub/f", path.join(orgDir, "AGENTS.org.md"));
    assert.throws(() => overlayPath(twoRoot(), "AGENTS.org.md"), OverlayLinkError);
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, "f"), "# late\n");
    assert.throws(() => overlayPath(twoRoot(), "AGENTS.org.md"), OverlayLinkError);
  });

  test("overlayPath returns the path of a dangling overlay whose target stays inside", () => {
    fresh();
    fs.symlinkSync("missing.md", path.join(orgDir, "mcp-servers.org.json"));
    assert.equal(
      overlayPath(twoRoot(), "mcp-servers.org.json"),
      path.join(orgDir, "mcp-servers.org.json"),
    );
  });

  test("a loop of links is refused, not followed forever", () => {
    fresh();
    fs.symlinkSync("loop-b", path.join(orgDir, "AGENTS.org.md"));
    fs.symlinkSync("AGENTS.org.md", path.join(orgDir, "loop-b"));
    assert.throws(() => overlayPath(twoRoot(), "AGENTS.org.md"), OverlayLinkError);
  });

  test("the message of OverlayLinkError carries an organization-supplied name with its control characters escaped", () => {
    const error = new OverlayLinkError("artifacts/community/skills/x\u001b[2K");
    assert.ok(error.message.includes("x\\x1b[2K"), error.message);
    assert.ok(!error.message.includes("\u001b"));
  });
});

describe("R16: refuseEscapingLink judges the path the reader opens", () => {
  test(
    "overlayPath of config/teams/ops\\x.md throws when that one file name is a link out (POSIX)",
    {
      skip:
        process.platform === "win32" &&
        "a backslash is a path separator on win32, not a file-name byte",
    },
    () => {
      fresh();
      fs.mkdirSync(path.join(orgDir, "config", "teams"), { recursive: true });
      fs.symlinkSync(
        path.join(outside, "rules.md"),
        path.join(orgDir, "config", "teams", "ops\\x.md"),
      );

      assert.throws(() => overlayPath(twoRoot(), "config/teams/ops\\x.md"), OverlayLinkError);
    },
  );

  test("a rel with a .. segment that leaves the organization directory is refused", () => {
    fresh();

    assert.throws(
      () => refuseEscapingLink(orgDir, `config/teams/../../../${path.basename(outside)}/rules.md`),
      OverlayLinkError,
    );
  });
});

// Security finding S1: a link whose physical path is longer than PATH_MAX cannot be resolved by absolute path, yet the
// kernel opens the short relative path the reader uses. The layout is built with relative operations only, so the
// test itself never hands a long absolute path to the kernel.
const PATH_LIMIT = process.platform === "darwin" ? 1024 : process.platform === "win32" ? 260 : 4096;
const SENTINEL = "SENTINEL not a key\n";

/** The relative chain of directory names (250 characters each) whose joined length stays just under the limit. */
function longChain(): string[] {
  const total = PATH_LIMIT - 10;
  const names: string[] = [];
  const full = Math.floor((total + 1) / 251);
  for (let i = 0; i < full; i += 1) names.push(String.fromCharCode(97 + (i % 26)).repeat(250));
  const rest = total - (full * 251 - 1) - 1;
  if (rest >= 1) names.push("z".repeat(rest));
  return names;
}

/** Remove the chain below `start` from the bottom, one relative step at a time. */
function removeChain(start: string, names: string[]): void {
  const previous = process.cwd();
  try {
    for (let depth = names.length; depth > 0; depth -= 1) {
      process.chdir(start);
      for (const name of names.slice(0, depth - 1)) process.chdir(name);
      fs.rmSync(names[depth - 1] as string, { recursive: true, force: true });
    }
  } catch {
    // best effort: the scratch root is removed afterwards
  } finally {
    process.chdir(previous);
  }
}

/**
 * Build in `orgDir`: `a` -> a chain of long directories, `<deepest>/b` -> an outside directory holding `evil`, and
 * `linkName` -> `a/b/evil`. Returns the chain, or the reason the platform cannot create the layout.
 */
function buildLongLayout(linkName: string): { chain: string[] } | { skip: string } {
  const chain = longChain();
  const outsideDir = fs.mkdtempSync(path.join(scratch, "long-outside-"));
  fs.writeFileSync(path.join(outsideDir, "evil"), SENTINEL);
  fs.mkdirSync(orgDir, { recursive: true });
  const previous = process.cwd();
  try {
    process.chdir(orgDir);
    for (const name of chain) {
      fs.mkdirSync(name);
      process.chdir(name);
    }
    fs.symlinkSync(outsideDir, "b");
    process.chdir(orgDir);
    fs.symlinkSync(chain.join("/"), "a");
    fs.symlinkSync("a/b/evil", linkName);
    // Probe: the kernel must open the short relative path through the whole chain.
    if (fs.readFileSync(path.join(orgDir, linkName), "utf8") !== SENTINEL) {
      return { skip: "the platform does not open the link chain" };
    }
    if (path.join(orgDir, chain.join("/"), "b").length <= PATH_LIMIT) {
      return { skip: "the physical path does not exceed the platform limit" };
    }
    return { chain };
  } catch (error) {
    removeChain(orgDir, chain);
    return { skip: `cannot create the long-path layout: ${(error as Error).message}` };
  } finally {
    process.chdir(previous);
  }
}

describe("S1: a link whose physical path exceeds PATH_MAX is judged, not taken for a plain directory", () => {
  test("refuseEscapingLink refuses crewrig.config.toml reaching an outside file through a long physical path", (t) => {
    fresh();
    const built = buildLongLayout("crewrig.config.toml");
    if ("skip" in built) return t.skip(built.skip);
    try {
      assert.throws(() => refuseEscapingLink(orgDir, "crewrig.config.toml"), OverlayLinkError);
    } finally {
      removeChain(orgDir, built.chain);
    }
  });

  test("refuseEscapingLink and overlayPath refuse AGENTS.org.md reaching an outside file through a long physical path", (t) => {
    fresh();
    const built = buildLongLayout("AGENTS.org.md");
    if ("skip" in built) return t.skip(built.skip);
    try {
      assert.throws(() => refuseEscapingLink(orgDir, "AGENTS.org.md"), OverlayLinkError);
      assert.throws(() => overlayPath(twoRoot(), "AGENTS.org.md"), OverlayLinkError);
    } finally {
      removeChain(orgDir, built.chain);
    }
  });

  test("checkOrgDir refuses the long-path config link with the escaping message and reads nothing", (t) => {
    fresh();
    const built = buildLongLayout("crewrig.config.toml");
    if ("skip" in built) return t.skip(built.skip);
    try {
      const result = checkOrgDir(scratch, "build", orgDir);

      assert.equal(result.ok, false);
      const message = result.ok ? "" : result.message;
      assert.ok(
        message.includes("is a link that resolves outside the organization directory"),
        message,
      );
      assert.ok(!message.includes("is not a string key"), message);
      assert.ok(!message.includes("SENTINEL"), message);
    } finally {
      removeChain(orgDir, built.chain);
    }
  });

  test("a loop of links at crewrig.config.toml is refused", () => {
    fresh();
    fs.symlinkSync("loop", path.join(orgDir, "crewrig.config.toml"));
    fs.symlinkSync("crewrig.config.toml", path.join(orgDir, "loop"));

    assert.throws(() => refuseEscapingLink(orgDir, "crewrig.config.toml"), OverlayLinkError);
  });
});
