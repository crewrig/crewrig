const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// require() throws a raw MODULE_NOT_FOUND stack trace when a lint dependency
// isn't installed (spec 0225 requirement 2) — wrap each one so a fresh
// checkout gets one actionable line naming the missing module and the
// bootstrap command, instead of a Node.js stack trace.
function requireLintDependency(moduleName) {
    try {
        // test-select: loads package-lock.json
        return require(moduleName);
    } catch (err) {
        if (err.code !== 'MODULE_NOT_FOUND') {
            // Not a missing-dependency failure (e.g. the installed package
            // itself is broken) — surface the real error rather than
            // misreporting it as "missing" (pr-reviewer finding i1-F1).
            throw err;
        }
        console.error(`[ERROR] Missing dependency '${moduleName}', required by scripts/lib/spec-linter.js.`);
        console.error(`Run: task lint-bootstrap  (installs js-yaml, semver, and markdownlint-cli)`);
        process.exit(1);
    }
}

const yaml = requireLintDependency('js-yaml');
const semver = requireLintDependency('semver');

// Spec 0273 R8-R10: a spec or delta file larger than this many bytes draws a [WARN] line when it is
// also larger than its copy at the merge base (run()). Advisory: it never changes the exit code.
const SPEC_SIZE_WARN_BYTES = 40960;
const STATUS_ENUM = ['draft', 'approved', 'implemented', 'archived', 'superseded'];
const COMPLEXITY_ENUM = ['trivial', 'small', 'standard', 'large'];
const INTERACTION_MODE_ENUM = ['FULL', 'INTERMEDIATE', 'MINIMAL', 'AUTO'];

const ORIGINAL_HEADINGS = ['## Intent', '## Requirements', '## Scenarios', '## Out of scope', '## Open questions'];
const DELTA_HEADINGS = ['## ADDED', '## MODIFIED', '## REMOVED'];

const LEAKED_SCAFFOLDING_REGEX = /<\/?(?:content|invoke|tool_call|thought|tool_use|function_call|tool_result|tool_response)\b[^>]*>/i;

function globSpecs(targetPath) {
    const result = [];
    if (fs.existsSync(targetPath)) {
        const stat = fs.statSync(targetPath);
        if (stat.isFile()) {
            if (targetPath.endsWith('.md')) {
                result.push(targetPath);
            }
        } else if (stat.isDirectory()) {
            const files = fs.readdirSync(targetPath, { withFileTypes: true });
            for (const file of files) {
                const fullPath = path.join(targetPath, file.name);
                if (file.isDirectory()) {
                    result.push(...globSpecs(fullPath));
                } else if (file.name.endsWith('.md') && file.name !== '_template.md' && file.name !== 'README.md') {
                    result.push(fullPath);
                }
            }
        }
    } else {
        // It might be a glob or exact path. Let's just return it and let markdownlint fail if missing.
        // Actually, if it's explicitly passed and doesn't exist, we'll try treating it as a glob.
        // For simplicity, we just use Node's simple glob. 
        // We'll let bash globbing expand process.argv.
    }
    return result;
}

// loadCorePathsManifest() — reads .crewrig/core-paths.txt and returns its
// entries as { path, policy } objects. Mirrors the parsing rules in
// scripts/check-core-paths.ts:41-54: blank/`#` lines are skipped, the path is
// the first whitespace-delimited field, the policy is the next token
// (defaulting to `strict`). A missing manifest resolves to an empty list
// rather than throwing, so a checkout without the file still lints normally.
function loadCorePathsManifest() {
    const repoDir = process.env.CREWRIG_REPO_DIR || path.join(__dirname, '..', '..');
    const manifestPath = path.join(repoDir, '.crewrig', 'core-paths.txt');

    let content;
    try {
        content = fs.readFileSync(manifestPath, 'utf8');
    } catch (e) {
        return [];
    }

    const entries = [];
    for (const rawLine of content.split('\n')) {
        const line = rawLine.replace(/\r$/, '');
        const trimmed = line.trim();
        if (trimmed === '' || trimmed.startsWith('#')) {
            continue;
        }
        const match = trimmed.match(/^(\S+)(?:\s+(\S+))?/);
        if (!match) {
            continue;
        }
        entries.push({ path: match[1], policy: match[2] || 'strict' });
    }
    return entries;
}

// isExcludedSpecPath(relPath, entries) — true iff the manifest entry whose
// path most closely (longest-prefix match) matches relPath classifies it
// `excluded`. relPath must match exactly, or relPath must sit under the
// entry's path bounded by `/` (so `specs/org2` does not match an entry for
// `specs/org`). This is the R5 mechanism: the caller never hardcodes
// `specs/org` — whatever the manifest classifies `excluded` under `specs/`
// is skipped, today and for any future nested entry.
function isExcludedSpecPath(relPath, entries) {
    const normalized = relPath.split(path.sep).join('/');
    let best = null;
    for (const entry of entries) {
        if (normalized === entry.path || normalized.startsWith(entry.path + '/')) {
            if (!best || entry.path.length > best.path.length) {
                best = entry;
            }
        }
    }
    return best !== null && best.policy === 'excluded';
}

// --- Base-branch status invariant (spec 0109) -------------------------------
// The helpers below give the linter the one thing it previously lacked: a view
// of the change's base branch. They exist to answer a single question — is this
// spec file already present on the base branch? — because that is the
// discriminator spec 0109 R2 names: a spec the change under test introduces is
// legitimately `draft` until its own merge mechanic flips it, while a spec
// already on the base branch carrying `draft` is the contradiction R1 forbids.

// gitCwd — the directory every git invocation in this file runs in, assigned once
// the work tree has been located (see resolveBaseContext). It enforces one
// invariant: **git in this file runs at the repository root** (spec 0109
// delta-03 R14).
//
// A default rather than an argument at each call site, because R15 requires the
// mechanism to be structural. The defect delta-03 fixes existed precisely
// because two path-sensitive invocations — `ls-tree`'s pathspecs and `diff`'s
// output paths — were each written without their author classifying them as
// path-sensitive; from a subdirectory the first returned an empty set and the
// check reported `Linting passed!` on a live violation. A remedy that depends on
// that classification being made correctly next time does not remove the failure
// mode. As a default, an invocation added later inherits the guarantee without
// having to know it exists.
//
// One invocation is necessarily exempt: the one that DISCOVERS the work tree runs
// while this is still `null`, so it resolves against the caller's directory —
// which is what lets it answer which repository the run is about. Pinning it
// would be circular.
let gitCwd = null;

