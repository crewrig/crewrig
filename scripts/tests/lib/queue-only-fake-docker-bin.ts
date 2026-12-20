// queue-only-fake-docker-bin.ts — the source of the fake `docker` executable of the container-mode tests of `ci:queue-only`
// (spec 0279 R24(i)). queue-only-fake-docker.ts writes it to `bin/docker`; it answers from `scenario.json` and logs each
// call to `calls.jsonl` of its root directory. Plain Node, no import: it runs as a separate process.

export const FAKE = String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const sc = JSON.parse(fs.readFileSync(path.join(root, "scenario.json"), "utf8"));
const log = path.join(root, "calls.jsonl");
const a = process.argv.slice(2);
const env = {};
for (const k of Object.keys(process.env))
  if (k === "DOCKER_DEFAULT_PLATFORM" || k.startsWith("GIT_") || k.startsWith("CREWRIG_")) env[k] = process.env[k];
const rec = { argv: a, env, time: Date.now() };
if (a[0] === "build") rec.stdin = fs.readFileSync(0, "utf8");
fs.appendFileSync(log, JSON.stringify(rec) + "\n");
const reply = (code, out) => { if (out) process.stdout.write(out); process.exit(code); };
const sub = a[0] === "image" ? "image" : a[0];
if (sub === "info") reply(sc.infoExit ?? 0, sc.infoExit ? "Cannot connect to the Docker daemon\n" : "");
if (sub === "image") reply(sc.imagePresent ? 0 : 1, "");
if (sub === "build") reply(sc.buildExit ?? 0, sc.buildExit ? "ERROR: failed to solve\n" : "");
if (sub === "run") {
  fs.writeFileSync(path.join(root, "run-started"), "1");
  const held = Date.now() + 15000;
  while (sc.runHold && !fs.existsSync(path.join(root, "release")) && Date.now() < held)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  reply(sc.runExit ?? 0, sc.runExit ? "docker: image cannot start\n" : "");
}
if (sub !== "exec") reply(0, "");
let i = 1;
while (a[i].startsWith("-")) i += 2;
const cmd = a.slice(i + 1);
if (cmd[0] === "git") {
  let j = 1;
  while (cmd[j] === "-c") j += 2;
  const g = (sc.git ?? {})[cmd[j]] ?? {};
  if (cmd[j] === "diff") reply(0, (sc.conflictFiles ?? []).join("\n") + "\n");
  reply(g.code ?? 0, g.out ?? "");
}
if (cmd.includes("npm")) reply(sc.npmExit ?? 0, "");
const id = cmd[cmd.length - 1].replace(/^ci:/, "");
const r = (sc.exec ?? {})[id] ?? {};
if (r.hang) {
  fs.writeFileSync(path.join(root, "hang-started"), id);
  const end = Date.now() + 15000;
  const timer = setInterval(() => {
    const seen = fs.readFileSync(log, "utf8").split("\n").some((l) => l.includes('"argv":["rm"'));
    if (seen || Date.now() > end) { clearInterval(timer); process.exit(137); }
  }, 30);
} else reply(r.code ?? 0, r.out ?? "");
`;
