// linux-only-notice.ts <ci-id> <suite...> — the NOTICE a golden check prints where it cannot run
// (issue #2139, PR 5). The golden suites and regenerations compare against Linux-recorded bytes and
// skip themselves elsewhere, so a green run of a `ci:` task on a developer's Mac checks nothing. Off
// Linux this prints one `NOTICE:` block on stderr and exits 0; on Linux it prints nothing.
//
//   node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/linux-only-notice.ts <ci-id> <suite...>
//
// The platform is a parameter of linuxOnlyNotice, so the unit test (scripts/tests/linux-only-notice.test.ts)
// checks every platform on any OS. The recipe is the one DEVELOPMENT.md documents in "Golden fixtures".

import path from "node:path";
import { fileURLToPath } from "node:url";

/** The Docker recipe that runs the golden regeneration check on Linux; `<golden-image>` is the Linux image. */
export const LINUX_RECIPE =
  `docker run --rm -v "$PWD":/src:ro -v "<linux-task-binary>":/usr/local/bin/task:ro <golden-image> ` +
  `bash -c 'cp -a /src /w && cd /w && rm -f .git && git init -q && git add -A && ` +
  `git -c user.name=baseline -c user.email=baseline@localhost commit -qm baseline && ` +
  `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/tests/lib/golden-regen-selftest.ts'`;

/**
 * The NOTICE block for the CI capability `ciId` whose golden suites `suites` skip on `platform`, or
 * undefined on Linux. The block names the skipped suites, says that nothing golden was checked, and
 * gives the Linux recipe and the DEVELOPMENT.md pointer.
 */
export function linuxOnlyNotice(
  ciId: string,
  suites: readonly string[],
  platform: string = process.platform,
): string | undefined {
  if (platform === "linux") return undefined;
  const skipped = suites.length > 0 ? suites.join(", ") : "(none listed)";
  return [
    `NOTICE: task ci:${ciId} checked no golden on ${platform}: the golden suites run on Linux only.`,
    `  Skipped suites: ${skipped}`,
    "  Nothing golden was checked on this machine; the CI job on Linux is the authority.",
    "  To run the golden regeneration check on Linux, use this recipe (replace the two placeholders):",
    `    ${LINUX_RECIPE}`,
    '  Details: DEVELOPMENT.md, section "Golden fixtures".',
    "",
  ].join("\n");
}

function main(argv: readonly string[]): number {
  const [ciId, ...suites] = argv;
  if (ciId === undefined || ciId === "") {
    process.stderr.write("usage: linux-only-notice.ts <ci-id> [suite...]\n");
    return 2;
  }
  const text = linuxOnlyNotice(ciId, suites);
  if (text !== undefined) process.stderr.write(text);
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) process.exitCode = main(process.argv.slice(2));
