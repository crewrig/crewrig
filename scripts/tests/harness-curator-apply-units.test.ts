// Replaces artifacts/library/skills/harness-curator/scripts/test.sh groups G10 (unit half) and G11
// (spec 0265 row J2, spec 0105, issue #1272): apply.py helpers loaded through importlib (`pyEval`,
// python3 -I). No forge binary is run and no MemPalace is imported (the import is function-local to
// main()), except the G15-A main() cases, which inject a fake one. POSIX only. The argv half of G10 lives in harness-curator-apply-dry-run.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";

import {
  pyEval,
  python3,
  runApplyMain,
  SCRIPTS_DIR,
  SKIP_WIN32,
} from "./lib/harness-curator-py.ts";
import type { MainRun } from "./lib/harness-curator-py.ts";

const skip = SKIP_WIN32 ?? (python3() === undefined ? "python3 not found" : undefined);
const apply = (snippet: string, env: NodeJS.ProcessEnv = {}): string =>
  pyEval("apply.py", snippet, env);
const dedup = (forge: string, ref: string): string =>
  `c = m._dedup_list_cmd("${forge}", "${ref}", "k"); `;
const T = (t: string, extra = ""): string => `{"title":"${t}"${extra}}`;

describe("G10 dedup list command per forge (all-states, spec 0105 delta-03 R5)", { skip }, () => {
  test("G10 dedup: gitea --fields index,title,state,url,body (url and body are load-bearing)", () => {
    const code = `${dedup("gitea", "o/r")}OUT = (c[c.index("--fields")+1] == "index,title,state,url,body")`;
    assert.equal(apply(code), "True");
  });

  test("G10 dedup: gitea --state all, never --state open", () => {
    const code = `${dedup("gitea", "o/r")}OUT = (c[c.index("--state")+1] == "all") and ("open" not in c)`;
    assert.equal(apply(code), "True");
  });

  test("G10 dedup: gitea --output json", () => {
    assert.equal(
      apply(`${dedup("gitea", "o/r")}OUT = (c[c.index("--output")+1] == "json")`),
      "True",
    );
  });

  test("G10 dedup: gitlab --output json", () => {
    assert.equal(
      apply(`${dedup("gitlab", "ref")}OUT = (c[c.index("--output")+1] == "json")`),
      "True",
    );
  });

  test("G10 dedup: gitlab has --per-page", () => {
    assert.equal(apply(`${dedup("gitlab", "ref")}OUT = ("--per-page" in c)`), "True");
  });

  test("G10 dedup: gitlab --all, no --state, still labelled harness-feedback", () => {
    const code = `${dedup("gitlab", "ref")}OUT = ("--all" in c) and ("--state" not in c) and ("open" not in c) and (c[c.index("--label")+1] == "harness-feedback")`;
    assert.equal(apply(code), "True");
  });

  test("G10 dedup: github --json title,url,body,state,number", () => {
    assert.equal(
      apply(`${dedup("github", "o/r")}OUT = c[c.index("--json")+1]`),
      "title,url,body,state,number",
    );
  });

  test("G10 dedup: github --state all, never --state open", () => {
    const code = `${dedup("github", "o/r")}OUT = (c[c.index("--state")+1] == "all") and ("open" not in c) and (c[c.index("--label")+1] == "harness-feedback")`;
    assert.equal(apply(code), "True");
  });

  test("G10 dedup: github search uses in:title", () => {
    assert.equal(apply(`${dedup("github", "o/r")}OUT = any("in:title" in x for x in c)`), "True");
  });
});

