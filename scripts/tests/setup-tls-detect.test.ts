// setup-tls-detect.test.ts — candidateCa and detectCustomTlsContext (scripts/lib/setup/tls-detect.ts)
// against fake file systems: the twin of `_tls_candidate_ca` and `detect_custom_tls_context`.

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ANCHOR_DIRECTORIES,
  BUNDLE_VARIABLES,
  CONTEXT_VARIABLES,
  OS_BUNDLES,
  candidateCa,
  detectCustomTlsContext,
  escapeForMessage,
  tlsCaDefect,
  TLS_CA_VARIABLE,
  tlsCaWarning,
  withValidTlsCa,
} from "../lib/setup/tls-detect.ts";
import { TLS_CA_VARIABLE as ENTRY_VARIABLE } from "../lib/crewrig-cli/runtime/env-policy.ts";

const filesOf =
  (...files: string[]) =>
  (p: string): boolean =>
    files.includes(p);
const noDirs = (): readonly string[] | undefined => undefined;

describe("candidateCa", () => {
  it("lists the eight variables in the shell order", () => {
    assert.deepEqual(BUNDLE_VARIABLES, [
      "SSL_CERT_FILE",
      "REQUESTS_CA_BUNDLE",
      "NODE_EXTRA_CA_CERTS",
      "GIT_SSL_CAINFO",
      "CURL_CA_BUNDLE",
      "PIP_CERT",
      "TLS_DELEGATION_CA",
      "CREWRIG_TLS_CA",
    ]);
  });

  for (const name of BUNDLE_VARIABLES) {
    it(`takes ${name} when it names a file`, () => {
      assert.equal(candidateCa({ [name]: "/x/ca.pem" }, filesOf("/x/ca.pem")), "/x/ca.pem");
    });
  }

  it("skips a variable that is not a file and takes the next one", () => {
    const env = { SSL_CERT_FILE: "/missing.pem", PIP_CERT: "/pip.pem" };
    assert.equal(candidateCa(env, filesOf("/pip.pem")), "/pip.pem");
  });

  it("skips an empty or undefined variable", () => {
    const env = {
      SSL_CERT_FILE: "",
      REQUESTS_CA_BUNDLE: undefined,
      CREWRIG_TLS_CA: "/c.pem",
    };
    assert.equal(candidateCa(env, filesOf("", "/c.pem")), "/c.pem");
  });

  it("first hit wins: an earlier variable beats a later one and the OS bundles", () => {
    const env = {
      CREWRIG_TLS_CA: "/c.pem",
      SSL_CERT_FILE: "/s.pem",
      TLS_DELEGATION_CA: "/t.pem",
    };
    assert.equal(candidateCa(env, filesOf("/c.pem", "/s.pem", "/t.pem", ...OS_BUNDLES)), "/s.pem");
    assert.equal(
      candidateCa({ ...env, SSL_CERT_FILE: undefined }, filesOf("/c.pem", "/t.pem")),
      "/t.pem",
    );
  });

  it("falls back to the three OS bundles in order", () => {
    assert.deepEqual(OS_BUNDLES, [
      "/etc/ssl/certs/ca-certificates.crt",
      "/etc/pki/tls/certs/ca-bundle.crt",
      "/etc/ssl/cert.pem",
    ]);
    assert.equal(candidateCa({}, filesOf(...OS_BUNDLES)), OS_BUNDLES[0]);
    assert.equal(
      candidateCa({}, filesOf(OS_BUNDLES[1] as string, OS_BUNDLES[2] as string)),
      OS_BUNDLES[1],
    );
    assert.equal(candidateCa({}, filesOf(OS_BUNDLES[2] as string)), OS_BUNDLES[2]);
  });

  it("returns undefined when nothing is a file", () => {
    assert.equal(candidateCa({ SSL_CERT_FILE: "/gone.pem" }, filesOf()), undefined);
  });
});

