// gap-args.ts — the options of `test-select-replay.ts --gap-globs` (spec 0325 R21). Pure: the arguments go in, the request or
// the usage error comes out. The modes are alternatives: print (no flag), --check, --write [--replan [<capability>]] and
// --explain [<capability>]. A capability names a unit only for --explain and for --write --replan. Anything else is a usage
// error, which the entry point reports with exit 2.

/** What the listing does: print the summary, check the generated paths, write them (all units, or the replan of some), or explain them. */
export type GapRequest =
  | { mode: "print" }
  | { mode: "check" }
  | { mode: "write"; replan: boolean; capability?: string }
  | { mode: "explain"; capability?: string };

/** The request of `args` (the flags of the command line, the flag `--gap-globs` included), or the usage error. */
export function parseGapArgs(args: readonly string[]): GapRequest | { error: string } {
  let write = false;
  let check = false;
  let explain = false;
  let replan = false;
  const positional: string[] = [];
  for (const a of args) {
    if (a === "--gap-globs") continue;
    if (a === "--write") write = true;
    else if (a === "--check") check = true;
    else if (a === "--explain") explain = true;
    else if (a === "--replan") replan = true;
    else if (a.startsWith("--")) return { error: `unknown option ${a}` };
    else positional.push(a);
  }
  if (positional.length > 1)
    return { error: `one capability at most, got ${positional.join(" ")}` };
  const capability = positional[0];
  const modes = [write, check, explain].filter(Boolean).length;
  if (modes > 1) return { error: "--write, --check and --explain are alternatives: give one" };
  if (replan && !write)
    return { error: "--replan changes the generated paths of --write: give --write with it" };
  if (capability !== undefined && !explain && !(write && replan))
    return {
      error: `${capability}: a capability names a unit only with --explain or with --write --replan`,
    };
  if (explain)
    return capability === undefined ? { mode: "explain" } : { mode: "explain", capability };
  if (write)
    return capability === undefined
      ? { mode: "write", replan }
      : { mode: "write", replan, capability };
  return check ? { mode: "check" } : { mode: "print" };
}
