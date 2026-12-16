// self-contained-types.ts — the types of the self-contained check (spec 0318 R3 and R5; spec 0310 delta-03
// R20): the findings and the exemptions it reports, and the checkout form of spec 0319 R2 and R11. The barrel
// self-contained.ts re-exports the public ones. Context, Hit and Scope are the shapes of the scan, internal to
// the self-contained-*.ts modules.

/** One CrewRig repository path (or unreadable file) found in the shipped set. */
export interface Finding {
  /** Archive path of the file. */
  path: string;
  /** 1-based line number; 0 for rule `unreadable`, where no line is read. */
  line: number;
  token: string;
  rule: string;
}

/**
 * A finding the build accepts for now: the exact (file, token) pair, owned by a ticket, with the number of
 * occurrences the owner reviewed. A second occurrence of the token in the file fails the build (a count
 * mismatch), so an exemption never hides a later addition.
 */
export interface Exemption {
  /** Archive path, exact. */
  file: string;
  /** The token exactly as the check reports it. */
  token: string;
  /** Owner ticket, `#<digits>`. */
  ticket: string;
  note: string;
  /** The expected number of occurrences of the token in the file: a positive integer. */
  count: number;
}

/** An exemption whose token occurs in the file a number of times other than its `count`. */
export interface CountMismatch {
  file: string;
  token: string;
  ticket: string;
  expected: number;
  actual: number;
}

export interface CheckResult {
  findings: Finding[];
  /** Exemptions that match no token of the scan; they fail the build until the owner removes them. */
  staleExemptions: Exemption[];
  /** Exemptions whose token occurs a count of times other than `count`; they fail the build. */
  countMismatches: CountMismatch[];
}

/**
 * A checkout form that spec 0319 R2 and R11 name beside its launcher form. A token that matches `token`
 * stands in the same sentence or list item as text that matches `launcher`, it is not a finding.
 */
export interface CheckoutForm {
  readonly token: RegExp;
  readonly launcher: RegExp;
}

export interface Context {
  readonly archive: ReadonlySet<string>;
  readonly list: readonly string[];
}

export interface Hit {
  readonly line: number;
  /** Offset of the token in its line; hits of one line keep their order of appearance. */
  readonly column: number;
  readonly token: string;
  readonly rule: string;
}

export interface Scope {
  readonly key: string;
  readonly text: string;
}

/** A first-party file that the bundler read: its path relative to the extension directory, and its absolute path. */
export interface BundleInput {
  readonly path: string;
  readonly abs: string;
}

/**
 * A bundled entry point that the extension staging reports, with the first-party files fed into it (spec 0318 R5).
 * `bundle` is the archive path of the entry point; third-party files are absent from `inputs`.
 */
export interface Bundle {
  readonly bundle: string;
  readonly inputs: readonly BundleInput[];
}
