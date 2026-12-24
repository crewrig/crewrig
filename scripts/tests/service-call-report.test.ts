// service-call-report.test.ts — the timed palace call in the status report (spec 0252 requirement 15), in-process:
// HEALTHY only for an answered call, the timeout, a refused token, a failure, a usurper that receives no token, a
// missing token that creates no directory, and an unreachable listener. Only the hang waits out a short limit; the
// answers get a generous one, so a loaded Windows runner cannot turn a prompt answer into a timeout.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { BACKEND_OPEN_FAILED } from "../lib/service/call-probe.ts";
import { setInspectRunnerForTests } from "../lib/service/os-inspect.ts";
import { statusMcp } from "../lib/service/mcp-status.ts";
import { plantToken } from "./lib/mcp-daemon-rig.ts";
import { closedPort, countOf, serve } from "./lib/call-probe-stand.ts";
import { envOf, newHome, REPO, standIn } from "./lib/status-mcp-fixture.ts";

const TOKEN = "crewrig-call-probe-bearer-0123456789abcdef";
// The owner check's parent chain, read through the inspect seam: PID 4242 has no ancestor 4343 in it. A canned
// table replaces the real query (ps, or PowerShell on Windows), which is slow on a loaded runner and can fail.
const CANNED_TABLE = process.platform === "win32" ? '{"processes":[{"pid":1,"ppid":0}]}' : "1 0\n";
const ANSWER_LIMIT_MS = 5000;
const HANG_LIMIT_MS = 300;

