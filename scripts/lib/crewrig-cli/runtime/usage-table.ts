// usage-table.ts — the subcommands of the `usage` family (spec 0319 R2, R6, R8; row usage-reporting). Each option set is the
// one that the usage text of the module the subcommand runs accepts (the usage text of scripts/usage-*.ts, and the
// parser of the module where its text is silent), closed and checked by args.ts before any module runs. The family table
// in families.ts holds this list; the types come from families.ts, so this file imports nothing at run time from it.

import type { OptionSpec, PositionalSpec, SubcommandSpec, VerbSpec } from "./families.ts";
import { checkAsset, checkCommitSha, checkNonEmptyPath, checkPeriod } from "./usage-checks.ts";

/** The four assistants' usage CLI values (scripts/lib/usage-capture/record.js, CLI_VALUES). */
export const USAGE_CLI_VALUES: readonly string[] = [
  "claude-code",
  "gemini-cli",
  "copilot-cli",
  "antigravity",
];

const switchOpt = (name: string): OptionSpec => ({ name, takesValue: false });
const valueOpt = (name: string): OptionSpec => ({ name, takesValue: true });

/** The selector options that the usage modules read as values (query.js, cli.js of price, ledger.js). */
const SELECTOR_OPTIONS: readonly OptionSpec[] = [
  valueOpt("--session"),
  valueOpt("--agent"),
  valueOpt("--parent"),
  valueOpt("--period"),
  valueOpt("--cli"),
  valueOpt("--task-key"),
  valueOpt("--asset"),
  valueOpt("--fidelity"),
];

/** The scope of `usage attribute list` and `add`: a session, an agent with its parent, or a period. */
const SCOPE_OPTIONS: readonly OptionSpec[] = [
  valueOpt("--session"),
  valueOpt("--agent"),
  valueOpt("--parent"),
  valueOpt("--period"),
];

/** `usage task <verb>` takes only the session of its scope, except `set`, which declares. */
function sessionOnly(): Pick<VerbSpec, "maxOptions" | "options" | "stdoutJson"> {
  return { maxOptions: 1, options: [valueOpt("--session")], stdoutJson: false };
}

export const USAGE_QUERY_OPTIONS: readonly OptionSpec[] = [
  ...SELECTOR_OPTIONS,
  switchOpt("--undrained"),
  switchOpt("--pending"),
  switchOpt("--no-ledger"),
  switchOpt("--rollup"),
  switchOpt("--combined"),
];

export const USAGE_PRICE_OPTIONS: readonly OptionSpec[] = [
  ...SELECTOR_OPTIONS,
  valueOpt("--currency"),
  switchOpt("--as-of-today"),
  switchOpt("--no-store"),
  switchOpt("--rollup"),
  switchOpt("--refresh-pricelist"),
  { name: "--sha", takesValue: true, check: checkCommitSha },
  switchOpt("--refresh-fx"),
  valueOpt("--fx-mirror"),
  valueOpt("--cross-check"),
  // The organization directory of the price list (spec 0320 R14): at most once; the run directory when absent.
  valueOpt("--org-dir"),
];

const INVENTORY_LIST_OPTIONS: readonly OptionSpec[] = [
  valueOpt("--wing"),
  valueOpt("--cli"),
  valueOpt("--period"),
  switchOpt("--json"),
];

const INVENTORY_DELETE_OPTIONS: readonly OptionSpec[] = [
  ...INVENTORY_LIST_OPTIONS,
  switchOpt("--commit"),
  valueOpt("--confirm-count"),
];

/** The filters of `usage dashboard` (scripts/lib/usage-dashboard/filters.js), common to the page and the report. */
const DASHBOARD_FILTER_OPTIONS: readonly OptionSpec[] = [
  valueOpt("--session"),
  valueOpt("--agent"),
  valueOpt("--parent"),
  valueOpt("--cli"),
  valueOpt("--task-key"),
  valueOpt("--asset"),
  valueOpt("--fidelity"),
  switchOpt("--no-ledger"),
  valueOpt("--from"),
  valueOpt("--to"),
  valueOpt("--period"),
  valueOpt("--model"),
  valueOpt("--bucket"),
  valueOpt("--currency"),
];

