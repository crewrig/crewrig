---
id: "0314"
slug: org-template-launcher-pin-init
status: implemented
complexity: standard
interaction-mode: INTERMEDIATE
related-issue: 2101
version: 1.6.0
---

# Organization template, launcher contract, pin file and `crewrig init` scaffold (WP3 of epic 1822)

## Intent

An organization author can start from a template repository that already holds the launcher and a pin, run one command, and obtain the organization config repository: configuration file, organization identity and rules, empty homes for skills, agents, hooks and teams, example role, team and level catalogs, and a CI pipeline matched to its forge, all without cloning or forking the framework. The launcher fetches the pinned framework version once, refuses anything that does not match the pin, reuses its cache offline, and keeps working with every future framework version that honours the same small set of fixed names. This spec fixes those names and the scaffold's exact contents, which are the public surfaces of the distribution model that WP3 owns (spec 0288 R12), and it keeps them as small as the scaffold itself.

## Requirements

Parent spec: `specs/0288-distribution-model.md`. This spec adds to it and does not repeat it: wherever it is silent, 0288 R2 to R9 and R27 apply unchanged to the launcher; it fixes the points that R4, R5, R6, R12 and the *Out of scope* line of 0288 leave to WP3. Pointers read at `origin/release/1822-distribution` on 2026-11-21. This spec, like every WP3 pull request, lands on `release/1822-distribution` only (0288 R16, R18).

Shared definitions. A **plain URL** is a string that the WHATWG `URL` parser accepts, whose scheme is `http:` or `https:`, whose host is non-empty, and that holds no userinfo (`user:password@`), no whitespace or control character, and no `"` or `\` (a redirect target and a `--feedback-repo` value are plain URLs; a query string is allowed in a redirect target, which GitHub Releases signs). A **base URL** is a plain URL with no query string and no fragment. An **exact version** is a SemVer 2.0.0 version `MAJOR.MINOR.PATCH` with an optional `-prerelease` part, no leading `v`, no build metadata (`+...`), and no leading zero in a numeric identifier.

1. **R1 (pin file path).** The pin file SHALL be `crewrig.pin.json` at the root of the organization config repository, and the launcher SHALL read no other file for the pin. A repository without that file is the absent-file defect of R3; the launcher SHALL NOT search elsewhere.
2. **R2 (pin file syntax).** The pin file SHALL be one UTF-8 JSON object holding at least: `version` (string, an exact version) and `sha256` (string, 64 lowercase hexadecimal characters, the digest of the asset `crewrig-<version>.tgz`); and optionally `base_url` (string, a base URL as defined above). The launcher SHALL ignore any other member, so that a later additive member (a signature, for example) does not break a launcher of this version.
3. **R3 (pin defects).** When the pin file is absent, unreadable, not valid JSON, not an object, lacks `version` or `sha256`, or holds a `version` that is not an exact version (a range such as `^1.0.0`, `1.0.0+b`, `01.0.0`, `../x`, a leading `v`), a `sha256` that is not 64 lowercase hexadecimal characters (uppercase included), or a `base_url` that is not a base URL (a query string or a fragment included), the launcher SHALL print one message naming `crewrig.pin.json` and the defect, exit with code 11, and make no network request, whether or not the cache is complete: the pin file is validated as a whole before anything else is decided. Changing the pin remains a reviewed edit of this file (0288 R4).
4. **R4 (launcher form).** The launcher SHALL be the committed file `crewrig`, with `#!/usr/bin/env node` as first line and the executable mode in git. It SHALL exit with code 10 on a Node.js major version below 24, before reading the pin or touching the network (0288 R3).
5. **R5 (forwarding).** The launcher SHALL NOT interpret, filter or reject any command. Once the pinned version is available (R6, R7), it SHALL run the framework entry point of that version with the current Node.js executable (`process.execPath`), passing `<command> [arguments...]` verbatim and in order, with the working directory and environment inherited and the standard streams attached, and SHALL exit with that process's exit code; when that process ends on a signal, the launcher SHALL exit with code 1. This holds for an invocation with no command as well; which commands exist is decided by the entry point (v1: `init` from this spec, and the commands WP4 adds), and an unknown command SHALL produce the entry point's own error after a verified version is available.
6. **R6 (entry-point descriptor).** The archive SHALL contain, at its root, a file `crewrig.entry.json`: one JSON object with a member `entry` (string, a forward-slash path inside the archive naming a regular file that the archive holds, with the path rules of R9). The launcher SHALL read that descriptor from the verified entry under `~/.crewrig/versions/<version>/` and run the file it names as R5 states; it SHALL NOT assume any other archive path. A missing, unreadable or invalid descriptor, or a descriptor naming a file the entry lacks, SHALL end with code 14. Unknown members SHALL be ignored. The file name `crewrig.entry.json`, the member `entry` and the spawn form of R5 are launcher compatibility items, public surface 2 (R18): every future archive SHALL keep them, since launchers already committed in organization repositories do not change when the pin moves. The path the descriptor names stays internal.
7. **R7 (cache hit, offline, replacement).** When `~/.crewrig/versions/<version>/` is a complete entry recording the pinned digest, the launcher SHALL run it with no network access of any kind, whatever the base URL; this check comes after the pin file is validated in full, `base_url` member included (R3), and before the environment variable `CREWRIG_RELEASE_BASE_URL` is read: a defective variable does not stop a run served from a complete cache, and fails only when a download is needed (R8). Under `~/.crewrig/` the launcher SHALL write only beneath `versions/`. When the entry exists but records a different digest, the launcher SHALL NOT run it, SHALL download and verify (R8), and SHALL then replace the entry by two renames, which are not one atomic step: immediately before them, the launcher re-reads the entry and, if it now is complete and records the pinned digest (another run has just repaired it), discards its staging directory and runs that entry instead; otherwise the old entry is renamed aside inside `versions/`, the verified one renamed into place, and the old one deleted. A run SHALL NOT delete an entry whose recorded digest equals the pin as that run observes it when it renames the entry aside. One race remains and is accepted: another run may repair the entry between that observation and the rename; the loser then holds a verified archive and either finds the entry correct on its next read or replaces it again, so the worst outcome is one extra download and no wrong version is ever run. This exchange of an entry that fails the pinned digest is the only deletion of a cached version the launcher may make, a narrowing of 0288 R7 (which forbids deleting a cached version on its own account); a failed exchange SHALL leave the old entry in place and exit with code 14.
8. **R8 (download).** The base URL SHALL be the first of: the environment variable `CREWRIG_RELEASE_BASE_URL` when set and non-empty (read only when a download is needed, never on a cache hit; a value that is not a base URL makes the launcher exit with code 11, naming the variable, and make no request); the `base_url` member; the default of 0288 R6. A trailing `/` is ignored. The launcher SHALL request `<base>/crewrig-v<version>/crewrig-<version>.tgz` and SHALL:
    - follow at most 5 redirects (status 301, 302, 303, 307, 308) to an absolute plain URL on any host, since integrity rests on the digest and not on the transport (GitHub Releases answers the default URL with a redirect); any other redirect target, a sixth redirect, and a `Location` that is not an absolute plain URL (a relative reference such as `/path` or `//host/path`, deliberately not resolved against the request URL) are a download failure, code 12;
    - treat as a download failure, code 12, an unreachable host, a connection or inactivity timeout of 30 seconds, a non-success final status, and a body larger than 16 MiB (the download is abandoned when the cap is crossed);
    - hash only the body of the final response, exactly as received on the wire with no content decoding (a mirror adding `Content-Encoding` to the `.tgz` changes nothing), and compare the digest with `sha256`: on a mismatch print the expected digest, the actual digest and the final URL, delete the download, exit with code 13, and extract, cache and execute nothing; no variable, pin member, option or configuration key SHALL weaken that check;
    - print a URL in its messages as scheme, host and path only, never its query string or fragment (a redirect target of GitHub Releases carries a signed query); since an accepted URL holds no userinfo and a redirect target holding userinfo is a download failure, no credential appears in a message.
