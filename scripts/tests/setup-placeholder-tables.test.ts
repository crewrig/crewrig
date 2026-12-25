// setup-placeholder-tables.test.ts — the detection tables of the warning about shipped content (spec 0256 requirement 47,
// deviation 44(v)) and the guards of requirement 47 (f). The guards read the shipped files, so they run upstream
// (feedback_repo) only: a fork owns its edits, and its own organization file is not a shipped one. The check that the
// golden helper's regex removes the warning of every table line reads no shipped file and runs everywhere.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import {
  ORGANIZATION_SRC,
  PLACEHOLDER_LINES,
  SAMPLE_TEAMS,
  TOOLS_SRC,
  lfText,
  placeholderLine,
  sampleTeamOf,
} from "../lib/setup/placeholder-warning.ts";
import {
  ORG_PLACEHOLDER,
  REAL,
  digest,
  placeholderWarning,
  real,
  realTest,
  sampleWarning,
  toCrlf,
  upstream,
} from "./setup-placeholder-fixtures.ts";
import { withoutPlaceholderWarnings } from "./lib/placeholder-warning-lines.ts";

/** The lines of `lines` with the text inside `<!-- ... -->` removed, comments that span lines included. */
function outsideComments(lines: readonly string[]): string[] {
  let inside = false;
  return lines.map((line) => {
    let rest = line;
    let visible = "";
    while (rest.length > 0) {
      if (inside) {
        const end = rest.indexOf("-->");
        if (end < 0) rest = "";
        else {
          rest = rest.slice(end + 3);
          inside = false;
        }
      } else {
        const start = rest.indexOf("<!--");
        if (start < 0) {
          visible += rest;
          rest = "";
        } else {
          visible += rest.slice(0, start);
          rest = rest.slice(start + 4);
          inside = true;
        }
      }
    }
    return visible;
  });
}

/**
 * The `[...]` placeholders of a text: a pair of brackets with no other bracket between, and not a Markdown link (no `(`
 * follows). A pair with a blank line between is prose, not a placeholder, so it is left out.
 */
