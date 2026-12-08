// component-resolve-golden.ts — the stored shell outcomes of the component-resolve suites (spec 0262
// R17). scripts/lib/component-resolve.sh and the other retired shell libraries were deleted in row
// I2; what the shell printed is stored, as sorted JSON, under scripts/tests/fixtures/component-resolve-oracle/.
// A call is keyed by its explicit id (a string) or by a hash of its input (the layout, body and
// environment, or the arguments) after the caller's `roots` (a random temporary directory, the
// checkout) are replaced by placeholders, so a golden holds no host path.
//
// Replay returns the stored value. Reconcile (MODEL_RESOLVE_GOLDEN_REGEN=1, any OS) takes the twin's
// value as `expected`, in the shell's shape and for the fields the caller compares: a stored value
// that already holds it is kept, any other is written; a key with no `expected` is kept as stored and
// a missing key without one is refused. model-resolve-golden-regen.ts drives reconcile.

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { note, reconciling } from "./golden-reconcile.ts";
import { scrubPath } from "./path-scrub.ts";

export const DIR = path.resolve(import.meta.dirname, "..", "fixtures", "component-resolve-oracle");

export type Roots = Readonly<Record<string, string>>;
/**
 * The twin's value in the shell's shape, for the fields the caller compares (so possibly partial),
 * or a function of the stored value (`undefined` when absent) for a value the twin determines only in
 * part: the function keeps what the caller does not compare.
 */
export type Expected<T> = Partial<T> | ((stored: T | undefined) => Partial<T>);
const isFunction = <T>(e: Expected<T>): e is (stored: T | undefined) => Partial<T> =>
  typeof e === "function";
const swap = (text: string, roots: Roots, back: boolean): string => {
  const pairs = Object.entries(roots).sort(([, a], [, b]) => b.length - a.length);
  return pairs.reduce(
    (t, [name, real]) => (back ? t.replaceAll(name, real) : scrubPath(t, real, name)),
    text,
  );
};
/** The value with the roots swapped for placeholders (`back`: placeholders swapped for the roots). */
const unswap = <T>(value: unknown, roots: Roots): T =>
  JSON.parse(swap(JSON.stringify(value), roots, true)) as T;
const scrub = (value: unknown, roots: Roots): unknown =>
  JSON.parse(swap(JSON.stringify(value), roots, false));

const fileOf = (file: string, dir: string): string => path.join(dir, `${file}.json.golden`);
type Store = Record<string, unknown>;
function load(file: string, dir: string): Store {
  return fs.existsSync(fileOf(file, dir))
    ? (JSON.parse(fs.readFileSync(fileOf(file, dir), "utf8")) as Store)
    : {};
}
function save(file: string, store: Store, dir: string): void {
  const sorted = Object.fromEntries(Object.entries(store).sort(([a], [b]) => (a < b ? -1 : 1)));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(fileOf(file, dir), `${JSON.stringify(sorted, null, 1)}\n`);
}

/** A string input is its own key (an explicit case id); anything else is hashed. */
const keyOf = (input: unknown, roots: Roots): string =>
  typeof input === "string"
    ? input
    : createHash("sha256")
        .update(swap(JSON.stringify(input), roots, false))
        .digest("hex");
/** How a refusal names the case: the explicit id, or the start of the hashed input. */
const nameOf = (input: unknown): string =>
  typeof input === "string" ? input : JSON.stringify(input).slice(0, 120);
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The stored value for `input`, or in reconcile mode the twin's `expected` value (see the header).
 * The store is `<dir>/<file>.json.golden`; `dir` defaults to the fixtures and is a temporary
 * directory in the unit tests.
 */
export function frozen<T>(
  file: string,
  input: unknown,
  roots: Roots,
  expected?: Expected<T>,
  dir = DIR,
): T {
  const key = keyOf(input, roots);
  const store = load(file, dir);
  const has = key in store;
  note(["READ", fileOf(file, dir), key]);
  if (!reconciling()) {
    if (!has)
      throw new Error(
        `no golden in ${file} for ${key}; reconcile it with model-resolve-golden-regen.ts`,
      );
    return unswap<T>(store[key], roots);
  }
  const stored = has ? unswap<T>(store[key], roots) : undefined;
  const twin = expected !== undefined && isFunction(expected) ? expected(stored) : expected;
  if (twin === undefined) {
    if (!has) {
      const reason = "no stored value and no twin value: a deliberate deviation is not reconciled";
      note(["REFUSE", fileOf(file, dir), nameOf(input), reason]);
      throw new Error(`${file}: ${nameOf(input)}: ${reason}`);
    }
    return unswap<T>(store[key], roots);
  }
  const want = scrub(twin, roots);
  const current = store[key];
  const merged = has && isObject(current) && isObject(want) ? { ...current, ...want } : want;
  if (has && JSON.stringify(merged) === JSON.stringify(current)) return unswap<T>(current, roots);
  store[key] = merged;
  save(file, store, dir);
  note(["WRITE", fileOf(file, dir), key]);
  return unswap<T>(merged, roots);
}