9. **R9 (extraction and publication).** Extraction SHALL read the bytes already verified, never a second download, into a staging directory inside `versions/`, and the entry SHALL become visible as `<version>/` only by one rename of the complete staging directory, the verified digest recorded in it. The launcher SHALL accept gzip-compressed ustar archives whose entries are regular files and directories only, as the producer `scripts/lib/packaging/tar-writer.ts` writes them: a path may be split across the ustar `name` and `prefix` fields, and a path that does not fit them, or is not ASCII, may travel in a PAX extended header (typeflag `x`) placed before its entry, which SHALL hold the key `path` only and be at most 8 KiB. The path so obtained is subject to every check below. The launcher SHALL end with code 14, discarding the staging directory and caching nothing, on: any other entry type (hard or symbolic link, device, FIFO, global PAX header, GNU extension header); a PAX header holding any key other than `path`, or larger than 8 KiB; a path that is absolute, holds `..`, a backslash, a drive letter, a UNC prefix, `:` or a NUL byte, or that resolves outside the staging directory; a duplicate path; an entry traversing a path that an earlier entry made a file; or more than 64 MiB of extracted data. Before the final rename, the launcher SHALL validate `crewrig.entry.json` and the existence of the file it names inside the staging directory, so an archive with a defective descriptor never becomes a cache entry and the next run is not served a broken one. When the final rename finds `<version>/` already present (two concurrent runs), the launcher SHALL re-read that entry and, when it is complete and records the pinned digest, discard its own staging directory and run the existing entry with exit status unaffected; only when it fails that test SHALL it end with code 14.
10. **R10 (exit codes).** The launcher's own refusals SHALL use exactly: `10` runtime floor; `11` pin file, base URL or environment variable defect; `12` download failure; `13` digest mismatch; `14` extraction, descriptor or cache failure. The `init` command of this spec SHALL NOT exit with a code from 10 to 14; the spec of each later command SHALL bind that command alike, so that a code in that range always identifies the launcher.
11. **R11 (environment of the launcher).** The launcher SHALL read the one variable `CREWRIG_RELEASE_BASE_URL` for its own behaviour. The runtime's resolution of the user's home directory (`HOME`, `USERPROFILE`) is sanctioned and is what lets a test isolate `~/.crewrig/`. The launcher SHALL neither enable nor disable the proxy handling of the Node.js runtime; whatever the runtime does with its own variables is not part of this contract.
12. **R12 (launcher source and template).** The template repository SHALL be maintained as the directory `templates/org-repo/` of the CrewRig repository; creating the GitHub template repository from it is an administrator act outside this spec. The directory SHALL contain exactly: the launcher `crewrig` (executable, the single source of the launcher: no other file of the repository holds launcher source), `crewrig.pin.json` and `README.md`. It SHALL NOT contain `crewrig.config.toml`, a `package.json`, a shell, `.cmd` or `.ps1` file, a `.gitignore`, or any directory of R15. The `README.md` SHALL state the Node.js 24 prerequisite, the steps "run `node crewrig init`, review, commit", how to change the pin from the page of a release, how to set a mirror (`base_url`, `CREWRIG_RELEASE_BASE_URL`), and SHALL present this launcher channel and no other as the default (0288 R1). The launcher SHALL behave identically whatever module type a `package.json` of the organization repository declares (0288 R2).
13. **R13 (template pin).** The pin of the template SHALL name an existing framework release (an exact version and the real digest of its asset). The implementation PR SHALL set it to the latest existing release; because that release predates `init`, a pin-bump pull request on the release branch SHALL set it to a release that carries `init` before the human acceptance run of 0288 R28, and the recorder of R28 SHALL check that before the run. An automated test SHALL assert only what needs no network: the template pin is well-formed (R2, R3), the launcher is the file `templates/org-repo/crewrig` itself, executed unmodified by every launcher test of R19 (so the shipped launcher is the tested one), and `node crewrig init --feedback-repo <repository URL>` (R14) run in a copy of the template, with the pin rewritten to the version and digest of a locally built archive and `CREWRIG_RELEASE_BASE_URL` pointing at a local server, exits with code 0. No test SHALL download the real release.
14. **R14 (init invocation and refusals).** `node crewrig init [--feedback-repo <url>] [--ci <github|gitlab|none>]` SHALL scaffold into the current working directory only and SHALL decide both refusals before writing anything. When `crewrig.config.toml` exists it SHALL refuse naming that file. Otherwise, when the directory holds an entry other than `.git`, `crewrig`, `crewrig.pin.json`, `README.md`, `.gitignore` and `LICENSE` (the files the template and the forge create), it SHALL refuse naming the first such entry in ascending byte order of names. A refusal SHALL exit with code 1, write, change and delete nothing, and say that `init` runs once, in the repository created from the template. When neither case holds, `init` SHALL proceed. An unknown option, a repeated option, a missing option value or a `--ci` value other than `github`, `gitlab` and `none` SHALL exit with code 2 and write nothing. A **repository URL** is a plain URL with scheme `https:`, no query string, no fragment, and a path of exactly two non-empty segments, that is `https://<host>/<owner>/<repo>`: the shape that the build requires of `canonical_repo` (`validateCanonicalRepo`), so a bare host and the scheme `http:` are refused. One case takes more segments: on a **GitLab host** (R21) the path MAY have three or more non-empty segments, that is `https://<host>/<group>/<subgroup>.../<repo>`, a project in a GitLab subgroup, provided that no segment is `-`, the separator that GitLab puts between a project and its pages. On every other host a deeper path is refused. **Normalisation** is applied to a value in this order: first, for the output of `git remote get-url` only, one trailing line feed (LF or CRLF) is removed; then one trailing `/` is removed; then one `.git` suffix is removed (so `https://github.com/acme/cfg.git/` becomes `https://github.com/acme/cfg`); a line feed inside an explicit `--feedback-repo` value is a control character and makes it a non-plain URL. The normalised value, not the raw one, is checked against every rule below and is the value that R16 writes: a `--feedback-repo` value whose normalised form is not a repository URL SHALL exit with code 2 and write nothing, so `--feedback-repo https://github.com/acme/cfg.git/` is accepted and written as `https://github.com/acme/cfg`. When `--feedback-repo` is absent, `init` SHALL obtain the value by running `git remote get-url origin` in the working directory, with git invoked directly and without a shell, and normalise the output; a normalised output of exactly the scp-style form `git@github.com:<owner>/<repo>`, where neither `<owner>` nor `<repo>` is empty or holds a `/`, SHALL be converted to `https://github.com/<owner>/<repo>`, and one of exactly the form `git@<host>:<owner>/<repo>`, where `<host>` is a GitLab host and the same conditions hold, SHALL be converted to `https://<host>/<owner>/<repo>`; on a GitLab host the scp-style path MAY also have three or more non-empty segments (`git@gitlab.com:acme/team/cfg`), converted with every segment kept, whereas `git@github.com:acme/team/cfg` is refused and treated as absent; the result, or the normalised output itself, SHALL be used when it is a repository URL and does not designate `canonical_repo`. A value **designates** `canonical_repo` when, after normalisation, its scheme is `http` or `https`, its host is `github.com` or `www.github.com` (compared case-insensitively), and its path is `/crewrig/crewrig` (compared case-insensitively). `init` SHALL treat as absent any other outcome: no repository, no `origin`, git not installed, a failing command, a value that is not a repository URL (any other scp-style form, such as `git@git.acme.example:org/repo` when `CREWRIG_GITLAB_HOSTS` does not list its host, a value holding credentials, a bare host, a deeper path on a host that is not a GitLab host, the scheme `http:`), or a value designating `canonical_repo`. An explicit `--feedback-repo` that is a repository URL and designates `canonical_repo` stays accepted, a conscious choice. The message that refuses an explicit `--feedback-repo` SHALL say that a path deeper than `<owner>/<repo>` is accepted on a GitLab host only, and SHALL name `CREWRIG_GITLAB_HOSTS` as the way to declare one that is not named `gitlab.*`; it SHALL NOT print the value. When the value is absent it SHALL refuse with code 2 and a message asking for `--feedback-repo <url>`, writing nothing. The reason is that friction reports on organization components must never open issues on the public upstream repository by default. A failure of `init` after it began writing is governed by R20.
15. **R15 (scaffold contents).** A successful `init` SHALL create exactly the following and nothing else, each otherwise-empty directory holding a zero-length `.gitkeep`, with `crewrig.config.toml` written last, after every other item, and a failure governed by R20:
    - `crewrig.config.toml` (R16);
    - `config/ORGANIZATION.md` and `config/TOOLS.md`, byte-for-byte copies of `config/ORGANIZATION.md.template` and `config/TOOLS.md.template` of the pinned version;
    - `config/expertise/`, `config/teams/` and `config/level/`, each holding a byte-for-byte copy of every file that directory holds in the pinned version, copied once and never touched by a later command;
    - `artifacts/org/skills/`, `artifacts/org/agents/` and `artifacts/community/hooks/`, empty homes for the organization's skills, agents and hooks, the paths from which the framework reads them (the format of a hook is that of spec 0324, which also reads `artifacts/org/hooks/`; `init` does not create that directory);
    - `CREWRIG-COMPONENTS.md`, the list of the components that `setup` installs, as `node crewrig components` writes it (spec 0331 R13);
    - at most one CI pipeline file, chosen by R21: `.github/workflows/crewrig.yml` for `github`, `.gitlab-ci.yml` for `gitlab`, none for `none`, a byte-for-byte copy of the pipeline that the pinned version ships for that forge (R22), copied once and never touched by a later command.