// Re-pointed from _match_existing (delta-03 R5/R11): same inputs, same match / no-match outcomes.
describe("G10 _matching_issues", { skip }, () => {
  const own = "Friction cluster: k (2 reports)";
  const n = (items: string, key = "k"): number =>
    Number(apply(`OUT = len(m._matching_issues(${items}, "${key}"))`));

  test("G10 match: one issue on a title match with no url field", () => {
    assert.equal(n(`[${T(own)}]`), 1);
  });

  test("G10 match: the normalised url comes from html_url when present", () => {
    assert.equal(
      apply(`OUT = m._matching_issues([${T(own, ',"html_url":"u"')}], "k")[0]["url"]`),
      "u",
    );
  });

  test("G10 match: the normalised url comes from web_url when present", () => {
    assert.equal(
      apply(`OUT = m._matching_issues([${T(own, ',"web_url":"w"')}], "k")[0]["url"]`),
      "w",
    );
  });

  test("G10 match: no title match gives an empty list", () => {
    assert.equal(n(`[${T("unrelated")}]`), 0);
  });

  test("G10 match: the trailing ( anchor blocks the k vs k-merge collision", () => {
    assert.equal(n(`[${T("Friction cluster: k-merge (2 reports)")}]`), 0);
  });

  test("G10 match delta-02 R5: matches a Gitmoji-prefixed title (own key)", () => {
    assert.equal(n(`[${T("\u{1F41B} Friction cluster: yq (3 reports)")}]`, "yq"), 1);
  });

  test("G10 match delta-02 R5: a Gitmoji-prefixed sibling key does not collide", () => {
    assert.equal(n(`[${T("\u{1F3A8} Friction cluster: yq-merge (2 reports)")}]`, "yq"), 0);
  });

  test("G10 match delta-02 R5: still matches an un-prefixed pre-existing title", () => {
    assert.equal(n(`[${T("Friction cluster: yq (3 reports)")}]`, "yq"), 1);
  });

  test("G10 match delta-02 R5: keeps the title verbatim", () => {
    assert.equal(
      apply(
        `OUT = m._matching_issues([${T("Friction cluster: yq (3 reports)")}], "yq")[0]["title"]`,
      ),
      "Friction cluster: yq (3 reports)",
    );
  });

  test("G10 match delta-02 R5: strips exactly one leading token, not more", () => {
    assert.equal(n(`[${T("\u{1F41B} extra Friction cluster: yq (3 reports)")}]`, "yq"), 0);
  });
});

describe("G10 fail-open", { skip }, () => {
  let empty = "";
  before(() => {
    empty = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-hc-path-")));
  });
  after(() => {
    fs.rmSync(empty, { recursive: true, force: true });
  });

  test("G10 fail-open: _lookup_issues returns None when the forge binary is missing", () => {
    // PATH is an empty directory we created: subprocess raises FileNotFoundError, which a narrow
    // except tuple would let escape; the deliberate `except Exception` must swallow it.
    const out = apply('OUT = (m._lookup_issues("gitea","o/r","k") is None)', { PATH: empty });
    assert.equal(out, "True");
  });
});

