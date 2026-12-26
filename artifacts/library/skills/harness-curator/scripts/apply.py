#!/usr/bin/env python3
"""harness_curate — Apply step.

Reads the cluster JSON emitted by ``curate.py`` on stdin and either opens
one issue per cluster on whichever forge hosts that cluster's canonical
repository — GitHub via ``gh``, GitLab via ``glab``, Gitea via ``tea``,
selected from the target repository's host — or, with ``--dry-run-apply``,
prints the resolved forge argv as one JSON line per cluster without running
anything. The GitHub argv path is kept byte-for-byte identical to the
original single-forge behavior (spec 0105 R7).

The script is invoked by ``curate.ts`` through ``$MEMPALACE_PYTHON``
rather than via shebang exec, so that any future ``from mempalace …``
import resolves against the same interpreter that ``curate.py`` uses.
The ``#!/usr/bin/env python3`` shebang above is kept so a human can still
run the script standalone for debugging.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from typing import Optional
from urllib.parse import urlsplit


def _detect_forge(url: str) -> str:
    """Select the forge CLI family from a canonical repository URL's host.

    `github.com` → ``"github"``; `gitlab.com`, a host whose name begins
    ``gitlab.``, or a host present in the comma-separated
    ``CREWRIG_GITLAB_HOSTS`` env var (default unset → empty; spec 0105 R9's
    deterministic, default-unset self-hosted-GitLab allowlist) →
    ``"gitlab"``; any other host → ``"gitea"``. Robust to a URL with or
    without a scheme. Mirrors spec 0103 R9 and spec 0105 R1.
    """
    # urlsplit only fills netloc when a scheme (or leading `//`) is present;
    # prepend `//` for a bare `host/owner/repo` so the host parses reliably.
    parsed = urlsplit(url.strip() if "://" in url else "//" + url.strip())
    host = (parsed.hostname or "").lower()
    if host in ("github.com", "www.github.com"):
        return "github"
    if host == "gitlab.com" or host.startswith("gitlab."):
        return "gitlab"
    allow = {
        h.strip().lower()
        for h in os.environ.get("CREWRIG_GITLAB_HOSTS", "").split(",")
        if h.strip()
    }
    if host in allow:
        return "gitlab"
    return "gitea"


def _clean_target(target: str) -> str:
    """Strip a `/blob/…` or `/tree/…` file-URL suffix to the repo root.

    Defensive: a filer may set `canonical:` to a file URL
    (`https://<host>/<o>/<r>/blob/<branch>/<path>`) despite the schema
    requiring the bare repo form. Single-sources the issue-#63 normalization
    previously duplicated in `_build_cmd` and `_repo_slug`, emitting the
    unchanged warning on stderr. Idempotent: a clean URL passes through with
    no warning. Schema contract: harness-report/SKILL.md → `canonical` field.
    """
    for sep in ("/blob/", "/tree/"):
        if sep in target:
            print(
                f"  warn: target_repo '{target}' contains '{sep}'; "
                "stripping to repo root. Filers should set canonical "
                "to the repo URL, not a file URL.",
                file=sys.stderr,
            )
            return target.split(sep, 1)[0]
    return target


def _repo_ref(forge: str, cleaned: str) -> str:
    """Derive the repository reference the selected forge CLI accepts, from an
    already-`_clean_target`-normalized canonical URL (spec 0105 R3):

    - github: strip the `https://github.com/` prefix to the bare
      `owner/repo` slug — kept VERBATIM so the `gh` argv stays byte-for-byte
      identical to the original single-forge behavior (spec R7);
    - gitlab: the cleaned URL cut before the first `/-/`, the separator that
      GitLab puts between a project and its pages, or before a final `/-`
      (spec 0105 R3); `glab -R` takes that full URL, which covers self-hosted
      hosts and nested subgroups;
    - gitea: the last two path segments (`owner/repo`); a path of more than
      two segments warns on stderr, since the host is not a GitLab host.
    """
    if forge == "github":
        return cleaned.replace("https://github.com/", "")
    if forge == "gitlab":
        return re.split(r"/-(?:/|$)", cleaned, maxsplit=1)[0]
    # gitea: owner/repo from the final two non-empty path segments.
    parsed = urlsplit(cleaned if "://" in cleaned else "//" + cleaned)
    if len([p for p in parsed.path.split("/") if p]) > 2:
        print(
            f"  warn: target_repo on host '{parsed.hostname or ''}' has more than "
            "two path segments; cut to its last two. If that host is a GitLab "
            "host, list it in CREWRIG_GITLAB_HOSTS.",
            file=sys.stderr,
        )
    parts = [p for p in cleaned.split("/") if p]
    return "/".join(parts[-2:])


def _build_cmd(cluster: dict) -> list[str]:
    """Build the per-forge `issue create` argv for a cluster (spec R2, R4).

    Dispatches on the target repository's host. The GitHub branch is
    byte-for-byte identical to the original single-forge output (spec R7).
    The `harness-feedback` label name is forge-independent (spec R4).
    """
    target = cluster["target_repo"]
    cleaned = _clean_target(target)
    forge = _detect_forge(target)
    ref = _repo_ref(forge, cleaned)
    title = cluster["title"]
    body = cluster["body"]
    labels = cluster.get("labels", ["harness-feedback"])
    if forge == "gitlab":
        return [
            "glab", "issue", "create",
            "--repo", ref,
            "--title", title,
            "--description", body,
            "--label", ",".join(labels),
        ]
    if forge == "gitea":
        return [
            "tea", "issues", "create",
            "--repo", ref,
            "--title", title,
            "--description", body,
            "--labels", ",".join(labels),
        ]
    # github (default): unchanged argv — same flag order, same warning path.
    cmd = [
        "gh", "issue", "create",
        "--repo", ref,
        "--title", title,
        "--body", body,
    ]
    for lbl in labels:
        cmd.extend(["--label", lbl])
    return cmd


def _dedup_list_cmd(forge: str, repo_ref: str, cluster_key: str) -> list[str]:
    """Build the per-forge list/search argv for the dedup lookup (spec 0105 R5, as
    amended).

    Each forge lists `harness-feedback` issues in every state (open and
    closed) matching the cluster-key phrase, reading the title, URL, body,
    state and number that `_decide` needs. The title match is made by
    `_matching_issues`, so the forge-specific search need only narrow the set.

    - github: `gh issue list … --search "… in:title" --state all --json
      title,url,body,state,number` — every state; the search only narrows;
    - gitlab: `glab issue list … --search "…" --all --output json` (`--all`
      adds the closed issues; glab lists open ones by default);
    - gitea: `tea issues list … --keyword "…" --state all --output json
      --fields index,title,state,url,body`. The `--fields` list is REQUIRED
      to carry `url` and `body` — `tea issues list --output json` uses tea's
      DEFAULT field set, which omits both.
    """
    if forge == "gitlab":
        return [
            "glab", "issue", "list",
            "--repo", repo_ref,
            "--label", "harness-feedback",
            "--all",
            "--search", f"Friction cluster: {cluster_key}",
            "--output", "json",
            "--per-page", "50",
        ]
    if forge == "gitea":
        return [
            "tea", "issues", "list",
            "--repo", repo_ref,
            "--labels", "harness-feedback",
            "--state", "all",
            "--keyword", f"Friction cluster: {cluster_key}",
            "--fields", "index,title,state,url,body",
            "--output", "json",
            "--limit", "50",
        ]
    # github (default): every state, with the fields R5 names.
    return [
        "gh", "issue", "list",
        "--repo", repo_ref,
        "--label", "harness-feedback",
        "--state", "all",
        "--search", f"Friction cluster: {cluster_key} in:title",
        "--json", "title,url,body,state,number",
        "--limit", "50",
    ]


# One leading run of non-word, non-whitespace characters followed by
# whitespace — the optional single-token Gitmoji-and-space prefix
# `compose_body()` now composes (spec 0105 R5, position (b)).
_LEADING_TOKEN_RE = re.compile(r"^[^\w\s]+\s+")


def _title_matches(title: str, cluster_key: str) -> bool:
    """Pure title-prefix test (no I/O) for the dedup lookup (spec 0105 R5, as
    amended).

    True when the title matches the canonical prefix `Friction cluster: <key> (`
    at either of two positions: (a) at the very start of the title — the
    original, unconditionally-preserved behavior, tried first — or, only when
    (a) does not match, (b) immediately after stripping one leading run of
    non-word, non-whitespace characters followed by whitespace (an optional
    single-token Gitmoji prefix, e.g. `🐛 `).

    The trailing ` (` anchor is load-bearing at whichever position makes
    the match — it prevents substring collisions between sibling cluster
    keys (e.g. `yq` vs `yq-merge`).
    """
    prefix = f"Friction cluster: {cluster_key} ("
    if title.startswith(prefix):
        return True
    return _LEADING_TOKEN_RE.sub("", title, count=1).startswith(prefix)


def _as_number(value) -> Optional[int]:
    """An issue number as an int: a JSON integer, or a string of decimal digits
    (tea reports `index` as text). Booleans and anything else are not numbers."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and re.fullmatch(r"[0-9]+", value):
        return int(value)
    return None


