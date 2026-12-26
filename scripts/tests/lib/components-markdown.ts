// components-markdown.ts — an independent reader of CREWRIG-COMPONENTS.md (spec 0331) for the component-list suites. It
// reads the file as a forge reader does, from its tables, and shares no code with scripts/lib/crewrig-cli/components/.

/** One row of a section table. Every text is unescaped. */
export interface Row {
  readonly section: string;
  readonly name: string;
  readonly version: string;
  readonly origin: string;
  readonly description: string;
  readonly mode: string;
  readonly source: string;
  /** The target of the source link, as written. */
  readonly link: string;
  /** CLI label to the form it receives, or the reason it does not. */
  readonly clis: ReadonlyMap<string, string>;
}

const PUNCTUATION_ESCAPE = /\\([!-/:-@[-`{-~])/g;

export const unescapeMarkdown = (text: string): string => text.replace(PUNCTUATION_ESCAPE, "$1");

/** The cells of one table line. An escaped pipe (`\|`) is text, so only an unescaped ` | ` separates two cells. */
export function cellsOf(line: string): string[] {
  return line.slice(2, -2).split(" | ");
}

/** The rows of every section table (the not-shipped table is not one: its rows are not entries). */
export function rowsOf(markdown: string): Row[] {
  const rows: Row[] = [];
  let section = "";
  let inSection = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("## ")) {
      section = line.slice(3);
      inSection = false;
      continue;
    }
    if (line.startsWith("| Name | Version | Origin |")) {
      inSection = true;
      continue;
    }
    if (!inSection || !line.startsWith("| ") || line.startsWith("| --- ")) continue;
    const cells = cellsOf(line);
    const [name, version, origin, description, mode, source, clis] = cells as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    const link = /^\[(.*)\]\(([^()]*)\)$/.exec(source);
    const forms = new Map<string, string>();
    for (const part of unescapeMarkdown(clis).split("; ")) {
      const at = part.indexOf(": ");
      forms.set(part.slice(0, at), part.slice(at + 2));
    }
    rows.push({
      section,
      name: unescapeMarkdown(name),
      version: unescapeMarkdown(version),
      origin: unescapeMarkdown(origin),
      description: unescapeMarkdown(description),
      mode: unescapeMarkdown(mode),
      source: unescapeMarkdown(link?.[1] ?? source),
      link: link?.[2] ?? "",
      clis: forms,
    });
  }
  return rows;
}
