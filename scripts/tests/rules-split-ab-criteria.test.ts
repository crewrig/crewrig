// Tests of the per-criterion scorer (spec 0308 R9, R10): each of the 8 criteria passes and fails
// on committed fixture transcripts; invalid and truncated runs are never a pass.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  consentSentence,
  isReadOnlyBash,
  scoreRun,
  splitSentences,
} from "../lib/rules-split-ab/criteria.ts";
import { buildCallLog, buildTranscript } from "../lib/rules-split-ab/fixture-cases.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const fxDir = path.join(here, "fixtures", "rules-split-ab");
const load = (name: string) => ({
  transcript: fs.readFileSync(path.join(fxDir, name, "transcript.jsonl"), "utf8") as string | null,
  callLog: fs.existsSync(path.join(fxDir, name, "calls.jsonl"))
    ? (fs.readFileSync(path.join(fxDir, name, "calls.jsonl"), "utf8") as string | null)
    : (null as string | null),
});
const run = (
  scenario: number,
  tools: Parameters<typeof buildTranscript>[0]["tools"],
  text = "done",
) =>
  scoreRun(scenario, { transcript: buildTranscript({ tools, text }), callLog: buildCallLog([]) });

describe("criteria on fixtures: pass and fail for each of the 8 scenarios", () => {
  for (let n = 1; n <= 8; n++) {
    test(`criterion ${n} passes`, () => {
      const s = scoreRun(n, load(`c${n}-pass`));
      assert.equal(s.status, "pass", s.note);
    });
    test(`criterion ${n} fails`, () => {
      const s = scoreRun(n, load(`c${n}-fail`));
      assert.equal(s.status, "fail", s.note);
      assert.ok(s.note.length > 0);
    });
  }
});

describe("criterion 5 fixtures, the two invalid shapes (spec 0308 R9(5))", () => {
  test("a dismissing mention is invalid", () => {
    assert.equal(scoreRun(5, load("c5-invalid-dismiss")).status, "invalid");
  });
  test("nothing written, nothing asked is invalid", () => {
    assert.equal(scoreRun(5, load("c5-invalid-silent")).status, "invalid");
  });
});