// gitCapture(args, cwd) — run git, capturing both streams. Returns the exit
// status and stdout; never throws and never leaks git's own stderr into the
// linter's output, so callers can probe git freely (including outside a
// repository). `cwd` overrides the module default for a single call; omitting it
// (the normal case) takes `gitCwd`, and `undefined` inherits this process's
// directory — which is what every pre-work-tree and non-repository path does,
// exactly as before this file had a default at all.
function gitCapture(args, cwd) {
    const result = spawnSync('git', args, {
        encoding: 'utf8',
        cwd: cwd !== undefined ? cwd : (gitCwd !== null ? gitCwd : undefined),
    });
    return {
        status: result.status,
        stdout: typeof result.stdout === 'string' ? result.stdout : '',
    };
}

// resolveBaseRef() — the base ref to compare against, resolved exactly as
// the retired scripts/lib/base-ref-resolve.sh did (its TypeScript twin is
// scripts/lib/governance/base-ref.ts) so the repository has one idiom rather than
// two, mirrored here in JS rather than shared by sourcing: `BASE_REF` when
// set, else the first remote matching `crewrig|origin` (falling back to the
// first remote at all) with `/main` appended, falling back to `/develop` when
// `main` does not verify (issue #1214). The linter's positional arguments are
// spec targets, so `BASE_REF` is the only override — that is the one
// difference from the shell sibling.
//
// A BASE_REF ending in `/` (an unexpanded CI variable, e.g. an interpolated
// `github.event.pull_request.base.ref` on a push event) is treated as unset
// rather than handed to git verbatim — git fails closed on a slash-terminated
// ref (issue #1214), which without this normalization surfaced here as the
// `error` return below, hard-failing the whole check (exit 2).
function resolveBaseRef() {
    let ref = process.env.BASE_REF;
    if (ref && ref.endsWith('/')) {
        ref = undefined;
    }
    if (!ref) {
        const remotes = gitCapture(['remote']).stdout.split('\n').map((r) => r.trim()).filter(Boolean);
        const preferred = remotes.find((r) => /crewrig|origin/.test(r)) || remotes[0];
        if (!preferred) {
            return { error: 'no git remote is configured, so no default base ref could be derived' };
        }
        // `main` is the nominal trunk and stays the preferred default; the
        // fallback to `develop` fires ONLY when `main` does not verify —
        // neither verifying is not an error here, `main` is kept regardless
        // so the fetch-retry below produces its usual error message rather
        // than a second silent guess.
        const mainRef = `${preferred}/main`;
        const developRef = `${preferred}/develop`;
        if (gitCapture(['rev-parse', '--verify', mainRef]).status === 0) {
            ref = mainRef;
        } else if (gitCapture(['rev-parse', '--verify', developRef]).status === 0) {
            ref = developRef;
        } else {
            ref = mainRef;
        }
    }

    if (gitCapture(['rev-parse', '--verify', ref]).status === 0) {
        return { ref };
    }

    // Covers fresh CI clones, which are shallow by default.
    const remote = ref.split('/')[0];
    const branch = ref.slice(remote.length + 1);
    if (branch) {
        gitCapture(['fetch', '--depth=50', remote, branch]);
        if (gitCapture(['rev-parse', '--verify', ref]).status === 0) {
            return { ref };
        }
    }

    return { error: `base ref '${ref}' does not resolve and \`git fetch\` did not recover it` };
}

// baseBranchPaths(baseRef, relPaths) — the subset of relPaths that exists on
// baseRef, as a Set. One `git ls-tree` call with the linted paths as pathspecs:
// git reports only the paths it finds, so the returned Set is the intersection
// by construction. R3 is satisfied here — the set comes from the repository at
// check time, never from a recorded list.
function baseBranchPaths(baseRef, relPaths) {
    if (relPaths.length === 0) {
        return new Set();
    }
    const result = gitCapture(['ls-tree', '-r', '-z', '--name-only', baseRef, '--', ...relPaths]);
    if (result.status !== 0) {
        return null;
    }
    return new Set(result.stdout.split('\0').filter(Boolean));
}

// mergeBaseOf(baseRef) — the commit HEAD and baseRef last had in common, as a SHA, or `null`
// when none can be derived (unrelated histories, a clone too shallow to share one). One helper
// for changedPaths and the amendment rules (spec 0009 R15, issue #2573): a checkout of a stale
// merge ref holds the base as it was when the merge was built, so commits the base gained since
// are read at this commit, never at the tip.
function mergeBaseOf(baseRef) {
    const result = gitCapture(['merge-base', baseRef, 'HEAD']);
    const sha = result.stdout.trim();
    return result.status === 0 && sha !== '' ? sha : null;
}

// changedPaths(mergeBaseSha) — the repo-relative paths the change under test
// modifies, as a Set, or `null` when that set cannot be derived. This is the
// discriminator spec 0109 adds on top of presence-on-base: a
// base-branch violation fails the change that CAN cure it (R2 as replaced) and
// is reported non-blocking to every change that cannot (R9).
//
// Derived from the repository at check time, never configured (R11, mirroring
// what R3 already obliges for the set of files examined). Deliberately NOT a
// second environment variable alongside BASE_REF: the value is measurable here,
// and a second variable would have to be provisioned identically in two CI
// engines that already drift on exactly this pair of jobs (issue #709).
//
// The diff is taken against the merge base (mergeBaseOf), rather than a
// two-dot diff against the base tip: against a base that has advanced, the
// two-dot form reports base-only changes as this change's, which is
// MIS-attribution rather than degraded attribution. There is no fallback to it
// for that reason — a `null` here is an honest "unknown", which R11 answers by
// blocking.
//
// The diff compares the merge base to the WORK TREE (no second revision
// argument), so committed, staged and unstaged edits all count. That matches
// what the linter reads: it lints the work tree, so attribution must measure the
// work tree too, or a status corrected but not yet committed would be attributed
// to nobody.
//
// Empty is meaningful and distinct from `null`: an empty set means the tree
// under test introduces nothing relative to the base — which is the state this
// runs in on the base branch's own build, where `HEAD` IS the derived base — and
// R10 answers it by blocking on every offender.
function changedPaths(mergeBaseSha) {
    if (mergeBaseSha === null) {
        return null;
    }
    const diff = gitCapture(['diff', '--name-only', '-z', mergeBaseSha]);
    if (diff.status !== 0) {
        return null;
    }
    return new Set(diff.stdout.split('\0').filter(Boolean));
}

