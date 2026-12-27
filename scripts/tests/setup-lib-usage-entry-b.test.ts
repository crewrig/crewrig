// setup-lib-usage-entry-b.test.ts — the writers half of setup-lib-usage-entry.test.ts (enable, remove,
// keep, disclose and rewrite, reinject, apply). The file is split by describe so that the two halves run
// in parallel on CI; together they run every case of the original file, with the same bodies.

import { after, describe, test } from "node:test";

import { same } from "./lib/usage-entry-rig.ts";
import { cap, CLIS, configOf, SKIP, type Cli } from "./lib/usage-capture-rig.ts";
import { cleanupAll } from "./lib/worktree-fixtures.ts";

after(cleanupAll);

const legacy = (cli: Cli): string => cap("/gone/co", cli, "sh");
const BAD = "[1, 2]";

describe("writers", { skip: SKIP }, () => {
  for (const cli of CLIS) {
    const live = configOf(cli, [cap("/tmp/x", cli)]);
    const stale = configOf(cli, [legacy(cli)]);
    test(`enable ${cli}: absent file, existing file, not an object`, () => {
      for (const initial of [undefined, configOf(cli, []), live, BAD]) {
        same(initial, (f) => ["enable", cli, f.cfg, f.co]);
      }
    });
    test(`remove ${cli}: installed, absent, not an object`, () => {
      for (const initial of [live, undefined, BAD]) {
        same(initial, (f) => ["remove", cli, f.cfg]);
      }
    });
    test(`keep ${cli}: a vanished registered path, a no-op, no file`, () => {
      for (const initial of [stale, undefined, configOf(cli, [])]) {
        same(initial, (f) => ["keep", cli, f.cfg, f.co]);
      }
    });
    test(`disclose and rewrite ${cli}`, () => {
      same(stale, (f) => ["disclose", cli, f.cfg, f.co]);
      same(stale, (f) => ["rewrite", cli, f.cfg, f.co]);
    });
    test(`reinject ${cli}: a footprint, an invalid one, a missing file`, () => {
      const fp = '[{"event":"x","selector":null,"handler":{"type":"command","command":"echo hi"}}]';
      same(live, (f) => ["reinject", cli, f.cfg, fp]);
      same(live, (f) => ["reinject", cli, f.cfg, "{"]);
      same(undefined, (f) => ["reinject", cli, f.cfg, fp]);
    });
    test(`apply ${cli}: every state and answer`, () => {
      const cases: [unknown, string, string][] = [
        [undefined, "absent", "yes"],
        [undefined, "absent", "no"],
        [live, "installed", "remove"],
        [stale, "installed", "keep"],
        [stale, "installed", ""],
        [live, "weird", "yes"],
      ];
      for (const [initial, state, answer] of cases) {
        same(initial, (f) => ["apply", cli, f.cfg, f.co, state, answer]);
      }
    });
  }
});
