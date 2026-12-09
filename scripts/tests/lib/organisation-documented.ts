// organisation-documented.ts — the documented differences of the merged documents the organisation suite
// compares after loading (spec 0250 R33(h)): yq canonicalises hex integers, `~`, `0x1F`, `007` and `True`
// on writing. Keyed by builder name; the suite reads them, and a reconcile never rewrites a merged document.

export const AMBIGUOUS_TEXT = [
  'text.offerings.4.encodes.reasoning: shell="null" twin=null',
  'text.offerings.5.id: shell="null" twin="~"',
  'text.offerings.5.provides.specialization: shell="null" twin="~"',
  'text.offerings.5.provides.context: shell="null" twin=null',
  'text.offerings.5.provides.modalities.2: shell="31" twin="0x1F"',
  'text.offerings.5.provides.modalities.3: shell="null" twin="~"',
  'text.offerings.5.provides.modalities.5: shell="7" twin="007"',
  'text.offerings.6.extra.nested.deep.2: shell="true" twin="True"',
];
/** Documented differences of the merged document itself, keyed by builder name. */
export const DOC_DIFFERENCES: Readonly<Record<string, { clause: string; text: string[] }>> = {
  "xo_rank-hex": {
    clause: "R33(h): yq canonicalises hex integers when it writes the merged document",
    text: [
      'text.offerings.1.rank: shell="2" twin="0x2"',
      'text.offerings.5.rank: shell="16" twin="0x10"',
    ],
  },
  "xo_rank-hex-float": {
    clause:
      "R33(h): yq canonicalises the hex rank `0x10` as `16` when it writes the merged document",
    text: ['text.offerings.5.rank: shell="16" twin="0x10"'],
  },
  "xo_ambiguous-scalars": {
    clause:
      "R33(h): yq rewrites `~`, `0x1F`, `007`, `True` as `null`, `31`, `7`, `true` on writing",
    text: AMBIGUOUS_TEXT,
  },
};
