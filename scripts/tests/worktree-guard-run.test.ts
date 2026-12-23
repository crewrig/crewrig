// worktree-guard-run.test.ts — the claim tool's `run` passes without a prior
// claim, and every chain, env prefix, `--ticket` or substitution that only looks
// like it does is still judged (spec 0248 R43; #2566).
//
// Black-box: the real entry runs with a payload per case. The tool itself is not
// run here: the guard's verdict is what these tests pin.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import { allowed, payload, refused, refusedAs } from "./lib/guard-asserts.ts";
import { makeGuardTree } from "./lib/guard-tree.ts";
import {
  CLAIM_TS,
  cleanupAll,
  makeFixture,
  runGuard,
  SKIP_POSIX,
  WINDOWS,
  type Fixture,
} from "./lib/worktree-fixtures.ts";

let fx: Fixture;
before(() => {
  fx = makeFixture({ ticket: "771" });
});
after(cleanupAll);

const RUN = `node ${CLAIM_TS} run --agent alice`;
const cwd = (): string => fx.wt;

describe("the claim tool's run form passes without a claim (R43)", () => {
  test("node <this installation's tool> run --agent <name> -- <command>: allowed", () => {
    allowed(runGuard(payload(`${RUN} -- git clean -fd`, cwd()), { cwd: cwd() }));
  });

  test("the same with --operation and a quoted text: allowed", () => {
    const text = `${RUN} --operation "git clean -fd for the release" -- git clean -fd`;
    allowed(runGuard(payload(text, cwd()), { cwd: cwd() }));
  });

  test("cd <ticket worktree> && run, from the main checkout: allowed", () => {
    const text = `cd ${fx.wt} && ${RUN} -- git reset --hard`;
    allowed(runGuard(payload(text, fx.main), { cwd: fx.main }));
  });

  test("the relative scripts/worktree-claim.ts form: allowed", () => {
    const text = "node scripts/worktree-claim.ts run --agent alice -- git clean -fd";
    allowed(runGuard(payload(text, cwd()), { cwd: cwd() }));
  });
});

describe("the bypass attempts of the run form are judged (R43)", () => {
  const cases: readonly [string, string][] = [
    ["--ticket", `${RUN} --ticket 771 -- git clean -fd`],
    ["an env prefix", `CREWRIG_REPO_DIR=${fx.main} ${RUN} -- git clean -fd`],
    ["a && chain", `${RUN} -- git clean -fd && git reset --hard`],
    ["a ; chain", `${RUN} -- git clean -fd; git reset --hard`],
    ["a line break", `${RUN} -- git clean -fd\ngit reset --hard`],
    ["a $( substitution", `${RUN} -- git clean -fd $(echo x)`],
    ["a pipe", `${RUN} -- git clean -fd | cat`],
    ["a redirection", `${RUN} -- git clean -fd > out.txt`],
    ["a backquote", `${RUN} -- git clean -fd \`echo x\``],
    ["a missing --", `node ${CLAIM_TS} run --agent alice git clean -fd`],
    ["--ticket next to --operation", `${RUN} --operation "x" --ticket 771 -- git clean -fd`],
    ["an unbalanced quote", `${RUN} --operation "x -- git clean -fd`],
    [
      "another installation's tool",
      `node /elsewhere/scripts/worktree-claim.ts run --agent alice -- git clean -fd`,
    ],
    ["the take subcommand", `node ${CLAIM_TS} take --agent alice -- git clean -fd`],
    ["a dollar in the operation", `${RUN} --operation "$HOME" -- git clean -fd`],
  ];
  for (const [name, command] of cases) {
    test(`${name}: refused as an unclaimed prohibited command`, () => {
      const input = payload(command, cwd());
      refusedAs(runGuard(input, { cwd: cwd() }), input, ".worktrees/771");
    });
  }

  test(
    "a backslash in the run form is refused outside Windows",
    { skip: WINDOWS ? "SKIP: POSIX text" : false },
    () => {
      const input = payload(`${RUN} --operation a\\ b -- git clean -fd`, cwd());
      refused(runGuard(input, { cwd: cwd() }), "771");
    },
  );

  test("the bypass in a Claude payload exits 2 on standard error", () => {
    refused(
      runGuard(payload(`${RUN} --ticket 771 -- git clean -fd`, cwd()), { cwd: cwd() }),
      "771",
    );
  });
});

/** The command the refusal prints, with the agent and the command substituted for its placeholders. */
function printedCommand(stderr: string, argv: string): string {
  const printed = stderr.match(/take a claim through '(node .+?) run --agent <name> -- <command>'/);
  assert.ok(printed !== null, `no printed claim command in: ${stderr}`);
  return `${printed[1]} run --agent alice -- ${argv}`;
}

/** The words a POSIX shell hands to `node` for `command`: `node` is a shell function that prints each one. */
function shellWords(command: string): string[] {
  const script = `node() { for w in "$@"; do printf '%s\\n' "$w"; done; }; ${command}`;
  const res = spawnSync("sh", ["-c", script], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr);
  return res.stdout.split("\n").slice(0, -1);
}

describe("the printed claim command is the pass-through form and shell-safe (R9, R43; #2566)", () => {
  test(
    "an installation path with a space: the tool is one shell word, and the pass-through allows the printed command",
    { skip: SKIP_POSIX },
    () => {
      const tree = makeGuardTree({ prefix: "crewrig guard tree " });
      try {
        const refusal = runGuard(payload("git reset --hard", cwd()), {
          cwd: cwd(),
          entry: tree.entry,
        });
        assert.equal(refusal.status, 2, refusal.stderr);
        const command = printedCommand(refusal.stderr, "git reset --hard");
        allowed(runGuard(payload(command, cwd()), { cwd: cwd(), entry: tree.entry }), command);
        assert.deepEqual(shellWords(command), [
          path.join(tree.root, "scripts", "worktree-claim.ts"),
          "run",
          "--agent",
          "alice",
          "--",
          "git",
          "reset",
          "--hard",
        ]);
      } finally {
        tree.cleanup();
      }
    },
  );

  test(
    "a dollar sign in the installation path: single-quoted, one literal shell word; the pass-through refuses it (R43 characters)",
    { skip: SKIP_POSIX },
    () => {
      const tree = makeGuardTree({ prefix: "crewrig $guard tree " });
      try {
        const refusal = runGuard(payload("git reset --hard", cwd()), {
          cwd: cwd(),
          entry: tree.entry,
        });
        assert.equal(refusal.status, 2, refusal.stderr);
        const command = printedCommand(refusal.stderr, "git reset --hard");
        assert.match(command, /^node '/);
        assert.equal(shellWords(command)[0], path.join(tree.root, "scripts", "worktree-claim.ts"));
        // The pass-through rejects `$` anywhere in the run form (R43): the printed command is refused.
        assert.equal(
          runGuard(payload(command, cwd()), { cwd: cwd(), entry: tree.entry }).status,
          2,
        );
      } finally {
        tree.cleanup();
      }
    },
  );

  test("a dollar sign and a single quote in the installation path: the hint leaves the path to the reader, and prints no command", () => {
    const tree = makeGuardTree({ prefix: "crewrig $it's tree " });
    try {
      const refusal = runGuard(payload("git reset --hard", cwd()), {
        cwd: cwd(),
        entry: tree.entry,
      });
      assert.equal(refusal.status, 2, refusal.stderr);
      assert.match(
        refusal.stderr,
        /take a claim through 'node <path to scripts\/worktree-claim\.ts, quoted by hand> run --agent <name> -- <command>'/,
      );
    } finally {
      tree.cleanup();
    }
  });
});