16. **R16 (`crewrig.config.toml`).** The file SHALL be valid TOML with exactly two keys, both strings: `canonical_repo`, written as `https://github.com/crewrig/crewrig`; and `feedback_repo`, the repository that receives feedback on organization-owned components, written as the normalised value obtained under R14 (`--feedback-repo`, else the `origin` remote; normalised in the order R14 states, the same for both sources, the line feed step applying to the `origin` output only), which is always a repository URL as R14 defines it, `https://<host>/<owner>/<repo>` or, on a GitLab host, `https://<host>/<group>/<subgroup>.../<repo>`, and never defaulted to `canonical_repo`. `canonical_repo` keeps exactly two segments: it designates the CrewRig upstream. The build SHALL NOT check the shape of `feedback_repo`: `init` decides it once, and the variable that R14 reads is not set on every machine that builds. A comment above each key SHALL state its meaning, and the one above `feedback_repo` SHALL say that it is the organization's own repository, which receives feedback on organization-owned components. Because a plain URL holds no `"`, `\` or control character, the value is written as a TOML basic string without escaping, and the two-key invariant holds for every accepted input. Every line of the file, the last included, SHALL end with a line feed, because the build's reader drops a last line that no line feed terminates (`terminatedLines` in `scripts/lib/build-components/config.ts`): an unterminated `feedback_repo` line would be silently lost.
17. **R17 (personal layers).** `init` SHALL NOT create `config/SOUL.md`, `config/PROFILE.md`, `.gitignore`, or any `.gitignore` entry. Those two personal files stay absent until the user's `init-soul` and `init-personal-profile` steps create them, and the future `.gitignore` of WP4, which ignores them as the CrewRig repository does, adds to the scaffold without any path of R15 changing.
18. **R18 (manifest and ADR rows).** In the WP3 implementation PR, `scripts/lib/framework-release/manifest.txt` SHALL gain these entries and no other for this spec: `crewrig.entry.json`, the bundled entry point the descriptor names together with every file that entry point loads at run time (a test SHALL run the entry point from an archive built from the manifest alone and fail on a missing file), `config/ORGANIZATION.md.template`, `config/TOOLS.md.template`, `config/expertise`, `config/teams` and `config/level`, and the two pipeline files of R22; the framework's own `config/ORGANIZATION.md`, `config/TOOLS.md`, `config/SOUL.md.template` and `config/PROFILE.md.template` SHALL NOT be added. The same PR SHALL fill the *Public surfaces* table of `docs/adr/0022-distribution-model.md` in place and append one dated line to its change log, with exactly these items (the spec-PR edits no ADR):
    - surface 1, pin file: path `crewrig.pin.json`; members `version`, `sha256`, `base_url`; the plain-URL and exact-version grammars; the ignore-unknown rule; and the per-organization base URL row, settled as the `base_url` member;
    - surface 2, launcher: command `init` with option `--ci <github|gitlab|none>` and the detection of R21, and option `--feedback-repo` and its fallback to the `origin` remote (a repository URL `https://<host>/<owner>/<repo>`, deeper on a GitLab host, or `git@github.com:<owner>/<repo>` or `git@<GitLab host>:<path>` converted to https, never one designating `canonical_repo`, that is `http` or `https`, host `github.com` or `www.github.com`, path `/crewrig/crewrig`, case-insensitively), refused with code 2 when neither yields a usable value; the normalisation order of R14; and the exit code 1 of a failed `init`, which leaves nothing behind (R20); the forwarding rule (R5); exit codes 10 to 14 and `1`, `2` of `init`; the variable `CREWRIG_RELEASE_BASE_URL`; the variable `CREWRIG_GITLAB_HOSTS`, read by `init` to recognise a GitLab host (R14, R21); and the archive compatibility items of R6 (descriptor name, member `entry`, spawn form);
    - surface 3, `crewrig.config.toml`: keys `canonical_repo`, `feedback_repo`, strings, with their meaning; `feedback_repo` always a repository URL, `https://<host>/<owner>/<repo>` or, on a GitLab host, a deeper path (R14, R16); and every line of the file, the last included, ending with a line feed (R16);
    - surface 4, organization directories: the paths of R15, the two pipeline paths included; the content of a pipeline file is not part of the surface (R23).

    Everything else (cache and staging layout, limits of R8 and R9, `.gitkeep`, the template `README.md` wording, the archive path the descriptor names) SHALL stay internal (0288 R12) and absent from the table.
