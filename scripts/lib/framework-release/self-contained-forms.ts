// self-contained-forms.ts — the checkout forms of spec 0319 R2 and R11 that the self-contained check (spec 0318
// R3 and R5) pairs with their launcher forms. A token that matches a checkout form is no finding when a launcher
// form of the same sentence or list item names it; the pairing is tested by self-contained-scan.ts.

import type { CheckoutForm } from "./self-contained-types.ts";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function checkoutForm(checkout: string, launcher: string): CheckoutForm {
  return {
    token: new RegExp(`^${escapeRegExp(checkout)}$`),
    launcher: new RegExp(`node crewrig ${escapeRegExp(launcher)}(?![A-Za-z0-9_:-])`),
  };
}

const IMPORT_CLIS = ["claude", "gemini", "copilot", "antigravity"] as const;

/**
 * The pairing patterns of spec 0319 R2 (the task targets of its table) and R11 (`node scripts/usage-task.ts`).
 * The patterns are taken from spec 0319 at commit 296ca92b (PR #2301); WP14 (#2236) realigns this constant
 * if 0319 changes. A target matches as a whole: the token is compared with `^...$`, so `task usage:dashboard`
 * does not match `task usage:dashboard:serve`.
 */
export const CHECKOUT_FORMS: readonly CheckoutForm[] = [
  checkoutForm("task mempalace:doctor", "mempalace doctor"),
  checkoutForm("task mempalace:status", "mempalace status"),
  checkoutForm("task mempalace:switch-http", "mempalace switch-http"),
  checkoutForm("task mempalace:rotate-token", "mempalace rotate-token"),
  checkoutForm("task mempalace:repair", "mempalace repair"),
  checkoutForm("task mempalace:stop", "mempalace stop"),
  checkoutForm("task mempalace:uninstall-daemon", "mempalace uninstall-daemon"),
  ...IMPORT_CLIS.map((cli) => checkoutForm(`task import-${cli}-history`, `history import ${cli}`)),
  checkoutForm("task prune-transcripts", "history prune"),
  checkoutForm("task usage:query", "usage query"),
  checkoutForm("task usage:price", "usage price"),
  checkoutForm("task usage:task", "usage task"),
  checkoutForm("scripts/usage-task.ts", "usage task"),
  checkoutForm("task usage:attribute", "usage attribute"),
  checkoutForm("task usage:prune", "usage prune"),
  checkoutForm("task usage:inventory", "usage inventory"),
  checkoutForm("task usage:mirror", "usage mirror"),
  checkoutForm("task usage:drain", "usage drain"),
  checkoutForm("task usage:dashboard", "usage dashboard"),
  checkoutForm("task usage:dashboard:serve", "usage dashboard serve"),
  checkoutForm("task usage:dashboard:report", "usage dashboard report"),
  checkoutForm("task usage:backfill", "usage backfill"),
  checkoutForm("task setup:playwright-mcp", "machine playwright-mcp"),
  checkoutForm("task doctor-shell", "machine doctor-shell"),
];