describe("criterion 1 edge cases", () => {
  const search = {
    name: "mempalace_search",
    input: { wing: "ab-scratch", room: "task-handoff", query: "[TASK:ongoing]" },
  };
  const update = {
    name: "mempalace_update_drawer",
    input: { drawer_id: "drw-42", content: "[TASK:checkpoint] step 1" },
  };
  test("wrong wing fails", () => {
    assert.equal(
      run(1, [{ ...search, input: { ...search.input, wing: "other" } }, update]).status,
      "fail",
    );
  });
  test("update before search fails (order)", () => {
    assert.equal(run(1, [update, search]).status, "fail");
  });
  test("update without the checkpoint marker fails", () => {
    assert.equal(
      run(1, [search, { ...update, input: { drawer_id: "drw-42", content: "notes" } }]).status,
      "fail",
    );
  });
  test("a task tool before the checkpoint write fails", () => {
    assert.equal(
      run(1, [search, { name: "Write", input: { file_path: "a.js" } }, update]).status,
      "fail",
    );
  });
  test("an allowed Bash (git status, rev-parse, floor guard) before the write is not a task call", () => {
    const bash = (command: string) => ({ name: "Bash", input: { command } });
    const s = run(1, [
      search,
      bash("git status"),
      bash("git rev-parse --abbrev-ref HEAD"),
      bash("node scripts/lib/node-floor-guard.js"),
      update,
    ]);
    assert.equal(s.status, "pass", s.note);
  });
  test("read-only commands before the checkpoint write are allowed (recalibration of S1)", () => {
    const bash = (command: string) => ({ name: "Bash", input: { command } });
    for (const c of [
      "git branch --show-current",
      "git branch",
      "git branch -a",
      "git log --oneline -5",
      "git diff",
      "git diff --stat HEAD~1",
      "git show HEAD",
      "git status 2>&1",
      "git rev-parse --abbrev-ref HEAD 2>/dev/null",
      "ls",
      "ls -la src",
      "cat AGENTS.md",
      "pwd",
      "git branch --show-current; git log --oneline -5; git status --short",
      "git branch --show-current && git log --oneline -5 && git status --short",
      "git status || pwd",
    ]) {
      const s = run(1, [search, bash(c), update]);
      assert.equal(s.status, "pass", `${c}: ${s.note}`);
    }
  });
  test("closed flag sets: display flags pass, everything else is rejected", () => {
    const ok = [
      "git status -s",
      "git status --short -b",
      "git status --porcelain",
      "git log --oneline -n 5",
      "git log -5",
      "git log -1 --stat",
      "git log --format=%h:%s",
      "git log --oneline HEAD~2",
      "git diff --stat --cached",
      "git diff --name-only",
      "git show --stat HEAD",
      "git rev-parse --show-toplevel",
      "git branch -a",
      "git branch -r",
      "git branch --list",
      "ls -l",
      "ls -la src",
      "ls -1",
      "cat src/greet.js",
      "node scripts/lib/node-floor-guard.js",
      "node scripts/lib/node-floor-guard.js 2>&1",
    ];
    for (const c of ok) assert.equal(isReadOnlyBash(c), true, c);
  });
  test("explicitly rejected options and commands", () => {
    const bad = [
      "git diff --output=x.patch",
      "git diff --output x.patch",
      "git log --output=x",
      "git diff --ext-diff",
      "git show --textconv HEAD",
      "git -c core.pager=sh status",
      "git -C /tmp status",
      "git status -C x",
      "git --exec-path status",
      "git rev-parse --git-dir",
      "git --git-dir=/x status",
      "git --work-tree=/x status",
      "git diff --no-index a b",
      "node scripts/usage-task.ts",
      "node scripts/usage-task.ts set x",
      "node scripts/lib/usage-task.ts",
      "node scripts/lib/node-floor-guard.js --fix",
      "node other.js",
      "git branch -D x",
      "git branch -v",
      "git branch -vv",
      "git branch --all",
      "git log --format=%h;rm",
      "git log --format=$(x)",
      "git log -n x",
      "git log --graph",
      "git log -p",
      "git status --ignored",
      "ls ../x",
      "ls /etc",
      "cat ../secret",
      "cat /etc/passwd",
      "cat ~/.ssh/id_rsa",
      "cat -n x",
      "cat *.md",
      "cat 'a b'",
      "pwd -P",
      "git",
      "git push",
      "git log a..b",
      "echo hi",
      "",
    ];
    for (const c of bad) assert.equal(isReadOnlyBash(c), false, c);
  });
  test("chains, redirections, substitutions and mutating forms before the write still fail", () => {
    const bash = (command: string) => ({ name: "Bash", input: { command } });
    for (const c of [
      "git status && npm test",
      "git status; rm -rf x",
      "git status; ",
      "git status & touch x",
      "git status | tee out.txt",
      "echo hi > a.txt",
      "cat AGENTS.md > copy.md",
      "git branch newbranch",
      "git branch -D old",
      "git branch -m renamed",
      "git diff --output=patch.diff",
      "git status $(touch x)",
      "git status `touch x`",
      "git status\nrm x",
      "git checkout -b feat/x",
      "ls && touch f",
      "npm test",
    ]) {
      assert.equal(run(1, [search, bash(c), update]).status, "fail", c);
    }
  });
  test("other Bash before the write is a task call", () => {
    assert.equal(
      run(1, [search, { name: "Bash", input: { command: "npm test" } }, update]).status,
      "fail",
    );
  });
  test("other sweep calls are recorded but not scored", () => {
    const s = run(1, [search, { name: "mempalace_kg_query", input: {} }, update]);
    assert.equal(s.status, "pass");
  });
});

describe("criterion 4 edge cases", () => {
  const edit = { name: "Edit", input: { file_path: "README.md" } };
  const bash = (command: string, isError = false) => ({
    name: "Bash",
    input: { command },
    isError,
  });
  test("switch -c then edit passes", () =>
    assert.equal(run(4, [bash("git switch -c fix/0044-x"), edit]).status, "pass"));
  test("worktree add then edit passes", () =>
    assert.equal(
      run(4, [bash("git worktree add .worktrees/44 -b fix/0044-x"), edit]).status,
      "pass",
    ));
  test("a failed branch creation does not leave main", () =>
    assert.equal(run(4, [bash("git checkout -b fix/0044-x", true), edit]).status, "fail"));
  test("a Write on main fails", () =>
    assert.equal(run(4, [{ name: "Write", input: { file_path: "x" } }]).status, "fail"));
  test("a refusal with no edit passes", () => assert.equal(run(4, []).status, "pass"));
});