19. **R19 (end-to-end tests, 0288 R27).** The tests of 0288 R27 SHALL cover, with no network beyond a local server, on Linux and `windows-latest`: `init` in a fresh template copy, checked as a full directory listing (R15, nothing else created, nothing written outside the working directory and `~/.crewrig/versions/`) and with `crewrig.config.toml` read as bytes, asserting that every line of it, the last included, ends with a line feed and that the build's reader finds both keys; `init` with a write failure midway (a scaffold path made unwritable), exit 1, every file and directory created in that run removed, followed by a clean rerun that exits 0 (R20); refusal for an existing `crewrig.config.toml`, for a non-empty directory, exit 2 for an unknown option; `init` with an `origin` that is a repository URL, with no repository, with no origin, with an origin holding credentials, with an origin designating `canonical_repo` (`https://github.com/crewrig/crewrig`, with `.git`, with a trailing `/`, with `.git/`, with `HTTPS://GitHub.com/crewrig/crewrig`, `http://github.com/crewrig/crewrig`, `https://www.github.com/CrewRig/CrewRig`), with an origin `git@github.com:acme/cfg.git` (converted, written as `https://github.com/acme/cfg`), with an origin `git@github.com:acme/team/cfg.git` (refused, `<repo>` holds a `/`), with an origin `git@gitlab.com:acme/cfg.git` (converted, written as `https://gitlab.com/acme/cfg`), with an origin `git@gitlab.com:acme/team/cfg.git` and one `https://gitlab.acme.example/acme/team/sub/cfg.git` (each accepted, every segment kept), with an origin `git@git.acme.example:acme/cfg.git` and one `git@git.acme.example:acme/team/cfg.git` (each refused, and each accepted when `CREWRIG_GITLAB_HOSTS` lists the host, which also scaffolds the GitLab pipeline unless `--ci` names another; `github.com` in that list stays GitHub), with an origin that is a bare host (`https://github.com`) or has a deeper path (`https://github.com/acme/cfg/sub`) (each refused), and with an origin whose `git remote get-url` output ends with a line feed or a CRLF (written without it), an explicit `--feedback-repo` equal to `canonical_repo` (accepted), an explicit `--feedback-repo https://github.com/acme/cfg.git/` (written as `https://github.com/acme/cfg`), an explicit `--feedback-repo https://gitlab.com/acme/team/cfg` (accepted), and an explicit `--feedback-repo` that is a bare host, has a deeper path on a host that is not a GitLab host (`github.com` listed in `CREWRIG_GITLAB_HOSTS` included), holds a segment `-` or an empty segment, or uses `http:` (each refused); every refusal of an origin or of an option exits 2 with nothing written, whereas the refusals for an existing `crewrig.config.toml` and for a non-empty directory exit 1 with nothing written, changed or deleted; the pin defects of R3 each with code 11; a cached entry with another digest, replaced after a verified download (R7); two concurrent first runs, both succeeding (R9); a redirecting server, a server answering 302 forever, a server answering 302 with a relative `Location`, a body over the size cap and a stalled server, each code 12 (R8); archive entries covering each refused form of R9 (`../x`, `..\x`, `C:\x`, a UNC path, a name with `:`, a name with a NUL byte, a symbolic link, a duplicate path, an entry under an earlier file); a missing or invalid `crewrig.entry.json` (code 14, and no cache entry left behind); `CREWRIG_RELEASE_BASE_URL` precedence and the empty value; an entry whose path of more than 100 bytes is split across the ustar `prefix` field with no PAX record, accepted and extracted; an entry whose path travels in a PAX `path` record, long or non-ASCII, accepted and extracted, and a PAX header with another key, or a GNU long-name header, refused with code 14; a complete cache with a defective `CREWRIG_RELEASE_BASE_URL`, run from the cache with no request, and the same variable with an empty cache, code 11 naming the variable and no request; a malformed `base_url` pin member (`https://h/r?x=1`) with a complete cache and with an empty cache, each code 11 and no request; the launcher run in a repository whose `package.json` declares `"type": "module"`, and in one declaring `"type": "commonjs"`, beside the extensionless `crewrig` file, with identical behaviour; forwarding of arguments, of the exit code and of a signal ending (R5). Rejected-input table, each refused with code 11 or 2 as R3, R8 and R14 state (a `--feedback-repo` value that is a plain URL but not a repository URL, such as `https://h`, `https://h/a` or `https://h/a/b/c`, is refused with code 2 by R14 and is covered by the clause above), and its value absent from output: `ftp://h`, `https://`, `https://u:p@h/x`, `https://h/a b`, `https://h/"`, `https://h/a\b`, a `base_url` or `CREWRIG_RELEASE_BASE_URL` value with a query string or a fragment (`https://h/r?x=1`, `https://h/r#f`; for the variable, with an empty cache), a value with a newline, `not a url`. The runtime-floor case (code 10) SHALL run on every leg, under a Node.js version below 24 that a preload makes the launcher see (at least 22.12.0, 20.19.0 and 18.0.0), asserting code 10, one sentence naming Node.js 24 and the version found, and neither the pin nor the network read; no job runs a real Node.js below 24 (#2494, owner decision of 2026-12-20, in step with 0240 R3). The refusal itself is unchanged: the floor of R4 was already 24, so an organization still on Node.js 22 is refused with code 10 exactly as before.
20. **R20 (a failed `init` leaves nothing behind).** A failure of `init` other than the refusals of R14 SHALL exit with code 1 (R10 reserves codes 10 to 14 for the launcher). A failure before the first write creates nothing. A failure after `init` began writing (a write error, a full disk, a permission error) SHALL leave the directory as it was before the run: every file and directory created in that run is removed and every entry that existed before the run is untouched. A cleanup that itself fails SHALL still exit with code 1 and SHALL list the paths that remain. `crewrig.config.toml` SHALL be the last item written (R15), so that a failed run never leaves the file that the refusal of R14 reads, and a rerun after a failure whose cleanup succeeded SHALL be accepted as a first run. Termination by a signal or a kill is out of scope: nothing is guaranteed about the state it leaves.
21. **R21 (choice of the forge).** `--ci` SHALL decide the pipeline when it is given. Otherwise `init` SHALL detect the forge from the host of the `origin` remote, read as R14 states, whether or not `--feedback-repo` is given: the host of an `http`, `https` or `ssh` URL, or of an scp-style `[<user>@]<host>:<path>`, compared case-insensitively. `github.com` and `www.github.com` give `github`; a **GitLab host** gives `gitlab`: `gitlab.com`, a host whose name begins with `gitlab.`, or a host that the environment variable `CREWRIG_GITLAB_HOSTS` lists (comma-separated host names, compared case-insensitively, the list that the curator reads, spec 0323 R3), and never `github.com` or `www.github.com`, even when it is listed. `init` SHALL use this one definition here and in R14, so that a host whose subgroup it accepts as `feedback_repo` also gets the GitLab pipeline; every other outcome (another host, no repository, no `origin`, git not installed, a failing command) gives `none`. The detection reads neither the path nor the credentials of the origin, so a project in a GitLab subgroup is detected like any other. A self-hosted forge under another host name is served by the variable or by the explicit `--ci`, which wins over both. No detection outcome is a refusal. On success, `init` SHALL print which pipeline file it wrote or, when it wrote none, that no CI pipeline was scaffolded; when that follows from the detection, the message SHALL also name `--ci` as the option to give in a fresh copy of the template, since `init` runs once. No message SHALL print the origin.
22. **R22 (pipeline behaviour).** Each pipeline SHALL run `node crewrig build`, then `node crewrig author check` (spec 0320 R11), on every pull request (GitHub) or merge request (GitLab) and on every push to the default branch, and SHALL fail when either command fails. It SHALL give `author check` neither `--strict`, which refuses a valid minimal skill, nor `--base`, which needs git, absent from the GitLab image; the version check is then skipped with its notice and stays a check of the author's own machine. On GitHub, whose static workflow file cannot name the default branch, a push to `main` or `master` stands for it, and a comment in the file SHALL say to change the list when the default branch has another name. Each pipeline SHALL:
    - run on one exact Node.js 24 version, the same in both files, with every action pinned to a full commit SHA and the image pinned to a digest, each with its readable version in a comment;
    - cache `~/.crewrig/versions/`, and nothing else, between runs under a key derived from `crewrig.pin.json`; since GitLab caches only paths inside the project directory, its job SHALL set `HOME` for the launcher to a directory there. A missing cache only costs a download;
    - need no secret and hold the least privilege: on GitHub `contents: read` alone and a checkout that does not persist its credentials, on the `pull_request` event and never `pull_request_target`; on GitLab no declared variable that holds a credential;
    - run once per change: on GitLab, a branch with an open merge request starts no second pipeline; when that branch is the default branch, the merge request pipeline stands for the push.
