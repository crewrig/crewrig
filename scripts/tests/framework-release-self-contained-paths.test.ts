// Spec 0318 R3 and R5, spec 0310 delta-03 R20: the self-contained check of the shipped set, and the
// release build that refuses an archive which fails it. Real files in per-test temporary directories,
// no mock. The unit cases pass an explicit exemption list (`[]`) so the interim list never colours them.

import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";

import { DEMO, demoSkill, check, tokensOf } from "./lib/framework-release-self-contained-rig.ts";

describe("self-contained check: relative links, commands and call-built paths that leave the component", () => {
  const FORMS: { name: string; file: string; content: string; token: string }[] = [
    {
      name: "a markdown relative link",
      file: `${DEMO}/references/link.md`,
      content: "# l\nSee [x](../../../docs/guide.md) for more.\n",
      token: "../../../docs/guide.md",
    },
    {
      name: "a node command on a ./scripts/ path in a markdown file",
      file: `${DEMO}/references/cmd.md`,
      content: "# c\nRun node ./scripts/foo.ts now.\n",
      token: "./scripts/foo.ts",
    },
    {
      name: "a quoted string in a ts file",
      file: `${DEMO}/scripts/str.ts`,
      content: 'const target = "../../../../scripts/lib/x.ts";\nexport { target };\n',
      token: "../../../../scripts/lib/x.ts",
    },
    {
      name: "a template-literal dynamic import",
      file: `${DEMO}/scripts/dyn.ts`,
      content: "const m = await import(`../../../../scripts/lib/x.ts`);\nexport { m };\n",
      token: "../../../../scripts/lib/x.ts",
    },
    {
      name: "a path.join of segments",
      file: `${DEMO}/scripts/join.ts`,
      content: 'const p = path.join(root, "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a path.resolve of segments",
      file: `${DEMO}/scripts/res.ts`,
      content: 'const p = path.resolve(here, "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a sys.path.insert in a python file",
      file: `${DEMO}/scripts/ins.py`,
      content: 'import sys\nsys.path.insert(0, "../../../scripts/lib")\n',
      token: "../../../scripts/lib",
    },
    {
      name: "a node command on a $DIR-relative path in a shell file",
      file: `${DEMO}/scripts/run.sh`,
      content: '#!/bin/sh\nnode "$DIR/../../../scripts/lib/x.ts"\n',
      token: "../../../scripts/lib/x.ts",
    },
  ];
  for (const form of FORMS) {
    it(`reports ${form.name} with its token`, () => {
      const files = demoSkill({ [form.file]: form.content });
      assert.ok(files.some((f) => f.path === form.file));

      const result = check(files);

      assert.ok(
        tokensOf(result, form.file).includes(form.token),
        `${form.token} in ${JSON.stringify(tokensOf(result, form.file))}`,
      );
    });
  }

  const CONTROLS: { name: string; content: string }[] = [
    { name: "a home path", content: "# c\nSee ~/scripts/x for more.\n" },
    { name: "a home path with a parent segment", content: "# c\nSee ~/../docs/x for more.\n" },
    { name: "an in-component scripts/ path that exists", content: "# c\nRun `scripts/run.ts`.\n" },
    {
      name: "a relative link that stays inside the component",
      content: "# c\nSee [o](../references/other.md) for more.\n",
    },
    { name: "a plain ./references/ path", content: "# c\nSee [a](./references/a.md).\n" },
  ];
  for (const control of CONTROLS) {
    it(`does not report ${control.name}`, () => {
      const files = demoSkill({
        [`${DEMO}/references/other.md`]: "other\n",
        [`${DEMO}/references/a.md`]: "a\n",
        [`${DEMO}/references/ctl.md`]: control.content,
      });

      const result = check(files);

      assert.deepEqual(tokensOf(result, `${DEMO}/references/ctl.md`), []);
    });
  }
});

describe("self-contained check: literal runs of path segments, whatever surrounds them", () => {
  const FORMS: { name: string; file: string; content: string; token: string }[] = [
    {
      name: "a nested path.join with a dirname and a parent segment",
      file: `${DEMO}/scripts/nested.ts`,
      content:
        'const p = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "lib", "x.ts");\nexport { p };\n',
      token: "../scripts/lib/x.ts",
    },
    {
      name: "a python os.path.join with a nested dirname",
      file: `${DEMO}/scripts/nested.py`,
      content: 'import os\np = os.path.join(os.path.dirname(__file__), "..", "scripts", "lib")\n',
      token: "../scripts/lib",
    },
    {
      name: "a pathlib slash chain",
      file: `${DEMO}/scripts/chain.py`,
      content: 'from pathlib import Path\np = Path(__file__).parents[3] / "scripts" / "lib"\n',
      token: "scripts/lib",
    },
    {
      name: "a template literal after an interpolation",
      file: `${DEMO}/scripts/tpl.ts`,
      content: "const p = `${root}/docs/x.md`;\nexport { p };\n",
      token: "docs/x.md",
    },
    {
      name: "a join whose last literal holds a slash",
      file: `${DEMO}/scripts/slash.ts`,
      content: 'const p = join(root, "scripts", "lib/x.ts");\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
    {
      name: "a join with one argument per line",
      file: `${DEMO}/scripts/multi.ts`,
      content: 'const p = join(\n  root,\n  "scripts",\n  "lib",\n  "x.ts",\n);\nexport { p };\n',
      token: "scripts/lib/x.ts",
    },
  ];
  for (const form of FORMS) {
    it(`reports ${form.name} with its token`, () => {
      const files = demoSkill({ [form.file]: form.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, form.file), [form.token]);
    });
  }

  const CONTROLS: { name: string; content: string }[] = [
    { name: "a first segment alone", content: 'const s = "scripts";\nexport { s };\n' },
    {
      name: "a join of one first segment",
      content: 'const p = join(dir, "scripts");\nexport { p };\n',
    },
    {
      name: "a join with an interpolated argument before the first segment",
      content: 'const p = join(root, `${name}`, "scripts");\nexport { p };\n',
    },
    {
      name: "a run that resolves among the bundled scripts",
      content: 'const p = join(root, "scripts", "run.ts");\nexport { p };\n',
    },
    {
      name: "a run inside the exempted org artifacts path",
      content: 'const p = join(root, "artifacts", "org", "x.md");\nexport { p };\n',
    },
  ];
  for (const control of CONTROLS) {
    it(`does not report ${control.name}`, () => {
      const file = `${DEMO}/scripts/ctl.ts`;
      const files = demoSkill({ [file]: control.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, file), []);
    });
  }

  // The boundary of the literal-run scan, asserted as it is: a path a variable takes part in is not read.
  const NOT_COVERED: { name: string; content: string; tokens: string[] }[] = [
    {
      name: "not covered: a join whose last segment is a variable",
      content: 'const p = join(root, "scripts", name);\nexport { p };\n',
      tokens: [],
    },
    {
      name: "not covered: a path split across a variable that holds the first segment",
      content:
        'const d = join(root, "scripts");\nconst p = join(d, "lib", "x.ts");\nexport { p };\n',
      tokens: [],
    },
    {
      name: "not covered: a single literal with a variable prefix",
      content: 'const p = "$REPO_ROOT/scripts/x.ts";\nexport { p };\n',
      tokens: [],
    },
  ];
  for (const nc of NOT_COVERED) {
    it(nc.name, () => {
      const file = `${DEMO}/scripts/nc.ts`;
      const files = demoSkill({ [file]: nc.content });

      const result = check(files);

      assert.deepEqual(tokensOf(result, file), nc.tokens);
    });
  }
});

// ---------------------------------------------------------------------- scan time on one very long line
