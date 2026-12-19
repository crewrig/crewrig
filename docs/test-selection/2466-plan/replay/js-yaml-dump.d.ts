// Augments the ambient js-yaml types of scripts/lib/js-yaml.d.ts with `dump`, which proposal.ts uses to write the
// transformed reference and workflows back to text.
declare module "js-yaml" {
  export function dump(input: unknown, options?: { lineWidth?: number }): string;
}