def _normalize_issue(item: dict) -> dict:
    """Read one lookup item in any forge's JSON shape (spec 0105 R5, R13, R17).

    The URL is `url`, `web_url` or `html_url`; the number is `number` (GitHub),
    `iid` (GitLab) or `index` (Gitea), as an int or as digits; the body is
    `body` or `description`, kept only when it is a string. The issue is open
    only when its state, case-insensitively, begins with `open`: any other
    value, or a missing state, is not open (R17).
    """
    title = item.get("title")
    url = next(
        (v for v in (item.get(k) for k in ("url", "web_url", "html_url"))
         if isinstance(v, str) and v),
        None,
    )
    number = next(
        (n for n in (_as_number(item.get(k)) for k in ("number", "iid", "index"))
         if n is not None),
        None,
    )
    state = item.get("state")
    body = next(
        (v for v in (item.get("body"), item.get("description")) if isinstance(v, str)),
        None,
    )
    return {
        "title": title if isinstance(title, str) else "",
        "url": url,
        "number": number,
        "open": isinstance(state, str) and state.lower().startswith("open"),
        "body": body,
    }


def _matching_issues(items: list, cluster_key: str) -> list[dict]:
    """The normalised issues whose title matches the cluster's prefix (R5)."""
    issues = [_normalize_issue(item) for item in items]
    return [i for i in issues if _title_matches(i["title"], cluster_key)]


