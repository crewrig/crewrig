// launched-delivery.ts — the launched files of an installed organization extension (spec 0334 R1, R2).
// The three plugin renderers call it last. With no `delivery` on the entry (types.ts) it does nothing, so the
// output of every current caller is unchanged. It lives apart from plugin-common.ts, which sits at the 300-line
// gate of spec 0254 R1.

import fs from "node:fs";
import path from "node:path";

import type { PluginPlan } from "./plugin-common.ts";
import { caseGlobRegExp } from "./tree-copy.ts";
import type { ExtCtx } from "./types.ts";

/**
 * The files the Gemini build writes, or the Gemini CLI loads as its own manifest, context, command or skill: an organization artifact may
 * not supply them, since they would run without the consent the flow asks (spec 0334 R1, R11). `crewrig-provenance.json` is the flow's own.
 */
const GEMINI_OWN = [
  "gemini-extension.json",
  "commands/*.toml",
  "skills/*-context/SKILL.md",
  "crewrig-provenance.json",
];

/** `lstat` of a path, or undefined when nothing is there. */
function lstatOf(p: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(p);
  } catch {
    return undefined;
  }
}

/**
 * A regular file under `root`, reached through no link, no `.` or `..` step and no backslash (a separator on
 * Windows): each step is read with `lstat`. The refusal of a backslash is the same on every platform.
 */
export function plainFile(root: string, rel: string): boolean {
  const parts = rel.split("/");
  let current = root;
  for (const [index, part] of parts.entries()) {
    if (part === "" || part === "." || part === ".." || part.includes("\\")) return false;
    current = `${current}/${part}`;
    const stat = lstatOf(current);
    if (stat === undefined || stat.isSymbolicLink()) return false;
    const last = index === parts.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) return false;
  }
  return true;
}

/** The `package.json` of each folder on the path of `rel`, from the extension root down to the file's folder. */
function governingManifests(rel: string): string[] {
  const parts = rel.split("/");
  return parts.map((_, depth) => [...parts.slice(0, depth), "package.json"].join("/"));
}

/**
 * Copies each launched file that the output lacks, with its mode, and the `package.json` files that govern it when
 * it adds one. A file the output already holds must hold the same bytes. Returns false, after naming the file, when
 * one cannot be delivered: it is missing or reached through a link, or other content is at its path.
 */
export function deliverLaunched(plan: PluginPlan): boolean {
  const delivery = plan.ctx.delivery;
  if (delivery === undefined) return true;
  const { io } = plan.ctx;
  for (const rel of delivery.files) {
    const from = `${plan.extDir}/${rel}`;
    const to = `${plan.outDir}/${rel}`;
    if (!plainFile(plan.extDir, rel)) {
      io.err(
        `Error: launched file ${rel} is missing from ${plan.extDir}, or is not a plain file (a directory, a link or a backslash)`,
      );
      return false;
    }
    const held = lstatOf(to);
    if (held !== undefined) {
      if (held.isFile() && fs.readFileSync(from).equals(fs.readFileSync(to))) continue;
      io.err(`Error: launched file ${rel} is generated with other content in ${plan.outDir}`);
      return false;
    }
    for (const manifest of governingManifests(rel)) {
      const manifestTo = `${plan.outDir}/${manifest}`;
      if (!plainFile(plan.extDir, manifest) || lstatOf(manifestTo) !== undefined) continue;
      fs.mkdirSync(path.dirname(manifestTo), { recursive: true });
      fs.copyFileSync(`${plan.extDir}/${manifest}`, manifestTo);
      io.out(`  Copied: ${manifest}`);
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    fs.chmodSync(to, fs.statSync(from).mode & 0o7777);
    io.out(`  Copied: ${rel}`);
  }
  return true;
}

/**
 * The launched files of a Gemini build (spec 0334 R1). The tree copy strips the files of the generated class, so a launched file the
 * build lacks is copied back from the artifact, and one of GEMINI_OWN is refused, naming it. A file the build holds is taken as it is,
 * since the stamp of the skills and agents changes their bytes. Returns false when one is refused.
 */
export function deliverGeminiLaunched(ctx: ExtCtx, extDir: string, buildDir: string): boolean {
  const delivery = ctx.delivery;
  if (delivery === undefined) return true;
  const own = [...GEMINI_OWN, ctx.table.gemini.contextOutput].map((glob) => caseGlobRegExp(glob));
  const { io } = ctx;
  let ok = true;
  for (const rel of delivery.files) {
    const from = `${extDir}/${rel}`;
    const to = `${buildDir}/${rel}`;
    if (!plainFile(extDir, rel)) {
      io.err(
        `Error: launched file ${rel} is missing from the Gemini build in ${buildDir}, or is not a plain file (a directory, a link or a backslash)`,
      );
      ok = false;
    } else if (rel.split("/").includes("node_modules")) {
      io.err(
        `Error: launched file ${rel} is missing from the Gemini build: the render skips node_modules, which an organization extension may not hold`,
      );
      ok = false;
    } else if (own.some((glob) => glob.test(rel))) {
      io.err(
        `Error: launched file ${rel} is a file the Gemini CLI loads as its own, or the flow writes; an organization extension may not supply it`,
      );
      ok = false;
    } else if (lstatOf(to) === undefined) {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      fs.chmodSync(to, fs.statSync(from).mode & 0o7777);
      io.out(`  Copied: ${rel}`);
    }
  }
  return ok;
}
