// setup-placeholder-tables.test.ts — the detection tables of the warning about shipped content (spec 0256 requirement 47,
// deviation 44(v)) and the guards of requirement 47 (f). The guards read the shipped files, so they run upstream
// (feedback_repo) only: a fork owns its edits, and its own organization file is not a shipped one.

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
  real,
  realTest,
  toCrlf,
  upstream,
} from "./setup-placeholder-fixtures.ts";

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

describe("the detection tables", () => {
  test("a whole line is compared, and a placeholder inside a sentence is not", () => {
    assert.equal(placeholderLine(ORGANIZATION_SRC, `a\r\n${ORG_PLACEHOLDER}\r\n`), ORG_PLACEHOLDER);
    assert.equal(
      placeholderLine(ORGANIZATION_SRC, "We never call ourselves [Organization Name].\n"),
      undefined,
    );
    assert.equal(placeholderLine(TOOLS_SRC, `${ORG_PLACEHOLDER}\n`), undefined);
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

    test("(b) every [Replace with line of a template, outside a prose comment, is in the table", () => {
      const pairs: readonly (readonly [string, string])[] = [
        [ORGANIZATION_SRC, "config/ORGANIZATION.md.template"],
        [TOOLS_SRC, "config/TOOLS.md.template"],
      ];
      for (const [source, template] of pairs) {
        const lines = lfText(real(template)).split("\n");
        const visible = outsideComments(lines);
        const found = lines.filter(
          (_, index) => visible[index]?.includes("[Replace with") === true,
        );
        assert.ok(
          found.length > 0,
          `${template} holds no [Replace with line: the guard is vacuous`,
        );
        for (const line of found) {
          assert.ok(
            PLACEHOLDER_LINES[source]?.includes(line) === true,
            `${template}: "${line}" is not in the table of ${source}`,
          );
        }
      }
    });

    test("(c) the shipped config/ORGANIZATION.md is detected", () => {
      assert.equal(placeholderLine(ORGANIZATION_SRC, real(ORGANIZATION_SRC)), ORG_PLACEHOLDER);
    });
  });
});
