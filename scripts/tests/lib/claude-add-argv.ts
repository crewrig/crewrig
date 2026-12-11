// claude-add-argv.ts — the real `claude mcp add` argv contract, shared by the manage fakes of `claude`.

import assert from "node:assert/strict";

/** `claude mcp add --scope user <name> [-e K=V]... -- <command> <args...>`: any other order fails the test. */
export function assertAddArgv(args: readonly string[]): void {
  assert.deepEqual(args.slice(0, 4), ["mcp", "add", "--scope", "user"]);
  const rest = args.slice(4);
  assert.ok(
    rest.length > 0 && !rest[0]?.startsWith("-"),
    `the server name comes first: ${rest[0]}`,
  );
  let i = 1;
  while (rest[i] === "-e") {
    assert.match(rest[i + 1] ?? "", /^[A-Za-z_][A-Za-z0-9_]*=/, "-e takes K=V");
    i += 2;
  }
  assert.equal(rest[i], "--", "-- comes after the name and the -e pairs");
  assert.ok(rest.length > i + 1, "a command follows --");
}
