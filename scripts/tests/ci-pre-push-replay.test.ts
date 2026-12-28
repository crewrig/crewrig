// ci-pre-push-replay.test.ts — half "a" of the mutation-style replay of the build.yml failure classes (spec 0279 R17a):
// the control on the real wrapper and the lint-typescript row. The body is in lib/pre-push-replay.ts; the other half is
// ci-pre-push-replay-b.test.ts.
//
// Usage: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test scripts/tests/ci-pre-push-replay.test.ts
// Exit: 0 every row behaves as stated, non-zero otherwise (node:test).

import { defineReplay } from "./lib/pre-push-replay.ts";

defineReplay("a");
