// crewrig-setup-validation-backend.test.ts — the validation backend question in a two-root run (spec 0318 R6 row
// `validation-backend`, R9; the check of the row `validation-backend` of docs/distribution-parity-matrix.md).
//
// The template launcher runs `setup --cli <name>` from an organization directory, with the version root extracted from an
// archive built from manifest.txt alone and served by a local server (scripts/tests/lib/org-rig.ts), a temporary HOME, a
// PATH that holds node, git and stubs (`claude`, `agy`) only, and `--answer` for every question. The oracle of the bytes is
// the checkout run, spelled in scripts/tests/setup-validation.test.ts: two comment lines then `backend=`, `translate=`,
// `pedagogy=` and `illustration=` lines, mode 0644, no temporary file left beside it. No file of the CrewRig checkout is
// read at run time.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { snapshot, trackRigs, trackServers, treeList } from "./lib/launcher-rig.ts";
import { CLI_NAMES, IGNORE_TEXT, answerArgs, type CliName, type World } from "./lib/org-rig.ts";
import { isolatedWorld } from "./lib/mode-b-stubs.ts";

const rigs = trackRigs({ seedVersionRoots: true });
const servers = trackServers();

/** The bytes of `validation.conf` that the checkout run writes (setup-validation.test.ts). */
const confBytes = (
  backend: string,
  translate = "off",
  pedagogy = "contextual",
  illustration = "off",
): string =>
  "# crewrig user-gate validation backend (spec 0080)\n" +
  "# Per-user, machine-local; not a committed layer file. Read by the user-validate skill.\n" +
  `backend=${backend}\ntranslate=${translate}\npedagogy=${pedagogy}\nillustration=${illustration}\n`;

const confOf = (world: World): string => path.join(world.rig.home, ".crewrig", "validation.conf");

/** The home as the user's tools see it: no cached versions, no timestamped backups of a settings file. */
function userHome(world: World): string[] {
  return snapshot(world.rig.home).filter(
    (entry) => !entry.startsWith(".crewrig/versions/") && !/\.bak\.\d/.test(entry),
  );
}

describe("R6 validation-backend: each answer of the backend question writes the bytes of the checkout run", () => {
  for (const cli of CLI_NAMES) {
    for (const backend of ["internal", "plannotator"] as const) {
      test(`${cli}: --answer validation.backend=${backend}`, async () => {
        const world = await isolatedWorld(rigs, servers);
        const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

        const run = await world.run(dir, "setup", [
          "--cli",
          cli,
          ...answerArgs({ "validation.backend": backend }),
        ]);

        assert.equal(run.code, 0, run.out);
        assert.equal(fs.readFileSync(confOf(world), "utf8"), confBytes(backend));
        assert.match(
          run.stdout,
          new RegExp(
            `  Validation backend recorded: backend=${backend} translate=off pedagogy=contextual illustration=off`,
          ),
        );
        if (backend === "plannotator") {
          assert.match(
            run.stdout,
            /Plannotator backend selected\. Install the binary if it is not present:/,
          );
          assert.match(
            run.stdout,
            /'plannotator' is not on PATH yet/,
            "the PATH holds no plannotator",
          );
        } else {
          assert.doesNotMatch(run.stdout, /Plannotator backend selected/);
        }
        if (process.platform !== "win32") {
          assert.equal(fs.statSync(confOf(world)).mode & 0o777, 0o644);
        }
        assert.deepEqual(
          fs
            .readdirSync(path.dirname(confOf(world)))
            .filter((name) => name.startsWith("validation")),
          ["validation.conf"],
          "no temporary file is left beside the configuration",
        );
      });
    }
  }

  test("claude: the three other questions are written in their file lines, in the order of the checkout run", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(dir, "setup", [
      "--cli",
      "claude",
      ...answerArgs({
        "validation.backend": "plannotator",
        "validation.translate": "on",
        "validation.pedagogy": "professor",
        "validation.illustration": "on",
      }),
    ]);

    assert.equal(run.code, 0, run.out);
    assert.equal(
      fs.readFileSync(confOf(world), "utf8"),
      confBytes("plannotator", "on", "professor", "on"),
    );
  });
});

describe("R6 validation-backend: a second run with the same answer changes nothing", () => {
  for (const cli of ["claude", "gemini"] as const satisfies readonly CliName[]) {
    test(`${cli}: the configuration and the rest of the home are byte-identical after the second run`, async () => {
      const world = await isolatedWorld(rigs, servers);
      const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
      const args = ["--cli", cli, ...answerArgs({ "validation.backend": "plannotator" })];

      const first = await world.run(dir, "setup", args);
      const afterFirst = userHome(world);
      const confFirst = fs.readFileSync(confOf(world));
      const second = await world.run(dir, "setup", args);

      assert.equal(first.code, 0, first.out);
      assert.equal(second.code, 0, second.out);
      assert.deepEqual(fs.readFileSync(confOf(world)), confFirst);
      assert.deepEqual(userHome(world), afterFirst, "nothing in the home changed");
    });
  }
});

describe("R6 validation-backend: an answer outside the enum exits as the checkout run does", () => {
  test("--answer validation.backend=gnome is a usage error: exit 2, the one Error line, nothing written", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.run(dir, "setup", [
      "--cli",
      "claude",
      ...answerArgs({ "validation.backend": "gnome" }),
    ]);

    assert.equal(run.code, 2, run.out);
    assert.match(
      run.stderr,
      /Error: --answer validation\.backend=gnome: 'gnome' is not one of: internal, plannotator/,
    );
    assert.equal(fs.existsSync(confOf(world)), false);
    assert.equal(
      treeList(world.rig.home).some((entry) => entry.startsWith(".claude/")),
      false,
      "no file of Claude Code was written before the refusal",
    );
  });

  test("VALIDATION_BACKEND=gnome in the environment prints the enum error on stdout, exits 1 and leaves an existing file unchanged", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });
    const ok = await world.setup(dir, "claude");
    assert.equal(ok.code, 0, ok.out);
    const before = fs.readFileSync(confOf(world));

    const run = await world.setup(dir, "claude", [], { env: { VALIDATION_BACKEND: "gnome" } });

    assert.equal(run.code, 1, run.out);
    assert.match(
      run.stdout,
      /^ {2}ERROR: invalid validation backend 'gnome' \(want: internal\|plannotator\)$/m,
    );
    assert.deepEqual(fs.readFileSync(confOf(world)), before);
  });

  test("VALIDATION_BACKEND=plannotator in the environment bypasses the questions and defaults the other three", async () => {
    const world = await isolatedWorld(rigs, servers);
    const dir = world.makeOrg({ gitignore: IGNORE_TEXT });

    const run = await world.setup(dir, "claude", [], {
      env: { VALIDATION_BACKEND: "plannotator" },
    });

    assert.equal(run.code, 0, run.out);
    assert.equal(fs.readFileSync(confOf(world), "utf8"), confBytes("plannotator"));
    assert.doesNotMatch(run.stdout, /\[answer\] validation\./, "no question was asked");
  });
});