describe("the timed call in the report, in-process", () => {
  async function report(
    home: string,
    extra: Record<string, string>,
    callLimitMs = ANSWER_LIMIT_MS,
  ): Promise<{ rc: number; out: string }> {
    const lines: string[] = [];
    const rc = await statusMcp({
      env: envOf(home, extra),
      home,
      repoRoot: REPO,
      platform: process.platform,
      io: { out: (line) => void lines.push(line) },
      callLimitMs,
    });
    return { rc, out: lines.join("\n") };
  }
  const at = (port: number, extra: Record<string, string> = {}): Record<string, string> => ({
    MEMPALACE_MCP_HOST: "127.0.0.1",
    MEMPALACE_MCP_PORT: String(port),
    MEMPALACE_MCP_LISTENER_PID: "4242",
    MEMPALACE_MCP_EXPECTED_PID: "4242",
    ...extra,
  });

  test("a listener that never answers the call: LISTENING, NO ANSWER, the runbook named last, exit 1, no token printed", async () => {
    const home = newHome("rep-timeout");
    const s = await standIn(401, undefined, { token: TOKEN, palace: { kind: "hang" } });
    plantToken(home, TOKEN);
    try {
      const r = await report(home, at(s.port), HANG_LIMIT_MS);
      assert.match(r.out, /state:\s+\*\*\* LISTENING, NOT ANSWERING CALLS \*\*\*/);
      assert.match(r.out, /calls:\s+\*\*\* NO ANSWER within 0\.3 s \*\*\*/);
      assert.match(
        r.out,
        /Calls time out while the daemon listens" in docs\/runbooks\/mempalace-mcp-server\.md\.$/m,
      );
      assert.equal(r.rc, 1, r.out);
      assert.ok(!r.out.includes(TOKEN), "the token is printed");
    } finally {
      await s.close();
    }
  });

  test("a palace that answers: HEALTHY and ANSWERED with the elapsed time and the limit", async () => {
    const home = newHome("rep-answered");
    const s = await standIn(401, undefined, { token: TOKEN });
    plantToken(home, TOKEN);
    try {
      const r = await report(home, at(s.port));
      assert.match(r.out, /state:\s+HEALTHY/);
      assert.match(
        r.out,
        new RegExp(`calls:\\s+ANSWERED in \\d+ ms \\(one palace read, limit 5 s\\)`),
      );
    } finally {
      await s.close();
    }
  });

  test("an empty palace is HEALTHY and says that it holds nothing yet", async () => {
    const home = newHome("rep-empty");
    const chroma = await serve(countOf({ status: 200, text: "0" }));
    fs.writeFileSync(
      path.join(home, "launcher.sh"),
      `#!/usr/bin/env bash\nconst CHROMA_HOST: string = "127.0.0.1";\nconst CHROMA_PORT: string = "${chroma.port}";\nconst CONFIGURED_PALACE_PATH: string = "";\nexit 0\n`,
    );
    const s = await standIn(401, undefined, {
      token: TOKEN,
      palace: { kind: "text", error: BACKEND_OPEN_FAILED },
    });
    plantToken(home, TOKEN);
    try {
      const r = await report(
        home,
        at(s.port, { MEMPALACE_MCP_LAUNCHER_PATH: path.join(home, "launcher.sh") }),
      );
      assert.match(r.out, /state:\s+HEALTHY/);
      assert.match(r.out, /calls:\s+ANSWERED in \d+ ms \(the palace holds nothing yet\)/);
    } finally {
      await s.close();
      await chroma.close();
    }
  });

  test("a refused token names the file read and the variable that selected it before the rotation", async () => {
    const home = newHome("rep-refused");
    const s = await standIn(401, undefined, {
      token: TOKEN,
      palace: { kind: "http", status: 403 },
    });
    const file = path.join(home, "custom-token");
    fs.writeFileSync(file, `${TOKEN}\n`);
    try {
      const r = await report(home, at(s.port, { MEMPALACE_MCP_TOKEN_FILE: file }));
      assert.match(r.out, /calls:\s+\*\*\* TOKEN REFUSED \*\*\*/);
      assert.ok(r.out.includes(file), "the file read is not named");
      assert.match(r.out, /Check MEMPALACE_MCP_TOKEN_FILE first/);
      assert.match(r.out, /Only then rotate the token: .*rotate-token/);
      assert.ok(r.out.indexOf("Check MEMPALACE_MCP_TOKEN_FILE") < r.out.indexOf("rotate-token"));
      assert.equal(r.rc, 1);
      assert.ok(!r.out.includes(TOKEN), "the token is printed");
    } finally {
      await s.close();
    }
  });

  test("a refused token read from the default file, with no variable, gives the rotation on its own", async () => {
    const home = newHome("rep-refused-default");
    const s = await standIn(401, undefined, {
      token: TOKEN,
      palace: { kind: "http", status: 403 },
    });
    plantToken(home, TOKEN);
    try {
      const r = await report(home, at(s.port));
      assert.match(r.out, /calls:\s+\*\*\* TOKEN REFUSED \*\*\*/);
      assert.match(r.out, /The listener refused the token read from .+\.\n/);
      assert.match(r.out, /Rotate the token: .*rotate-token/);
      assert.doesNotMatch(r.out, /Only then/, "a dangling 'Only then' with no variable to check");
      assert.doesNotMatch(r.out, /Check MEMPALACE_\w+ first/);
      assert.equal(r.rc, 1);
      assert.ok(!r.out.includes(TOKEN), "the token is printed");
    } finally {
      await s.close();
    }
  });

  test("a palace error with a valid token is FAILED with its one-line reason", async () => {
    const home = newHome("rep-failed");
    const s = await standIn(401, undefined, {
      token: TOKEN,
      palace: { kind: "text", error: "[Errno 61] Connection refused" },
    });
    plantToken(home, TOKEN);
    try {
      const r = await report(home, at(s.port));
      assert.match(
        r.out,
        /calls:\s+\*\*\* FAILED \*\*\* palace error: \[Errno 61\] Connection refused/,
      );
      assert.match(r.out, /state:\s+\*\*\* LISTENING, NOT ANSWERING CALLS \*\*\*/);
      assert.equal(r.rc, 1);
    } finally {
      await s.close();
    }
  });

  test("a usurping listener never receives the token and the call is NOT TESTED", async () => {
    const home = newHome("rep-usurp");
    const s = await standIn(401, undefined, { token: TOKEN });
    plantToken(home, TOKEN);
    setInspectRunnerForTests(() => ({ ok: true, stdout: CANNED_TABLE }));
    try {
      const r = await report(home, at(s.port, { MEMPALACE_MCP_EXPECTED_PID: "4343" }));
      assert.match(r.out, /owner:\s+\*\*\* USURPED LISTENER \*\*\*/);
      assert.match(r.out, /calls:\s+NOT TESTED \(the listener is not the supervised daemon\)/);
      assert.deepEqual(s.authSeen, [], "a usurper received an authorization header");
      assert.equal(r.rc, 1);
    } finally {
      setInspectRunnerForTests(undefined);
      await s.close();
    }
  });

  test("no token file: NOT TESTED names the file, the variable that selected it, and creates no directory", async () => {
    const home = newHome("rep-notoken");
    const s = await standIn(401);
    const palace = path.join(home, "missing", "palace");
    try {
      const r = await report(home, at(s.port, { MEMPALACE_PALACE_PATH: palace }));
      assert.match(r.out, /calls:\s+NOT TESTED \(no usable token: bearer token file not found: /);
      assert.match(r.out, /MEMPALACE_PALACE_PATH selected it: check that first/);
      assert.equal(
        fs.existsSync(path.join(home, "missing")),
        false,
        "the report created a directory",
      );
      assert.deepEqual(s.authSeen, []);
      assert.equal(r.rc, 1);
    } finally {
      await s.close();
    }
  });

  test("a token file with a character the launcher refuses: NOT TESTED, no throw", async () => {
    const home = newHome("rep-badchar");
    const s = await standIn(401);
    const file = path.join(home, "bad-token");
    fs.writeFileSync(file, `${TOKEN}\u0001\n`);
    try {
      const r = await report(home, at(s.port, { MEMPALACE_MCP_TOKEN_FILE: file }));
      assert.match(
        r.out,
        /calls:\s+NOT TESTED \(no usable token: bearer token contains unexpected characters/,
      );
      assert.deepEqual(s.authSeen, []);
    } finally {
      await s.close();
    }
  });

  test("authentication not enforced, or no listener: the call is NOT TESTED with its reason", async () => {
    const home = newHome("rep-open");
    const open = await standIn(200);
    try {
      const r = await report(home, at(open.port));
      assert.match(r.out, /calls:\s+NOT TESTED \(authentication is not enforced\)/);
      assert.deepEqual(open.authSeen, []);
    } finally {
      await open.close();
    }
    const port = await closedPort();
    const down = await report(newHome("rep-down"), at(port));
    assert.match(down.out, /state:\s+NOT SERVING/);
    assert.match(down.out, /calls:\s+NOT TESTED \(no listener answers \/healthz\)/);
  });

  // The supervisor answer `none` (no supervised process) needs a manager that reports no PID. A stub launchctl or
  // systemctl in CREWRIG_TEST_SERVICE_BIN_DIR does that without querying the real manager; exec.ts honours the stub
  // off Windows only, so the test is skipped there (no stub exists for the task scheduler).
  test(
    "no supervised process runs: no token is sent, the call is NOT TESTED with that reason, exit 1",
    { skip: process.platform === "win32" ? "no bin-dir stub for schtasks" : false },
    async () => {
      const home = newHome("rep-nonone");
      const bin = path.join(home, "stub-bin");
      fs.mkdirSync(bin);
      for (const tool of ["launchctl", "systemctl"]) {
        const file = path.join(bin, tool);
        fs.writeFileSync(file, "#!/bin/sh\nexit 0\n");
        fs.chmodSync(file, 0o755);
      }
      const s = await standIn(401, undefined, { token: TOKEN });
      plantToken(home, TOKEN);
      const prior = process.env["CREWRIG_TEST_SERVICE_BIN_DIR"];
      process.env["CREWRIG_TEST_SERVICE_BIN_DIR"] = bin;
      try {
        const r = await report(home, {
          MEMPALACE_MCP_HOST: "127.0.0.1",
          MEMPALACE_MCP_PORT: String(s.port),
          MEMPALACE_MCP_LISTENER_PID: "4242",
        });
        assert.deepEqual(s.authSeen, [], "a token was sent with no supervised process");
        assert.match(r.out, /owner:\s+UNVERIFIABLE \(listener PID 4242, expected PID unknown\)/);
        assert.match(r.out, /calls:\s+NOT TESTED \(no supervised process runs\)/);
        assert.equal(r.rc, 1, r.out);
        assert.ok(!r.out.includes(TOKEN), "the token is printed");
      } finally {
        if (prior === undefined) delete process.env["CREWRIG_TEST_SERVICE_BIN_DIR"];
        else process.env["CREWRIG_TEST_SERVICE_BIN_DIR"] = prior;
        await s.close();
      }
    },
  );
});