describe("G11 _stamp_drawer write-back verification (issue #1272)", { skip }, () => {
  test("G11 stamp A: False when update_drawer reports success:false without raising", () => {
    const out = apply(
      'm.tool_get_drawer = lambda **kw: {"content": "original"}; ' +
        'm.tool_update_drawer = lambda **kw: {"success": False, "error": "nope"}; ' +
        'OUT = (m._stamp_drawer("id", "http://x") is False)',
    );
    assert.equal(out, "True");
  });

  test("G11 stamp B: False on a pre-update get_drawer error, update_drawer never called", () => {
    // Calls are recorded in a list: an AssertionError thrown by the stub would be swallowed by
    // _stamp_drawer's own `except Exception`.
    const out = apply(
      [
        "_upd = []",
        'm.tool_get_drawer = lambda **kw: {"error": "not found"}',
        "m.tool_update_drawer = lambda **kw: _upd.append(1)",
        'OUT = (m._stamp_drawer("id", "http://x") is False) and (_upd == [])',
      ].join("\n"),
    );
    assert.equal(out, "True");
  });

  test("G11 stamp B2: get_drawer raises: False, no update_drawer call, no crash", () => {
    const out = apply(
      [
        "_upd = []",
        "def _get(**kw):",
        '    raise RuntimeError("boom")',
        "m.tool_get_drawer = _get",
        "m.tool_update_drawer = lambda **kw: _upd.append(1)",
        'OUT = (m._stamp_drawer("id", "http://x") is False) and (_upd == [])',
      ].join("\n"),
    );
    assert.equal(out, "True");
  });

  test("G11 stamp C: False on a lying success, with exactly 2 get_drawer calls", () => {
    const out = apply(
      [
        "_calls = []",
        "def _get(**kw):",
        "    _calls.append(1)",
        '    return {"content": "original"}',
        "m.tool_get_drawer = _get",
        'm.tool_update_drawer = lambda **kw: {"success": True}',
        'OUT = (m._stamp_drawer("id", "http://example.com/1") is False) and (len(_calls) == 2)',
      ].join("\n"),
    );
    assert.equal(out, "True");
  });

  test("G11 global: the global line immediately precedes the mempalace import (both located)", () => {
    const lines = fs.readFileSync(path.join(SCRIPTS_DIR, "apply.py"), "utf8").split("\n");
    const imp = lines.findIndex(
      (l) => l.trim() === "from mempalace.mcp_server import tool_get_drawer, tool_update_drawer",
    );
    assert.notEqual(imp, -1, "the mempalace import line was not found");
    const glob = lines.findIndex((l) => l.trim() === "global tool_get_drawer, tool_update_drawer");
    assert.notEqual(glob, -1, "the global line was not found");
    assert.equal(glob, imp - 1);
  });
});

// ---------------------------------------------------------------------------------------------
// G15 closed-issue dedup and opened_as repair (spec 0105 delta-03, issue #2174).
// Contract the implementation must match (names fixed by the plan, step 3):
//   _normalize_issue(item) -> {"title","url","number"(int|None),"open"(bool),"body"(str|None)}
//   _matching_issues(items, key) -> [normalised issue, ...] (title match only, R5)
//   _parse_trailer(body) -> set[str] | None;  _legacy_titles(body) -> set[str]
//   _valid_drawer_id(id) -> bool;  _issue_sort_key(normalised issue) -> sortable key
//   _decide(cluster, issues) -> (row: 1|2|3, repairs: {drawer_id: url}, dedup_match: str|None)
//   _lookup_issues(forge, repo_ref, key) -> list of normalised matching issues, or None on error
// ---------------------------------------------------------------------------------------------

const PRE = [
  "import json",
  "def I(n, open_, body, url=None):",
  '    return {"title": "Friction cluster: k (2 reports)", "url": url if url is not None else "https://x/i/%s" % n, "number": n, "open": open_, "body": body}',
  'def C(*pairs): return {"cluster_key": "k", "frictions": [{"_drawer_id": d, "title": t} for d, t in pairs]}',
  'def tr(*ids): return "<!-- curator-drawers: " + " ".join(ids) + " -->"',
  "def R(cl, issues):",
  "    row, rep, match = m._decide(cl, issues)",
  "    return json.dumps([row, rep, match], sort_keys=True)",
].join("\n");
const U = (n: number): string => `https://x/i/${n}`;
type Decision = [number, Record<string, string>, string | null];
const decide = (snippet: string): Decision =>
  JSON.parse(apply(`${PRE}\nOUT = R(${snippet})`)) as Decision;
const py = (expr: string): string => apply(`${PRE}\nOUT = ${expr}`);