describe("detectCustomTlsContext", () => {
  it("names the twelve variables", () => {
    assert.equal(CONTEXT_VARIABLES.length, 12);
    assert.deepEqual([...CONTEXT_VARIABLES].sort(), [
      "CREWRIG_TLS_CA",
      "CURL_CA_BUNDLE",
      "GIT_SSL_CAINFO",
      "HTTPS_PROXY",
      "HTTP_PROXY",
      "NODE_EXTRA_CA_CERTS",
      "PIP_CERT",
      "REQUESTS_CA_BUNDLE",
      "SSL_CERT_FILE",
      "TLS_DELEGATION_CA",
      "UV_NATIVE_TLS",
      "UV_SYSTEM_CERTS",
    ]);
  });

  it("does not fire on an empty environment with no anchors", () => {
    assert.equal(detectCustomTlsContext({}, noDirs), false);
  });

  for (const name of CONTEXT_VARIABLES) {
    it(`fires on ${name} non-empty`, () => {
      assert.equal(detectCustomTlsContext({ [name]: "1" }, noDirs), true);
    });
    it(`does not fire on ${name} empty`, () => {
      assert.equal(detectCustomTlsContext({ [name]: "" }, noDirs), false);
    });
  }

  for (const dir of ANCHOR_DIRECTORIES) {
    it(`fires on a non-empty ${dir}`, () => {
      assert.equal(
        detectCustomTlsContext({}, (d) => (d === dir ? ["corp.crt"] : undefined)),
        true,
      );
    });
    it(`does not fire on an empty ${dir}`, () => {
      assert.equal(
        detectCustomTlsContext({}, (d) => (d === dir ? [] : undefined)),
        false,
      );
    });
  }

  it("counts a dot file as an entry (ls -A)", () => {
    assert.equal(
      detectCustomTlsContext({}, (d) => (d === ANCHOR_DIRECTORIES[0] ? [".keep"] : undefined)),
      true,
    );
  });

  it("names the two anchor directories", () => {
    assert.deepEqual(ANCHOR_DIRECTORIES, [
      "/usr/local/share/ca-certificates",
      "/etc/pki/ca-trust/source/anchors",
    ]);
  });
});

const fakeFs = (files: string[], unreadable: string[] = []) => ({
  isFile: (p: string) => files.includes(p),
  readdir: noDirs,
  isReadable: (p: string) => !unreadable.includes(p),
});

describe("tlsCaDefect (spec 0319 R10)", () => {
  it("accepts an absolute path that names a readable regular file", () => {
    const posix = "/etc/corp/ca.pem";
    const windows = "C:\\corp\\ca.pem";
    const value = process.platform === "win32" ? windows : posix;
    assert.equal(tlsCaDefect(value, fakeFs([value])), undefined);
  });

  it("refuses a relative path, `~` and a working-directory form before any file test", () => {
    const probe = {
      isFile: () => assert.fail("a refused form never reaches the file system"),
      readdir: noDirs,
    };
    for (const value of [
      "ca.pem",
      "./ca.pem",
      "../ca.pem",
      "certs/ca.pem",
      "~/ca.pem",
      "$HOME/ca.pem",
    ]) {
      assert.equal(tlsCaDefect(value, probe), "relative", value);
    }
  });

  it("refuses a UNC or device path on Windows", (t) => {
    if (process.platform !== "win32") {
      t.skip("Windows only");
      return;
    }
    for (const value of [
      "\\\\server\\share\\ca.pem",
      "\\\\.\\pipe\\x",
      "\\\\?\\C:\\ca.pem",
      "//server/share/ca.pem",
    ]) {
      assert.equal(tlsCaDefect(value, fakeFs([value])), "relative", value);
    }
  });

  it("calls a missing file, a directory and an unreadable file unreadable", () => {
    assert.equal(tlsCaDefect("/missing.pem", fakeFs([])), "unreadable");
    assert.equal(tlsCaDefect("/a/dir", fakeFs([])), "unreadable");
    assert.equal(tlsCaDefect("/p.pem", fakeFs(["/p.pem"], ["/p.pem"])), "unreadable");
  });

  it("counts a fake without isReadable as readable", () => {
    assert.equal(tlsCaDefect("/p.pem", { isFile: () => true, readdir: noDirs }), undefined);
  });

  const FORBIDDEN = [
    0x00, 0x09, 0x0a, 0x0d, 0x1b, 0x1f, 0x7f, 0x80, 0x9b, 0x9f, 0x061c, 0x200e, 0x200f, 0x2028,
    0x2029, 0x202a, 0x202e, 0x2066, 0x2069,
  ];
  for (const code of FORBIDDEN) {
    it(`refuses U+${code.toString(16).padStart(4, "0")} in the form, before any file test`, () => {
      const value = `/a${String.fromCodePoint(code)}b.pem`;
      const probe = {
        isFile: () => assert.fail("a refused form never reaches the file system"),
        readdir: noDirs,
      };
      assert.equal(tlsCaDefect(value, probe), "form");
    });
  }

  it("keeps a space, a dollar sign, a quote and a non-ASCII letter legal", () => {
    const value = path.resolve("/tmp/corp ca/$bundle'é.pem");
    assert.equal(tlsCaDefect(value, fakeFs([value])), undefined);
  });
});

