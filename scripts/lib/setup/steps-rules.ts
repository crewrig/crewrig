// steps-rules.ts — the rules steps of the setup flow (spec 0256, plan v2 step B3b.1):
// `rules-existing` (keep or refresh the context files already in place), `rules-shared` (the shared
// configuration, the store and the validation backend) and `rules-selection` (steps-rules-pick.ts).
// One body per step, data-driven from `descriptor.rules` and `descriptor.homes`; the four shells'
// blocks (Claude 94-153, Gemini 91-156, Copilot 109-215, Antigravity 95-157) differ only by data.
//
// Data contract (T8 fills the descriptors):
// - `homes.rulesDir` and `homes.cliHome` are relative to `ctx.home`; `RuleFile.src` is relative to
//   `ctx.repoDir`; `RuleFile.dest` is relative to `ctx.home/<homes.rulesDir>`, EXCEPT the store,
//   whose `dest` is relative to `ctx.home` (`.crewrig/system-context`).
// - `rules.shared` lists EVERY shared entry in the shell's order, the store (an entry whose `src`
//   equals `rules.store.src`, placed with `installDir`) and, for Copilot (`profile.mode ===
//   'direct'`), the profile at its own position included. An entry with `overlay` (the `66` org
//   rules) is read through the overlay table and skipped when absent (`overlaySkipped`). A store
//   absent from `shared` is placed after the last entry. The validation backend and its blank line always follow the list.
// - `rules.sharedHeader` is the line printed first; the token `{dir}` stands for the absolute
//   rules directory (Copilot: `Installing shared layered context to {dir} ...`).
// - `rules.selections[kind]`: `src` is the catalogue DIRECTORY (`config/teams`), `dest` the file in
//   the rules dir (`50-team.md`), `label` a template where `{name}` is the chosen entry
//   (`teams/{name}.md -> rules/50-team.md`). The marker is `<homes.cliHome>/.selected_<kind>`.
// - `rules.profile.file`: `src` `config/PROFILE.md`, `dest` the profile file name, `label` the
//   `Copied:` label of the plain install (the overwrite adds ` (backup saved as .ori)`).
// - `rules.texts` keys, all verbatim from the shell: `existingFound` (`Existing rule files found
//   in`; the dir and `:` are appended), `actionHeader` (the `rules-action` question),
//   `keptMessage` and `removedMessage` (the two lines after keep / refresh).

import fs from "node:fs";
import path from "node:path";

import { installDir, installFile, installStampedDir, installStampedFile } from "./files.ts";
import { skipLinkedDir } from "./home-link-guard.ts";
import { notePath } from "./install-record.ts";
import { isAbsentOverlayFile, isPersonalFile, overlayPath, sourceRoot } from "./org-roots.ts";
import { markdownIn, preflight, stampBase, stampText } from "./rule-stamp.ts";
import type { StampBase, StampSource } from "./rule-stamp.ts";
import type { RuleFile, StepEnv, StepFn, StepRegistry } from "./descriptor.ts";
import { filesCtx, rulesSelection } from "./steps-rules-pick.ts";
import { failClosed } from "./steps.ts";
import { configureValidationBackend } from "./validation-backend.ts";

/** The text `key` of the descriptor; a missing key is a descriptor bug, never a silent default. */
export function ruleText({ descriptor }: StepEnv, key: string): string {
  const text = descriptor.rules.texts[key];
  if (text === undefined) throw new Error(`descriptor.rules.texts.${key} is missing`);
  return text;
}

/** The regular-expression form of the simple globs of `rules.existingGlob` (`*`, `[0-9]`, literals). */
function globRegExp(glob: string): RegExp {
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i);
    if (c === "*") source += ".*";
    else if (c === "[" && glob.indexOf("]", i) > i) {
      const end = glob.indexOf("]", i);
      source += glob.slice(i, end + 1);
      i = end;
    } else source += c.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
  }
  return new RegExp(`^${source}$`, "s");
}

