// worktree-guard-run.test.ts — the claim tool's `run` passes without a prior
// claim, and every chain, env prefix, `--ticket` or substitution that only looks
// like it does is still judged (spec 0248 R43; #2566).
//
// Black-box: the real entry runs with a payload per case. The tool itself is not
// run here: the guard's verdict is what these tests pin.

import { after, before, describe, test } from "node:test";

import { allowed, payload, refused, refusedAs } from "./lib/guard-asserts.ts";
import {
  CLAIM_TS,
  cleanupAll,
  makeFixture,
  runGuard,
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