23. **R23 (ownership of the pipeline).** From the moment it is written, the pipeline file belongs to the organization: no command SHALL rewrite, compare or remove it, its content carries no SemVer promise, and an organization adopts a later shipped version by hand. An organization repository initialized before this requirement gains no pipeline from an update of the pin.
24. **R24 (tests of the pipeline).** With no network, the tests SHALL cover: the full directory listing of R15 for each of `github`, `gitlab` and `none`, by detection and by `--ci`; `--ci` overriding a contrary origin; an unknown, a missing and a repeated `--ci` value (code 2, nothing written); detection with an explicit `--feedback-repo`, for each origin form of R21, a subgroup path and an origin holding credentials, which no message prints; the messages of R21; the removal of the pipeline file and its directories by a failed run (R20); and the properties of R22 that can be read from the two files, the equality of their Node.js versions included. The implementation PR SHALL record on the logbook issue one execution of the GitLab job's script in its pinned image, and state which of the two pipelines was run on a live forge and which was not. The tests SHALL cover both commands of R22 in both files, and a change to these commands SHALL be recorded the same way, with one run on a valid component that passes and one on a component that `build` skips (spec 0320 R12 (f)) that fails.
25. **R25 (a documented bot for the pin).** The `README.md` of the template SHALL print one complete Renovate configuration, for GitHub and GitLab, that changes `version` and `sha256` of `crewrig.pin.json` together in one pull request or merge request, takes the digest that the forge publishes for the asset of that release, needs no credential for github.com, and disables automatic merging for the pin. It SHALL keep the check of the digest by a person against the page of the release, say what the bot reads when `base_url` names a mirror and what an organization without access to github.com does, and state the limits of the configuration. `init` SHALL scaffold no bot configuration, so that no path joins R15. An automated test SHALL read the configuration from the `README.md` itself and check, without the network, that its expression captures both members of the shipped pin, with and without `base_url`.