/**
 * `find "$DIR" -maxdepth 1 \( -type f -o -type l \) -name "<glob>"`: the base names, in directory
 * order. A directory that is itself a link lists nothing (`find` does not follow a starting link).
 */
export function listExisting(dir: string, glob: string): string[] {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(dir);
  } catch {
    return [];
  }
  if (!stat.isDirectory()) return [];
  const pattern = globRegExp(glob);
  return fs.readdirSync(dir).filter((name) => {
    if (!pattern.test(name)) return false;
    try {
      const entry = fs.lstatSync(path.join(dir, name));
      return entry.isFile() || entry.isSymbolicLink();
    } catch {
      return false;
    }
  });
}

const rulesExisting: StepFn = async (env) => {
  const { ctx, descriptor, session, state } = env;
  const { rules, homes } = descriptor;
  const dir = path.join(ctx.home, homes.rulesDir);
  if (skipLinkedDir(ctx, dir)) return;
  if (rules.mkdirInExisting === true) {
    failClosed(ctx.io, `cannot create ${dir}`, () => fs.mkdirSync(dir, { recursive: true }));
  }
  const existing = listExisting(dir, rules.existingGlob);
  if (existing.length === 0) return;
  ctx.io.out(`${ruleText(env, "existingFound")} ${dir}:`);
  for (const name of existing) ctx.io.out(`   - ${name}`);
  ctx.io.out("");
  const action = await session.choose({
    id: "rules-action",
    header: ruleText(env, "actionHeader"),
    options: ["keep", "refresh"],
    cancel: "abort",
  });
  if (action === "keep") {
    state.skipRules = true;
    ctx.io.out(ruleText(env, "keptMessage"));
    ctx.io.out("");
  } else if (action === "refresh") {
    for (const name of existing) {
      failClosed(ctx.io, `cannot remove ${path.join(dir, name)}`, () =>
        fs.rmSync(path.join(dir, name), { force: true }),
      );
    }
    ctx.io.out(ruleText(env, "removedMessage"));
    ctx.io.out("");
  }
};

const RULES_SRC = "artifacts/core/rules/";

/** A source that is deployed as a stamped copy (spec 0316 R11): a core rule or the store. */
function isStamped(env: StepEnv, rule: RuleFile): boolean {
  return rule.src === env.descriptor.rules.store.src || rule.src.startsWith(RULES_SRC);
}

/** The stamped sources of the placements `rulesShared` is about to make. */
function stampSources(env: StepEnv, entries: readonly RuleFile[]): StampSource[] {
  const { ctx, descriptor } = env;
  const out: StampSource[] = [];
  const seen = new Set<string>();
  for (const rule of entries) {
    if (!isStamped(env, rule) || seen.has(rule.src)) continue;
    if (rule.optional === true && !fs.existsSync(path.join(ctx.repoDir, rule.src))) continue;
    seen.add(rule.src);
    const abs = path.join(ctx.repoDir, rule.src);
    // A missing source keeps failing where it always did: at its placement, naming the file.
    if (!fs.existsSync(abs)) continue;
    if (rule.src === descriptor.rules.store.src) {
      for (const name of markdownIn(abs)) {
        out.push({
          path: path.join(abs, name),
          name: `${rule.src.replace(/\/$/, "")}/${name}`,
        });
      }
    } else out.push({ path: abs, name: rule.src });
  }
  return out;
}

/**
 * Place one shared entry; `false` when it lies under a link (home-link-guard.ts), so nothing was placed. The store and
 * the home directories sit under HOME, not in the CLI home, and are never skipped for a link there.
 */