_TRAILER_RE = re.compile(r"<!-- curator-drawers:((?: \S+)*) -->")
_LEGACY_TITLE_RE = re.compile(r"[0-9]+\. \*\*(.*)\*\*")


def _parse_trailer(body: Optional[str]) -> Optional[set]:
    """The drawer ids listed by the trailer of spec 0105 R10, or None
    when the body has none.

    The trailer is recognised only as the last non-empty line (surrounding
    whitespace ignored) and only in the exact `<!-- curator-drawers: <id> … -->`
    form. The same text anywhere else in the body is not a trailer.
    """
    if not isinstance(body, str):
        return None
    lines = [ln.strip() for ln in body.splitlines() if ln.strip()]
    if not lines:
        return None
    found = _TRAILER_RE.fullmatch(lines[-1])
    if found is None:
        return None
    return set(found.group(1).split())


def _legacy_titles(body: Optional[str]) -> set:
    """Friction titles of the legacy `<n>. **<title>**` lines (R12). Frozen: the
    historical body format, never extended to other shapes."""
    if not isinstance(body, str):
        return set()
    titles = set()
    for line in body.splitlines():
        found = _LEGACY_TITLE_RE.fullmatch(line.rstrip())
        if found is not None:
            titles.add(found.group(1))
    return titles


def _valid_drawer_id(did) -> bool:
    """A drawer id the trailer can list and a citation can name (R10): a
    non-empty string with no whitespace and no `--`."""
    return isinstance(did, str) and re.fullmatch(r"\S+", did) is not None and "--" not in did


def _issue_sort_key(issue: dict) -> tuple:
    """Oldest first (R13): the lowest number; an unnumbered issue sorts after
    every numbered one; equal keys are ordered by URL."""
    url = issue.get("url") or ""
    number = issue.get("number")
    if number is None:
        return (1, 0, url)
    return (0, number, url)


