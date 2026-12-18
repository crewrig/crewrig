// mempalace-install-plan.ts — which installer `task install-mempalace` runs (issue #2382). pipx when it is on
// PATH, as before. Without pipx, `uv pip install` into MemPalace's existing pipx venv when that venv has an
// interpreter (a venv a uv-backed install built), else `uv tool install`. Neither pipx nor uv is a refusal
// that names both. Pure: the probes are the caller's (scripts/install-mempalace.ts).

export interface InstallProbe {
  readonly hasPipx: boolean;
  readonly hasUv: boolean;
  /** The pipx venv interpreter, when it exists. */
  readonly venvPython: string | undefined;
  /** The requirement, e.g. `mempalace>=3.12.0,<3.13`. */
  readonly spec: string;
}

export type InstallPlan =
  | { readonly kind: "run"; readonly argv: readonly string[] }
  | { readonly kind: "refused"; readonly message: string };

export const NEITHER_MESSAGE = [
  "neither pipx nor uv is installed, so MemPalace cannot be installed.",
  "Install one of them, then re-run: task install-mempalace",
  "  pipx: brew install pipx (macOS) or apt-get install pipx (Linux)",
  "  uv:   brew install uv (macOS), or see https://docs.astral.sh/uv/",
].join("\n");

export function planMempalaceInstall(p: InstallProbe): InstallPlan {
  if (p.hasPipx) return { kind: "run", argv: ["pipx", "install", "--force", p.spec] };
  if (!p.hasUv) return { kind: "refused", message: NEITHER_MESSAGE };
  if (p.venvPython !== undefined) {
    return { kind: "run", argv: ["uv", "pip", "install", "--python", p.venvPython, p.spec] };
  }
  return { kind: "run", argv: ["uv", "tool", "install", "--force", p.spec] };
}
