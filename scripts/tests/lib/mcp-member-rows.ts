// mcp-member-rows.ts — the malformed-member declarations of spec 0315 delta-09 (R39 to R41), shared by the suites that
// test one channel each (fork mode, the two-root preflight, the Claude handler, the checkout fold). Not a test file.
//
// `SECRET` is placed in every value a refusal must not echo: a test asserts that it never reaches an output line.

export const SECRET = "SECRET-7f3a";

export interface MemberRow {
  readonly label: string;
  /** The declaration's JSON text (the server is called `bad` by the suites). */
  readonly body: string;
  /** What the refusal names after `mcpServers.bad`: the member (a refused key as its position, `key #N`). */
  readonly member: string;
  /** A text that must not appear in any output line. */
  readonly secret?: string;
}

/** The control characters R39 refuses in a header or an env value: C0 (CR, LF, NUL, TAB), DEL and C1. */
const CONTROL: readonly (readonly [string, string])[] = [
  ["CR", "\r"],
  ["LF", "\n"],
  ["NUL", "\u0000"],
  ["TAB", "\t"],
  ["DEL", "\u007f"],
  ["C1 U+0085", "\u0085"],
];

const remote = (headers: string): string =>
  `{"transport":"http","url":"https://e.x","headers":${headers}}`;

/** R39: a control character in a header value or an env value. */
export const VALUE_ROWS: readonly MemberRow[] = CONTROL.flatMap(([name, c]) => [
  {
    label: `a ${name} in a header value`,
    body: remote(JSON.stringify({ "X-A": `${SECRET}${c}x` })),
    member: "headers.X-A",
    secret: SECRET,
  },
  {
    label: `a ${name} in an env value`,
    body: JSON.stringify({ command: "acme", env: { TOKEN: `${SECRET}${c}x` } }),
    member: "env.TOKEN",
    secret: SECRET,
  },
]);

/** R40: member types, for a stdio server and a remote one (a timeout of the wrong type is refused for both). */
export const TYPE_ROWS: readonly MemberRow[] = [
  { label: "a cwd object", body: '{"command":"acme","cwd":{"x":1}}', member: "cwd" },
  {
    label: 'a timeout "soon"',
    body: `{"command":"acme","timeout":"${SECRET}"}`,
    member: "timeout",
    secret: SECRET,
  },
  { label: "a timeout -1", body: '{"command":"acme","timeout":-1}', member: "timeout" },
  { label: "a timeout 1.5", body: '{"command":"acme","timeout":1.5}', member: "timeout" },
  {
    label: 'a remote timeout "soon"',
    body: `{"transport":"http","url":"https://e.x","timeout":"${SECRET}"}`,
    member: "timeout",
    secret: SECRET,
  },
  { label: "args holding {}", body: '{"command":"acme","args":["ok",{}]}', member: "args[1]" },
  { label: "args holding null", body: '{"command":"acme","args":["ok",null]}', member: "args[1]" },
  { label: "args holding 3", body: '{"command":"acme","args":["ok",3]}', member: "args[1]" },
  {
    label: "args holding false",
    body: '{"command":"acme","args":["ok",false]}',
    member: "args[1]",
  },
  { label: "env that is a string", body: '{"command":"acme","env":"A=B"}', member: "env" },
  {
    label: "an env value that is a number",
    body: '{"command":"acme","env":{"TOKEN":7}}',
    member: "env.TOKEN",
  },
  { label: "headers that is an array", body: remote('["a"]'), member: "headers" },
  {
    label: "a header value that is an object",
    body: remote('{"X-A":{"y":1}}'),
    member: "headers.X-A",
  },
];

/** R41: a header name that is not an RFC 7230 token, an env key outside `[A-Za-z_][A-Za-z0-9_]*`. */
export const KEY_ROWS: readonly MemberRow[] = [
  {
    label: "a header name with a colon",
    body: remote(`{"K:${SECRET}":"v"}`),
    member: "key #1",
    secret: SECRET,
  },
  { label: "an empty header name", body: remote('{"":"v"}'), member: "headers" },
  { label: "a non-ASCII header name", body: remote('{"\\u00c4":"v"}'), member: "headers" },
  { label: "a header name holding NUL", body: remote('{"K\\u0000X":"v"}'), member: "headers" },
  {
    label: "an env key holding =",
    body: `{"command":"acme","env":{"A=${SECRET}":"1"}}`,
    member: "key #1",
    secret: SECRET,
  },
  {
    label: "an env key with a leading digit",
    body: '{"command":"acme","env":{"1A":"1"}}',
    member: "key #1",
  },
];
