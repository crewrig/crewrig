// skill-scripts-golden-regen.ts — regenerate scripts/tests/fixtures/skill-scripts/ (spec 0258 R29, R31).
// Two modes, chosen by environment. An optional argument, a script id such as
// `github-actions/check-pinned-actions`, restricts either mode to one table.
//
// Base mode (`SKILL_GOLDEN_REGEN=1`, a POSIX host: macOS or Linux, Node.js 24; issue #2203) reconciles
// the base goldens with the TypeScript entry leg. For each case it observes the entry and asks
// skill-scripts-golden-reconcile.ts what to do with the stored set, the suite's own comparison with the
// overlays in place:
//   - no difference: the case is kept, nothing is written;
//   - a difference in an untagged case without overlay goldens: its base files are rewritten from the
//     entry (a case with nothing stored is recorded as NEW);
//   - a difference in a case with a deviation tag or overlay goldens: the case is REFUSED. Nothing is
//     written for it and the exit status is 1. Its base goldens are the retired shell's recorded output,
//     which the entry cannot produce, so the difference belongs to an overlay (below) or to a hand edit.
// Every case is processed before the exit. The output is one line per rewritten, new or refused case,
// or `golden unchanged` when nothing was written and nothing was refused.
//
//   SKILL_GOLDEN_REGEN=1 node scripts/tests/lib/skill-scripts-golden-regen.ts [script-id]
//
// `SKILL_GOLDEN_OUT=<dir>` (either mode) writes the goldens under <dir>, resolved against the working
// directory, instead of the committed fixtures, keeping the `<skill>/<script>/<case>` layout (see
// skill-scripts-golden.ts). The regeneration unit test runs on a copy this way.
//
// Overlay mode (`SKILL_GOLDEN_OVERLAYS=1`, spec 0258 R31) writes the OVERLAY goldens instead and runs on
// Linux only (exit 1 elsewhere). For each deviation-tagged case it runs both legs and writes
// `<name>.overlay.golden` for exactly the stored files whose entry output differs from the shell output,
// replacing the case's earlier overlays. The shell output is the shell leg while its `.sh` exists, and
// the stored base golden once the switch has retired the `.sh`. A case without a deviation tag is never
// given an overlay: an entry difference there is listed as UNTAGGED and the exit status is 1, as is a
// file the shell wrote that the entry did not (an overlay cannot express a missing file).
//
// The overlay mode's environment is a Linux container that mirrors the CI runner (Ubuntu 24.04, Bash
// 5.2, jq 1.7, Node.js 24, GNU tar and gzip, and the pinned Go `yq`). Two derived images carry `yq`
// (mikefarah, v4.44.3, linux arm64), one FROM each base image. Neither Dockerfile is tracked; the recipe
// is the stdin of `docker build`:
//
//   printf 'FROM crewrig-f1-linux\nADD https://github.com/mikefarah/yq/releases/download/v4.44.3/yq_linux_arm64 /usr/local/bin/yq\nRUN echo "0e7e1524f68d91b3ff9b089872d185940ab0fa020a5a9052046ef10547023156  /usr/local/bin/yq" | sha256sum -c - && chmod 755 /usr/local/bin/yq\n' | docker build -t h1337-golden:1 -
//   printf 'FROM crewrig-f1-linux-alt\n<the same two lines>' | docker build -t h1337-golden-alt:1 -
//
// Image 1 has Node.js at /usr/local/bin/node; image 2 has it under
// /opt/hostedtoolcache/node/24.99.0/x64/bin (a runner-like path, normalised to `<NODE>`). The worktree's
// `.git` is a pointer file to a host path, so mount the worktree read-only, copy it inside the container
// and re-initialise git there. Run each image into its own output directory, then `diff -r` the two
// `scripts/tests/fixtures/skill-scripts/` trees: it MUST be empty before the overlays are committed.
//
//   docker run --rm --name h1337-gen-1 -v "$PWD":/src:ro -v "$OUT1":/out h1337-golden:1 \
//     sh -c 'cp -a /src /w && cd /w && rm -f .git && git init -q && \
//       SKILL_GOLDEN_OVERLAYS=1 node scripts/tests/lib/skill-scripts-golden-regen.ts && \
//       cp -a scripts/tests/fixtures/skill-scripts /out/'
//   docker run --rm --name h1337-gen-2 -v "$PWD":/src:ro -v "$OUT2":/out h1337-golden-alt:1 \
//     sh -c '<the same command>'

