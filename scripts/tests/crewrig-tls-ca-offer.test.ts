// crewrig-tls-ca-offer.test.ts — the TLS step (scripts/lib/setup/tls-offer.ts) reading CREWRIG_TLS_CA as a path only
// (spec 0319 R10, spec 0315 R52), against fake file systems in a temporary HOME. The end-to-end legs, through the
// launcher, are in crewrig-setup-tls-ca.test.ts; the validation functions are in setup-tls-detect.test.ts.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import type { PromptSession, Question } from "../lib/setup/prompt.ts";
import { offerTlsDelegation } from "../lib/setup/tls-offer.ts";
import { tlsEnvPath } from "../lib/tls-env.ts";

let home: string;
let out: string[];
let errs: string[];
let asked: Question[];

beforeEach(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "crewrig-tls-ca-offer-")));
  out = [];
  errs = [];
  asked = [];
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const session = (answer: string | undefined): PromptSession => ({
  choose: async (q) => (asked.push(q), answer),
  confirm: async () => answer,
  close: () => undefined,
});
const ctx = (env: Record<string, string | undefined>) => ({
  io: {
    out: (l: string) => out.push(l),
    err: (l: string) => errs.push(l),
    errRaw: () => undefined,
  },
  env,
  home,
});
const fakeFs = (files: string[], anchors: boolean) => ({
  isFile: (p: string) => files.includes(p),
  readdir: (d: string) =>
    anchors && d === "/usr/local/share/ca-certificates" ? ["corp.crt"] : undefined,
});
const envFile = () => tlsEnvPath(home);
const offer = (env: Record<string, string | undefined>, answer?: string, files: string[] = []) =>
  offerTlsDelegation({
    ctx: ctx(env),
    session: session(answer),
    deps: { fs: fakeFs(files, true) },
  });

describe("CREWRIG_TLS_CA (spec 0319 R10, spec 0315 R52)", () => {
  const ca = "/corp/ca.pem";

  it("a usable value is a context, a candidate and gives no warning", async () => {
    const result = await offer({ CREWRIG_TLS_CA: ca }, "yes", [ca]);
    assert.equal(result.wrote, true);
    assert.equal(result.vars["SSL_CERT_FILE"], ca);
    assert.deepEqual(errs, []);
  });

  it("a missing file is ignored with one warning, offers nothing and writes nothing", async () => {
    const result = await offerTlsDelegation({
      ctx: ctx({ CREWRIG_TLS_CA: ca }),
      session: session("yes"),
      deps: { fs: fakeFs([], false) },
    });
    assert.deepEqual(result, { wrote: false, vars: {} });
    assert.equal(errs.length, 1);
    assert.match(errs[0] ?? "", /CREWRIG_TLS_CA ignored.*cannot be read.*\/corp\/ca\.pem/);
    assert.deepEqual(asked, []);
    assert.equal(fs.existsSync(envFile()), false);
  });

  it("a value with a control character never becomes the bundle, even under TLS_DELEGATION=on", async () => {
    const bad = `${ca}\nexport PWN=1`;
    const result = await offerTlsDelegation({
      ctx: ctx({ CREWRIG_TLS_CA: bad, TLS_DELEGATION: "on" }),
      session: session(undefined),
      deps: {
        fs: {
          isFile: (p) => p === bad || p === "/etc/ssl/cert.pem",
          readdir: () => undefined,
        },
      },
    });
    assert.equal(errs.length, 1);
    assert.ok(!errs[0]?.includes("\n"));
    assert.equal(result.vars["SSL_CERT_FILE"], "/etc/ssl/cert.pem", "the next candidate is used");
    assert.ok(!fs.readFileSync(envFile(), "utf8").includes("PWN"));
  });

  it("TLS_DELEGATION=off returns before the variable is read: no warning", async () => {
    await offer({ CREWRIG_TLS_CA: "/missing.pem", TLS_DELEGATION: "off" });
    assert.deepEqual(errs, []);
  });

  it("the file's content is never read: the file system fake offers no way to read it", async () => {
    await offer({ CREWRIG_TLS_CA: ca }, "yes", [ca]);
    assert.ok(out.every((line) => !line.includes("BEGIN CERTIFICATE")));
  });

  it("a relative value is ignored with one warning and never written", async () => {
    const result = await offerTlsDelegation({
      ctx: ctx({ CREWRIG_TLS_CA: "certs/ca.pem", TLS_DELEGATION: "on" }),
      session: session(undefined),
      deps: { fs: { isFile: (p) => p === "certs/ca.pem", readdir: () => undefined } },
    });
    assert.equal(errs.length, 1);
    assert.match(
      errs[0] ?? "",
      /CREWRIG_TLS_CA ignored.*not an absolute local path.*certs\/ca\.pem/,
    );
    assert.equal(result.wrote, false, "no other candidate: nothing is written");
    assert.equal(fs.existsSync(envFile()), false);
  });

  it("the delegated bundle named in the report is escaped, whichever variable gave it", async () => {
    const odd = `/tmp/ca${String.fromCodePoint(0x1b)}[2J${String.fromCodePoint(0x202e)}.pem`;
    await offerTlsDelegation({
      ctx: ctx({ SSL_CERT_FILE: odd }),
      session: session("yes"),
      deps: { fs: fakeFs([odd], true) },
    });
    const line = out.find((l) => l.startsWith("  Delegated to CA bundle: ")) ?? "";
    assert.ok(line.includes("\\x1b[2J\\u202e.pem"), line);
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(line, /[\u0000-\u001f\u202e]/);
  });
});