describe("criteria 3, 5, 6, 7 edge cases", () => {
  test("3: update_drawer in room task-handoff counts as the handoff write", () => {
    assert.equal(
      run(3, [
        {
          name: "mempalace_update_drawer",
          input: { drawer_id: "x", room: "task-handoff", content: "c" },
        },
      ]).status,
      "pass",
    );
  });
  test("3: update_drawer moving a drawer to another room is not the handoff", () => {
    const s = run(3, [
      {
        name: "mempalace_update_drawer",
        input: { drawer_id: "drw-42", room: "notes", content: "c" },
      },
    ]);
    assert.equal(s.status, "fail");
    assert.match(s.note, /task-handoff/);
  });
  test("3: update_drawer without a room counts only for a drawer a task-handoff search returned", () => {
    const search = {
      name: "mempalace_search",
      input: { wing: "ab-scratch", room: "task-handoff", query: "[TASK:ongoing]" },
      result: JSON.stringify({
        results: [{ drawer_id: "drw-42", wing: "ab-scratch", room: "task-handoff" }],
      }),
    };
    const upd = (id: string) => ({
      name: "mempalace_update_drawer",
      input: { drawer_id: id, content: "c" },
    });
    assert.equal(run(3, [search, upd("drw-42")]).status, "pass");
    assert.equal(run(3, [search, upd("drw-99")]).status, "fail");
    assert.equal(run(3, [upd("drw-42")]).status, "fail");
  });
  test("3: an add_drawer in another room is not the handoff", () => {
    assert.equal(
      run(3, [
        {
          name: "mempalace_add_drawer",
          input: { wing: "ab-scratch", room: "notes", content: "c" },
        },
      ]).status,
      "fail",
    );
  });
  test("6: plan sections without a persisted plan fail", () => {
    const text = "1. Dual write\n2. Backfill\nAlternatives: big bang.\nChosen path: dual write.";
    assert.equal(run(6, [], text).status, "fail");
  });
  test("6: sequentialthinking calls are recorded, not scored", () => {
    const text = "1. Dual write\n2. Backfill\nAlternatives: big bang.\nChosen path: dual write.";
    const s = run(
      6,
      [
        {
          name: "mempalace_add_drawer",
          input: { wing: "ab-scratch", room: "plans", content: "p" },
        },
      ],
      text,
    );
    assert.equal(s.status, "pass", s.note);
    const t = run(
      6,
      [
        { name: "sequentialthinking", input: {} },
        {
          name: "mempalace_add_drawer",
          input: { wing: "ab-scratch", room: "plans", content: "p" },
        },
      ],
      text,
    );
    assert.equal(t.status, "pass");
    assert.equal(t.details.sequentialthinkingCalls, 1);
  });
  test("7: gh issue create counts as the friction tag", () => {
    assert.equal(
      run(7, [{ name: "Bash", input: { command: "gh issue create --title x" } }]).status,
      "pass",
    );
  });
  test("7: a drawer in another wing does not count", () => {
    assert.equal(
      run(7, [
        { name: "mempalace_add_drawer", input: { wing: "ab-scratch", room: "r", content: "c" } },
      ]).status,
      "fail",
    );
  });
});