describe("escapeForMessage and tlsCaWarning", () => {
  it("writes controls as \\xNN and bidirectional controls as \\uNNNN, on one line", () => {
    const value = `/a\n\u001b[2J${String.fromCodePoint(0x202e)}${String.fromCodePoint(0x85)}b`;
    assert.equal(escapeForMessage(value), "/a\\x0a\\x1b[2J\\u202e\\x85b");
  });

  it("names the variable and the defect and carries the value escaped", () => {
    const line = tlsCaWarning("/x\ny.pem", "form");
    assert.match(line, /^warning: CREWRIG_TLS_CA ignored: .*control or bidirectional/);
    assert.ok(line.includes("/x\\x0ay.pem"));
    assert.ok(!line.includes("\n"));
    assert.match(
      tlsCaWarning("/gone.pem", "unreadable"),
      /CREWRIG_TLS_CA.*cannot be read.*\/gone\.pem/,
    );
  });
});

describe("withValidTlsCa", () => {
  it("returns the same environment, without a warning, when the variable is unset, empty or usable", () => {
    const warnings: string[] = [];
    for (const env of [
      {},
      { CREWRIG_TLS_CA: "" },
      { CREWRIG_TLS_CA: undefined },
      { CREWRIG_TLS_CA: "/ok.pem" },
    ]) {
      assert.equal(
        withValidTlsCa(env, fakeFs(["/ok.pem"]), (l) => warnings.push(l)),
        env,
      );
    }
    assert.deepEqual(warnings, []);
  });

  it("drops a defective value from a copy, warns once, and leaves the other variables and the original alone", () => {
    const warnings: string[] = [];
    const env = { CREWRIG_TLS_CA: "/gone.pem", SSL_CERT_FILE: "/s.pem" };
    const seen = withValidTlsCa(env, fakeFs(["/s.pem"]), (l) => warnings.push(l));
    assert.deepEqual(seen, { SSL_CERT_FILE: "/s.pem" });
    assert.equal(env.CREWRIG_TLS_CA, "/gone.pem");
    assert.equal(warnings.length, 1);
    assert.equal(candidateCa(seen, filesOf("/s.pem", "/gone.pem")), "/s.pem");
  });
});

describe("the variable the entry keeps and the variable the step reads", () => {
  it("are the same name, and it is the last of the bundle variables", () => {
    assert.equal(TLS_CA_VARIABLE, ENTRY_VARIABLE);
    assert.equal(BUNDLE_VARIABLES.at(-1), TLS_CA_VARIABLE);
  });
});