export const USAGE_SUBCOMMANDS: readonly SubcommandSpec[] = [
  {
    // `usage query` (usage text of scripts/usage-query.ts; module scripts/lib/usage-store/query.js). Every option is
    // read once by the module, so a repeated option is refused.
    name: "query",
    maxOptions: USAGE_QUERY_OPTIONS.length,
    options: USAGE_QUERY_OPTIONS,
    stdin: false,
    stdoutJson: true,
  },
  {
    // `usage price` (usage text of scripts/usage-price.ts; module scripts/lib/usage-price/cli.js). Its forms are a
    // selector or one of the three modes; the modifiers (--currency, --rollup, --fidelity, ...) are not a form alone.
    name: "price",
    maxOptions: USAGE_PRICE_OPTIONS.length,
    options: USAGE_PRICE_OPTIONS,
    requiresOneOf: [
      "--session",
      "--agent",
      "--period",
      "--task-key",
      "--asset",
      "--refresh-pricelist",
      "--refresh-fx",
      "--cross-check",
    ],
    stdin: false,
    stdoutJson: true,
  },
  {
    name: "task",
    maxOptions: 0,
    options: [],
    verbs: [
      {
        name: "set",
        module: "set",
        maxOptions: 4,
        options: [
          { name: "--channel", takesValue: true },
          { name: "--task-key", takesValue: true },
          { name: "--asset", takesValue: true, check: checkAsset },
          { name: "--session", takesValue: true },
        ],
        stdoutJson: false,
      },
      { name: "show", module: "show", ...sessionOnly() },
      { name: "clear", module: "clear", ...sessionOnly() },
    ],
    stdin: false,
    stdoutJson: false,
  },
  {
    name: "attribute",
    maxOptions: 0,
    options: [],
    verbs: [
      {
        name: "add",
        module: "add",
        maxOptions: 8,
        options: [
          ...SCOPE_OPTIONS,
          { name: "--task-key", takesValue: true },
          { name: "--asset", takesValue: true, check: checkAsset },
          { name: "--reason", takesValue: true },
          { name: "--author", takesValue: true },
        ],
        stdoutJson: false,
      },
      {
        name: "list",
        module: "list",
        maxOptions: SCOPE_OPTIONS.length,
        options: SCOPE_OPTIONS,
        stdoutJson: false,
      },
      {
        name: "explain",
        module: "explain",
        maxOptions: 3,
        options: [
          { name: "--record", takesValue: true },
          { name: "--cli", takesValue: true },
          { name: "--period", takesValue: true },
        ],
        stdoutJson: false,
      },
    ],
    stdin: false,
    stdoutJson: false,
  },
  {
    // `usage prune <cli> <YYYY-MM> [--force | --unprune]` (scripts/usage-prune.ts; module scripts/lib/usage-store/prune.js).
    name: "prune",
    maxOptions: 1,
    options: [
      { name: "--force", takesValue: false },
      { name: "--unprune", takesValue: false },
    ],
    positionals: [
      { label: "<cli>", values: USAGE_CLI_VALUES },
      { label: "<YYYY-MM>", check: checkPeriod },
    ],
    stdin: false,
    stdoutJson: false,
  },
  {
    // `usage inventory [list | delete]` (scripts/lib/usage-inventory/inventory.ts; the TypeScript main in the worker).
    name: "inventory",
    maxOptions: 0,
    options: [],
    verbs: [
      {
        name: "list",
        module: "list",
        implicit: true,
        maxOptions: INVENTORY_LIST_OPTIONS.length,
        options: INVENTORY_LIST_OPTIONS,
        stdoutJson: false,
        jsonFlag: "--json",
      },
      {
        name: "delete",
        module: "delete",
        maxOptions: INVENTORY_DELETE_OPTIONS.length,
        options: INVENTORY_DELETE_OPTIONS,
        stdoutJson: false,
        jsonFlag: "--json",
      },
    ],
    stdin: false,
    stdoutJson: false,
  },
  {
    // `usage mirror [--reconcile]` (scripts/usage-mirror.ts; module scripts/lib/usage-store/mirror.js).
    name: "mirror",
    maxOptions: 1,
    options: [{ name: "--reconcile", takesValue: false }],
    stdin: false,
    stdoutJson: false,
  },
  // `usage drain` takes no argument (scripts/usage-drain.ts; module scripts/lib/usage-store/journal.js).
  { name: "drain", maxOptions: 0, options: [], stdin: false, stdoutJson: false },
  {
    // `usage dashboard [serve | report]`: no verb is the page (scripts/usage-dashboard.ts; module
    // scripts/lib/usage-dashboard/cli.js, whose first argument is page, serve or report).
    name: "dashboard",
    maxOptions: 0,
    options: [],
    verbs: [
      {
        name: "",
        module: "page",
        implicit: true,
        maxOptions: DASHBOARD_FILTER_OPTIONS.length + 2,
        options: [
          ...DASHBOARD_FILTER_OPTIONS,
          { name: "--as-of-today", takesValue: false },
          { name: "--out", takesValue: true, check: checkNonEmptyPath },
        ],
        stdoutJson: false,
      },
      {
        name: "serve",
        module: "serve",
        maxOptions: 1,
        options: [{ name: "--port", takesValue: true }],
        stdoutJson: false,
      },
      {
        name: "report",
        module: "report",
        maxOptions: DASHBOARD_FILTER_OPTIONS.length + 2,
        options: [
          ...DASHBOARD_FILTER_OPTIONS,
          { name: "--as-of-today", takesValue: false },
          { name: "--json", takesValue: false },
        ],
        stdoutJson: false,
        jsonFlag: "--json",
      },
    ],
    stdin: false,
    stdoutJson: false,
  },
  {
    // `usage backfill [--reset-cursors]` (scripts/usage-backfill.ts; module scripts/lib/usage-capture/backfill.js).
    name: "backfill",
    maxOptions: 1,
    options: [{ name: "--reset-cursors", takesValue: false }],
    stdin: false,
    stdoutJson: false,
  },
];