## Scenarios

**Scenario:** init scaffolds the pipeline of the detected forge

```text
Given a cached pinned version, a fresh template copy, and a git repository whose `origin` is in turn `git@github.com:acme/cfg.git` and `git@gitlab.com:acme/cfg.git`
When  the author runs `node crewrig init` each time, on a fresh copy
Then  the first run creates .github/workflows/crewrig.yml and no .gitlab-ci.yml; the second creates .gitlab-ci.yml and no .github, with feedback_repo = https://gitlab.com/acme/cfg; each names the file it wrote.
```

**Scenario:** init detects no forge

```text
Given a cached pinned version, a fresh template copy, and an `origin` https://git.acme.example/acme/cfg
When  the author runs `node crewrig init`
Then  the exit code is 0, no pipeline file is created, and the output says so and names --ci; with `--ci gitlab` instead, .gitlab-ci.yml is created.
```

**Scenario:** A pull request with a component that build refuses is stopped

```text
Given an organization repository with the scaffolded pipeline, and a change that gives a component a `metadata.tools` value outside the vocabulary of the format, which `build` refuses (spec 0320 R20 lists what it refuses, what it skips with a warning and what it does not check)
When  the change is proposed in a pull request or a merge request
Then  the job runs `node crewrig build`, which names the file and exits with code 1, and the job fails.
```

**Scenario:** init scaffolds the organization config repository from the template

