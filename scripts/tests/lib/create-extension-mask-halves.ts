// create-extension-mask-halves.ts — the 64 component masks of the scaffolder in two halves, for the
// two files of each mask suite (create-extension-combinations*.test.ts, create-extension-differential*.test.ts).
// A mask is in half `a` when it selects an even number of components, in half `b` otherwise: each half holds
// 32 masks and the same mean number of components, so the two files take about the same time. On win32 the
// suites run only WIN32_MASKS (64 clones are not affordable on windows-latest), and each half keeps its share.

export const ALL_MASKS: readonly number[] = Array.from({ length: 64 }, (_, mask) => mask);
export const WIN32_MASKS: readonly number[] = [0, 21, 42, 63];

function components(mask: number): number {
  let count = 0;
  for (let rest = mask; rest > 0; rest >>= 1) count += rest & 1;
  return count;
}

export const HALVES = {
  a: ALL_MASKS.filter((mask) => components(mask) % 2 === 0),
  b: ALL_MASKS.filter((mask) => components(mask) % 2 === 1),
} as const;

export type Half = keyof typeof HALVES;

/** The masks a half runs on `platform`: all of them, or on win32 its share of WIN32_MASKS. */
export function masksOf(half: Half, platform: NodeJS.Platform = process.platform): number[] {
  return HALVES[half].filter((mask) => platform !== "win32" || WIN32_MASKS.includes(mask));
}

/** The guard of the halves: sorted, the two halves are the 64 masks once each, and the win32 masks are all run. */
export function unionOf(masks: readonly number[]): number[] {
  return [...masks].sort((x, y) => x - y);
}

export function halvesUnion(): number[] {
  return unionOf([...HALVES.a, ...HALVES.b]);
}

export function win32Union(): number[] {
  return unionOf([...masksOf("a", "win32"), ...masksOf("b", "win32")]);
}
