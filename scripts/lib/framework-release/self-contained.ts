// self-contained.ts — the self-contained check of a shipped component (spec 0318 R3 and R5; spec 0310
// delta-03 R20). Release tooling: it is not an organization surface and is not in the manifest (spec 0310
// delta-03 R19). It reads only the files of the list it is given, by their `abs`: each file is lstat-ed,
// opened without following a link, and read up to a size cap. It needs no network and no environment.
//
// The check is split by concern into the self-contained-*.ts modules beside this file. This barrel holds no logic:
// it re-exports the public surface, which is exactly that of the single module it replaces, so every importer
// keeps this path.

export type {
  Bundle,
  BundleInput,
  CheckoutForm,
  CheckResult,
  CountMismatch,
  Exemption,
  Finding,
} from "./self-contained-types.ts";
export { CHECKOUT_FORMS } from "./self-contained-forms.ts";
export { INTERIM_EXEMPTIONS } from "./self-contained-exemptions.ts";
export { findSelfContainedViolations } from "./self-contained-scan.ts";
export { formatReport } from "./self-contained-report.ts";