def _decide(cluster: dict, issues: list) -> tuple[int, dict, Optional[str]]:
    """Decide one cluster from its matching issues (spec 0105 R11-R14,
    R16). Pure: no I/O, so every row is testable without a forge.

    Returns (row, repairs, dedup_match). `repairs` maps each citable drawer
    id to the URL of its oldest citing issue (R13) on every row. Row 1: an
    open match, skip. Row 2: every friction has a valid id and a closed match
    cites it, skip. Row 3: file the cluster. `dedup_match` is the URL the skip
    log and the dry run report on rows 1 and 2, and None on row 3.
    """
    frictions = cluster.get("frictions", [])
    cited_by: dict[str, list[dict]] = {}
    for issue in issues:
        if issue["url"] is None:
            continue  # no readable URL: cannot be a stamp target, cites nothing (R17)
        trailer = _parse_trailer(issue["body"])
        legacy = set() if trailer is not None else _legacy_titles(issue["body"])
        for f in frictions:
            did = f.get("_drawer_id")
            if not _valid_drawer_id(did):
                continue
            if trailer is not None:
                cited = did in trailer
            else:
                cited = f.get("title") in legacy
            if cited:
                cited_by.setdefault(did, []).append(issue)

    repairs: dict[str, str] = {}
    for f in frictions:
        did = f.get("_drawer_id")
        if _valid_drawer_id(did) and did in cited_by:
            repairs[did] = min(cited_by[did], key=_issue_sort_key)["url"]

    open_matches = [i for i in issues if i["open"]]
    if open_matches:
        first = min(open_matches, key=_issue_sort_key)
        return 1, repairs, first["url"] or first["title"]

    all_citers = [i for citers in cited_by.values() for i in citers]
    every_cited = bool(frictions) and all(
        _valid_drawer_id(f.get("_drawer_id")) and f.get("_drawer_id") in cited_by
        for f in frictions
    )
    if every_cited:
        return 2, repairs, min(all_citers, key=_issue_sort_key)["url"]
    return 3, repairs, None


def _lookup_issues(forge: str, repo_ref: str, cluster_key: str) -> Optional[list[dict]]:
    """Look up every `harness-feedback` issue on the selected forge, in every
    state, whose title matches the cluster's canonical prefix (spec 0105 R5,
    R6). Returns the normalised matching issues, or None when the lookup fails.

    Race condition: two concurrent curator runs could both miss the duplicate
    and both open an issue. V1 ignores this — the scheduler runs serially on
    one machine and the reactive trigger is rare.

    Fails open on ANY error — a tool error, a missing forge CLI binary, or
    unparseable output all resolve to None, which the caller treats as no
    match, so the cluster's issue is still opened (spec R6): a duplicate is
    recoverable, a missed friction is not.
    """
    cmd = _dedup_list_cmd(forge, repo_ref, cluster_key)
    try:
        result = subprocess.run(cmd, check=True, capture_output=True, text=True)
        items = json.loads(result.stdout or "[]")
        return _matching_issues(items, cluster_key)
    except Exception as e:  # noqa: BLE001 — spec R6 fail-open: any error → no-match
        # Fail open: log and let the cluster open. Duplicates are
        # recoverable; a missed friction is not.
        print(
            f"  warn: dedup query failed on {repo_ref} for '{cluster_key}': {e}; "
            "treating as no-match.",
            file=sys.stderr,
        )
        return None


