// crewrig-org-hooks-key.test.ts — the key of an organization's hook copies (spec 0324 R14), derived from `feedback_repo`.
// The expected hashes are literals computed with `shasum -a 256` on the normalized identity, not by the code under test.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HOOKS_KEY, hooksKey, normalizedIdentity } from "../lib/org-hooks/key.ts";

const CONFIG_KEY = "o-github.com_acme_config-4a2dcc53";

describe("R14: the key of the organization", () => {
  for (const spelling of [
    "https://GitHub.com/Acme/Config.git/",
    "git@github.com:acme/config",
    "ssh://git@github.com/acme/config.git",
    "https://github.com/acme/config//",
    "github.com/acme/config",
  ]) {
    test(`${spelling} gives the one key of github.com/acme/config`, () => {
      assert.equal(normalizedIdentity(spelling), "github.com/acme/config");
      assert.equal(hooksKey(spelling), CONFIG_KEY);
    });
  }

  test("user information never reaches the key, an @ in the password included", () => {
    assert.equal(hooksKey("https://bot:s3cr@t@github.com/acme/config"), CONFIG_KEY);
  });

  test("an @ of the path is kept: it is no user information", () => {
    assert.equal(
      normalizedIdentity("https://github.com/acme/team@config"),
      "github.com/acme/team@config",
    );
  });

  test("two repositories whose cut text is equal differ by the hash", () => {
    assert.equal(hooksKey("https://host/a/b_c"), "o-host_a_b_c-4d430e64");
    assert.equal(hooksKey("https://host/a_b/c"), "o-host_a_b_c-9522714a");
  });

  test("a long identity is cut at 100 characters, and the cut text ends in no dot and no underscore", () => {
    const base = `h/${"a".repeat(97)}`;
    for (const tail of [".b", "/b", "./b"]) {
      const key = hooksKey(base + tail);
      assert.match(key ?? "", new RegExp(`^o-h_a{97}-[0-9a-f]{8}$`), tail);
    }
    const long = hooksKey(`h/${"a".repeat(300)}`);
    assert.match(long ?? "", /^o-h_a{98}-[0-9a-f]{8}$/);
  });

  for (const empty of [
    "",
    "https://",
    "ssh://git@",
    "/",
    ".git",
    "https://.git/",
    " ",
    "../.",
    "___",
  ]) {
    test(`${JSON.stringify(empty)} gives no key`, () => {
      assert.equal(hooksKey(empty), undefined);
    });
  }

  test("every key has the grammar the install record reads back", () => {
    for (const repo of [
      "https://github.com/acme/config",
      "-",
      `h/${"é".repeat(200)}`,
      "C:\\repo\\x",
    ]) {
      const key = hooksKey(repo);
      assert.ok(key !== undefined && HOOKS_KEY.test(key), `${repo}: ${String(key)}`);
    }
    for (const bad of ["o-..", "..", "o-x", "o-a/b-01234567", "o-A-01234567", "x-a-01234567"]) {
      assert.equal(HOOKS_KEY.test(bad), false, bad);
    }
  });
});