describe("G15-T trailer parsing (R10)", { skip }, () => {
  test("G15-T1 the trailer is the last non-empty line; blank lines and whitespace around it are ignored", () => {
    assert.equal(
      py('sorted(m._parse_trailer("text\\n  <!-- curator-drawers: a b -->  \\r\\n\\n  \\n"))'),
      "['a', 'b']",
    );
  });

  test("G15-T1 an empty trailer is present and empty, not absent", () => {
    assert.equal(py('m._parse_trailer("text\\n<!-- curator-drawers: -->\\n") == set()'), "True");
  });

  test("G15-T1 no trailer gives None", () => {
    assert.equal(py('m._parse_trailer("text\\nmore")'), "None");
  });

  test("G15-T2 a trailer line in the middle of the body is ignored", () => {
    assert.equal(py('m._parse_trailer("a\\n<!-- curator-drawers: x -->\\nmore text\\n")'), "None");
  });

  test("G15-T2 a mid-body line does not hide a real last-line trailer", () => {
    assert.equal(
      py(
        'sorted(m._parse_trailer("<!-- curator-drawers: x -->\\nmid\\n<!-- curator-drawers: y -->"))',
      ),
      "['y']",
    );
  });

  test("G15-T3 a last line with extra text is not a trailer", () => {
    assert.equal(py('m._parse_trailer("a\\n<!-- curator-drawers: x --> extra")'), "None");
    assert.equal(py('m._parse_trailer("a\\nprefix <!-- curator-drawers: x -->")'), "None");
  });
});

describe("G15-C citation (R11, R12)", { skip }, () => {
  test("G15-C1 legacy rule: `1. **T**` matches, `1. **T** x` does not", () => {
    assert.equal(
      py('sorted(m._legacy_titles("1. **T**\\n   - Room: `x`\\n2. **U** x\\n10. **V**"))'),
      "['T', 'V']",
    );
  });

  test("G15-C1 a trailer-bearing body is never searched by the legacy rule", () => {
    const [row, rep] = decide(
      'C(("D1", "T1"), ("D2", "T")), [I(5, False, "1. **T**\\n" + tr("D1"))]',
    );
    assert.equal(row, 3);
    assert.deepEqual(rep, { D1: U(5) });
  });

  test("G15-C1 a body without a trailer cites by legacy title", () => {
    const [row, rep, match] = decide('C(("D1", "T")), [I(5, False, "1. **T**\\n   - x")]');
    assert.deepEqual([row, rep, match], [2, { D1: U(5) }, U(5)]);
  });

  test("G15-C2 an id with whitespace or -- is never valid", () => {
    assert.equal(
      py('[m._valid_drawer_id(x) for x in ("d1", "a b", "a--b", "a\\tb", "")]'),
      "[True, False, False, False, False]",
    );
  });

  test("G15-C2 a drawer with an invalid id is never cited (counts as uncited)", () => {
    const [row, rep] = decide('C(("bad id", "T")), [I(5, False, "1. **T**")]');
    assert.equal(row, 3);
    assert.deepEqual(rep, {});
  });
});

