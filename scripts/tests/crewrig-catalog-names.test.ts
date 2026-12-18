// crewrig-catalog-names.test.ts — `catalog status|adopt` and the names of pinned entries, in-process: a C1 control
// character in a pinned name is printed escaped on every line that names it (spec 0315 delta-08, delta-09), and a
// pinned `strasse.md` against an organization `straße.md` (a fold that NFC and lower-casing do not do).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { NO_CTRL_NAMES } from "./lib/catalog-rig.ts";
import { makeRoots, namesIn, orgPath, runIn, verPath } from "./lib/catalog-inproc.ts";

const CSI = "\u009b";
const NOTE = " (name collides with an organization entry";

describe("delta-08, delta-09: a pinned entry named with U+009B is printed escaped, never raw", () => {
  /** A new entry, a new entry that collides with an organization one, and a changed entry, all named with U+009B. */
  function arrange() {
    const roots = makeRoots();
    fs.writeFileSync(verPath(roots, `teams/n${CSI}new.md`), "# pinned new\n");
    fs.writeFileSync(verPath(roots, `teams/C${CSI}.md`), "# pinned collider\n");
    fs.writeFileSync(orgPath(roots, `teams/c${CSI}.md`), "# my own collider\n");
    fs.writeFileSync(verPath(roots, `teams/d${CSI}.md`), "# pinned changed\n");
    fs.writeFileSync(orgPath(roots, `teams/d${CSI}.md`), "# my own changed\n");
    return roots;
  }

  test("status prints new, colliding and changed lines with \\x9b", { skip: NO_CTRL_NAMES }, () => {
    const roots = arrange();

    const run = runIn(roots, "status");

    assert.equal(run.code, 0, run.text);
    assert.ok(run.out.includes("new teams/n\\x9bnew.md"), run.text);
    assert.ok(run.out.includes(`new teams/C\\x9b.md${NOTE}; adopt leaves it)`), run.text);
    assert.ok(run.out.includes("changed teams/d\\x9b.md"), run.text);
    assert.equal(run.text.includes(CSI), false, JSON.stringify(run.text));
  });

  test(
    "adopt prints the Wrote and both Left lines with \\x9b and writes the new entry",
    { skip: NO_CTRL_NAMES },
    () => {
      const roots = arrange();

      const run = runIn(roots, "adopt");

      assert.equal(run.code, 0, run.text);
      assert.ok(run.out.includes("Wrote teams/n\\x9bnew.md"), run.text);
      assert.ok(run.out.includes(`Left teams/C\\x9b.md${NOTE})`), run.text);
      assert.ok(
        run.out.includes("Left teams/d\\x9b.md (changed upstream; --overwrite names it)"),
        run.text,
      );
      assert.equal(run.text.includes(CSI), false, JSON.stringify(run.text));
      assert.equal(
        fs.readFileSync(orgPath(roots, `teams/n${CSI}new.md`), "utf8"),
        "# pinned new\n",
      );
      assert.equal(
        fs.readFileSync(orgPath(roots, `teams/c${CSI}.md`), "utf8"),
        "# my own collider\n",
      );
      assert.equal(
        fs.readFileSync(orgPath(roots, `teams/d${CSI}.md`), "utf8"),
        "# my own changed\n",
      );
    },
  );

  // Bidi controls (U+202A-202E, U+2066-2069) are not asserted: whether they are escaped is the developer's call.
});

describe("R49: a pinned strasse.md against an organization straße.md", () => {
  // NFC and lower-casing do not fold ß to ss, so status calls it plain new. Whether the write collides then depends on
  // the file system: one that folds the two names refuses the link (adopt leaves it), any other simply writes it.
  test("status says plain new; adopt exits 0, keeps straße.md byte for byte and touches nothing else", () => {
    const roots = makeRoots();
    const sharp = "straße.md";
    fs.writeFileSync(verPath(roots, "teams/strasse.md"), "# pinned strasse\n");
    fs.writeFileSync(orgPath(roots, `teams/${sharp}`), "# my own strasse\n");
    const teams = path.join(roots.org, "config", "teams");
    const namesBefore = namesIn(teams);
    const othersBefore = namesBefore.map(
      (n) => [n, fs.readFileSync(path.join(teams, n), "utf8")] as const,
    );

    const status = runIn(roots, "status");
    const adopt = runIn(roots, "adopt");

    assert.ok(status.out.includes("new teams/strasse.md"), status.text);
    assert.equal(status.code, 0, status.text);
    assert.equal(adopt.code, 0, adopt.text);
    assert.equal(fs.readFileSync(path.join(teams, sharp), "utf8"), "# my own strasse\n");
    const wrote = adopt.out.includes("Wrote teams/strasse.md");
    const left = adopt.out.includes(`Left teams/strasse.md${NOTE})`);
    assert.ok(wrote !== left, `exactly one of Wrote or Left: ${adopt.text}`);
    if (wrote)
      assert.equal(fs.readFileSync(path.join(teams, "strasse.md"), "utf8"), "# pinned strasse\n");
    for (const [name, text] of othersBefore)
      assert.equal(fs.readFileSync(path.join(teams, name), "utf8"), text);
    assert.deepEqual(
      namesIn(teams).filter((n) => n !== "strasse.md"),
      namesBefore,
      "no other entry, and no temporary file",
    );
  });
});
