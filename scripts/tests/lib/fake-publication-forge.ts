// fake-publication-forge.ts — a stateful stand-in for gh, glab and tea as `author publish` calls them (spec 0333 R3 to R6).
// `answer` takes one argument vector, changes the state and returns what the tool would print, in that tool's own output
// shape (tea exits 0 after an HTTP error and writes its status line to stderr). The vectors are matched exactly: one that
// is not listed here is recorded in `unknown` and refused, so a changed call fails the suite instead of passing by luck.
// The state is plain JSON, so the same function serves an in-process runner and a stand-in executable (crewrig-author-publish-tools).

import fs from "node:fs";
import path from "node:path";

import type { ToolRun } from "../../lib/crewrig-cli/author/extensions/forge-tools.ts";

export interface FakeAsset {
  name: string;
  /** base64 of the stored bytes. */
  data: string;
  /** GitHub's asset state; anything but `uploaded` is an unfinished upload. */
  state: string;
}

export interface FakeRelease {
  tag: string;
  draft: boolean;
  assets: FakeAsset[];
}

export interface FakeRequest {
  head: string;
  base: string;
  title: string;
  body: string;
}

export interface FakeForge {
  releases: FakeRelease[];
  requests: FakeRequest[];
  /** Every call, as `[tool, ...args]`. */
  calls: string[][];
  unknown: string[][];
  /** The 1-based index of the call that is refused; an interrupted creation leaves its half behind. */
  failCall?: number;
  /** Calls whose joined vector contains this text are refused. */
  failMatch?: string;
  /** What a refused call writes to stderr. */
  failText?: string;
  /** base64 bytes served instead of the stored ones, by asset name. */
  served: Record<string, string>;
}

export function emptyForge(releases: FakeRelease[] = []): FakeForge {
  return { releases, requests: [], calls: [], unknown: [], served: {} };
}

export function release(
  tag: string,
  assets: Record<string, Buffer> = {},
  extra: { draft?: boolean; state?: string } = {},
): FakeRelease {
  return {
    tag,
    draft: extra.draft ?? false,
    assets: Object.entries(assets).map(([name, bytes]) => ({
      name,
      data: bytes.toString("base64"),
      state: extra.state ?? "uploaded",
    })),
  };
}

const ok = (stdout = "", stderr = ""): ToolRun => ({ missing: false, status: 0, stdout, stderr });
const no = (stderr: string): ToolRun => ({ missing: false, status: 1, stdout: "", stderr });

/** The calls that change the forge, among those recorded. */
export function writes(forge: FakeForge): string[] {
  return forge.calls
    .map((call) => call.join(" "))
    .filter((call) =>
      /^(gh release (create|upload|edit)|glab release (create|upload)|tea releases |gh pr create|glab mr create|tea pulls create)/.test(
        call,
      ),
    );
}

function find(forge: FakeForge, tag: string): FakeRelease | undefined {
  return forge.releases.find((item) => item.tag === tag);
}

function attach(forge: FakeForge, tag: string, file: string): ToolRun {
  const held = find(forge, tag);
  if (held === undefined) return no("release not found");
  const name = path.basename(file);
  if (held.assets.some((asset) => asset.name === name)) return no("asset already exists");
  held.assets.push({ name, data: fs.readFileSync(file).toString("base64"), state: "uploaded" });
  return ok();
}

function create(forge: FakeForge, tag: string, file: string): ToolRun {
  if (find(forge, tag) !== undefined) return no("a release with this tag already exists");
  forge.releases.push({ tag, draft: false, assets: [] });
  return attach(forge, tag, file);
}

function bytesOf(forge: FakeForge, tag: string, name: string): Buffer | undefined {
  const asset = find(forge, tag)?.assets.find((item) => item.name === name);
  if (asset === undefined) return undefined;
  return Buffer.from(forge.served[name] ?? asset.data, "base64");
}

function save(forge: FakeForge, tag: string, name: string, dir: string): boolean {
  const bytes = bytesOf(forge, tag, name);
  if (bytes !== undefined) fs.writeFileSync(path.join(dir, name), bytes);
  return bytes !== undefined;
}

const url = (tag: string, name: string): string => `https://forge.invalid/download/${tag}/${name}`;

const listed = (item: FakeRelease) => ({
  tag_name: item.tag,
  draft: item.draft,
  assets: item.assets.map((asset) => ({
    name: asset.name,
    state: asset.state,
    browser_download_url: url(item.tag, asset.name),
  })),
});

