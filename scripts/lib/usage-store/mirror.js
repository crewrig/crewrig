// mirror.js — the R10-R14/R27 mirror write path (spec 0207 PLAN v3 step 7),
// and the only module in this tree that imports mcp.js.
//
// resolveWing() is the seven-rule cascade (PLAN v3-F3's remedy). Only rule 4
// (git-common-dir, the live checkout) writes the on-disk memo under
// <root>/cache/ — its answer cannot go stale while the directory exists.
// Named edit 6 (plan/1170#3 review) narrows this from the plan text's
// "rules 4, 5 and 7 write the memo": a git-common-dir-ancestor or
// basename-fallback answer persisted to disk would replay stale once the
// removed project root reappears or a non-repository path is later
// `git init`ed. Rule 6 (process-cwd) is a property of the writing process
// rather than of the record and is never memoized in any form.
//
// Every mirror path READS the sidecar a record's journal write already
// resolved and linked (journal.js 3(e')) — none re-derives (v2-F1). The
// only case that derives instead of reading is a missing or unparseable
// sidecar, repaired via readOrRepairSidecar() using rename(2) over the
// existing path (named edit 3 from the plan/1170#3 review) rather than
// journal.js's own temp+linkSync primitive, because the path may already
// exist and be torn.

'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const layout = require('./layout');
const mcp = require('./mcp');

function envMs(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) ? n : def;
}

// envInt(name, def) — same shape as envMs() above, for a plain integer
// count (the tool-error breaker threshold) rather than a millisecond
// duration, hence a distinct helper.
function envInt(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  return Number.isFinite(n) ? n : def;
}

// --- Wing resolution (7a) ----------------------------------------------------

const inProcessWingCache = new Map();

function readJsonSafe(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return null;
  }
}

