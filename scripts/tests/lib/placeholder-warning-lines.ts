// placeholder-warning-lines.ts — the two-line warnings of spec 0256 requirement 47 about shipped content (an unfilled
// organization or tools file, a sample team), matched tightly as the summary prints them. Two kinds of suite drop them
// before they check standard error: the goldens, which run on the real config/ that a fork fills in (deviation (v)),
// and the suites whose organization is what `init` leaves, whose checks are about other lines.

/** Both lines of each warning: the `WARNING:` line and its continuation, the continuation aligned under the text. */
export const PLACEHOLDER_WARNINGS =
  /^ {2}WARNING: [^\n]* still holds the CrewRig placeholder "[^\n"]*"; every session loads it as your organization's rules\.\n {11}Fill in [^\n]*, then run this setup again and answer refresh\.\n|^ {2}WARNING: [^\n]* is the CrewRig sample team [A-Z]+, not one of your teams; every session follows its branch prefixes, issue keys and contacts\.\n {11}Describe your team in [^\n]* \([^\n]*\/init-team[^\n]*\), then run this setup again, answer refresh and pick it, or pick no team\.\n/gm;

/** The text with the placeholder warnings removed; every other line is left as it is. */
export function withoutPlaceholderWarnings(text: string): string {
  return text.replace(PLACEHOLDER_WARNINGS, "");
}

/** The same for lines without their line feed, as the fork rigs keep standard error and standard output. */
export function linesWithoutPlaceholderWarnings(lines: readonly string[]): string[] {
  const text = withoutPlaceholderWarnings(lines.map((line) => `${line}\n`).join(""));
  return text === "" ? [] : text.slice(0, -1).split("\n");
}
