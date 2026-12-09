// component-resolve-sh.ts — `sh(id, expected)` for component-resolve.test.ts: the shell library's
// output for one call, REPLAYED from component-resolve.json.golden by its explicit case id. `expected`
// is the twin's value for the fields the assertion compares; reconcile mode stores it where the
// golden differs (see component-resolve-golden.ts).

import { frozen } from "./component-resolve-golden.ts";

export interface Shell {
  out: string;
  err: string;
  status: number | null;
}

export const makeSh =
  (tmp: string, repo: string) =>
  (id: string, expected?: Partial<Shell>): Shell =>
    frozen<Shell>("component-resolve", id, { "<TMP>": tmp, "<REPO>": repo }, expected);