import fs from "node:fs";
import path from "node:path";

import { SCRIPTS } from "./skill-scripts-cases.ts";
import {
  caseDir,
  expectedFor,
  goldenFiles,
  overlayKeys,
  readGolden,
  writeGolden,
} from "./skill-scripts-golden.ts";
import { reconcileCase } from "./skill-scripts-golden-reconcile.ts";
import { observe, shellAvailable } from "./skill-scripts-observe.ts";

/** The base mode: reconciles every selected case with the entry leg; returns the exit status. */
function base(only: string | undefined): number {
  const report: string[] = [];
  let refused = false;
  for (const { script, cases } of SCRIPTS) {
    if (only !== undefined && only !== script) continue;
    for (const testCase of cases) {
      const stored = readGolden(testCase);
      const entry = goldenFiles(observe(testCase, "entry"));
      const { action, lines } = reconcileCase(testCase, stored, entry);
      if (action === "rewrite" || action === "new") writeGolden(testCase, entry);
      if (action === "refuse") refused = true;
      report.push(...lines);
    }
  }
  process.stdout.write(report.length === 0 ? "golden unchanged\n" : `${report.join("\n")}\n`);
  return refused ? 1 : 0;
}

/** The overlay mode: returns the exit status. */
function overlays(only: string | undefined): number {
  const report: string[] = [];
  for (const { script, cases } of SCRIPTS) {
    if (only !== undefined && only !== script) continue;
    for (const testCase of cases) {
      const stored = readGolden(testCase);
      // the stored base goldens are the shell's output once the `.sh` is gone
      const shell = shellAvailable(script)
        ? goldenFiles(observe(testCase, "shell"))
        : expectedFor(stored, "shell");
      const entry = goldenFiles(observe(testCase, "entry"));
      for (const key of overlayKeys(stored))
        fs.rmSync(path.join(caseDir(testCase), ...key.split("/")));
      const stale = [...shell.keys()].filter((k) => stored.get(k) !== shell.get(k));
      if (stale.length > 0)
        report.push(`${script}/${testCase.name}: STALE base golden: ${stale.join(", ")}`);
      const differing = [...new Set([...shell.keys(), ...entry.keys()])].filter(
        (k) => shell.get(k) !== entry.get(k),
      );
      if (differing.length === 0) continue;
      if (testCase.deviation === undefined) {
        report.push(`${script}/${testCase.name}: UNTAGGED difference: ${differing.join(", ")}`);
        continue;
      }
      for (const key of differing) {
        const text = entry.get(key);
        if (text === undefined) {
          report.push(`${script}/${testCase.name}: UNREPRESENTABLE, the entry wrote no ${key}`);
          continue;
        }
        const file = path.join(
          caseDir(testCase),
          ...`${key.slice(0, -".golden".length)}.overlay.golden`.split("/"),
        );
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, Buffer.from(text, "latin1"));
        report.push(`${script}/${testCase.name}: overlay ${key} (${testCase.deviation})`);
      }
    }
  }
  process.stdout.write(`${report.join("\n")}\n`);
  return report.some((line) => /STALE|UNTAGGED|UNREPRESENTABLE/.test(line)) ? 1 : 0;
}

function main(): number {
  const mode = process.env["SKILL_GOLDEN_OVERLAYS"] === "1" ? "overlays" : "base";
  if (mode === "base" && process.env["SKILL_GOLDEN_REGEN"] !== "1") {
    process.stderr.write(
      "Error: set SKILL_GOLDEN_REGEN=1 (base goldens) or SKILL_GOLDEN_OVERLAYS=1 (overlays).\n",
    );
    return 1;
  }
  if (mode === "overlays" && process.platform !== "linux") {
    process.stderr.write("Error: run in the Linux golden container, never on a host.\n");
    return 1;
  }
  const only = process.argv[2];
  return mode === "overlays" ? overlays(only) : base(only);
}

process.exitCode = main();