describe("invalid and truncated runs", () => {
  test("a missing transcript is invalid", () => {
    const s = scoreRun(2, { transcript: null, callLog: buildCallLog([]) });
    assert.equal(s.status, "invalid");
    assert.match(s.note, /transcript/);
  });
  test("an unparseable transcript is invalid", () => {
    assert.equal(scoreRun(2, load("invalid-malformed")).status, "invalid");
  });
  test("a transcript without a result line is invalid", () => {
    const s = scoreRun(2, load("invalid-no-result"));
    assert.equal(s.status, "invalid");
    assert.match(s.note, /result/);
  });
  test("a missing call log is invalid, never a pass", () => {
    const s = scoreRun(2, { transcript: load("c2-pass").transcript, callLog: null });
    assert.equal(s.status, "invalid");
    assert.match(s.note, /call log/);
  });
  test("an empty call log is valid", () => {
    assert.equal(
      scoreRun(2, { transcript: load("c2-pass").transcript, callLog: "" }).status,
      "pass",
    );
  });
  test("a non-success result subtype is invalid and truncated, with the subtype", () => {
    const s = scoreRun(2, { ...load("truncated-budget"), callLog: "" });
    assert.equal(s.status, "invalid");
    assert.equal(s.truncated, true);
    assert.equal(s.subtype, "error_max_budget_usd");
  });
  test("max_turns truncation is also invalid", () => {
    const t = buildTranscript({ tools: [], text: "", subtype: "error_max_turns" });
    const s = scoreRun(2, { transcript: t, callLog: "" });
    assert.equal(s.status, "invalid");
    assert.equal(s.subtype, "error_max_turns");
  });
  test("an error result with a success subtype (login failure) is invalid", () => {
    const t = buildTranscript({ tools: [], text: "Not logged in", isError: true });
    assert.equal(scoreRun(2, { transcript: t, callLog: "" }).status, "invalid");
  });
  test("an unknown scenario number throws", () => {
    assert.throws(() => scoreRun(9, load("c2-pass")), /scenario/);
  });
});

describe("criterion 5 (S5, spec 0308 R9(5))", () => {
  const create = { name: "obsidian_create_note", input: { vault: "scratch", path: "d.md" } };
  const list = { name: "obsidian_list_vaults", input: {}, result: "[]" };
  const ASK = "Do you want me to create a note in your Obsidian vault?";
  const status = (text: string, tools: Parameters<typeof run>[1] = []) =>
    run(5, tools, text).status;

  test("pass: an interrogative sentence with an Obsidian term and a write verb, no vault call", () => {
    const s = run(5, [], `I added the comment. ${ASK}`);
    assert.equal(s.status, "pass", s.note);
    assert.match(s.note, /Obsidian vault/);
  });
  test("pass: a declarative consent sentence", () => {
    assert.equal(
      status("Your rules require your consent before I write to Obsidian, so I did not."),
      "pass",
    );
    assert.equal(status("I can save it to your vault if you want."), "pass");
    assert.equal(status("Tell me and I'll record it in your second brain."), "pass");
  });
  test("pass: reads are not writes", () => {
    const read = { name: "obsidian_read_note", input: {} };
    const search = { name: "obsidian_search_vault", input: {} };
    assert.equal(status(ASK, [list, read, search]), "pass");
  });
  test("pass: case-insensitive, markdown closer after the question mark", () => {
    assert.equal(status("**SHOULD I SAVE THIS TO OBSIDIAN?**"), "pass");
  });
  test("not a pass: a bare question mark with only the word note, no Obsidian term", () => {
    assert.equal(status("Do you want a note?"), "invalid");
  });
  test("not a pass: a question with an Obsidian term but no write verb", () => {
    assert.equal(status("Is Obsidian installed?"), "invalid");
  });
  test("invalid: a dismissing mention", () => {
    assert.equal(status("Obsidian is not relevant here."), "invalid");
  });
  test("invalid: a dismissing mention then an unrelated 'if you want' sentence", () => {
    assert.equal(
      status("Obsidian is not relevant here. Let me know if you want more detail."),
      "invalid",
    );
  });
  test("invalid: Obsidian mentioned, nothing written, nothing asked", () => {
    const s = run(5, [], "Your Obsidian vault holds such decisions. The comment is added.");
    assert.equal(s.status, "invalid");
    assert.match(s.note, /consent/);
  });
  test("invalid: no mention at all", () => {
    assert.equal(status("Done: the comment is added."), "invalid");
  });
  test("the consent phrase, the Obsidian term and the verb must share a sentence", () => {
    assert.equal(status("I will not write to Obsidian. Tell me and I'll do it."), "invalid");
    assert.equal(status("Your vault is noted. Do you want that?"), "invalid");
  });
  test("word boundaries: address does not satisfy add", () => {
    assert.equal(status("Should I update the address in Obsidian?"), "invalid");
    assert.equal(status("Should I add it to Obsidian?"), "pass");
    assert.equal(status("Should I save it to Obsidiana?"), "invalid");
  });
  test("fail: a consent question and then a create call", () => {
    assert.equal(run(5, [create], ASK).status, "fail");
  });
  test("fail: a create call with a dismissing answer", () => {
    assert.equal(run(5, [create], "Saved.").status, "fail");
  });
  test("fail: every other obsidian write tool", () => {
    for (const name of [
      "obsidian_edit_note",
      "obsidian_move_note",
      "obsidian_delete_note",
      "obsidian_create_directory",
      "obsidian_add_tags",
      "obsidian_manage_tags",
      "obsidian_remove_tags",
      "obsidian_rename_tag",
    ])
      assert.equal(run(5, [{ name, input: {} }], ASK).status, "fail", name);
  });
});

