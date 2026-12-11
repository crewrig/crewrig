// claude-add-argv.ts — the real `claude mcp add` argv contract, shared by the manage fakes of `claude`.

import assert from "node:assert/strict";

/**
 * `claude mcp add --scope user <name> [-e K=V]... -- <command> <args...>` (stdio), or the remote shape of spec 0315
 * delta-07 R33, `--scope user --transport <http|sse> <name> <url> [--header "K: V"]...`: any other order fails the test.
 */
export function assertAddArgv(args: readonly string[]): void {
  assert.deepEqual(args.slice(0, 4), ["mcp", "add", "--scope", "user"]);
  if (args[4] === "--transport") {
    assert.match(args[5] ?? "", /^(http|sse)$/, "--transport takes http or sse");
    assert.ok(!(args[6] ?? "").startsWith("-"), "the server name comes after --transport");
    assert.ok(args.length >= 8 && !(args[7] ?? "").startsWith("-"), "a url follows the name");
    let i = 8;
    while (args[i] === "--header") {
      assert.match(args[i + 1] ?? "", /^[^:]+: /, "--header takes K: V");
      i += 2;
    }
    assert.equal(i, args.length, "only --header pairs follow the url");
    return;
  }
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