/** Match `args` against a vector where `*` stands for one argument; returns the arguments at the stars. */
function vector(args: readonly string[], pattern: readonly string[]): string[] | undefined {
  if (args.length !== pattern.length) return undefined;
  const stars: string[] = [];
  for (const [index, word] of pattern.entries()) {
    if (word === "*") stars.push(args[index] ?? "");
    else if (word !== args[index]) return undefined;
  }
  return stars;
}

function gh(forge: FakeForge, a: readonly string[]): ToolRun | undefined {
  let m: string[] | undefined;
  if ((m = vector(a, ["api", "--paginate", "--slurp", "*"]))) {
    if (!/^repos\/.+\/releases\?per_page=100$/.test(m[0] ?? "")) return undefined;
    // Two pages, as --slurp gives them: one array per page.
    const all = forge.releases.map(listed);
    return ok(JSON.stringify([all.slice(0, 1), all.slice(1)]));
  }
  const create_ = ["release", "create", "*", "*", "-R", "*", "--title", "*", "--notes", "*"];
  if ((m = vector(a, [...create_, "--latest=false"]))) return create(forge, m[0]!, m[1]!);
  if ((m = vector(a, ["release", "upload", "*", "*", "-R", "*"]))) {
    return attach(forge, m[0]!, m[1]!);
  }
  if ((m = vector(a, ["release", "edit", "*", "-R", "*", "--draft=false", "--latest=false"]))) {
    const held = find(forge, m[0]!);
    if (held === undefined) return no("release not found");
    held.draft = false;
    return ok();
  }
  if ((m = vector(a, ["release", "download", "*", "-R", "*", "-p", "*", "-D", "*"]))) {
    return save(forge, m[0]!, m[2]!, m[3]!) ? ok() : no("no assets match");
  }
  const list = ["pr", "list", "-R", "*", "--head", "*", "--base", "*", "--state", "open"];
  if ((m = vector(a, [...list, "--json", "number"]))) {
    const held = forge.requests.filter((r) => r.head === m![1] && r.base === m![2]);
    return ok(JSON.stringify(held.map((_, number) => ({ number }))));
  }
  const pr = ["pr", "create", "-R", "*", "--head", "*", "--base", "*", "--title", "*", "--body"];
  if ((m = vector(a, [...pr, "*"]))) {
    forge.requests.push({ head: m[1]!, base: m[2]!, title: m[3]!, body: m[4]! });
    return ok();
  }
  return undefined;
}

function glab(forge: FakeForge, a: readonly string[]): ToolRun | undefined {
  let m: string[] | undefined;
  const api = ["api", "--paginate", "--output", "ndjson", "*"];
  if ((m = vector(a, api))) {
    if (!/^projects\/[^/]+\/releases\?per_page=100$/.test(m[0] ?? "")) return undefined;
    const lines = forge.releases.map((item) =>
      JSON.stringify({
        tag_name: item.tag,
        assets: {
          links: item.assets.map((asset) => ({ name: asset.name, url: url(item.tag, asset.name) })),
        },
      }),
    );
    return ok(lines.map((line) => `${line}\n`).join(""));
  }
  const create_ = ["release", "create", "*", "*", "-R", "*", "--name", "*", "--notes", "*"];
  if ((m = vector(a, [...create_, "--no-update"]))) return create(forge, m[0]!, m[1]!);
  if ((m = vector(a, ["release", "upload", "*", "*", "-R", "*"]))) {
    return attach(forge, m[0]!, m[1]!);
  }
  if ((m = vector(a, ["release", "download", "*", "-R", "*", "-n", "*", "-D", "*"]))) {
    // glab exits 0 when no asset matches.
    save(forge, m[0]!, m[2]!, m[3]!);
    return ok();
  }
  if ((m = vector(a, ["mr", "list", "-R", "*", "--source-branch", "*", "-F", "json"]))) {
    return ok(JSON.stringify(forge.requests.filter((r) => r.head === m![1])));
  }
  const mr = ["mr", "create", "-R", "*", "--source-branch", "*", "--target-branch", "*"];
  if ((m = vector(a, [...mr, "--title", "*", "--description", "*", "--yes"]))) {
    forge.requests.push({ head: m[1]!, base: m[2]!, title: m[3]!, body: m[4]! });
    return ok();
  }
  return undefined;
}