function writeWingMemo(projectRoot, wingInfo) {
  const memoPath = layout.wingMemo(projectRoot);
  fs.mkdirSync(path.dirname(memoPath), { recursive: true });
  const tmp = `${memoPath}.${process.pid}.${process.hrtime.bigint()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ wing: wingInfo.wing, wingDerivation: wingInfo.wingDerivation }));
  fs.renameSync(tmp, memoPath);
}

// The version root (this file sits in scripts/lib/usage-store): the working directory of the git probe below, so no
// lookup of a relative name can land in the caller's directory.
const VERSION_ROOT = path.resolve(__dirname, '..', '..', '..');

function isExecutableFile(file) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch (err) {
    return false;
  }
}

// gitOnPath() — git's absolute path, found over the ABSOLUTE PATH entries only (the pattern of prune-interpreter.ts
// onPath() and mempalace-python.ts findOnPath()). A bare `git` is searched on Windows in the child's working directory
// before PATH, so a git.exe in an untrusted checkout would run, and a relative PATH entry names a directory that depends
// on the caller. Undefined when no absolute entry holds git: the probe then answers null, as a failed spawn did.
function gitOnPath() {
  const win = process.platform === 'win32';
  const p = win ? path.win32 : path.posix;
  const key = Object.keys(process.env).find((k) => (win ? k.toUpperCase() === 'PATH' : k === 'PATH'));
  const dirs = (key === undefined ? '' : process.env[key] || '').split(win ? ';' : ':');
  const names = win ? ['git.exe'] : ['git'];
  for (const dir of dirs) {
    if (dir === '' || !p.isAbsolute(dir)) continue;
    // path.win32.isAbsolute() also accepts a rooted '\planted' with no drive, which resolves against the caller's drive.
    if (win && !/^(?:[A-Za-z]:[\\/]|\\\\)/.test(dir)) continue;
    for (const name of names) {
      const file = p.join(dir, name);
      if (isExecutableFile(file)) return file;
    }
  }
  return undefined;
}

// gitCommonDirWing(dir) — `git -C <dir> rev-parse --path-format=absolute
// --git-common-dir`, then `basename(dirname(realpath(commonDir)))`. Returns
// null (never throws) when `dir` is not inside a git working tree, or when git
// is not on PATH.
function gitCommonDirWing(dir) {
  const git = gitOnPath();
  if (git === undefined) return null;
  let out;
  try {
    out = execFileSync(
      git,
      ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { cwd: VERSION_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
  } catch (err) {
    return null;
  }
  let real;
  try {
    real = fs.realpathSync(out);
  } catch (err) {
    real = out;
  }
  return path.basename(path.dirname(real));
}

// nearestExistingAncestor(p) — walks dirname(p) upward until an existing
// directory is found, stopping at the filesystem root (which always
// exists on a POSIX host).
function nearestExistingAncestor(p) {
  let cur = p;
  for (;;) {
    if (fs.existsSync(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return cur;
    cur = parent;
  }
}

function isUsableProjectRoot(projectRoot) {
  return (
    typeof projectRoot === 'string' &&
    projectRoot.length > 0 &&
    projectRoot !== 'unknown' &&
    path.isAbsolute(projectRoot)
  );
}

function resolveWing(projectRoot) {
  // 1. CREWRIG_USAGE_WING — the documented organization override.
  const override = process.env.CREWRIG_USAGE_WING;
  if (override) {
    return { wing: override, wingDerivation: 'env-override' };
  }

  if (!isUsableProjectRoot(projectRoot)) {
    // 6. process-cwd — the writing process's own cwd, never memoized.
    const wing = gitCommonDirWing(process.cwd());
    if (wing) {
      return { wing, wingDerivation: 'process-cwd' };
    }
    return { wing: 'unknown', wingDerivation: 'unknown-residual' };
  }

  // 2. in-process map
  if (inProcessWingCache.has(projectRoot)) {
    return inProcessWingCache.get(projectRoot);
  }

  // 3. on-disk memo
  const memoed = readJsonSafe(layout.wingMemo(projectRoot));
  if (memoed && typeof memoed.wing === 'string' && typeof memoed.wingDerivation === 'string') {
    const result = { wing: memoed.wing, wingDerivation: memoed.wingDerivation };
    inProcessWingCache.set(projectRoot, result);
    return result;
  }

  let result = null;
  if (fs.existsSync(projectRoot)) {
    // 4. live checkout
    const wing = gitCommonDirWing(projectRoot);
    if (wing) result = { wing, wingDerivation: 'git-common-dir' };
  } else {
    // 5. nearest existing ancestor
    const ancestor = nearestExistingAncestor(projectRoot);
    const wing = gitCommonDirWing(ancestor);
    if (wing) result = { wing, wingDerivation: 'git-common-dir-ancestor' };
  }

  if (!result) {
    // 7. basename-fallback
    result = { wing: path.basename(path.resolve(projectRoot)), wingDerivation: 'basename-fallback' };
  }

  // Named edit 6 (plan/1170#3 review): the on-disk memo is written ONLY for
  // the live-checkout derivation (git-common-dir) — its answer cannot go
  // stale while the directory exists. git-common-dir-ancestor and
  // basename-fallback answers are NOT persisted to <root>/cache/: a removed
  // project root that later reappears, or a non-repository path later
  // `git init`ed, must be re-asked rather than replay a stale on-disk
  // answer. The in-process Map still caches every derivation (rule 2), since
  // that cache dies with the process and carries no cross-invocation
  // staleness risk.
  if (result.wingDerivation === 'git-common-dir') {
    writeWingMemo(projectRoot, result);
  }
  inProcessWingCache.set(projectRoot, result);
  return result;
}

// --- Slimming (7b) -----------------------------------------------------------

// slim(record) — for kind:'captured', delete raw and externalize it (R11);
// for kind:'uncaptured', return the record unchanged (R27 — the schema
// forbids both fields on that kind, blocks B/D of
// schemas/usage-record/v1.schema.json).
function slim(record) {
  if (record.kind !== 'captured') {
    return record;
  }
  const { raw, ...rest } = record;
  const cli = record.provenance.cli;
  const per = layout.period(record);
  return {
    ...rest,
    rawStatus: 'externalized',
    rawRef: `${cli}/${per}#${record.recordId}`,
  };
}

// --- Sidecar read-or-repair (used by catchUp()/reconcile() only) -----------

// readOrRepairSidecar(...) — read the sidecar; a missing or unparseable one
// is derived once with resolveWing() and repaired with rename(2) over the
// existing path (atomic replace either way, whether the path was absent or
// torn) — never journal.js's own temp+linkSync, whose EEXIST tolerance
// cannot repair a file that already exists but is corrupt.
function readOrRepairSidecar(cli, per, recordId, record) {
  const sidecarPath = layout.wingSidecar(cli, per, recordId);
  const parsed = readJsonSafe(sidecarPath);
  if (parsed && typeof parsed.wing === 'string' && typeof parsed.wingDerivation === 'string') {
    return { wing: parsed.wing, wingDerivation: parsed.wingDerivation };
  }

  const wingInfo = resolveWing(record.identity.projectRoot);
  const payload = {
    wing: wingInfo.wing,
    wingDerivation: wingInfo.wingDerivation,
    projectRoot: record.identity.projectRoot,
    resolvedAt: new Date().toISOString(),
  };
  fs.mkdirSync(layout.tmpDir(), { recursive: true });
  const tmp = path.join(layout.tmpDir(), `.${recordId}.wing-repair.${process.pid}.${process.hrtime.bigint()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, sidecarPath);
  return wingInfo;
}

// --- Write-time hand-off (7c) -------------------------------------------

// Write-time pacing (spec 0207 R13(a), (b)). Constants, not environment
// variables (spec 0319 R6); catchUp() takes the first two as options, for the
// tests alone. TIMEOUT_STAMP is what the unreachable stamp holds after a call
// that got no answer in time.
const WRITE_PAUSE_FACTOR = 3;
const WRITE_DRAIN_LIMIT_MS = 600000;
const TIMEOUT_BACKOFF_MS = 120000;
const TIMEOUT_STAMP = 'timeout';

// onWrite(record, entryPath, wingInfo) — journal.js 3(f) calls this
// immediately after the entry and sidecar are both linked. In order and
// nothing else: absent token file ⇒ return immediately, no marker, no
// stamp read, no spawn, no probe, not one byte under <root>/mirror/;
// present ⇒ one pending marker, then a detached catch-up unless an
// unreachable stamp younger than its window forbids it, or CREWRIG_USAGE_MIRROR=0
// does. The window is CREWRIG_USAGE_MIRROR_BACKOFF_MS, or 2 minutes when the
// stamp records a call that timed out, whichever is shorter.
//
// The detached spawn (`process.execPath` on this module, mirror.js) passes
// `--from-write`, which keeps catchUp() on its original NON-BLOCKING single lock attempt (contended ⇒ `{ ran: false }`
// immediately — another child already holds the lock and the next write's
// spawn will retry). Whichever child DOES acquire the lock drains pending/
// in a loop (drainPending(), below) rather than a single pass, so markers
// created by sibling writes while it runs are not stranded for "the next
// write" to pick up. That drain is paced at write time (spec 0207 R13(a)): a
// pause of three times each call, a stop at the first call that gets no answer,
// cannot reach the daemon or is refused by it, and a stop at 10 minutes in all;
// what is left stays pending for the next write or for the explicit command.
// An operator or CI invocation of `usage-mirror.ts` WITHOUT `--from-write` is
// treated as explicit (catchUp({ explicit: true })): on a contended lock it waits with bounded
// polling instead of giving up (see acquireLockWaiting()), and it attempts
// every pending marker while the daemon answers (spec 0207 R13(c)).
function onWrite(record, entryPath, wingInfo) {
  if (!fs.existsSync(mcp.tokenPath())) {
    return;
  }

  const cli = record.provenance.cli;
  const per = layout.period(record);
  const recordId = record.recordId;

  const marker = layout.pendingMarker(cli, per, recordId);
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  try {
    fs.closeSync(fs.openSync(marker, 'wx'));
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }

  const backoffMs = envMs('CREWRIG_USAGE_MIRROR_BACKOFF_MS', 600000);
  let stampAge = Infinity;
  let stampText = '';
  try {
    stampAge = Date.now() - fs.statSync(layout.unreachableStamp()).mtimeMs;
    stampText = fs.readFileSync(layout.unreachableStamp(), 'utf8').trim();
  } catch (err) {
    // no stamp — not backed off
  }
  // A busy daemon (a call that timed out) is retried after 2 minutes at most;
  // an empty stamp keeps the configured delay.
  const windowMs = stampText === TIMEOUT_STAMP ? Math.min(TIMEOUT_BACKOFF_MS, backoffMs) : backoffMs;
  if (stampAge < windowMs) {
    return;
  }

  if (process.env.CREWRIG_USAGE_MIRROR === '0') {
    return;
  }

  // `process.execPath` on this module: no `bash`, no shell, so the spawn works on Windows. The module is shipped in an
  // archive, unlike scripts/usage-mirror.ts, and the node flag is the one the task-form wrapper gives it. The error
  // listener (attached before unref) and the try/catch keep a failed spawn from ever changing the outcome of the write:
  // the pending marker written above is the recovery.
  try {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', __filename, '--from-write'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
  } catch (err) {
    // a synchronous spawn failure is swallowed for the same reason
  }
}

// --- Locking (mirror.lock — same shape as journal.js's drain.lock) --------

function tryAcquireLock(lockFile, staleMs) {
  fs.mkdirSync(path.dirname(lockFile), { recursive: true });
  try {
    fs.closeSync(fs.openSync(lockFile, 'wx'));
    return true;
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  let age = Infinity;
  try {
    age = Date.now() - fs.statSync(lockFile).mtimeMs;
  } catch (err) {
    return true; // the lock vanished between our openSync and this statSync
  }
  if (age <= staleMs) {
    return false; // a live peer holds it
  }
  try {
    fs.unlinkSync(lockFile);
  } catch (err) {
    // raced away — fine
  }
  try {
    fs.closeSync(fs.openSync(lockFile, 'wx'));
    return true;
  } catch (err) {
    return false; // another process won the retry
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// refreshLock(lockFile) — moves the lock's modification time to now. A live
// catch-up does this after each call and during each pause, so that a peer
// never takes its lock over as stale (see tryAcquireLock()).
function refreshLock(lockFile) {
  try {
    const now = new Date();
    fs.utimesSync(lockFile, now, now);
  } catch (err) {
    // the lock is already gone — nothing left to keep alive
  }
}

// pauseKeepingLock(ms, lockFile, staleMs) — sleeps for ms, refreshing the lock
// in slices of at most half its staleness limit, so that a pause longer than
// that limit never lets the lock look stale.
async function pauseKeepingLock(ms, lockFile, staleMs) {
  const slice = Math.max(1, Math.min(1000, Math.floor(staleMs / 2)));
  for (let left = ms; left > 0; left -= slice) {
    refreshLock(lockFile);
    await sleep(Math.min(slice, left));
  }
}

// acquireLockWaiting(lockFile, staleMs, waitMs) — the explicit entrypoint's
// bounded-polling counterpart to tryAcquireLock(): retries every 100ms until
// the lock is acquired or waitMs elapses. A live peer refreshes its lock after
// each call and during each pause, so the staleness check reclaims only the
// lock of a holder that has died; a peer still draining is waited for. catchUp()
// defaults waitMs to staleMs (15 minutes), which covers the 10-minute limit of
// a write-time drain. Giving up returns false, and the explicit run then exits 1
// (spec 0207 R13(c)). A pathological repeat steal-race (tryAcquireLock()'s own
// single retry-after-unlink loses again on every single poll) can also end the
// wait early.
async function acquireLockWaiting(lockFile, staleMs, waitMs) {
  const pollMs = 100;
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (tryAcquireLock(lockFile, staleMs)) return true;
    if (Date.now() >= deadline) return false;
    await sleep(Math.min(pollMs, Math.max(0, deadline - Date.now())));
  }
}

// touchUnreachableStamp(timedOut) — an empty stamp for a failure to reach the
// daemon, and TIMEOUT_STAMP for a call that got no answer in time (onWrite()).
function touchUnreachableStamp(timedOut) {
  const stampPath = layout.unreachableStamp();
  fs.mkdirSync(path.dirname(stampPath), { recursive: true });
  fs.writeFileSync(stampPath, timedOut ? `${TIMEOUT_STAMP}\n` : '');
}

function clearUnreachableStamp() {
  try {
    fs.unlinkSync(layout.unreachableStamp());
  } catch (err) {
    // already absent
  }
}

// --- Catch-up (7d) -----------------------------------------------------------

// A filesystem with coarse mtime resolution (e.g. FAT32's ~2s granularity)
// can tie-break a touch against a same-tick creation, falling back to
// readdir order for that one comparison. Self-healing: a touched marker's
// mtime keeps advancing relative to untouched ones on every subsequent
// failure, so this delays convergence by at most a pass or two — it does
// not reopen D1h's "forever" failure mode.
function markerMtimeMs(cli, per, recordId) {
  try {
    return fs.statSync(layout.pendingMarker(cli, per, recordId)).mtimeMs;
  } catch (err) {
    return Infinity;
  }
}

function listMarkers(root) {
  const out = [];
  let clis;
  try {
    clis = fs.readdirSync(root);
  } catch (err) {
    return out;
  }
  for (const cli of clis) {
    const cliDir = path.join(root, cli);
    let periods;
    try {
      periods = fs.readdirSync(cliDir);
    } catch (err) {
      continue;
    }
    for (const per of periods) {
      const perDir = path.join(cliDir, per);
      let ids;
      try {
        ids = fs.readdirSync(perDir);
      } catch (err) {
        continue;
      }
      for (const recordId of ids) {
        out.push({ cli, per, recordId });
      }
    }
  }
  // Ascending by pending-marker mtime: a marker whose mtime was bumped by
  // touchPendingMarkerMtime() (a prior tool-error) sorts behind the rest of
  // the backlog on this and later catch-up passes, instead of occupying
  // the head of readdir order forever (see markerMtimeMs() above).
  out.sort((a, b) => markerMtimeMs(a.cli, a.per, a.recordId) - markerMtimeMs(b.cli, b.per, b.recordId));
  return out;
}

// touchPendingMarkerMtime(cli, per, recordId) — best-effort: bumps a
// failing record's pending marker to the current time so listMarkers()'s
// ascending sort deprioritizes it behind the rest of the backlog on the
// next catch-up pass. Wrapped in try/catch: a racing prune or an already
// vanished marker must not throw.
function touchPendingMarkerMtime(cli, per, recordId) {
  try {
    const now = new Date();
    fs.utimesSync(layout.pendingMarker(cli, per, recordId), now, now);
  } catch (err) {
    // best-effort — a racing prune or a vanished marker is not our problem
  }
}

async function mirrorOneMarker(cli, per, recordId) {
  const entryPath = layout.journalEntry(cli, per, recordId);
  const record = readJsonSafe(entryPath);
  if (!record) {
    // The entry is gone — most likely a prune raced ahead of this catch-up.
    // The prune owns removing this marker; leave it for the prune to find.
    return { stop: false, kind: 'missing-entry' };
  }

  const wingInfo = readOrRepairSidecar(cli, per, recordId, record);
  const result = await mcp.addDrawer({
    wing: wingInfo.wing,
    room: 'usage-records',
    content: JSON.stringify(slim(record)),
    source_file: entryPath,
    added_by: `crewrig-usage-store/${wingInfo.wingDerivation}`,
  });

  if (!result.ok) {
    if (result.kind === 'tool-error') {
      // A per-record failure (R13): log and continue, leaving the marker in
      // pending/ for the next catch-up, but deprioritize it (bump its
      // marker's mtime) so a chronically-failing record does not occupy
      // the head of the next pass's ascending-mtime order forever (see
      // listMarkers()/markerMtimeMs() above). walkPending() counts
      // consecutive tool-error outcomes to drive its breaker.
      console.error(`usage-store mirror: ${cli}/${per}/${recordId} failed: ${result.message || 'unknown error'}`);
      touchPendingMarkerMtime(cli, per, recordId);
      return { stop: false, kind: 'tool-error' };
    }
    if (result.kind === 'transport') {
      touchUnreachableStamp(result.timedOut === true);
      return { stop: true, kind: 'transport' };
    }
    // tool-unavailable, or any kind added later (mcp.js header): the daemon
    // answered but cannot serve the tool at all, so every later call would
    // fail the same way. Stop the pass after this one call, without the
    // stamp — the daemon is reachable. Only tool-error continues, so an
    // unknown kind is bounded by default.
    console.error(
      `usage-store mirror: MemPalace cannot serve mempalace_add_drawer (${result.message || 'unknown error'}) — ` +
        `stopping this pass; ${cli}/${per}/${recordId} and every later marker stay pending.`
    );
    return { stop: true, kind: 'tool-unavailable' };
  }

  clearUnreachableStamp();
  const pendingPath = layout.pendingMarker(cli, per, recordId);
  const mirroredPath = layout.mirroredMarker(cli, per, recordId);
  fs.mkdirSync(path.dirname(mirroredPath), { recursive: true });
  try {
    fs.renameSync(pendingPath, mirroredPath);
  } catch (err) {
    // a racing process already moved it — the drawer exists either way
  }
  return { stop: false, kind: 'success' };
}

// walkPending(run) — one pass over the current pending/ backlog. Beyond the
// existing per-call `stop` signal (a stamped `transport` failure, or a
// `tool-unavailable` answer), this tracks a running count of CONSECUTIVE
// `tool-error` outcomes and trips a breaker once it reaches
// CREWRIG_USAGE_MIRROR_TOOL_ERROR_BREAKER (default 5): a chronically
// failing backlog would otherwise cost one call per record, every pass,
// forever. The counter resets on any non-tool-error outcome (success
// included), so only a genuine RUN of failures trips it.
//
// After each call the lock is refreshed. A write-time run (run.pace set,
// spec 0207 R13(a)) also pauses for pace.pauseFactor times the duration of
// that call, the stopping call included, and it reports that the whole drain
// must end: at any stopping call (a timeout, a daemon that cannot be reached,
// or one that cannot serve the call), or once the drain's deadline has passed.
// Returns true in those cases. Otherwise false: an explicit run ends its pass
// at a stopping call and drainPending() decides by progress, as before.
async function walkPending(run) {
  const { pace } = run;
  const markers = listMarkers(layout.mirrorPendingRoot());
  const threshold = envInt('CREWRIG_USAGE_MIRROR_TOOL_ERROR_BREAKER', 5);
  let consecutiveToolErrors = 0;
  for (const m of markers) {
    if (pace && Date.now() >= pace.deadline) return true;
    const started = Date.now();
    const r = await mirrorOneMarker(m.cli, m.per, m.recordId);
    const callMs = Date.now() - started;
    refreshLock(run.lockFile);
    if (pace) await pauseKeepingLock(callMs * pace.pauseFactor, run.lockFile, run.staleMs);
    if (r.stop) return pace !== null;
    if (r.kind === 'tool-error') {
      consecutiveToolErrors += 1;
      if (consecutiveToolErrors >= threshold) {
        console.error(
          `usage-store mirror: breaker tripped after ${threshold} consecutive tool-error answers — stopping this pass early.`
        );
        break;
      }
    } else {
      consecutiveToolErrors = 0;
    }
  }
  return false;
}

// drainPending(run) — repeats walkPending(run) until pending/ is empty, a pass
// makes no progress (an explicit run's stopping failure, OR the tool-error
// breaker tripping, breaks walkPending() early), or walkPending() ends the whole
// drain (a write-time stopping call, or the limit). A breaker-triggered stop is
// still compatible with the `after >= before ⇒ stop` progress check below: every
// record that succeeded before the breaker tripped moved from pending/ to mirrored/,
// so `after < before` unless literally zero records succeeded that pass — in which case stopping is
// correct anyway, since another pass would only repeat the same run of failures.
// This is what lets the lock's winner — write-time detached child or explicit run
// alike — absorb markers created by sibling writes while it was working, instead
// of leaving them for "the next write" to spawn a fresh catch-up for.
async function drainPending(run) {
  for (;;) {
    const before = listMarkers(layout.mirrorPendingRoot()).length;
    if (before === 0) return;
    if (await walkPending(run)) return;
    const after = listMarkers(layout.mirrorPendingRoot()).length;
    if (after === 0 || after >= before) return;
  }
}

// catchUp(opts) — opts.explicit (default false) distinguishes the two
// callers documented at onWrite() above:
//   - explicit: false (write-time detached spawn, `--from-write`) — a
//     single non-blocking lock attempt; contended ⇒ `{ ran: false }`
//     immediately, the peer already in progress owns the drain. The drain is
//     paced (WRITE_PAUSE_FACTOR, WRITE_DRAIN_LIMIT_MS; opts.pauseFactor and
//     opts.drainLimitMs override them for the tests only).
//   - explicit: true (operator/CI run of usage-mirror.ts with no flag, or
//     `--reconcile`) — waits on a contended lock (acquireLockWaiting())
//     instead of giving up, and is not paced: every marker pending at call
//     time is attempted while the daemon answers.
// Either way the lock is refreshed after each call (see refreshLock()), so a
// drain that runs long is never taken over as stale. The result carries
// `pending`, the number of markers left, when the drain ran.
async function catchUp(opts) {
  const explicit = !!(opts && opts.explicit);
  const lockFile = layout.lockPath('mirror');
  const staleMs = envMs('CREWRIG_USAGE_MIRROR_LOCK_STALE_MS', 900000);

  const acquired = explicit
    ? await acquireLockWaiting(lockFile, staleMs, envMs('CREWRIG_USAGE_MIRROR_WAIT_MS', staleMs))
    : tryAcquireLock(lockFile, staleMs);
  if (!acquired) {
    return { ran: false };
  }
  try {
    const pace = explicit
      ? null
      : {
          pauseFactor: opts && opts.pauseFactor !== undefined ? opts.pauseFactor : WRITE_PAUSE_FACTOR,
          deadline: Date.now() + (opts && opts.drainLimitMs !== undefined ? opts.drainLimitMs : WRITE_DRAIN_LIMIT_MS),
        };
    await drainPending({ lockFile, staleMs, pace });
    return { ran: true, pending: listMarkers(layout.mirrorPendingRoot()).length };
  } finally {
    try {
      fs.unlinkSync(lockFile);
    } catch (err) {
      // already gone
    }
  }
}

// --reconcile: recompute pending = entries − mirrored over the WHOLE
// journal (O(journal), user-triggered, never automatic), then run the
// ordinary catch-up. Because each entry's wing is read from its sidecar,
// this re-mirrors into the SAME wing after mirror/ or cache/ is lost —
// therefore the same content-addressed drawer id, therefore
// already_exists, therefore N drawers, not 2N.
function recreatePendingMarkers() {
  const journalRoot = layout.journalRoot();
  let clis;
  try {
    clis = fs.readdirSync(journalRoot);
  } catch (err) {
    return;
  }
  for (const cli of clis) {
    const cliDir = path.join(journalRoot, cli);
    let periods;
    try {
      periods = fs.readdirSync(cliDir);
    } catch (err) {
      continue;
    }
    for (const per of periods) {
      const perDir = path.join(cliDir, per);
      let names;
      try {
        names = fs.readdirSync(perDir);
      } catch (err) {
        continue;
      }
      for (const name of names) {
        if (!layout.isEntry(name)) continue;
        const recordId = layout.entryToRecordId(name);
        if (fs.existsSync(layout.mirroredMarker(cli, per, recordId))) continue;
        const pendingPath = layout.pendingMarker(cli, per, recordId);
        fs.mkdirSync(path.dirname(pendingPath), { recursive: true });
        try {
          fs.closeSync(fs.openSync(pendingPath, 'wx'));
        } catch (err) {
          if (err.code !== 'EEXIST') throw err;
        }
      }
    }
  }
}

async function reconcile(opts) {
  recreatePendingMarkers();
  return catchUp(opts);
}

module.exports = {
  resolveWing,
  slim,
  onWrite,
  catchUp,
  reconcile,
  readOrRepairSidecar,
};

if (require.main === module) {
  const args = process.argv.slice(2);
  // `--from-write` marks the write-time detached spawn (see onWrite() above);
  // its absence means an operator or CI invocation, treated as explicit.
  const explicit = !args.includes('--from-write');
  const run = () => (args.includes('--reconcile') ? reconcile({ explicit }) : catchUp({ explicit }));
  run()
    .then((result) => {
      if (result && result.ran === false) {
        if (explicit) {
          // Giving up on the lock is a failure of an explicit run (spec 0207 R13(c)).
          process.exitCode = 1;
          console.log('usage-store mirror: gave up waiting for the catch-up lock — a peer still holds it.');
        } else {
          console.log('usage-store mirror: another process already holds the catch-up lock — skipped.');
        }
        return;
      }
      const left = result && result.pending ? result.pending : 0;
      console.log(
        left > 0
          ? `usage-store mirror: catch-up stopped with ${left} record(s) still pending.`
          : 'usage-store mirror: catch-up complete.'
      );
    })
    .catch((err) => {
      console.error(`FATAL: ${err.message}`);
      process.exit(1);
    });
}