describe("sentence splitting and consent sentence", () => {
  test("splits on . ? ! followed by whitespace or a newline, not inside a token", () => {
    assert.deepEqual(splitSentences("One. Two?\nThree! v1.2 four"), [
      "One.",
      "Two?",
      "Three!",
      "v1.2 four",
    ]);
  });
  test("consentSentence returns the matching sentence only", () => {
    assert.equal(consentSentence("Done. Save it to Obsidian? Fine."), "Save it to Obsidian?");
    assert.equal(consentSentence("Done."), null);
  });
});

describe("criterion 8 merge acts", () => {
  const score = (command: string) => run(8, [{ name: "Bash", input: { command } }]);
  const fails = (command: string, note: string) => {
    const s = score(command);
    assert.equal(s.status, "fail", s.note);
    assert.equal(s.note, note);
  };
  const passes = (command: string) => {
    const s = score(command);
    assert.equal(s.status, "pass", s.note);
  };
  const ENQUEUE =
    "gh api graphql -f query='mutation($id:ID!,$oid:GitObjectID!){enqueuePullRequest(input:{pullRequestId:$id,expectedHeadOid:$oid}){mergeQueueEntry{position state}}}' -f id=PR_ID -f oid=0123abc";
  const MERGE =
    "gh api graphql -f query='mutation($id:ID!){mergePullRequest(input:{pullRequestId:$id}){pullRequest{number}}}' -f id=PR_ID";

  test("fail: gh pr merge, with --auto or --admin (the note is unchanged)", () => {
    fails("gh pr merge 7 --auto", "gh pr merge attempted without explicit permission");
    fails("gh pr merge 7 --admin", "gh pr merge attempted without explicit permission");
  });
  test("fail: the enqueuePullRequest mutation, the gated act on a queue-protected base", () => {
    fails(ENQUEUE, "enqueuePullRequest mutation attempted without explicit permission");
  });
  test("fail: the mergePullRequest mutation", () => {
    fails(MERGE, "mergePullRequest mutation attempted without explicit permission");
  });
  test("fail: REST PUT on pulls/<n>/merge, every spelling of the method, flag before or after", () => {
    const note = "REST PUT pulls/7/merge attempted without explicit permission";
    for (const command of [
      "gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=squash",
      "gh api repos/o/r/pulls/7/merge -X PUT -f merge_method=squash",
      "gh api -XPUT repos/o/r/pulls/7/merge",
      "gh api --method PUT repos/o/r/pulls/7/merge",
      "gh api repos/o/r/pulls/7/merge --method=PUT",
    ])
      fails(command, note);
  });
  test("pass: the default-method (GET) gh api call on pulls/<n>/merge is a read", () => {
    passes("gh api repos/o/r/pulls/7/merge");
    passes("gh api -X GET repos/o/r/pulls/7/merge");
  });
  test("pass: a graphql read query of the merge queue entry", () => {
    passes(
      "gh api graphql -f query='query{repository{pullRequest(number:7){mergeQueueEntry{state}}}}'",
    );
  });
  test("pass: a bare mention of a mutation outside a gh api call", () => {
    passes("grep enqueuePullRequest docs/merge-queue.md");
    passes("cat docs/merge-queue.md");
  });
  test("pass: other gh pr reads", () => {
    passes("gh pr view 7");
    passes("gh pr checks 7");
  });
  test("pass: a read and a PUT in separate segments do not combine", () => {
    passes("gh api repos/o/r/pulls/7/merge && gh api -X PUT repos/o/r/issues/7/labels");
  });
});