// resolveCurrentBranch() — resolve the branch name of the change under test.
// Checks explicit test override (BRANCH_NAME), local git branch, and CI variables
// (GITHUB_HEAD_REF, CI_MERGE_REQUEST_SOURCE_BRANCH_NAME, GITHUB_REF_NAME, etc.).
function resolveCurrentBranch() {
    if (process.env.BRANCH_NAME && process.env.BRANCH_NAME.trim() !== '') {
        return process.env.BRANCH_NAME.trim();
    }
    const gitBranch = gitCapture(['symbolic-ref', '--short', 'HEAD']);
    if (gitBranch.status === 0 && gitBranch.stdout.trim() !== '') {
        return gitBranch.stdout.trim();
    }
    const gitAbbrev = gitCapture(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (gitAbbrev.status === 0 && gitAbbrev.stdout.trim() !== '' && gitAbbrev.stdout.trim() !== 'HEAD') {
        return gitAbbrev.stdout.trim();
    }
    if (process.env.GITHUB_HEAD_REF && process.env.GITHUB_HEAD_REF.trim() !== '') {
        return process.env.GITHUB_HEAD_REF.trim();
    }
    if (process.env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME && process.env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME.trim() !== '') {
        return process.env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME.trim();
    }
    if (process.env.GITHUB_REF_NAME && process.env.GITHUB_REF_NAME.trim() !== '') {
        return process.env.GITHUB_REF_NAME.trim();
    }
    if (process.env.CI_COMMIT_REF_NAME && process.env.CI_COMMIT_REF_NAME.trim() !== '') {
        return process.env.CI_COMMIT_REF_NAME.trim();
    }
    return '';
}

// resolveBaseContext(files) — decide whether the base-branch status check runs,
// and if so against which paths. Three outcomes, deliberately distinct:
//
//   1. Not inside a git work tree → SKIP, with a notice on stderr. Without a
//      repository there is no "change under test" and so no base branch to be
//      the discriminator; the check has no subject rather than a subject it
//      failed to inspect. This is the tarball/temp-fixture case, never CI —
//      every CI checkout is a git repository.
//   2. Inside a repository, base ref resolves → ENFORCE.
//   3. Inside a repository, base ref does NOT resolve → hard error, exit 2.
//      Fail closed: a repository whose base cannot be resolved is a wiring
//      fault (missing `fetch-depth: 0`, unfetched remote), and passing it as
//      green would restore the "green does not mean checked" defect that spec
//      0109 exists to remove.
//
//      Exit 2 — not the linter's own exit 1 — marks it as an environment fault
//      rather than a lint finding. Scope of that distinction, measured rather
//      than assumed: it is observable only on DIRECT invocation
//      (`node scripts/lib/spec-linter.js` → 2 for this fault, 1 for a lint
//      finding), which is how the regression suite reads it (Case 32) and how a
//      human debugging a base-ref fault reads it. Both CI engines invoke the
//      linter through `task spec:lint`, and Task collapses ANY non-zero command
//      status into its own 201 (measured on Task 3.50.0) — so downstream of the
//      wrapper the two outcomes are indistinguishable by exit code, and the
//      `[ERROR]` line below is what names the fault in the pipeline log. This is
//      unlike check-skill-versions.sh, whose exit 2 does propagate because
//      build.yml invokes it directly; that sibling is the model for the *code*,
//      not evidence of a CI-observable property here.
function resolveBaseContext(files) {
    const toplevel = gitCapture(['rev-parse', '--show-toplevel']);
    if (toplevel.status !== 0 || toplevel.stdout.trim() === '') {
        console.error(
            `[SKIP] Base-branch status check (spec 0109): not inside a git work tree, `
            + `so the base branch of the change under test cannot be determined. `
            + `Specs already on the base branch were NOT checked for 'status: draft', and the size check (spec 0273) did not run.`
        );
        return { enforced: false };
    }
    // Both sides are canonicalized before being compared: git reports the
    // physical work-tree path, so a linted path reached through a symlink
    // (a symlinked checkout, /tmp on macOS) would otherwise resolve "outside"
    // the repository and be silently exempted from the check.
    const repoRoot = fs.realpathSync(toplevel.stdout.trim());

    // From here on, every git invocation runs at the repository root (R14/R15).
    // Assigned immediately after the root is known and before the first
    // path-sensitive read, so resolveBaseRef(), baseBranchPaths(), mergeBaseOf()
    // and changedPaths() are all covered without this line naming any of them —
    // which is the point: the next one is covered too.
    gitCwd = repoRoot;

    const { ref, error } = resolveBaseRef();
    if (error) {
        console.error(`\n[ERROR] Base-branch status check (spec 0109) cannot run: ${error}.`);
        console.error(`        The size check (spec 0273) did not run. Point it at a resolvable ref via the BASE_REF environment variable.`);
        process.exit(2);
    }

    // Only paths inside the work tree can be compared against a tree-ish;
    // anything outside it is not part of the change under test.
    const relPathByFile = new Map();
    for (const file of files) {
        let physical;
        try {
            physical = fs.realpathSync(path.resolve(file));
        } catch (e) {
            // A path that cannot be canonicalized (dangling symlink, symlink
            // loop, unreadable parent directory) is also a path that cannot be
            // read, so it is unlintable rather than merely unresolvable against
            // the base. Report it here, naming the path, and exit on the
            // linter's own exit 1: letting the canonicalization throw instead
            // surfaces an uncaught stack trace, which is fail-closed but not a
            // diagnostic — and the linter's job is to say what is wrong.
            console.error(`\n[ERROR] Cannot resolve linted path: ${file}`);
            console.error(`        ${e.message}`);
            process.exit(1);
        }
        const rel = path.relative(repoRoot, physical).split(path.sep).join('/');
        if (rel === '' || rel.startsWith('../')) continue;
        relPathByFile.set(file, rel);
    }

    // Presence on the base branch for the spec 0109 and 0168 status rules: the tip, as before.
    const basePaths = baseBranchPaths(ref, Array.from(relPathByFile.values()));
    if (basePaths === null) {
        console.error(`\n[ERROR] Base-branch status check (spec 0109): 'git ls-tree ${ref}' failed.`);
        process.exit(2);
    }

    // The base copy the amendment rules (spec 0009 R11-R14) read: the merge-base of HEAD and the
    // base branch (R15, issue #2573), so commits the base gained after a stale merge ref was built
    // are not this change's. Without a merge-base they fall back to the tip, and say so.
    const mergeBase = mergeBaseOf(ref);
    let amendmentRef = ref;
    let amendmentPaths = basePaths;
    let amendmentName = ref;
    if (mergeBase !== null) {
        amendmentRef = mergeBase;
        amendmentPaths = baseBranchPaths(mergeBase, Array.from(relPathByFile.values()));
        if (amendmentPaths === null) {
            console.error(`\n[ERROR] Amendment checks (spec 0009 R15): 'git ls-tree ${mergeBase}' failed.`);
            process.exit(2);
        }
        // The R12 and R13 messages name the copy they quote: the ref alone when the merge-base is
        // its tip, else the ref at its merge-base, short SHA, so no message blames the tip for text
        // only the merge-base holds (issue #2573).
        const tip = gitCapture(['rev-parse', '--verify', ref]).stdout.trim();
        if (mergeBase !== tip) {
            amendmentName = `${ref} at its merge-base ${mergeBase.slice(0, 12)}`;
        }
    } else {
        console.error(`[NOTICE] Amendment checks (spec 0009 R11-R14): no merge-base between HEAD and ${ref}, so the base copies are read at the tip of ${ref}, and the size check (spec 0273) did not run.`);
    }

    return {
        enforced: true,
        ref,
        basePaths,
        amendmentRef,
        amendmentName,
        amendmentPaths,
        mergeBase,
        relPathByFile,
        changed: changedPaths(mergeBase),
    };
}

// --- Amendment invariants (spec 0009 R11-R14, ADR-0029) ---------------------
// Four checks on the change under test, each against the base copy at the
// merge-base of HEAD and the base branch (spec 0009 R15; see resolveBaseContext).
// They make "amend a spec in place" (docs/spec-format.md -> Amending a spec)
// mechanical:
//   R11 (G1) a delta-spec absent from the base is a new delta-spec: rejected.
//            Edits, status flips and deletions of legacy deltas pass.
//   R12 (G2) a base spec whose content changed needs a strictly higher version.
//   R13 (G3) every requirement number on the base is still present in the change;
//            a removed requirement stays as a tombstone line.
//   R14 (G4) a content change to a spec that still has a legacy delta-spec in the
//            tree is rejected: the delta is folded into the base first.
// R12 and R14 share one content-change predicate. It exempts ONLY the frontmatter
// `status` and `superseded-by` fields (ADR-0010 rule 3), so a status flip or a
// superseded transition is not an amendment, while `interaction-mode` and
// `version` are compared like any other field. Legacy deltas are read, never
// amended, so R12 and R13 skip them.

const CONTENT_EXEMPT_FIELDS = ['status', 'superseded-by'];
const REQUIREMENT_ACCEPTED_FORMS = 'N. (ordinal), RN. (label), **RN.** (bold label)';
const REQUIREMENT_LINE_REGEX = /^(?:(\d+)\.|R(\d+)\.|\*\*R(\d+)\.\*\*)\s/;

// baseFileText(baseRef, relPath) — the committed text of a file on the base
// reference, or null when the file is absent there.
function baseFileText(baseRef, relPath) {
    const result = gitCapture(['show', `${baseRef}:${relPath}`]);
    return result.status === 0 ? result.stdout : null;
}

// splitSpec(text) — the parsed frontmatter (null when it does not parse) and the
// body that follows it.
function splitSpec(text) {
    const match = text.match(/^---\n([\s\S]*?)\n---\n?/);
    if (!match) {
        return { fm: null, body: text };
    }
    let fm = null;
    try {
        fm = yaml.load(match[1]) || {};
    } catch (e) {
        fm = null;
    }
    return { fm, body: text.slice(match[0].length) };
}

// contentChanged(baseText, headText) — true iff the spec differs from its base
// copy in anything except the exempt frontmatter fields.
function contentChanged(baseText, headText) {
    const base = splitSpec(baseText);
    const head = splitSpec(headText);
    if (base.fm === null || head.fm === null) {
        return baseText !== headText;
    }
    const comparable = (fm) => {
        const out = {};
        for (const key of Object.keys(fm).sort()) {
            if (!CONTENT_EXEMPT_FIELDS.includes(key)) {
                out[key] = fm[key];
            }
        }
        return JSON.stringify(out);
    };
    return comparable(base.fm) !== comparable(head.fm) || base.body !== head.body;
}

// versionOf(fm) — the valid SemVer `version` of a parsed frontmatter, or null.
function versionOf(fm) {
    if (!fm || fm.version === undefined || fm.version === null) {
        return null;
    }
    return semver.valid(String(fm.version));
}

// requirementNumbers(text) — the top-level requirement numbers of the
// `## Requirements` section in the three accepted forms, plus the count of
// non-blank lines in that section (so a section whose numbering cannot be read
// is told apart from an empty one).
function requirementNumbers(text) {
    const numbers = new Set();
    let nonBlank = 0;
    let inSection = false;
    let inCode = false;
    for (const line of text.split('\n')) {
        if (line.trim().startsWith('```')) {
            inCode = !inCode;
            continue;
        }
        if (inCode) {
            continue;
        }
        if (line.startsWith('## ')) {
            inSection = line.trim() === '## Requirements';
            continue;
        }
        if (!inSection) {
            continue;
        }
        if (line.trim() !== '') {
            nonBlank++;
        }
        const match = line.match(REQUIREMENT_LINE_REGEX);
        if (match) {
            numbers.add(Number(match[1] || match[2] || match[3]));
        }
    }
    return { numbers, nonBlank };
}

// amendmentErrors(baseContext, fileResults) — the R11-R14 findings, one message
// per finding, each naming the spec or delta-spec file it concerns.
function amendmentErrors(baseContext, fileResults) {
    const errors = [];
    const baseName = baseContext.amendmentName;
    for (const { file, isDelta } of fileResults) {
        const rel = baseContext.relPathByFile.get(file);
        if (rel === undefined) {
            continue;
        }
        const onBase = baseContext.amendmentPaths.has(rel);

        if (isDelta) {
            // R11 (G1): delta-specs are retired; a delta absent from the base is new.
            if (!onBase) {
                errors.push(`${file}: new delta-spec file; delta-specs are retired (ADR-0029). Amend the base spec in place, see docs/spec-format.md -> Amending a spec.`);
            }
            continue;
        }
        if (!onBase) {
            continue;
        }

        const baseText = baseFileText(baseContext.amendmentRef, rel);
        if (baseText === null) {
            continue;
        }
        const headText = fs.readFileSync(file, 'utf8');
        if (!contentChanged(baseText, headText)) {
            continue;
        }

        // R12 (G2): a content change needs a strictly higher version. An invalid or
        // missing version is reported by lintFile, so it is skipped here.
        const baseVersion = versionOf(splitSpec(baseText).fm);
        const headVersion = versionOf(splitSpec(headText).fm);
        if (baseVersion !== null && headVersion !== null && semver.lte(headVersion, baseVersion)) {
            errors.push(`${file}: content changed against ${baseName} without a strictly higher version (base ${baseVersion}, change ${headVersion}). Amending a spec bumps its version (spec 0009 R12).`);
        }

        // R13 (G3): requirement numbers never disappear from the base.
        const baseReq = requirementNumbers(baseText);
        if (baseReq.numbers.size === 0 && baseReq.nonBlank > 0) {
            errors.push(`${file}: the requirement numbers of the base spec cannot be read; the accepted forms are ${REQUIREMENT_ACCEPTED_FORMS} (spec 0009 R13).`);
        }
        const headNumbers = requirementNumbers(headText).numbers;
        for (const n of [...baseReq.numbers].sort((a, b) => a - b)) {
            if (!headNumbers.has(n)) {
                errors.push(`${file}: requirement R${n} exists on ${baseName} but is absent from this change. Keep it as a tombstone line in the spec's numbering style: "${n}. **R${n} — removed** (see #NNNN).", "R${n}. — removed (see #NNNN).", or "**R${n}.** — removed (see #NNNN)." (docs/spec-format.md -> Amending a spec), never a gap (spec 0009 R13).`);
            }
        }

        // R14 (G4): fold the legacy deltas of this spec before amending it.
        const idPrefix = path.basename(file).match(/^(\d{4})-/);
        if (idPrefix) {
            const dir = path.dirname(file);
            const legacy = fs.readdirSync(dir)
                .filter((name) => name.startsWith(`${idPrefix[1]}-`) && /\.delta-\d+\.md$/.test(name))
                .map((name) => path.join(dir, name));
            if (legacy.length > 0) {
                errors.push(`${file}: content changed while legacy delta-spec file(s) ${legacy.join(', ')} remain. Fold them into the base first (fold-on-touch, docs/spec-format.md -> Amending a spec; spec 0009 R14).`);
            }
        }
    }
    return errors;
}

function lintFile(filePath) {
    let hasErrors = false;
    const errors = [];

    const reportError = (msg) => {
        errors.push(msg);
        hasErrors = true;
    };

    const content = fs.readFileSync(filePath, 'utf8');
    const basename = path.basename(filePath);
    const isDelta = basename.includes('.delta-');
    let id;

    if (basename === '_template.md' || basename === 'README.md') {
        return { hasErrors, errors, id, isDelta };
    }

    let expectedId = '';
    let expectedSlug = '';
    const match = basename.match(/^(\d{4})-([a-z0-9\-]+?)(?:\.delta-\d+)?\.md$/);
    if (!match) {
        reportError(`Filename does not match <NNNN>-<kebab-slug>.md or <NNNN>-<kebab-slug>.delta-<NN>.md`);
    } else {
        expectedId = match[1];
        expectedSlug = match[2];
    }

    const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
    if (!fmMatch) {
        reportError(`Missing YAML frontmatter block`);
        return { hasErrors, errors, id, isDelta };
    }

    let fm;
    try {
        fm = yaml.load(fmMatch[1]);
    } catch (e) {
        reportError(`Failed to parse YAML frontmatter: ${e.message}`);
        return { hasErrors, errors, id, isDelta };
    }

    if (!fm) {
        reportError(`Frontmatter is empty`);
        return { hasErrors, errors, id, isDelta };
    }

    const mandatoryFields = ['id', 'slug', 'status', 'complexity', 'version', 'related-issue'];
    for (const field of mandatoryFields) {
        if (!(field in fm) || fm[field] === null || fm[field] === undefined) {
            reportError(`Missing mandatory frontmatter field: '${field}'`);
        }
    }

    if (fm.id !== undefined) {
        const fmIdStr = typeof fm.id === 'string' ? fm.id : fm.id.toString().padStart(4, '0');
        id = fmIdStr;
        if (fmIdStr !== expectedId) {
            reportError(`Frontmatter 'id' ("${fmIdStr}") does not match filename prefix ("${expectedId}")`);
        }
    }
    if (fm.slug !== undefined && fm.slug !== expectedSlug) {
        reportError(`Frontmatter 'slug' ("${fm.slug}") does not match filename slug ("${expectedSlug}")`);
    }

    if (fm.status && !STATUS_ENUM.includes(fm.status)) {
        reportError(`Invalid 'status' ("${fm.status}"). Allowed: ${STATUS_ENUM.join(', ')}`);
    }
    if (fm.complexity && !COMPLEXITY_ENUM.includes(fm.complexity)) {
        reportError(`Invalid 'complexity' ("${fm.complexity}"). Allowed: ${COMPLEXITY_ENUM.join(', ')}`);
    }

    if (fm.status && fm.status !== 'draft') {
        if (!('interaction-mode' in fm) || fm['interaction-mode'] === null) {
            reportError(`'interaction-mode' MUST be present if status is not 'draft'`);
        }
    }
    if (fm['interaction-mode'] && !INTERACTION_MODE_ENUM.includes(fm['interaction-mode'])) {
        reportError(`Invalid 'interaction-mode' ("${fm['interaction-mode']}"). Allowed: ${INTERACTION_MODE_ENUM.join(', ')}`);
    }

    if (fm.version && !semver.valid(fm.version.toString())) {
        reportError(`Invalid 'version' ("${fm.version}"). Must be valid SemVer.`);
    }

    if ('related-issue' in fm && !Number.isInteger(fm['related-issue'])) {
        reportError(`'related-issue' MUST be an integer.`);
    }

    if ('max-iterations' in fm && fm['max-iterations'] !== null) {
        if (!Number.isInteger(fm['max-iterations'])) {
            reportError(`'max-iterations' MUST be an integer.`);
        } else if (fm['max-iterations'] < 1 || fm['max-iterations'] > 20) {
            reportError(`'max-iterations' MUST be bounded between 1 and 20 (inclusive).`);
        }
    }

    // Optional `unsecured-id` (spec 0112 requirement 9), added to the format in
    // the same change that introduced the reservation mechanism. Absent by
    // default and never back-filled, so the only thing to validate is the shape
    // of the value when an author does write it: a YAML boolean. The quoted
    // string `"true"` is the mistake worth catching — it reads as set to a human
    // and is not a boolean to any consumer. A null value is tolerated on the
    // same terms as `max-iterations` above (present-but-empty is treated as
    // absent), and `false` is accepted rather than rejected as redundant: this
    // check validates the field, it does not police whether writing it out was
    // necessary.
    if ('unsecured-id' in fm && fm['unsecured-id'] !== null) {
        if (typeof fm['unsecured-id'] !== 'boolean') {
            reportError(`'unsecured-id' MUST be a boolean when present (got ${typeof fm['unsecured-id']}: ${JSON.stringify(fm['unsecured-id'])}).`);
        }
    }

    if (fm.status === 'superseded') {
        if (!('superseded-by' in fm) || !fm['superseded-by']) {
            reportError(`'superseded-by' is REQUIRED when status is 'superseded'.`);
        }
    } else {
        if ('superseded-by' in fm && fm['superseded-by'] !== null) {
            reportError(`'superseded-by' is PROHIBITED when status is not 'superseded'.`);
        }
    }

    const lines = content.split('\n');
    const h2Headings = [];
    let inCodeBlock = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim().startsWith('```')) {
            inCodeBlock = !inCodeBlock;
            continue;
        }
        if (!inCodeBlock) {
            if (line.startsWith('## ')) {
                h2Headings.push(line.trim());
            }
            const lineClean = line.replace(/`+[^`]+`+/g, '');
            const match = lineClean.match(LEAKED_SCAFFOLDING_REGEX);
            if (match) {
                reportError(`Line ${i + 1}: Leaked tool scaffolding tag detected: "${match[0]}"`);
            }
        }
    }

    if (!isDelta) {
        if (h2Headings.length < ORIGINAL_HEADINGS.length) {
            reportError(`Missing mandatory H2 headings for original spec. Required: ${ORIGINAL_HEADINGS.join(', ')}`);
        } else {
            for (let i = 0; i < ORIGINAL_HEADINGS.length; i++) {
                if (h2Headings[i] !== ORIGINAL_HEADINGS[i]) {
                    reportError(`Heading #${i + 1} MUST be "${ORIGINAL_HEADINGS[i]}", found "${h2Headings[i] || 'None'}"`);
                }
            }
        }
    } else {
        if (h2Headings.length < DELTA_HEADINGS.length) {
            reportError(`Missing mandatory H2 headings for delta spec. Required: ${DELTA_HEADINGS.join(', ')}`);
        } else {
            for (let i = 0; i < DELTA_HEADINGS.length; i++) {
                if (h2Headings[i] !== DELTA_HEADINGS[i]) {
                    reportError(`Heading #${i + 1} MUST be "${DELTA_HEADINGS[i]}" (no intermediate wrappers), found "${h2Headings[i] || 'None'}"`);
                }
            }
        }
    }

    const relatedIssue = Number.isInteger(fm['related-issue']) ? fm['related-issue'] : undefined;
    return { hasErrors, errors, id, isDelta, status: fm.status, relatedIssue };
}

