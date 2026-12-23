// org-hook-spy.ts — a preload that records what the organization hook runner does in its own process (spec 0324 R9):
// one line for every file-system call on a path under WATCHED_DIR, every non-builtin module hooks/org-hook-runner.cjs
// requires, every process spawned and every call of process.exit, appended to SPY_LOG.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SHIM = path.join(ROOT, "hooks", "org-hook-runner.cjs");

const SOURCE = `const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const child = require("node:child_process");
const { SPY_LOG, WATCHED_DIR } = process.env;
const append = fs.appendFileSync;
let busy = false;
const note = (line) => {
  if (busy) return;
  busy = true;
  append(SPY_LOG, line + "\\n");
  busy = false;
};
const wrap = (object, name, label, watch) => {
  const real = object[name];
  if (typeof real !== "function") return;
  object[name] = Object.assign(function (...args) {
    if (!watch || (typeof args[0] === "string" && path.resolve(args[0]).startsWith(WATCHED_DIR))) {
      note(label + " " + name + " " + String(args[0]));
    }
    return real.apply(this, args);
  }, real);
};
for (const name of ["readFileSync", "readFile", "openSync", "open", "readdirSync", "readdir", "statSync", "stat",
  "lstatSync", "lstat", "existsSync", "accessSync", "realpathSync", "opendirSync", "createReadStream"]) {
  wrap(fs, name, "read", true);
  wrap(fs.promises, name, "read", true);
}
wrap(child, "spawn", "spawn", false);
wrap(process, "exit", "exit", false);
const load = Module._load;
Module._load = function (request, parent, ...rest) {
  if (parent && parent.filename === ${JSON.stringify(SHIM)}) note("require " + request);
  return load.call(this, request, parent, ...rest);
};
`;

/** Write the preload under `dir` and return its path, for `node --require`. */
export function writeSpy(dir: string): string {
  const file = path.join(dir, "spy.cjs");
  fs.writeFileSync(file, SOURCE);
  return file;
}