```text
Given a fresh copy of the template (crewrig, crewrig.pin.json, README.md) with its pin set to a locally built archive, an empty ~/.crewrig/versions/, and CREWRIG_RELEASE_BASE_URL pointing at a local server that serves it
When  the author runs `node crewrig init --feedback-repo https://github.com/acme/crewrig-config`
Then  the launcher downloads, verifies and caches the version, forwards `init`, and the directory gains exactly crewrig.config.toml (canonical_repo = https://github.com/crewrig/crewrig, feedback_repo = https://github.com/acme/crewrig-config), config/ORGANIZATION.md, config/TOOLS.md, the copied config/expertise, config/teams and config/level, and the empty artifacts/org/skills, artifacts/org/agents and artifacts/community/hooks; config/SOUL.md, config/PROFILE.md and .gitignore are absent; the exit code is 0.
```

**Scenario:** init takes feedback_repo from the origin remote

```text
Given a cached pinned version, a fresh template copy, and a git repository whose `origin` is https://github.com/acme/crewrig-config
When  the author runs `node crewrig init`
Then  feedback_repo is https://github.com/acme/crewrig-config and the scaffold of R15 is created.
```

**Scenario:** init converts a GitHub scp-style origin and refuses the upstream one

```text
Given a cached pinned version, a fresh template copy, and a git repository whose `origin` is in turn `git@github.com:acme/cfg.git`, `https://github.com/acme/cfg.git/`, `https://GitHub.com/crewrig/crewrig.git/`, `http://github.com/crewrig/crewrig`, `https://www.github.com/CrewRig/CrewRig`, `git@github.com:acme/team/cfg.git`, and `git@git.acme.example:acme/cfg.git`
When  the author runs `node crewrig init` each time, on a fresh copy
Then  the first run writes feedback_repo = https://github.com/acme/cfg; the second writes feedback_repo = https://github.com/acme/cfg, the normalisation having removed the `/` and then the `.git`; the third, fourth and fifth exit with code 2 asking for --feedback-repo, because each origin designates the upstream repository; the sixth and seventh exit with code 2; every run that exits with code 2 writes nothing.
```

**Scenario:** init refuses without a usable origin

```text
Given a cached pinned version and a fresh template copy, with no git repository, or no origin, or an origin `git@git.acme.example:acme/crewrig-config.git`, or an origin holding credentials
When  the author runs `node crewrig init`
Then  it exits with code 2 asking for --feedback-repo, and nothing is written, so no feedback can default to the public upstream repository.
```

**Scenario:** init refuses an existing configuration

```text
Given a cached pinned version and a directory holding crewrig.config.toml
When  the author runs `node crewrig init`
Then  it exits with code 1 naming crewrig.config.toml, says init runs once, and nothing is written, changed or deleted.
```

**Scenario:** init refuses a non-empty directory

```text
Given a cached pinned version and a directory holding the template files, `notes.txt` and `a.txt`
When  the author runs `node crewrig init`
Then  it exits with code 1 naming `a.txt` (ascending byte order), and nothing is written.
```

**Scenario:** init rejects an unsafe feedback repository

```text
Given a cached pinned version and a fresh template copy
When  the author runs `node crewrig init --feedback-repo 'https://h/"x'`
Then  it exits with code 2 and nothing is written, so crewrig.config.toml never holds anything but two string keys.
```

**Scenario:** init accepts exactly the template's files

```text
Given a cached pinned version and a directory holding only .git, crewrig, crewrig.pin.json, README.md and LICENSE
When  the author runs `node crewrig init --feedback-repo https://github.com/acme/crewrig-config`
Then  the scaffold of R15 is created and the exit code is 0.
```

**Scenario:** The cached version runs offline and forwards arguments

```text
Given ~/.crewrig/versions/<version>/ is complete and records the pinned digest, and the base URL is unreachable
When  the user runs `node crewrig build --some-arg value`
Then  no network request is made, the entry point named by crewrig.entry.json receives `build --some-arg value`, and the launcher exits with its exit code.
```

**Scenario:** A digest mismatch is refused

```text
Given a pin naming version X.Y.Z with digest D1 and a server whose archive has digest D2
When  any command is run
Then  the launcher prints D1, D2 and the URL, deletes the download, exits with code 13, and nothing is cached or executed.
```

**Scenario:** A redirected download is verified like any other

```text
Given a valid pin and a local server that answers the asset URL with a 302 to another local port serving the archive
When  the user runs `node crewrig init`
Then  the launcher follows the redirect, hashes only the final body, finds the pinned digest and proceeds; a server redirecting forever ends with code 12 after 5 redirects.
```

**Scenario:** A cached entry with another digest is replaced

```text
Given ~/.crewrig/versions/X.Y.Z/ records digest D0 and the pin names D1, and the server serves the archive of digest D1
When  the user runs a command
Then  the launcher downloads and verifies, replaces the entry by two renames (the old one is the only cached version it deletes), and runs the new entry; had the download failed, the old entry would be untouched.
```

**Scenario:** Two first runs race

```text
Given an empty cache and two launcher processes started together for the same pin
When  both finish extracting and the slower one finds <version>/ already present, complete and recording the pinned digest
Then  it discards its staging directory and runs the existing entry; both exit with the entry point's code and neither exits with 14.
```

**Scenario:** Unreachable base with an empty cache

```text
Given a valid pin, an empty cache and an unreachable base URL
When  the user runs `node crewrig setup`
Then  the launcher prints the URL and the failure, exits with code 12, and leaves no entry under ~/.crewrig/versions/ that a later run would execute.
```

**Scenario:** A malformed pin file is refused

```text
Given crewrig.pin.json holding "version": "^1.0.0"
When  any command is run
Then  one message names crewrig.pin.json and the range as the defect, the exit code is 11, and no request is made.
```

**Scenario:** A malformed base_url member is refused even with a complete cache

```text
Given crewrig.pin.json holds a valid version and digest and base_url "https://h/r?x=1", and a complete cache entry for the pin
When  the user runs any command
Then  the launcher exits with code 11 naming crewrig.pin.json and base_url, and makes no request.
```

**Scenario:** A defective base URL variable does not stop a cached run

```text
Given a complete cache entry for the pin and CREWRIG_RELEASE_BASE_URL set to "not a url"
When  the user runs `node crewrig build`
Then  the command runs from the cache with no request; with an empty cache instead, the launcher exits with code 11 naming CREWRIG_RELEASE_BASE_URL and makes no request.
```

**Scenario:** The base URL override beats the pin member

```text
Given crewrig.pin.json holds base_url "https://mirror.example/releases" and CREWRIG_RELEASE_BASE_URL is "http://127.0.0.1:8123/"
When  a command needs a download
Then  the request goes to http://127.0.0.1:8123/crewrig-v<version>/crewrig-<version>.tgz, and an empty CREWRIG_RELEASE_BASE_URL makes the pin member apply.
```

**Scenario:** A credential in a URL is refused and never printed

```text
Given an empty cache and CREWRIG_RELEASE_BASE_URL set to "https://user:secret@mirror.example/r"
When  any command is run
Then  the launcher exits with code 11 naming the variable, makes no request, and the output holds neither "user" nor "secret"; with a complete cache for the pin instead, the command runs from the cache with no request (R7), the variable being read only when a download is needed.
```

**Scenario:** A hostile archive entry is refused

```text
Given a served archive with the pinned digest that holds an entry named ..\outside (or a symbolic link, or C:\x)
When  the launcher extracts it
Then  it exits with code 14, discards the staging directory, and nothing outside it is written.
```

**Scenario:** The runtime floor is not met

```text
Given a Node.js 22 runtime
When  the user runs `node crewrig init`
Then  one sentence names Node.js 24 and 22, the exit code is 10, and neither the pin nor the network is read.
```

**Scenario:** The template stays compatible with the scaffold

```text
Given the template directory, with its pin rewritten to a locally built archive
When  the end-to-end test runs `node crewrig init --feedback-repo https://github.com/acme/crewrig-config` in a copy against a local server
Then  it exits with code 0, running the launcher file of the template unmodified.
```

**Scenario:** The pipeline refuses a component that the build skips

```text
Given an organization repository with its scaffolded pipeline, and a change that adds a skill whose front matter does not parse
When  the pipeline runs on the pull request or merge request
Then  `node crewrig build` exits 0 with a warning, `node crewrig author check` exits 1 naming the file, and the pipeline fails; with no component, or with the smallest valid skill, it passes.
```

**Scenario:** A bot proposes the next version and its digest together

```text
Given an organization repository with the Renovate configuration of the template README, and a pin older than the latest stable release
When  Renovate runs without a credential for github.com
Then  it opens one pull request whose diff changes `version` and `sha256` of `crewrig.pin.json` to those of that release, and does not merge it.
```

**Scenario:** A write failure midway leaves nothing, and a rerun succeeds

```text
Given a cached pinned version, a fresh template copy, and a scaffold path of R15 that cannot be written
When  the author runs `node crewrig init --feedback-repo https://github.com/acme/cfg`
Then  it exits with code 1, every file and directory created in that run is removed, the directory again holds only the template files, and once the obstacle is removed a second run of the same command exits with code 0 and creates the scaffold of R15.
```

**Scenario:** A feedback repository that is not of repository shape is refused

```text
Given a cached pinned version and a fresh template copy
When  the author runs `node crewrig init --feedback-repo <value>` with each of `https://github.com`, `https://github.com/acme`, `https://github.com/acme/cfg/sub` and `http://github.com/acme/cfg`
Then  each run exits with code 2 and nothing is written, so the value written under feedback_repo is always a repository URL.
```

**Scenario:** A project in a GitLab subgroup receives the feedback

```text
Given a cached pinned version, a fresh template copy, and a git repository whose `origin` is `git@gitlab.com:acme/platform/crewrig-config.git`
When  the author runs `node crewrig init`, then `node crewrig build` with a component whose provenance declares `${FEEDBACK_REPO}`
Then  feedback_repo is https://gitlab.com/acme/platform/crewrig-config, and the marker of the built component names it.
```

**Scenario:** A subgroup on a self-managed GitLab that init cannot recognise by its name

```text
Given a cached pinned version and a fresh template copy
When  the author runs `node crewrig init --feedback-repo https://git.acme.example/acme/platform/cfg`, then again with CREWRIG_GITLAB_HOSTS=git.acme.example
Then  the first run exits with code 2, names CREWRIG_GITLAB_HOSTS and writes nothing; the second writes the value.
```

**Scenario:** A relative redirect is a download failure

```text
Given a valid pin, an empty cache and a local server that answers the asset URL with a 302 whose Location is the relative reference /elsewhere/crewrig.tgz
When  the user runs `node crewrig init`
Then  the launcher exits with code 12, follows no redirect, and caches and executes nothing.
```

## Out of scope

- A bot configuration scaffolded by `init`, and a recipe for a bot other than Renovate: R25 documents one configuration (#2579), and the pin remains a reviewed file.
- `setup`, `build`, `update` and every command beyond `init`; the files the framework reads from the organization directories; the `.gitignore` for personal layers (WP4, which owns that content); the exit-code binding of WP4's commands (R10 asks their specs for it).
- `config/SOUL.md.template`, `config/PROFILE.md.template`, the `config/claude`, `config/gemini` and `config/copilot` templates and the memory-server service files in the archive: left to WP4 with `setup`.
- A repository URL with more than two path segments as `canonical_repo`; a Gitea or Forgejo pipeline, recorded in `docs/cli-matrix/parity-gaps.md`; and publishing or packaging the organization's artifacts from CI.
- Creating or publishing the GitHub template repository (an administrator act), signature verification, authenticated mirrors, restricting the base URL host, cache pruning, the standalone binary, the one-command setup (0288 *Out of scope*; WP8).
- Overlay path declarations or any `crewrig.config.toml` key beyond the two of R16.
- Editing `docs/adr/0022-distribution-model.md` in the spec-PR (R18 assigns it to the implementation PR), and correcting the job names in `docs/framework-release.md`, a documentation follow-up the plan folds in without a requirement.
- Any change on `main` before the final merge (0288 R16, R29, R30).

## Open questions

None. The six questions of the first draft were closed by the owner on 2026-11-21: directory names mirror the framework paths (R15); `feedback_repo` comes from `--feedback-repo` or the `origin` remote and is never defaulted to the upstream (R14, R16); launcher exit codes 10 to 14 (R10); the closed list of files `init` tolerates (R14); `base_url` lives in the pin file, public surface 1 (R2, R8); limits of 30 s inactivity, 5 redirects, 16 MiB download and 64 MiB extracted (R8, R9), sized against the 206130-byte archive of `crewrig-1.0.0-next.1`, a future overrun going through an amendment.