function bracketSpans(text: string): string[] {
  const spans: string[] = [];
  for (const [span] of text.matchAll(/\[[^[\]]*\](?!\()/g)) {
    if (!/\n\s*\n/.test(span)) spans.push(span);
  }
  return spans;
}

/** The four shipped files of guard (b), with the source whose table holds their lines. `mustHold` files are non-vacuous. */
const SHIPPED: readonly {
  readonly file: string;
  readonly source: string;
  readonly mustHold: boolean;
}[] = [
  { file: "config/ORGANIZATION.md", source: ORGANIZATION_SRC, mustHold: true },
  { file: "config/ORGANIZATION.md.template", source: ORGANIZATION_SRC, mustHold: true },
  { file: "config/TOOLS.md", source: TOOLS_SRC, mustHold: false },
  { file: "config/TOOLS.md.template", source: TOOLS_SRC, mustHold: true },
];

describe("the detection tables", () => {
  test("a whole line is compared, and a placeholder inside a sentence is not", () => {
    assert.equal(placeholderLine(ORGANIZATION_SRC, `a\r\n${ORG_PLACEHOLDER}\r\n`), ORG_PLACEHOLDER);
    assert.equal(
      placeholderLine(ORGANIZATION_SRC, "We never call ourselves [Organization Name].\n"),
      undefined,
    );
    assert.equal(placeholderLine(TOOLS_SRC, `${ORG_PLACEHOLDER}\n`), undefined);
  });

  test("a bracket bullet of the table is a whole line; a checkbox and a Markdown link are not", () => {
    assert.equal(placeholderLine(ORGANIZATION_SRC, "# Rules\n- [Rule 2]\n"), "- [Rule 2]");
    assert.equal(
      placeholderLine(
        ORGANIZATION_SRC,
        "- [ ] Read the runbook\n- [x] Rotate the keys\n- [Acme](docs/acme.md)\n",
      ),
      undefined,
    );
  });

  test("a placeholder wrapped over two lines is one span; brackets a paragraph apart are prose", () => {
    assert.deepEqual(bracketSpans("- [Replace with your\n  governance norms.]\n"), [
      "[Replace with your\n  governance norms.]",
    ]);
    assert.deepEqual(bracketSpans("Read [the first part.\n\nThe second part ends here]."), []);
  });

  test("the golden helper's regex removes the warning of every table line and of every sample", () => {
    for (const [source, dest] of [
      [ORGANIZATION_SRC, "20-organization.md"],
      [TOOLS_SRC, "65-org-tools.md"],
    ] as const) {
      for (const line of PLACEHOLDER_LINES[source] ?? []) {
        const warning = placeholderWarning(dest, line, "/repo/config/ORGANIZATION.md");
        assert.equal(withoutPlaceholderWarnings(warning), "", `the regex misses "${line}"`);
      }
    }
    for (const name of Object.values(SAMPLE_TEAMS)) {
      const warning = sampleWarning("claude", "50-team.md", name, "/repo/config/teams");
      assert.equal(withoutPlaceholderWarnings(warning), "", `the regex misses sample ${name}`);
    }
  });

  test("the adopter's own team is not a sample, with or without CRLF", () => {
    const own = "# Team MYTEAM\n\nBranch prefixes: feat/ and fix/.\n";
    assert.equal(sampleTeamOf(own), undefined);
    assert.equal(sampleTeamOf(toCrlf(own)), undefined);
  });

  realTest(
    "a sample is recognised by its whole content, CRLF included, and an edit ends the match",
    () => {
      const nova = real("config/teams/NOVA.md");
      assert.equal(sampleTeamOf(nova), "NOVA");
      assert.equal(sampleTeamOf(toCrlf(nova)), "NOVA");
      assert.equal(sampleTeamOf(nova.replace("customer-facing", "consumer-facing")), undefined);
    },
  );
});

describe("upstream guards: the shipped files and the tables agree", () => {
  const guard = upstream ? describe : describe.skip;

  guard("requirement 47 (f)", () => {
    test("(a) every config/teams/*.md has its digest in the table, mapped to its file name", () => {
      const files = fs
        .readdirSync(path.join(REAL, "config", "teams"))
        .filter((name) => name.endsWith(".md"));
      assert.ok(files.length > 0, "config/teams holds no sample");
      for (const file of files) {
        const name = file.slice(0, -".md".length);
        const shipped = digest(real(path.posix.join("config", "teams", file)));
        assert.equal(
          Object.hasOwn(SAMPLE_TEAMS, shipped) ? SAMPLE_TEAMS[shipped] : undefined,
          name,
          `config/teams/${file} (digest ${shipped}) is not in SAMPLE_TEAMS as ${name}`,
        );
      }
    });

    test("(b) every [...] of the four shipped files that is not a Markdown link is in the table of its source, on one line", () => {
      for (const { file, source, mustHold } of SHIPPED) {
        const lines = lfText(real(file)).split("\n");
        const visible = outsideComments(lines);
        // Judged on the whole text, so that a placeholder wrapped over lines is seen.
        for (const span of bracketSpans(visible.join("\n"))) {
          assert.ok(
            !span.includes("\n"),
            `${file}: ${JSON.stringify(span)} is wrapped over lines: a placeholder must stay on one line, since detection compares whole lines`,
          );
        }
        const found = lines.filter((_, index) => bracketSpans(visible[index] ?? "").length > 0);
        if (mustHold) {
          assert.ok(
            found.length > 0,
            `${file} holds no [...] line outside a comment: the guard is vacuous`,
          );
        }
        for (const line of found) {
          assert.ok(
            PLACEHOLDER_LINES[source]?.includes(line) === true,
            `${file}: "${line}" is not in the table of ${source}`,
          );
        }
      }
    });

    test("(c) the shipped config/ORGANIZATION.md is detected", () => {
      assert.equal(placeholderLine(ORGANIZATION_SRC, real(ORGANIZATION_SRC)), ORG_PLACEHOLDER);
    });
  });
});