def _stamp_drawer(did: str, url: str) -> bool:
    """Stamp `opened_as: <url>` on drawer `did` and verify the write stuck.

    Re-fetches the drawer, appends the correlation line, writes it back,
    then re-fetches once more to confirm the exact substring landed —
    closing the silent-writeback-failure gap (issue #1272): a
    `tool_update_drawer` call that raises, returns a falsy `success`, or
    silently no-ops must be caught here rather than assumed successful.
    Any failure prints one `warn:` line (mirroring the existing write-back
    warning style) and returns False; only a fully-verified round trip
    returns True.
    """
    try:
        drawer = tool_get_drawer(drawer_id=did)
    except Exception as e:  # noqa: BLE001 — any read failure is a stamp failure
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            f"get_drawer raised {e}",
            file=sys.stderr,
        )
        return False
    if not isinstance(drawer, dict) or "content" not in drawer or drawer.get("error"):
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            f"get_drawer returned unexpected shape {drawer!r}",
            file=sys.stderr,
        )
        return False

    new_content = drawer["content"].rstrip() + f"\nopened_as: {url}\n"

    try:
        result = tool_update_drawer(drawer_id=did, content=new_content)
    except Exception as e:  # noqa: BLE001 — any write failure is a stamp failure
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            f"update_drawer raised {e}",
            file=sys.stderr,
        )
        return False
    if not isinstance(result, dict) or not result.get("success"):
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            f"update_drawer returned {result!r}",
            file=sys.stderr,
        )
        return False

    try:
        reread = tool_get_drawer(drawer_id=did)
    except Exception as e:  # noqa: BLE001 — any re-read failure is a stamp failure
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            f"verification get_drawer raised {e}",
            file=sys.stderr,
        )
        return False
    if (
        not isinstance(reread, dict)
        or "content" not in reread
        or reread.get("error")
        or f"opened_as: {url}" not in reread["content"]
    ):
        print(
            f"  warn: failed to stamp opened_as on drawer {did}: "
            "verification re-read did not contain the expected "
            "'opened_as' stamp",
            file=sys.stderr,
        )
        return False

    return True


