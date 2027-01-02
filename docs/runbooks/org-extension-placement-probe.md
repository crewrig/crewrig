# Runbook — organization extension placement probe

<!-- crewrig-doc: published=false -->

Spec 0334 places an organization extension in each assistant's own plugin
store. Four questions decide how that placement is built and checked (R8, R9):
whether an assistant resolves its plugin-root token in a plugin it loads where
it stands, whether a copy it holds can be checked against the flow's build, what
an update or a reinstall leaves behind, and what a second route of the same name
does. This runbook records how those questions were answered, and what was not.

It does not run the probe. The results below were recorded on 2026-12-31 with
the isolated procedure of the first section; a new assistant version is
checked by repeating it and appending a dated section.

## Procedure

Run each assistant with its home directory in a scratch folder, its own
configuration-directory variable pointing into that folder where it has one,
no keychain, and no network. A local stand-in replaces the model and the forge.
Never run the probe against the real home directory: it installs plugins.

The commands are the ones the install flow runs (`scripts/lib/install/`):

| Assistant | Register | Install | Check |
|---|---|---|---|
| Claude Code | `claude plugin marketplace add <dir> --scope user` | `claude plugin install <name>@<market> --scope user` | `claude plugin list` |
| Copilot CLI | (none today; the placement of spec 0334 uses a local marketplace, decision D1) | `copilot plugin install <dir>` | `copilot plugin list --json` |
| Antigravity CLI | (none) | `agy plugin install <dir>` | `agy plugin list --json` (gives the `path`) |

The Gitea tool `gt` (Gitea CLI, 2.3.0 or later) is probed through its own
calls: `gt auth status --json` for the login, `gt api` for the release
operations, and `gt --version` for the version.

`<dir>` is a built copy of a test extension, with the launched files and a
language server outside `dist/`.

## The questions

| Question | Result | If another version differs |
|---|---|---|
| P1. Copilot CLI: is `${COPILOT_PLUGIN_ROOT}` resolved in a plugin loaded live? | Yes, for the hook, and in the MCP server's arguments: both started from our folder. | The comparison of step 17 fails, or the copy is not live: P2. |
| P2. Copilot CLI: is a marketplace copy checkable? | Yes: `source: "live"`, `installedFrom` our folder. | Record it as not checkable; warn and replace, as the owner decided. |
| P3. Claude Code: is `${CLAUDE_PLUGIN_ROOT}` resolved in a plugin loaded in place? | Yes, for the hook and the MCP server. | Placement fails and the old copy is restored. |
| P4. Claude Code: is it resolved in `.lsp.json`? | **Not settled.** The server was loaded but never started: Claude Code refuses language servers for files in its scratch folder. | Not needed: the flow writes an absolute path. |
| P5. Reinstall and upgrade, Claude Code | The folder is read in place. A second `install` says "already installed"; `plugin update` then records the new version. A second `marketplace add` exits 0. | If `readFromFolder` is absent, uninstall then install, which refreshed the cached copy. |
| P6. Reinstall and upgrade, Copilot CLI | Both work, and the next session ran the new version. A second `marketplace add` **fails** ("already registered"). | Do not judge by the `add`; judge by the final `plugin list --json`. |
| P7. Same name from two routes | Copilot CLI lists both and **runs both hooks**. Claude Code with two marketplaces ran the hook of one version and the MCP server of the other. | The flow refuses the case (R9). |
| P8. `agy plugin install` over an existing copy | Replaces the whole directory: a dropped file and a file added by hand both disappear. `plugin list --json` gives the `path`. | Hand edits are saved before the call. |
| P9. `gt`: exit status after HTTP 401, 404, 500 | Never 0, for the release list, read by tag, create, upload, edit, request list and request create (4 for 401, else 1). | The result is read back, as for `tea`. |
| P10. `gt`: asset upload fails after the release was created | Exit 1, and the release stays. | A rerun attaches the asset (spec 0333 R3). |
| P11. `gt`: login from `GITEA_TOKEN` only | `auth status --json` lists it (`method: "token"`). | None needed. |

