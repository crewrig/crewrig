// artifact-files.ts — the files of an organization extension's artifact (spec 0332 R10): the files that spec 0321 R8 lists, every
// launched file, and the files the launched files load through a relative path. A node_modules directory is never part of it.
// Sorted in byte order, as the archive writer lists them.

/** The artifact's files, relative to the extension directory, in byte order, without duplicates and without node_modules. */
export function artifactFiles(
  listed: readonly string[],
  launched: readonly string[],
  loaded: readonly string[],
): string[] {
  const files = new Set([...listed, ...launched, ...loaded]);
  return [...files]
    .filter((rel) => !rel.split("/").includes("node_modules"))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}