function placeShared(env: StepEnv, rule: RuleFile, isStore: boolean, base?: StampBase): boolean {
  const { ctx, descriptor } = env;
  // The overlay path is read at placement time, so an overlay link is judged again here (spec 0315 R16).
  const src = overlayPath(ctx, rule.src);
  if (isStamped(env, rule)) {
    if (base === undefined) throw new Error(`${rule.src}: a stamped source needs the stamp base`);
    if (rule.src === descriptor.rules.store.src) {
      installStampedDir(
        filesCtx(env),
        src,
        path.join(ctx.home, rule.dest),
        rule.label,
        (text, name) => stampText(text, `${rule.src}/${name}`, base),
      );
    } else {
      const dest = path.join(ctx.home, descriptor.homes.rulesDir, rule.dest);
      if (skipLinkedDir(ctx, path.dirname(dest))) return false;
      installStampedFile(filesCtx(env), src, dest, rule.label, (text) =>
        stampText(text, rule.src, base),
      );
    }
    return true;
  }
  if (isStore) {
    installDir(filesCtx(env), src, path.join(ctx.home, rule.dest), rule.label);
    return true;
  }
  const dest = path.join(ctx.home, descriptor.homes.rulesDir, rule.dest);
  if (skipLinkedDir(ctx, path.dirname(dest))) return false;
  installFile(filesCtx(env), src, dest, rule.label);
  return true;
}

/**
 * Whether an overlay rule is left out of this run (spec 0315 R17, R20). A checkout skips it when its source does not
 * exist, and a `two-root` rule always. A two-root run skips it when it is absent under R17 (the preflight has named
 * it); its path comes from the overlay table, which refuses a link out of the organization directory.
 */
function overlaySkipped(env: StepEnv, rule: RuleFile): boolean {
  const { ctx } = env;
  if (rule.overlay === undefined) return false;
  if (ctx.org === undefined)
    return rule.overlay === "two-root" || !fs.existsSync(overlayPath(ctx, rule.src));
  return isAbsentOverlayFile(overlayPath(ctx, rule.src));
}

const rulesShared: StepFn = async (env) => {
  const { ctx, descriptor, session, state } = env;
  if (state.skipRules) return;
  const { rules, homes } = descriptor;
  const dir = path.join(ctx.home, homes.rulesDir);
  ctx.io.out(rules.sharedHeader.replaceAll("{dir}", dir));
  const base = failClosed(ctx.io, "cannot stamp the rules", () => {
    // A two-root run resolves the placeholders from the organization's configuration, never from the
    // version root's (spec 0315 delta-03 R6); the package name still comes from the version root.
    const stamp = stampBase({
      repoDir: ctx.repoDir,
      configDir: ctx.org?.dir ?? ctx.repoDir,
      platform: ctx.platform,
    });
    preflight(stampSources(env, [...rules.shared, rules.store]), stamp);
    return stamp;
  });
  let storePlaced = false;
  for (const rule of rules.shared) {
    if (overlaySkipped(env, rule)) continue;
    // A two-root run may lack the personal files: their absence is skipped, not a failure (spec 0315 R6).
    const absentOk = rule.optional === true || (ctx.org !== undefined && isPersonalFile(rule.src));
    if (absentOk && !fs.existsSync(overlayPath(ctx, rule.src))) continue;
    const isStore = rule.src === rules.store.src;
    const placed = placeShared(env, rule, isStore, base);
    // The organization-rules file of R20 is the organization's placement (spec 0315 R25), when it was placed.
    if (rule.overlay !== undefined && placed) notePath(ctx, path.join(dir, rule.dest), rule.src);
    storePlaced = storePlaced || isStore;
  }
  if (!storePlaced) placeShared(env, rules.store, true, base);
  await configureValidationBackend({ ctx, session });
  ctx.io.out("");
};

/** `home-dirs` (spec 0305): independent of `skipRules`, so a kept rule set still gets the profiles. */
const homeDirs: StepFn = async (env) => {
  const { ctx, descriptor } = env;
  let placed = 0;
  for (const dir of descriptor.rules.homeDirs ?? []) {
    if (dir.optional === true && !fs.existsSync(path.join(sourceRoot(ctx, dir.src), dir.src)))
      continue;
    placeShared(env, dir, true);
    placed += 1;
  }
  if (placed > 0) ctx.io.out("");
};

export const rulesSteps: StepRegistry = {
  "home-dirs": homeDirs,
  "rules-existing": rulesExisting,
  "rules-shared": rulesShared,
  "rules-selection": rulesSelection,
};