describe("G15-S state and oldest-issue ordering (R13, R17)", { skip }, () => {
  const open = (state: string): string =>
    py(`m._normalize_issue({"title": "t", "state": ${state}})["open"]`);

  test("G15-S1 OPEN, opened and open are open", () => {
    for (const st of ['"OPEN"', '"opened"', '"open"']) assert.equal(open(st), "True", st);
  });

  test("G15-S1 closed, a missing state and None are not open", () => {
    assert.equal(open('"closed"'), "False");
    assert.equal(open("None"), "False");
    assert.equal(py('m._normalize_issue({"title": "t"})["open"]'), "False");
  });

  test("G15-S1 an unreadable body normalises to None; a str body is kept", () => {
    assert.equal(py('m._normalize_issue({"title": "t", "body": 5})["body"]'), "None");
    assert.equal(py('m._normalize_issue({"title": "t", "description": "d"})["body"]'), "d");
  });

  test("G15-O1 #932 and #891 in either order: #891 wins", () => {
    for (const order of [
      "[I(932, False, tr('D')), I(891, False, tr('D'))]",
      "[I(891, False, tr('D')), I(932, False, tr('D'))]",
    ]) {
      const [, rep, match] = decide(`C(("D", "T")), ${order}`);
      assert.deepEqual(rep, { D: U(891) });
      assert.equal(match, U(891));
    }
  });

  test("G15-O1 an unnumbered issue sorts after every numbered one; equal keys order by URL", () => {
    assert.equal(
      py(
        '[i["url"] for i in sorted([I(None, False, "", "https://x/z"), I(7, False, "", "https://x/b"), I(7, False, "", "https://x/a")], key=m._issue_sort_key)]',
      ),
      "['https://x/a', 'https://x/b', 'https://x/z']",
    );
  });

  test("G15-O1 Gitea digit-only string numbers order numerically (891 < 1000), not by URL text", () => {
    // tea reports `index` as a string; "1000" < "891" as text, and the URLs sort the same way.
    const items = [
      '{"index": "1000", "title": "Friction cluster: k (2 reports)", "state": "closed", "url": "https://g/o/r/issues/1000", "body": "<!-- curator-drawers: D -->"}',
      '{"index": "932", "title": "Friction cluster: k (2 reports)", "state": "closed", "url": "https://g/o/r/issues/932", "body": "<!-- curator-drawers: D -->"}',
      '{"index": "891", "title": "Friction cluster: k (2 reports)", "state": "closed", "url": "https://g/o/r/issues/891", "body": "<!-- curator-drawers: D -->"}',
    ];
    const [row, rep, match] = decide(
      `C(("D", "T")), m._matching_issues([${items.join(",")}], "k")`,
    );
    assert.deepEqual(
      [row, rep, match],
      [2, { D: "https://g/o/r/issues/891" }, "https://g/o/r/issues/891"],
    );
    assert.equal(
      py(`[i["number"] for i in m._matching_issues([${items.join(",")}], "k")]`),
      "[1000, 932, 891]",
    );
  });
});

describe("G15-D decision table (R14, R16)", { skip }, () => {
  test("G15-D1 row 1: open plus closed citer, repairs from both, dedup_match is the lowest open", () => {
    const [row, rep, match] = decide(
      'C(("D1", "T1"), ("D2", "T2")), [I(12, True, tr()), I(10, True, tr("D1")), I(5, False, tr("D2"))]',
    );
    assert.deepEqual([row, rep, match], [1, { D1: U(10), D2: U(5) }, U(10)]);
  });

  test("G15-D2 row 2: every drawer cited by one closed issue", () => {
    const [row, rep, match] = decide(
      'C(("D1", "T1"), ("D2", "T2")), [I(5, False, tr("D1", "D2"))]',
    );
    assert.deepEqual([row, rep, match], [2, { D1: U(5), D2: U(5) }, U(5)]);
  });

  test("G15-D3 row 2 with drawers whose oldest citing issues differ (s2-F1)", () => {
    const [row, rep, match] = decide(
      'C(("D1", "T1"), ("D2", "T2")), [I(932, False, tr("D2")), I(891, False, tr("D1"))]',
    );
    assert.deepEqual([row, rep, match], [2, { D1: U(891), D2: U(932) }, U(891)]);
  });

  test("G15-D4 row 3: a closed issue cites D1, D2 is new and uncited", () => {
    const [row, rep, match] = decide('C(("D1", "T1"), ("D2", "T2")), [I(5, False, tr("D1"))]');
    assert.deepEqual([row, rep, match], [3, { D1: U(5) }, null]);
  });

  test("G15-D5 row 3 for a friction without _drawer_id, which is also never stamped", () => {
    const [row, rep, match] = decide(
      '{"cluster_key": "k", "frictions": [{"_drawer_id": "D1", "title": "T1"}, {"title": "T2"}]}, [I(5, False, "1. **T1**\\n1. **T2**")]',
    );
    assert.deepEqual([row, rep, match], [3, { D1: U(5) }, null]);
  });

  test("G15-D5 an empty cluster is decided by row 3", () => {
    const [row, rep, match] = decide(
      '{"cluster_key": "k", "frictions": []}, [I(5, False, tr("D1"))]',
    );
    assert.deepEqual([row, rep, match], [3, {}, null]);
  });

  test("G15-D6 an open issue with an unreadable body: row 1, no repair, title-only skip", () => {
    const [row, rep, match] = decide('C(("D1", "T1")), [I(5, True, None)]');
    assert.deepEqual([row, rep, match], [1, {}, U(5)]);
  });

  test("G15-D6 an issue with a missing state citing nothing does not skip: row 3", () => {
    const [row, rep, match] = decide(
      'C(("D1", "T1")), m._matching_issues([{"title": "Friction cluster: k (2 reports)", "url": "https://x/i/9", "number": 9, "body": ""}], "k")',
    );
    assert.deepEqual([row, rep, match], [3, {}, null]);
  });

  test("G15-D7 no matching issue at all: row 3, nothing repaired", () => {
    assert.deepEqual(decide('C(("D1", "T1")), []'), [3, {}, null]);
  });
});