def _collect_drawer_ids(cluster: dict) -> tuple[list[str], int]:
    """Return (present_ids, missing_count). Caller emits a stderr warning
    when missing > 0 so frictions without `_drawer_id` are surfaced rather
    than silently dropped from the write-back set."""
    ids: list[str] = []
    missing = 0
    for fr in cluster.get("frictions", []):
        did = fr.get("_drawer_id")
        if did:
            ids.append(did)
        else:
            missing += 1
    return ids, missing


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--dry-run-apply",
        action="store_true",
        help="Print the resolved gh argv per cluster as JSON lines and exit 0.",
    )
    parser.add_argument(
        "--dedup",
        action="store_true",
        help=(
            "Skip clusters that an existing harness-feedback issue on the "
            "target repo already covers: an open one, or a closed one citing "
            "every drawer of the cluster. Matched on the canonical title "
            "prefix. Stamps opened_as on the drawers a matching issue cites. "
            "Combine with --dry-run-apply to inspect what would change."
        ),
    )
    args = parser.parse_args()

    data = json.load(sys.stdin)
    clusters = data.get("clusters", [])
    if not clusters:
        print("No clusters above threshold; no issues to open.")
        return 0

    if args.dry_run_apply:
        for c in clusters:
            # Dedup probe runs even in dry-run-apply so tests can assert
            # the resolved behavior without a live `gh issue create`.
            # When --dedup is off, the dedup_match line carries null so
            # the wire shape stays uniform across modes.
            dedup_match: Optional[str] = None
            repairs: dict[str, str] = {}
            if args.dedup:
                target = c["target_repo"]
                forge = _detect_forge(target)
                issues = _lookup_issues(
                    forge, _repo_ref(forge, _clean_target(target)), c["cluster_key"]
                )
                if issues is not None:
                    _, repairs, dedup_match = _decide(c, issues)
            print(json.dumps(_build_cmd(c)))
            # Issue #69: surface the drawers that would receive the
            # `opened_as` correlation stamp. Object shape (not array) so
            # existing argv-array assertions (`grep '^\['`) ignore it.
            drawer_ids, missing = _collect_drawer_ids(c)
            if missing:
                print(
                    f"  warn: cluster '{c['cluster_key']}' has {missing} "
                    "friction(s) without _drawer_id; will not be stamped.",
                    file=sys.stderr,
                )
            print(json.dumps({
                "would_update_drawers": [d for d in drawer_ids if d not in repairs],
                "cluster_key": c["cluster_key"],
            }))
            print(json.dumps({
                "dedup_match": dedup_match,
                "cluster_key": c["cluster_key"],
            }))
            if args.dedup:
                print(json.dumps({
                    "would_repair_drawers": [
                        {"drawer": d, "url": u} for d, u in repairs.items()
                    ],
                    "cluster_key": c["cluster_key"],
                }))
        return 0

    # Real --apply path. Capture a duped fd 1 BEFORE importing
    # mempalace.mcp_server — that import swaps sys.stdout to keep the
    # MCP JSON-RPC channel clean (the stdout hazard that also
    # motivates curate.py's module-top dup). Result
    # URLs and the run summary go through _real_stdout so the caller
    # can capture them; progress messages route to stderr explicitly.
    _real_stdout = os.fdopen(os.dup(1), "w", encoding="utf-8", closefd=False)
    global tool_get_drawer, tool_update_drawer
    from mempalace.mcp_server import tool_get_drawer, tool_update_drawer

    opened = []
    failures = []
    skipped_duplicates: list[dict] = []
    writeback_failures = 0
    for c in clusters:
        target = c["target_repo"]
        title = c["title"]
        # Drawers whose repair (spec 0105 R13) was attempted in this run,
        # successfully or not: the post-create write-back must not touch them (R15).
        attempted: set[str] = set()
        if args.dedup:
            forge = _detect_forge(target)
            issues = _lookup_issues(
                forge, _repo_ref(forge, _clean_target(target)), c["cluster_key"]
            )
            if issues is not None:
                row, repairs, existing = _decide(c, issues)
                # Repair runs before the skip, so a skipped cluster still backfills.
                for did, repair_url in repairs.items():
                    attempted.add(did)
                    print(
                        f"--- Repairing opened_as on drawer {did}: {repair_url}",
                        file=sys.stderr,
                    )
                    if not _stamp_drawer(did, repair_url):
                        writeback_failures += 1
                if row in (1, 2):
                    why = (
                        f"already open: {existing}"
                        if row == 1
                        else f"all drawers cited by closed: {existing}"
                    )
                    print(
                        f"--- Skipping duplicate cluster '{c['cluster_key']}' ({why})",
                        file=sys.stderr,
                    )
                    skipped_duplicates.append({
                        "cluster": c["cluster_key"],
                        "url": existing,
                    })
                    continue
        print(f"--- Opening issue on {target}: {title}", file=sys.stderr)
        cmd = _build_cmd(c)
        try:
            result = subprocess.run(cmd, check=True, capture_output=True, text=True)
            url = result.stdout.strip()
            opened.append({"cluster": c["cluster_key"], "url": url})
            # Write-back: stamp `opened_as: <url>` on every drawer that
            # contributed to the cluster (issue #69). Re-fetch then
            # update because tool_update_drawer REPLACES content; this
            # narrows the clobber window against concurrent edits.
            # Partial failures are counted and logged but do NOT mark
            # the cluster failed — the issue is already opened on
            # the target forge. The aggregate is surfaced in the final summary so
            # the maintainer sees that some drawers remain unstamped.
            drawer_ids, missing = _collect_drawer_ids(c)
            if missing:
                print(
                    f"  warn: cluster '{c['cluster_key']}' has {missing} "
                    "friction(s) without _drawer_id; will not be stamped.",
                    file=sys.stderr,
                )
            for did in drawer_ids:
                if did in attempted:
                    continue  # repaired (or repair failed) above: exactly once (R15)
                if not _stamp_drawer(did, url):
                    writeback_failures += 1
        except subprocess.CalledProcessError as e:
            failures.append({"cluster": c["cluster_key"], "error": e.stderr.strip()})

    print("", file=_real_stdout)
    print(f"Opened: {len(opened)} issue(s)", file=_real_stdout)
    for o in opened:
        print(f"  - {o['cluster']}: {o['url']}", file=_real_stdout)
    if skipped_duplicates:
        print(
            f"Skipped (dedup): {len(skipped_duplicates)} duplicate cluster(s)",
            file=_real_stdout,
        )
        for s in skipped_duplicates:
            print(f"  - {s['cluster']}: {s['url']}", file=_real_stdout)
    _real_stdout.flush()
    if writeback_failures:
        print(
            f"Write-back failures: {writeback_failures} drawer(s) not stamped; "
            "next curator run may re-open these issues.",
            file=sys.stderr,
        )
    if failures:
        print(f"Failures: {len(failures)}", file=sys.stderr)
        for f in failures:
            print(f"  - {f['cluster']}: {f['error']}", file=sys.stderr)
        return 4
    if writeback_failures:
        return 5
    return 0


if __name__ == "__main__":
    sys.exit(main())
