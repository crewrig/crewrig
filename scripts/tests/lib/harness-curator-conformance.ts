// harness-curator-conformance.ts — the inputs on which the conformance suite runs both copies of each primitive of the
// scheduled job (spec 0258 requirement 15). Not a test file.

import fs from "node:fs";
import path from "node:path";

import type { writeStaged } from "../../../artifacts/library/skills/harness-curator/scripts/schedule/definitions.ts";

export const HOSTILE = [
  "",
  "plain",
  "two words",
  "tab\there",
  "line\nbreak",
  `say "hi"`,
  `it's <a> & &amp; &#38; &#x26; &bogus;`,
  `C:\\dir\\`,
  `C:\\dir with space\\`,
  `a\\\\"b`,
  "\\\\server\\share",
  "%USERPROFILE% $HOME",
  "é 漢 𝄞",
  "\u0000nul\u0000",
  "\uFEFFbom",
  "trailing///",
];
export const URI = "\\CrewRig\\io.crewrig.harness-curator";
const task = (description: string, args: string): string =>
  `<t:Task><Description>${description}</Description><Arguments xml:space="preserve">${args}</Arguments></t:Task>`;
export const DEFINITIONS = [
  task(`crewrig:service-task ${URI}`, `"C:\\a b\\x.ts" --run`),
  task(`  crewrig:service-task   ${URI.toUpperCase()}  `, "C:/A B/x.ts"),
  task(`crewrig:service-task ${URI} extra`, "C:\\x.ts"),
  task("someone else", "C:\\x.ts"),
  task(`crewrig:service-task \\CrewRig\\other`, "C:\\x.ts"),
  task(`crewrig:service-task ${URI}`, ""),
  task(`crewrig:service-task ${URI}`, "&quot;C:\\é\\x.ts&quot;"),
  `<Task><Description>crewrig:service-task ${URI}</Description></Task>`,
  "\u0000<\u0000T\u0000>\u0000",
  "",
];

export function findTree(dir: string): { env: Record<string, string>[]; names: string[] } {
  const tree = path.join(dir, "path tree");
  fs.mkdirSync(path.join(tree, "a", "asdir"), { recursive: true });
  fs.mkdirSync(path.join(tree, "b"), { recursive: true });
  for (const [f, mode] of [
    ["a/tool", 0o644],
    ["b/tool", 0o755],
    ["b/win.EXE", 0o755],
  ] as const)
    fs.writeFileSync(path.join(tree, f), "x", { mode });
  const PATH = ["", ".", "rel", path.join(tree, "a"), path.join(tree, "b")].join(":");
  return {
    env: [{ PATH }, {}, { Path: PATH }, { PATH: PATH.replaceAll(":", ";"), PATHEXT: ".EXE" }],
    names: ["tool", "win", "asdir", "nope", "b/tool", path.join(tree, "b", "tool")],
  };
}

/** Both staged writers on the same input: what is at the target and what is left around it. */
export function staged(write: typeof writeStaged, base: string): unknown {
  const file = path.join(base, "deep", "er", "unit.service");
  const look = (): unknown => ({
    data: fs.readFileSync(file).toString("hex"),
    mode: process.platform !== "win32" ? fs.statSync(file).mode & 0o777 : 0,
    around: fs.readdirSync(path.dirname(file)),
  });
  const out: unknown[] = [];
  write(file, "first é\n", 0o644);
  out.push(look());
  write(file, Buffer.from([0, 255, 10]), 0o600);
  out.push(look());
  // A failing rename (the target is a directory that is not empty) leaves nothing staged.
  const blocked = path.join(base, "blocked");
  fs.mkdirSync(path.join(blocked, "full"), { recursive: true });
  let failed = false;
  try {
    write(blocked, "x", 0o644);
  } catch {
    failed = true;
  }
  out.push({ failed, left: fs.readdirSync(base).sort() });
  return out;
}