function teaApi(forge: FakeForge, rest: readonly string[]): ToolRun {
  const status = (code: number, body: string): ToolRun =>
    ok(body, `HTTP/2.0 ${code} \nContent-Type: application/json\n`);
  if (rest[0] === "-o") {
    const [, file, address] = rest;
    const match = /\/download\/([^/]+)\/([^/]+)$/.exec(address ?? "");
    const bytes = match === null ? undefined : bytesOf(forge, match[1]!, match[2]!);
    if (bytes === undefined) return status(404, "");
    fs.writeFileSync(file!, bytes);
    return status(200, "");
  }
  const endpoint = rest[0] ?? "";
  const page = Number(/[?&]page=(\d+)$/.exec(endpoint)?.[1] ?? "0");
  if (/^repos\/.+\/releases\?limit=50&page=\d+$/.test(endpoint)) {
    return status(200, JSON.stringify(page === 1 ? forge.releases.map(listed) : []));
  }
  if (/^repos\/.+\/pulls\?state=open&limit=50&page=\d+$/.test(endpoint)) {
    const pulls = forge.requests.map((r) => ({ head: { ref: r.head }, base: { ref: r.base } }));
    return status(200, JSON.stringify(page === 1 ? pulls : []));
  }
  return status(404, "{}");
}

function tea(forge: FakeForge, args: readonly string[]): ToolRun | undefined {
  // The login chosen from `tea logins list` follows the arguments of every other call.
  const a = args.at(-2) === "--login" ? args.slice(0, -2) : args;
  let m: string[] | undefined;
  if (vector(a, ["logins", "list", "--output", "json"])) {
    return ok(JSON.stringify([{ name: "work", url: "https://git.example.com" }]));
  }
  if (a[0] === "api" && a[1] === "-i") return teaApi(forge, a.slice(2));
  const create_ = [
    "releases",
    "create",
    "--repo",
    "*",
    "--tag",
    "*",
    "--title",
    "*",
    "--note",
    "*",
  ];
  if ((m = vector(a, [...create_, "--asset", "*"]))) return create(forge, m[1]!, m[4]!);
  if ((m = vector(a, ["releases", "assets", "create", "--repo", "*", "*", "*"]))) {
    return attach(forge, m[1]!, m[2]!);
  }
  if ((m = vector(a, ["releases", "edit", "*", "--repo", "*", "--draft", "false"]))) {
    const held = find(forge, m[0]!);
    if (held === undefined) return no("release not found");
    held.draft = false;
    return ok();
  }
  const pr = ["pulls", "create", "--repo", "*", "--head", "*", "--base", "*", "--title", "*"];
  if ((m = vector(a, [...pr, "--description", "*"]))) {
    forge.requests.push({ head: m[1]!, base: m[2]!, title: m[3]!, body: m[4]! });
    return ok();
  }
  return undefined;
}

/** What an interrupted creation leaves behind: gh a draft with no asset, tea and glab a release with no asset. */
function interrupt(forge: FakeForge, tool: string, args: readonly string[]): void {
  const creating = args[1] === "create" && (args[0] === "release" || args[0] === "releases");
  if (!creating) return;
  const tag = tool === "tea" ? args[args.indexOf("--tag") + 1]! : args[2]!;
  if (find(forge, tag) === undefined) {
    forge.releases.push({ tag, draft: tool === "gh", assets: [] });
  }
}

export function answer(forge: FakeForge, tool: string, args: readonly string[]): ToolRun {
  // The stand-in host has no gt on PATH: the probe that chooses the Gitea tool (spec 0334 R12) is not a call of the forge.
  if (tool === "gt") return { missing: true, status: null, stdout: "", stderr: "" };
  forge.calls.push([tool, ...args]);
  const refused =
    forge.calls.length === forge.failCall ||
    (forge.failMatch !== undefined && [tool, ...args].join(" ").includes(forge.failMatch));
  if (refused) {
    interrupt(forge, tool, args);
    const text = forge.failText ?? "refused by the stand-in";
    // tea reports a refused API call with exit 0 and an HTTP status.
    if (tool === "tea" && args[0] === "api") return ok("", `HTTP/2.0 403 \n${text}\n`);
    return no(text);
  }
  const by = tool === "gh" ? gh : tool === "glab" ? glab : tool === "tea" ? tea : undefined;
  const result = by?.(forge, args);
  if (result !== undefined) return result;
  forge.unknown.push([tool, ...args]);
  return no(`unknown vector: ${tool} ${args.join(" ")}`);
}