## Caveats that the install does not detect

- **Token resolution (P1, P3) holds only for the versions probed.** A version
  that does not resolve the plugin-root token leaves the files identical to the
  build, so a comparison of files reports success with a dead hook or server.
  The flow does not detect this at install time.
- **P4 is open.** The delivery of launched files writes an absolute path into
  `.lsp.json`, so it does not depend on P4. An absolute path breaks if the home directory moves;
  reinstalling repairs it.

## What was not proven

- **P4**, as above.
- **Windows.** Every result is from macOS. Runs on Windows use stand-ins, and
  real ones are recorded as not exercised (spec 0334 R15).
- **Gemini CLI.** No placement question was probed for it: it keeps the render
  of `build-extension` and the existing placement.
- **Forge runs.** P9 to P11 were measured on `gt` 2.3.0 against the stand-in
  server only. No real Gitea server was used.

## Recorded versions (2026-12-31, macOS)

Claude Code 2.1.358, Copilot CLI 1.0.90, `agy` 1.6.7, `gt` 2.3.0.

## Recording a new run

Append a section with the date, the operating system, the versions, the
answer to each question and any question that changed. Keep the table above
as the record of 2026-12-31, and state in the new section which fallback was
taken for each change.

## 2027-01-02, removal of an organization copy (spec 0335 R9)

macOS. Claude Code 2.1.358, Copilot CLI 1.0.90, `agy` 1.6.7. Each assistant ran with
a scratch `HOME` and its configuration variables in that scratch folder, from an
environment that inherited no variable (so no token), with the network replaced by
a dead local proxy. No login was run. A test extension with a stored-data marker
stood in for an installed copy. Gemini CLI was not probed.

| Question | Result | Decision |
|---|---|---|
| U1. Claude Code: `plugin uninstall <id> --scope user` with the copy read in place | Exit 0; the registration is dropped from the list. The folder the plugin reads from is **not** touched: a hand edit in it survives. Claude Code keeps its own cache copy under `plugins/cache/<market>/<name>/<version>/`, marked `.orphaned_at`. | Remove the folder and the marketplace entry ourselves. The cache copy is left to the assistant. |
| U2. Claude Code: not registered | Exit 1: `not found in installed plugins`; with `--json` the `failureCode` is `not_installed`. | The list is read first; an absent registration is not a failure. |
| U3. Claude Code: the folder already gone, still registered | Exit 0. | A registration without a folder is removed. |
| U4. Claude Code: stored data `plugins/data/<id>/` | Without `--keep-data` the marker survived in both runs of this version, although the help text says the data is preserved only with the flag. | Pass `--keep-data`, so the result does not depend on the default. |
| U5. Copilot CLI: `plugin uninstall <name>@<market>` of a live plugin | Exit 0, but the plugin is only **disabled**: "It is still on disk ... nothing was removed". It stays in `plugin list --json` with `enabled: false`. | "Unregister" means disable. The folder is removed by the flow. The disabled entry remains; the flow cannot delete it without removing the marketplace of every extension. |
| U6. Copilot CLI: not installed | Exit 1: `is not installed`. | As U2. |
| U7. Copilot CLI: disabled entry whose folder is gone | `plugin list --json` still exits 0 and lists it. A reinstall with the folder absent exits 1 (`source directory not found`). With the folder back, the reinstall exits 0 and enables it again. | A later placement re-creates the folder before it installs, as today. |
| U8. `agy plugin uninstall <name>` of an installed copy | Exit 0. The folder `config/plugins/<name>` is removed with everything in it, a hand edit included. No sibling folder and no import-manifest entry is left. | Hand edits are saved before the call. |
| U9. `agy`: not installed | Exit 1: `is not installed`. A `name@market` form gives the same result. | As U2. |
| U10. Every assistant: no network | Every command above completed through the dead proxy. | No network is needed to remove. |

Not proven: Gemini CLI's reading of a folder left beside its extensions (not
probed; the removal moves a copy under `~/.crewrig/org-extensions/`, which no
assistant scans, so the answer does not change the design). Windows.