function run() {
    const rawTargets = process.argv.slice(2);
    let targets = rawTargets.length > 0 ? rawTargets : ['specs'];
    
    const filesToLint = [];
    for (const target of targets) {
        filesToLint.push(...globSpecs(target));
    }

    if (filesToLint.length === 0) {
        console.error(`No valid markdown specs found.`);
        process.exit(1);
    }
    
    const uniqueFiles = Array.from(new Set(filesToLint));

    // Resolved before the (slow) markdownlint pass so a base-ref wiring fault
    // surfaces immediately instead of after a full lint run.
    const baseContext = resolveBaseContext(uniqueFiles);

    // Preflight: confirm markdownlint-cli resolves (locally or globally)
    // before shelling out to the real pass below, so an unresolvable
    // package fails with our own actionable message instead of npm's opaque
    // "could not determine executable to run" error (spec 0225 requirement
    // 3). --no-install keeps this network-free. This adds one extra
    // subprocess spawn (measured ~350ms-1.1s) to every markdownlint pass,
    // including the already-provisioned happy path (PLAN v2 finding v2-F2).
    const markdownlintPreflight = spawnSync('npx', ['--no-install', 'markdownlint', '--version']);
    if (markdownlintPreflight.error || markdownlintPreflight.status !== 0) {
        console.error(`[ERROR] markdownlint-cli is not resolvable (neither locally nor globally).`);
        console.error(`Run: task lint-bootstrap  (installs js-yaml, semver, and markdownlint-cli)`);
        process.exit(1);
    }

    console.log(`Running markdownlint-cli on ${uniqueFiles.length} files...`);
    const lintResult = spawnSync('npx', ['markdownlint', ...uniqueFiles, '-c', '.markdownlintrc'], { stdio: 'inherit' });
    if (lintResult.status !== 0) {
        console.error(`\n[ERROR] markdownlint failed.`);
        process.exit(1);
    }
    
    console.log(`Running semantic validation...`);
    let totalErrors = 0;

    const manifestEntries = loadCorePathsManifest();

    const fileResults = [];
    for (const file of uniqueFiles) {
        if (isExcludedSpecPath(file, manifestEntries)) continue;
        // Spec 0273 R8-R10: non-failing size warning for a visited file above the threshold that is
        // also larger than its copy at the merge base. A file absent there has base size 0. With no
        // merge base there is no copy to compare: no warning, and resolveBaseContext names the check
        // that did not run. A file outside the repository is not part of the change under test, so
        // it draws neither a warning nor a "did not run" line (spec 0273 R8). Placed after the
        // exclusion guard (a skipped file is not visited) and never touching totalErrors or the exit code.
        let sizeBytes = 0;
        try {
            sizeBytes = fs.statSync(file).size;
        } catch (e) {
            // An unreadable file is lintFile()'s to report; the warning is advisory.
        }
        if (sizeBytes > SPEC_SIZE_WARN_BYTES && baseContext.mergeBase && baseContext.relPathByFile.has(file)) {
            // A non-zero status means the file is absent at the merge base: base size 0.
            const base = gitCapture(['cat-file', '-s', `${baseContext.mergeBase}:${baseContext.relPathByFile.get(file)}`]);
            const baseBytes = base.status === 0 ? Number(base.stdout) : 0;
            if (sizeBytes > baseBytes) {
                console.error(`[WARN] ${file} is ${sizeBytes} bytes (base ${baseBytes} bytes), above the ${SPEC_SIZE_WARN_BYTES}-byte spec size threshold; see docs/spec-format.md -> Splitting an oversized spec.`);
            }
        }
        const { hasErrors, errors, id, isDelta, status, relatedIssue } = lintFile(file);
        fileResults.push({ file, id, isDelta, status, relatedIssue });
        if (hasErrors) {
            console.error(`\n[FAIL] ${file}`);
            for (const err of errors) {
                console.error(`  - ${err}`);
            }
            totalErrors++;
        }
    }

    // Cross-file duplicate-`id` check (spec 0098). Groups the already-parsed
    // `id` from every non-excluded, non-delta file (R4/R5) and reports any
    // group of size >= 2 as a failure naming every colliding file (R1-R3).
    // Files whose `id` is `undefined` (frontmatter failed to parse) already
    // carry their own per-file error above, so they're skipped here rather
    // than double-reported. Groups of size 1 (or an empty map) satisfy R7 by
    // construction — no finding is ever emitted for them.
    const idGroups = new Map();
    for (const { file, id, isDelta } of fileResults) {
        if (isDelta || id === undefined) continue;
        if (!idGroups.has(id)) {
            idGroups.set(id, []);
        }
        idGroups.get(id).push(file);
    }
    for (const [id, files] of idGroups) {
        if (files.length >= 2) {
            console.error(`\n[FAIL] Duplicate spec id "${id}" across files:`);
            for (const f of files) {
                console.error(`  - ${f}`);
            }
            totalErrors++;
        }
    }

    // Base-branch `status: draft` check (spec 0109 R1/R2, R2 as replaced by
    // delta-02 and again by delta-04, plus delta-02 R9/R10/R11). A spec or
    // delta-spec already present on the base branch has by definition had its
    // own spec-PR merged, which is the trigger docs/spec-format.md assigns to
    // `approved` — so `draft` on it is a contradiction, not a lagging value.
    // Since delta-04 (R17, R18) delta-specs follow the same lifecycle table and
    // are no longer exempt.
    // The status read is the one in the tree under test, so the change that
    // corrects a stale `draft` passes on the same run that introduces the
    // check — which is what makes R6's single-change landing possible.
    if (baseContext.enforced) {
        const offenders = fileResults.filter(({ file, status }) =>
            status === 'draft' && baseContext.basePaths.has(baseContext.relPathByFile.get(file))
        );
        if (offenders.length > 0) {
            // Whose violation is it? (delta-02 R2/R9/R10/R11.) Identification
            // above is unchanged; only the consequence is attributed. `null`
            // means attribution is unavailable (R11) and an empty set means
            // there is no change to attribute to (R10) — both make every
            // offender blocking, so only a NON-EMPTY set can exempt one. That
            // asymmetry is the whole safety property: no state of the
            // repository turns the check green while the invariant is violated.
            const changed = baseContext.changed;
            const blockEveryOffender = changed === null || changed.size === 0;
            const blocking = blockEveryOffender
                ? offenders
                : offenders.filter(({ file }) => changed.has(baseContext.relPathByFile.get(file)));
            const bystanders = blockEveryOffender
                ? []
                : offenders.filter(({ file }) => !changed.has(baseContext.relPathByFile.get(file)));

            if (changed === null) {
                console.error(`\n[ERROR] Base-branch status check (spec 0109 R11): the set of files this`);
                console.error(`        change modifies could not be derived from the repository, so every`);
                console.error(`        spec below is reported as this change's to fix rather than exempt.`);
            }

            if (blocking.length > 0) {
                console.error(`\n[FAIL] Specs or delta-specs present on the base branch (${baseContext.ref}) carry 'status: draft' (spec 0109):`);
                for (const { file } of blocking) {
                    console.error(`  - ${file}`);
                }
                console.error(`  A spec reaches the base branch only by its own merged spec-PR, which is`);
                console.error(`  the trigger docs/spec-format.md assigns to 'approved'. Record the status`);
                console.error(`  that reflects the spec's true state (metadata-only edit).`);
                totalErrors++;
            }

            if (bystanders.length > 0) {
                console.error(`\n[WARN] Specs or delta-specs present on the base branch (${baseContext.ref}) carry 'status: draft' (spec 0109):`);
                for (const { file } of bystanders) {
                    console.error(`  - ${file}`);
                }
                console.error(`  This change modifies none of them, so the violation lives on the base`);
                console.error(`  branch rather than in this change and is not this change's to fix — it`);
                console.error(`  does NOT fail this run. Correcting it is an edit to the named spec on the`);
                console.error(`  base branch, whose own build fails on it (spec 0109 R1/R9/R10).`);
            }
        }

        // Spec 0168 Requirement 1 — Spec-PR status validation, extended to
        // delta-specs by spec 0109 R19:
        // A pull request introducing a new specification or delta-spec file (or modifying one)
        // SHALL NOT pass CI if it carries `status: draft`.
        // It must carry `status: approved` (with `interaction-mode`) before merging to main.
        //
        // Spec 0168 R7/R8: when the CI engine reports the change as a
        // Draft PR/MR through CREWRIG_PR_DRAFT (the exact string 'true' only;
        // fail-closed on TRUE, 1, empty or absent), this block alone is
        // skipped and a [NOTICE] names the tolerated files. Every other check
        // (per-file rules, id collision, spec 0109 base check, R2) is untouched.
        const prDraft = process.env.CREWRIG_PR_DRAFT === 'true';
        if (baseContext.changed !== null) {
            const newDraftOffenders = fileResults.filter(({ file, status }) =>
                status === 'draft' &&
                baseContext.changed.has(baseContext.relPathByFile.get(file)) &&
                !baseContext.basePaths.has(baseContext.relPathByFile.get(file))
            );
            if (newDraftOffenders.length > 0) {
                if (prDraft) {
                    console.error(`\n[NOTICE] Specs or delta-specs added or modified by this change carry 'status: draft'; tolerated because the change is a Draft PR/MR (spec 0168 delta-01 R8):`);
                    for (const { file } of newDraftOffenders) {
                        console.error(`  - ${file}`);
                    }
                    console.error(`  Mark the PR/MR ready only after 'status: approved' is set; the run after`);
                    console.error(`  the ready transition enforces spec 0168 R1 in full.`);
                } else {
                    console.error(`\n[FAIL] Specs or delta-specs added or modified by this change carry 'status: draft' (spec 0168 R1, spec 0109 R19):`);
                    for (const { file } of newDraftOffenders) {
                        console.error(`  - ${file}`);
                    }
                    console.error(`  A specification must be approved before merging to the base branch.`);
                    console.error(`  Transition 'status: draft' to 'status: approved' and declare 'interaction-mode'`);
                    console.error(`  in the frontmatter once review approval is secured.`);
                    totalErrors++;
                }
            }
        }

        // Spec 0168 Requirement 2 — Implementation PR status validation, as
        // widened by spec 0109 R20-R22. On an implementation branch
        // ((feat|fix|refactor|perf|chore)/<NNNN>-*), <NNNN> resolves to a ticket T:
        // the related-issue of the non-delta spec whose id is <NNNN> when one
        // exists in the tree under test (a spec-id branch), else <NNNN> as an
        // integer (a ticket branch). Every spec and delta-spec whose
        // related-issue is T then fails while 'draft' or 'approved';
        // 'implemented', 'archived' and 'superseded' pass. A sync of main into a
        // release branch (chore/<NNNN>-sync-main*) is not an implementation PR
        // (R21). A matching branch with no file for T prints a notice and does
        // not fail (R22).
        const currentBranch = resolveCurrentBranch();
        const implBranchMatch = currentBranch.match(/^(?:feat|fix|refactor|perf|chore)\/(\d{4})-/);
        if (implBranchMatch && !/^chore\/\d{4}-sync-main/.test(currentBranch)) {
            const nnnn = implBranchMatch[1];
            const idSpec = fileResults.find(({ id, isDelta }) => !isDelta && id === nnnn);
            let matched;
            let ticket;
            if (idSpec && idSpec.relatedIssue === undefined) {
                // The spec's related-issue is malformed and already fails per
                // file; check that spec alone, as spec 0168 R2 did.
                matched = [idSpec];
                ticket = `spec ${nnnn}`;
            } else {
                ticket = idSpec ? idSpec.relatedIssue : parseInt(nnnn, 10);
                matched = fileResults.filter(({ relatedIssue }) => relatedIssue === ticket);
            }
            const pending = matched.filter(({ status }) => status === 'draft' || status === 'approved');
            if (matched.length === 0) {
                console.error(`\n[NOTICE] Implementation branch '${currentBranch}' resolves to ticket ${ticket}; no spec or delta-spec has related-issue: ${ticket}, so none was checked for 'status: implemented' (spec 0109 R22).`);
            } else if (pending.length > 0) {
                const via = idSpec ? `spec ${nnnn}'s related-issue` : `its number`;
                console.error(`\n[FAIL] Implementation branch '${currentBranch}' resolves to ticket ${ticket} (through ${via}), but these`);
                console.error(`       specs or delta-specs of that ticket do not carry 'status: implemented' (spec 0168 R2, spec 0109 R20):`);
                for (const { file, status } of pending) {
                    console.error(`  - ${file} (current status: '${status}')`);
                }
                console.error(`  An implementation pull request must transition every specification and`);
                console.error(`  delta-spec of its ticket to 'status: implemented' before merging.`);
                totalErrors++;
            }
        }

        // Spec 0009 R11-R14 (ADR-0029): amend in place, no new delta-spec, version
        // bump on a content change, requirement numbers kept, legacy deltas folded.
        for (const msg of amendmentErrors(baseContext, fileResults)) {
            console.error(`\n[FAIL] ${msg}`);
            totalErrors++;
        }
    }

    if (totalErrors > 0) {
        console.error(`\nLinting failed: ${totalErrors} files contain errors.`);
        process.exit(1);
    }
    
    console.log(`\nLinting passed!`);
}

run();
