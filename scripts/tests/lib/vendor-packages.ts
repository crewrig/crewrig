// vendor-packages.ts — the packages that a release build stages, beside a fixture, as `npm ci` leaves them (spec 0315 step 6,
// spec 0332 R11): js-yaml and acorn, each with the ESM build the staging copies and its license, and a package-lock.json that
// pins both to the installed versions. A suite that runs `build-main.ts` in a fixture calls it once; the build checks the lock.

import fs from "node:fs";
import path from "node:path";

/** The packages of the staging, with the ESM build of each that the release copies. */
const PACKAGES = [
  { name: "js-yaml", build: "js-yaml.mjs" },
  { name: "acorn", build: "acorn.mjs" },
] as const;

/**
 * Copy js-yaml and acorn from the installed packages of `repo` into `<work>/node_modules/`, and write `<work>/package-lock.json`
 * pinning the same versions.
 */
export function vendorPackages(repo: string, work: string): void {
  const packages: Record<string, { version: string }> = {};
  for (const { name, build } of PACKAGES) {
    const src = path.join(repo, "node_modules", name);
    const dst = path.join(work, "node_modules", name);
    fs.mkdirSync(path.join(dst, "dist"), { recursive: true });
    const pkg = fs.readFileSync(path.join(src, "package.json"), "utf8");
    fs.writeFileSync(path.join(dst, "package.json"), pkg);
    fs.copyFileSync(path.join(src, "LICENSE"), path.join(dst, "LICENSE"));
    fs.copyFileSync(path.join(src, "dist", build), path.join(dst, "dist", build));
    packages[`node_modules/${name}`] = {
      version: (JSON.parse(pkg) as { version: string }).version,
    };
  }
  fs.writeFileSync(path.join(work, "package-lock.json"), JSON.stringify({ packages }));
}