describe(
  "G15-A main() with --dedup: repair before skip, no double stamp (R13-R15)",
  { skip },
  () => {
    const KEY_TITLE = "Friction cluster: k (2 reports)";
    const fr = (id: string): string => `{"_drawer_id":"${id}","title":"Fr ${id}"}`;
    const cluster = (key: string, ids: string[]): string =>
      `{"cluster_key":"${key}","cluster_size":${ids.length},"target_repo":"https://github.com/o/r","title":"T ${key}","body":"BODY ${key}","labels":["harness-feedback"],"frictions":[${ids.map(fr).join(",")}]}`;
    const stats =
      '"stats":{"total_drawers":1,"valid_frictions":1,"skipped_malformed":0,"skipped_resolved":0,"clusters_formed":1,"clusters_above_threshold":1,"clusters_parked":0,"routing_failures":0}';
    const payload = (...clusters: string[]): string =>
      `{${stats},"clusters":[${clusters.join(",")}],"skipped":[],"routing_failures":[]}`;
    const gh = (n: number, state: string, body: string): Record<string, unknown> => ({
      title: KEY_TITLE,
      url: `https://github.com/o/r/issues/${n}`,
      number: n,
      state,
      body,
    });
    const trailer = (...ids: string[]): string =>
      `body\n\n<!-- curator-drawers: ${ids.join(" ")} -->\n`;
    const run = (
      items: unknown[],
      pl: string,
      extra: Partial<Parameters<typeof runApplyMain>[0]> = {},
    ): MainRun =>
      runApplyMain(
        {
          list: { kind: "json", items },
          createUrl: "https://github.com/o/r/issues/9000",
          ...extra,
        },
        pl,
      );
    const url = (n: number): string => `https://github.com/o/r/issues/${n}`;

    test("G15-A1 legacy closed #1673: stamp D with its URL, no create, closed wording in the skip log", () => {
      const r = run(
        [gh(1673, "CLOSED", "1. **Fr D**\n   - Reported by: `a`\n")],
        payload(
          `{"cluster_key":"k","cluster_size":1,"target_repo":"https://github.com/o/r","title":"T k","body":"B","labels":["harness-feedback"],"frictions":[{"_drawer_id":"D","title":"Fr D"}]}`,
        ),
      );
      assert.deepEqual(r.updates, [["D", url(1673), true]]);
      assert.equal(r.creates.length, 0);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, /Skipping duplicate cluster 'k'/);
      assert.match(r.stderr, /closed/i);
      assert.doesNotMatch(r.stderr, /already open/);
      assert.match(r.stdout, /Skipped \(dedup\): 1/);
    });

    test("G15-A2 trailer closed: stamp and skip", () => {
      const r = run([gh(77, "CLOSED", trailer("D1"))], payload(cluster("k", ["D1"])));
      assert.deepEqual(r.updates, [["D1", url(77), true]]);
      assert.equal(r.creates.length, 0);
      assert.equal(r.status, 0, r.stderr);
    });

    test("G15-A3 closed cites D1, D2 is new: D1 repaired, one create verbatim, D2 stamped with the new URL, D1 once", () => {
      const r = run([gh(5, "CLOSED", trailer("D1"))], payload(cluster("k", ["D1", "D2"])));
      assert.equal(r.creates.length, 1);
      const argv = r.creates[0] as string[];
      assert.equal(argv[argv.indexOf("--body") + 1], "BODY k");
      assert.equal(argv[argv.indexOf("--title") + 1], "T k");
      assert.deepEqual(r.updates, [
        ["D1", url(5), true],
        ["D2", url(9000), true],
      ]);
      assert.equal(r.status, 0, r.stderr);
    });

    test("G15-A4 a failed repair is a write-back failure: aggregate line, exit 5", () => {
      const r = run([gh(5, "CLOSED", trailer("D1"))], payload(cluster("k", ["D1"])), {
        failStamp: ["D1"],
      });
      assert.equal(r.status, 5);
      assert.match(r.stderr, /Write-back failures: 1 drawer\(s\) not stamped/);
      assert.equal(r.creates.length, 0);
    });

    test("G15-A4 a create failure as well: exit 4 takes precedence", () => {
      const r = run(
        [gh(5, "CLOSED", trailer("D1"))],
        payload(cluster("k", ["D1"]), cluster("k2", ["D3"])),
        { failStamp: ["D1"], createFail: true },
      );
      assert.equal(r.status, 4);
      assert.match(r.stderr, /Write-back failures: 1/);
      assert.match(r.stderr, /Failures: 1/);
    });

    test("G15-A5 failed D1 repair in a filed cluster: D2 only gets the new URL, failure counted once", () => {
      const r = run([gh(5, "CLOSED", trailer("D1"))], payload(cluster("k", ["D1", "D2"])), {
        failStamp: ["D1"],
      });
      assert.equal(r.creates.length, 1);
      assert.deepEqual(r.updates, [
        ["D1", url(5), false],
        ["D2", url(9000), true],
      ]);
      assert.equal(r.stderr.split("failed to stamp opened_as on drawer D1").length - 1, 1);
      assert.match(r.stderr, /Write-back failures: 1 drawer\(s\)/);
      assert.equal(r.status, 5);
    });

    test("G15-A6 lookup raises: no repair, create, stamp every drawer", () => {
      const r = runApplyMain(
        { list: { kind: "raise" }, createUrl: url(9000) },
        payload(cluster("k", ["D1", "D2"])),
      );
      assert.equal(r.creates.length, 1);
      assert.deepEqual(r.updates, [
        ["D1", url(9000), true],
        ["D2", url(9000), true],
      ]);
      assert.equal(r.status, 0, r.stderr);
    });

    test("G15-A6 lookup prints non-JSON: no repair, create, stamp every drawer", () => {
      const r = runApplyMain(
        { list: { kind: "text", text: "not json" }, createUrl: url(9000) },
        payload(cluster("k", ["D1"])),
      );
      assert.equal(r.creates.length, 1);
      assert.deepEqual(r.updates, [["D1", url(9000), true]]);
    });

    test("G15-A7 open issue: skip with the already-open wording, the cited drawer stamped", () => {
      const r = run([gh(7, "OPEN", trailer("D1"))], payload(cluster("k", ["D1", "D2"])));
      assert.equal(r.creates.length, 0);
      assert.deepEqual(r.updates, [["D1", url(7), true]]);
      assert.match(r.stderr, /already open/);
      assert.equal(r.status, 0, r.stderr);
    });

    test("G15-A8 a closed match alone never skips: an uncited-only closed issue files the cluster", () => {
      const r = run([gh(5, "CLOSED", trailer("OTHER"))], payload(cluster("k", ["D1"])));
      assert.equal(r.creates.length, 1);
      assert.deepEqual(r.updates, [["D1", url(9000), true]]);
    });
  },
);
