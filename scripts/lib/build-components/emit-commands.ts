// emit-commands.ts — compile the commands of one tier for the four CLIs (spec 0250 R13).
//
// Twins scripts/build-components.sh `build_commands` (:729-821): Gemini `.toml` (:756-760)
// and Claude Code `SKILL.md` (:766-770) from the shared renderer (spec 0042, twinned by
// scripts/lib/render-command.ts); Copilot (:775-800) and Antigravity (:805-819) compile a
// command as a skill, because neither CLI has a slash-command file. The body is never
// link-rewritten and no resource is propagated. Provenance is spliced into every file by
// `checkOrWrite` from the marker fields (`provenanceFields`), except the Gemini `.toml` (a `#` line).

import { joinRoot } from "./args.ts";
import { DESCRIPTION } from "./field-inventory.ts";
import {
  allowedToolsLines,
  componentName,
  globMarkdown,
  isDirectory,
  markdownFile,
  selects,
} from "./tiers.ts";
import { provenanceFields, withMarkerLine } from "./provenance.ts";
import { checkOrWrite } from "./write.ts";
import type { Ctx } from "./types.ts";

/** `build_commands <tier> <tier_dir>`, writing under `outRoot`. */
export function buildCommands(ctx: Ctx, tierDir: string, outRoot: string): void {
  const commandsDir = joinRoot(ctx.platform, tierDir, "commands");
  if (!isDirectory(commandsDir)) return;
  const out = (rel: string): string => joinRoot(ctx.platform, outRoot, rel);
  for (const file of globMarkdown(ctx, commandsDir)) {
    const source = ctx.fm.open(file);
    const name = componentName(ctx, source);
    if (name === null) continue;
    ctx.io.out(`Building command: ${name}`);
    const description = source.field(DESCRIPTION.path);
    const fields = provenanceFields(source, ctx.config, ctx.packageName);

    if (selects(ctx, "gemini")) {
      // The `.toml` carries the marker as a `#` line, not a YAML block: no splice (spec 0316 R3).
      const target = out(`.gemini/commands/${name}.toml`);
      const rendered = ctx.fm.render.renderCommandGemini(file);
      const toml = fields === null ? rendered : withMarkerLine(target, rendered, fields, "hash");
      checkOrWrite(ctx, target, toml, null, outRoot);
    }
    if (selects(ctx, "claude")) {
      const skill = ctx.fm.render.renderCommandClaude(file);
      checkOrWrite(ctx, out(`.claude/skills/${name}/SKILL.md`), skill, fields, outRoot);
    }
    if (selects(ctx, "copilot")) {
      const frontmatter = [
        `name: ${name}`,
        `description: "${description}"`,
        ...allowedToolsLines(source),
      ];
      const content = markdownFile(frontmatter, source.body);
      checkOrWrite(ctx, out(`.github/skills/${name}/SKILL.md`), content, fields, outRoot);
    }
    if (selects(ctx, "antigravity")) {
      const frontmatter = [`name: ${name}`, `description: "${description}"`];
      const content = markdownFile(frontmatter, source.body);
      checkOrWrite(ctx, out(`.agents/skills/${name}/SKILL.md`), content, fields, outRoot);
    }
  }
}
