// specifiers-worker.ts — the parser of the R11 scan (spec 0332 R11), run in a worker thread. It reads one source text and
// returns the module specifiers that the text writes as literals or computes at run time, each with its line and whether it
// sits in a `try` block or under a rejection handler. A TypeScript file is type-stripped first (Node.js, experimental: the
// worker's execArgv silences its warning, so the check's own output stays clean). The text is parsed, never run (spec 0332 R9).
// The parser is acorn, loaded from the version root by the path the parent passes in workerData.

import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { stripTypeScriptTypes } from "node:module";

/** One specifier the text names. `kind` tells how the file reads it (R11). */
export type Request =
  | {
      readonly kind: "static";
      readonly spec: string;
      readonly line: number;
      readonly guarded: boolean;
    }
  | {
      readonly kind: "dynamic";
      readonly spec: string;
      readonly line: number;
      readonly guarded: boolean;
    }
  | {
      readonly kind: "cjs";
      readonly spec: string;
      readonly line: number;
      readonly guarded: boolean;
    }
  | {
      /** `import.meta.resolve(spec)`: Node.js resolves a directory of the extension without a file check (review i2-F1). */
      readonly kind: "meta";
      readonly spec: string;
      readonly line: number;
      readonly guarded: boolean;
    }
  | {
      readonly kind: "computed";
      readonly load: string;
      readonly line: number;
      readonly guarded: boolean;
    };

export type ParseReply =
  | { readonly ok: true; readonly requests: Request[] }
  | { readonly ok: false; readonly message: string };

/** The minimal ESTree shape the walk reads; acorn produces the rest. */
interface Node {
  readonly type: string;
  readonly loc?: { readonly start: { readonly line: number } };
  readonly [key: string]: unknown;
}

type Kind = "shadow" | "cjs" | "factory" | "namespace";

class Scope {
  readonly names = new Map<string, Kind>();
  readonly parent: Scope | undefined;

  constructor(parent: Scope | undefined) {
    this.parent = parent;
  }

  lookup(name: string): Kind | undefined {
    for (let scope: Scope | undefined = this; scope !== undefined; scope = scope.parent) {
      const kind = scope.names.get(name);
      if (kind !== undefined) return kind;
    }
    return undefined;
  }
}

/** The names a pattern binds (an identifier, a destructuring pattern, a rest or a default). */
function boundNames(pattern: unknown, out: string[] = []): string[] {
  if (typeof pattern !== "object" || pattern === null) return out;
  const node = pattern as Node;
  if (node.type === "Identifier") out.push(node["name"] as string);
  else if (node.type === "ObjectPattern") {
    for (const prop of node["properties"] as Node[]) {
      boundNames(prop.type === "RestElement" ? prop["argument"] : prop["value"], out);
    }
  } else if (node.type === "ArrayPattern") {
    for (const item of node["elements"] as (Node | null)[]) boundNames(item, out);
  } else if (node.type === "RestElement") boundNames(node["argument"], out);
  else if (node.type === "AssignmentPattern") boundNames(node["left"], out);
  return out;
}

/** The child nodes of a node, in source order of their keys. */
function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key === "start" || key === "end") continue;
    if (Array.isArray(value)) {
      for (const item of value) if (isNode(item)) out.push(item);
    } else if (isNode(value)) out.push(value);
  }
  return out;
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && typeof (value as Node).type === "string";
}

const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);

/**
 * The names declared directly in a function or program body: its parameters, and the variables, functions and classes that
 * the body declares outside a nested function. `classify` gives the kind that each declarator binds (a CommonJS loader, a
 * module namespace, a createRequire factory, or a shadow of `require`).
 */
function declare(
  scope: Scope,
  root: Node,
  classify: (declarator: Node, scope: Scope) => readonly (readonly [string, Kind])[],
): void {
  const bind = (name: string, kind: Kind): void => {
    if (!scope.names.has(name) || kind !== "shadow") scope.names.set(name, kind);
  };
  const walk = (node: Node): void => {
    if (node.type === "VariableDeclarator") {
      for (const [name, kind] of classify(node, scope)) bind(name, kind);
    } else if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
      const id = node["id"];
      if (isNode(id)) bind((id["name"] as string) ?? "", "shadow");
      return;
    } else if (FUNCTIONS.has(node.type)) {
      return;
    }
    for (const child of children(node)) walk(child);
  };
  for (const param of (root["params"] as unknown[] | undefined) ?? []) {
    for (const name of boundNames(param)) bind(name, "shadow");
  }
  for (const child of children(root)) walk(child);
}

/** The literal text of a specifier argument, or undefined when it is computed at run time. */
function literalOf(node: unknown): string | undefined {
  if (!isNode(node)) return undefined;
  if (node.type === "Literal" && typeof node["value"] === "string") return node["value"];
  if (node.type === "TemplateLiteral" && (node["expressions"] as unknown[]).length === 0) {
    const quasi = (node["quasis"] as { value: { cooked: string | null } }[])[0];
    return quasi?.value.cooked ?? undefined;
  }
  return undefined;
}

const LINE = (node: Node): number => node.loc?.start.line ?? 0;

/**
 * Whether an object is the CommonJS module object (`module`) or `process.mainModule`, and neither name is bound by the program
 * (a binding of `module` or `process` is ordinary code, so its `require` method is not a load).
 */
function isModuleObject(object: Node, scope: Scope): boolean {
  if (object.type === "Identifier") {
    return object["name"] === "module" && scope.lookup("module") === undefined;
  }
  if (object.type === "MemberExpression" && propertyName(object) === "mainModule") {
    const base = object["object"] as Node;
    return (
      base.type === "Identifier" &&
      base["name"] === "process" &&
      scope.lookup("process") === undefined
    );
  }
  // `require.main`, the main module's require (review i3-F3): `require` is the global one, or a loader, not a binding of the program.
  if (object.type === "MemberExpression" && propertyName(object) === "main") {
    const base = object["object"] as Node;
    return (
      base.type === "Identifier" &&
      base["name"] === "require" &&
      scope.lookup("require") !== "shadow"
    );
  }
  return false;
}

/** Whether a node is `import.meta`. */
function isImportMeta(node: Node): boolean {
  if (node.type !== "MetaProperty") return false;
  const meta = node["meta"] as Node;
  return meta.type === "Identifier" && meta["name"] === "import";
}

/** Whether a node is the namespace of node:module or module: `require(...)`, `import(...)`, awaited or not. */
function isModuleExpression(node: Node): boolean {
  const current = node.type === "AwaitExpression" ? (node["argument"] as Node) : node;
  if (current.type === "ImportExpression") {
    const spec = literalOf(current["source"]);
    return spec === "module" || spec === "node:module";
  }
  return isModuleRequire(current);
}

/** Whether a node is `require(...)` or esbuild's `__require(...)` of node:module or module: a namespace of Node.js built-ins. */
function isModuleRequire(node: Node): boolean {
  if (node.type !== "CallExpression") return false;
  const callee = node["callee"] as Node;
  const name = callee.type === "Identifier" ? (callee["name"] as string) : undefined;
  if (name !== "require" && name !== "__require") return false;
  const spec = literalOf((node["arguments"] as unknown[])[0]);
  return spec === "module" || spec === "node:module";
}

/** The text a member expression names by its property, when it is not computed. */
function propertyName(node: Node): string | undefined {
  const property = node["property"];
  if (node["computed"] === true || !isNode(property)) return undefined;
  return property.type === "Identifier" ? (property["name"] as string) : undefined;
}

/** Collect the specifiers of a parsed program (R11): a walk with scopes for shadowed `require` and createRequire loaders. */
function collect(program: Node): Request[] {
  const requests: Request[] = [];
  const rejectionGuarded = new Set<Node>();
  const root = new Scope(undefined);
  // The factories (createRequire) and namespaces of node:module are bound at the top of the program.
  const isModuleSource = (node: Node): boolean => {
    const value = literalOf(node["source"]);
    return value === "module" || value === "node:module";
  };
  // Every import binds its local name: a binding of `module` or `process` shadows the global one. An import of esbuild's
  // `__require` (a shared chunk exports it, review i3-F1), or a local `require` or `__require`, is a loader where in doubt.
  for (const statement of program["body"] as Node[]) {
    if (statement.type !== "ImportDeclaration") continue;
    for (const spec of statement["specifiers"] as Node[]) {
      const local = ((spec["local"] as Node)["name"] as string) ?? "";
      const imported =
        spec.type === "ImportSpecifier" ? (spec["imported"] as Node)["name"] : undefined;
      if (imported === "__require" || local === "require" || local === "__require") {
        root.names.set(local, "cjs");
      } else if (!isModuleSource(statement)) {
        root.names.set(local, "shadow");
      } else if (
        spec.type === "ImportSpecifier" &&
        ((spec["imported"] as Node)["name"] as string) === "createRequire"
      ) {
        root.names.set(local, "factory");
      } else if (spec.type !== "ImportSpecifier") {
        root.names.set(local, "namespace");
      } else {
        root.names.set(local, "shadow");
      }
    }
  }
  const isFactoryCall = (node: Node, scope: Scope): boolean => {
    if (node.type !== "CallExpression") return false;
    const callee = node["callee"] as Node;
    if (callee.type === "Identifier")
      return scope.lookup((callee["name"] as string) ?? "") === "factory";
    if (callee.type === "MemberExpression" && propertyName(callee) === "createRequire") {
      const object = callee["object"] as Node;
      // `ns.createRequire`, `require("node:module").createRequire` and `(await import("node:module")).createRequire`.
      return (
        (object.type === "Identifier" &&
          scope.lookup((object["name"] as string) ?? "") === "namespace") ||
        isModuleExpression(object)
      );
    }
    return false;
  };
  // What a declarator binds: esbuild's `__require` is always the external require, whatever its initialiser (a `var` of
  // esbuild's shim would otherwise shadow it); a createRequire call is a loader, a require of node:module a namespace, and a
  // destructured createRequire a factory.
  const classify = (declarator: Node, scope: Scope): (readonly [string, Kind])[] => {
    const id = declarator["id"] as Node;
    const init = isNode(declarator["init"]) ? (declarator["init"] as Node) : undefined;
    if (id.type === "Identifier") {
      const name = (id["name"] as string) ?? "";
      if (name === "__require" || (init !== undefined && isFactoryCall(init, scope))) {
        return [[name, "cjs"]];
      }
      if (init !== undefined && isModuleExpression(init)) return [[name, "namespace"]];
      return [[name, "shadow"]];
    }
    if (id.type === "ObjectPattern" && init !== undefined && isModuleExpression(init)) {
      return (id["properties"] as Node[]).flatMap((prop): (readonly [string, Kind])[] => {
        const value = prop["value"] as Node;
        const key = prop["key"] as Node;
        const factory =
          key.type === "Identifier" &&
          key["name"] === "createRequire" &&
          value.type === "Identifier";
        return boundNames(value).map((name): readonly [string, Kind] => [
          name,
          factory ? "factory" : "shadow",
        ]);
      });
    }
    return boundNames(id).map((name): readonly [string, Kind] => [name, "shadow"]);
  };
  declare(root, program, classify);
  // Node.js resolves a `require` the module does not declare; esbuild writes its external require as `__require`.
  if (root.lookup("require") === undefined) root.names.set("require", "cjs");
  if (root.lookup("__require") === undefined) root.names.set("__require", "cjs");

  const loads = (name: string, scope: Scope): boolean => scope.lookup(name) === "cjs";

  /**
   * A rejection handler anywhere on a promise chain guards the import() at its foot (spec 0332 R11): `import(x).then(f).catch(g)`
   * is guarded by the `catch`, as `import(x).catch(g)` is.
   */
  const guardChain = (node: Node): void => {
    let current: Node | undefined = node;
    while (current !== undefined) {
      if (current.type === "ImportExpression") {
        rejectionGuarded.add(current);
        return;
      }
      const callee = current.type === "CallExpression" ? (current["callee"] as Node) : undefined;
      if (callee === undefined || callee.type !== "MemberExpression" || !isNode(callee["object"]))
        return;
      current = callee["object"] as Node;
    }
  };

  const visit = (node: Node, scope: Scope, guarded: boolean): void => {
    if (FUNCTIONS.has(node.type)) {
      const inner = new Scope(scope);
      declare(inner, node, classify);
      for (const child of children(node)) visit(child, inner, guarded);
      return;
    }
    if (node.type === "ClassDeclaration" || node.type === "ClassExpression") {
      for (const child of children(node)) visit(child, scope, guarded);
      return;
    }
    if (node.type === "TryStatement") {
      visit(node["block"] as Node, scope, true);
      for (const key of ["handler", "finalizer"] as const) {
        const part = node[key];
        if (isNode(part)) visit(part, scope, guarded);
      }
      return;
    }
    if (
      node.type === "ImportDeclaration" ||
      (node.type.startsWith("Export") && isNode(node["source"]))
    ) {
      const spec = literalOf(node["source"]);
      if (spec !== undefined) {
        requests.push({ kind: "static", spec, line: LINE(node), guarded });
      }
      return;
    }
    if (node.type === "CallExpression") {
      const callee = node["callee"] as Node;
      if (callee.type === "MemberExpression" && isNode(callee["object"])) {
        const method = propertyName(callee);
        if (
          method === "catch" ||
          (method === "then" && (node["arguments"] as unknown[]).length >= 2)
        ) {
          guardChain(callee["object"] as Node);
        }
      }
      // `module.require("name")` and `process.mainModule.require("name")` load a module by a literal name, as require does, and
      // `import.meta.resolve("name")` names one too (spec 0332 R11). Any other object's method of that name is ordinary code.
      if (callee.type === "MemberExpression" && isNode(callee["object"])) {
        const method = propertyName(callee);
        const object = callee["object"] as Node;
        const metaResolve = method === "resolve" && isImportMeta(object);
        if (metaResolve || (method === "require" && isModuleObject(object, scope))) {
          const spec = literalOf((node["arguments"] as unknown[])[0]);
          const load = metaResolve ? "import.meta.resolve()" : "module.require()";
          if (spec === undefined) {
            requests.push({ kind: "computed", load, line: LINE(node), guarded });
          } else if (metaResolve) {
            requests.push({ kind: "meta", spec, line: LINE(node), guarded });
          } else {
            requests.push({ kind: "cjs", spec, line: LINE(node), guarded });
          }
          for (const child of children(node)) visit(child, scope, guarded);
          return;
        }
      }
      const isCjs =
        callee.type === "Identifier"
          ? loads((callee["name"] as string) ?? "", scope)
          : callee.type === "CallExpression"
            ? isFactoryCall(callee, scope)
            : callee.type === "MemberExpression" &&
              isNode(callee["object"]) &&
              (callee["object"] as Node).type === "Identifier" &&
              propertyName(callee) === "resolve" &&
              loads(((callee["object"] as Node)["name"] as string) ?? "", scope);
      if (isCjs) {
        const first = (node["arguments"] as unknown[])[0];
        const spec = literalOf(first);
        const load = callee.type === "Identifier" ? (callee["name"] as string) : "require.resolve";
        if (spec === undefined) {
          requests.push({ kind: "computed", load, line: LINE(node), guarded });
        } else {
          requests.push({ kind: "cjs", spec, line: LINE(node), guarded });
        }
        for (const child of children(node)) visit(child, scope, guarded);
        return;
      }
    }
    if (node.type === "ImportExpression") {
      const spec = literalOf(node["source"]);
      const guardedHere = guarded || rejectionGuarded.has(node);
      if (spec === undefined)
        requests.push({
          kind: "computed",
          load: "import()",
          line: LINE(node),
          guarded: guardedHere,
        });
      else requests.push({ kind: "dynamic", spec, line: LINE(node), guarded: guardedHere });
      for (const child of children(node)) visit(child, scope, guarded);
      return;
    }
    for (const child of children(node)) visit(child, scope, guarded);
  };
  for (const statement of program["body"] as Node[]) visit(statement, root, false);
  return requests;
}

/** Parse a source text as a module, then as a script that may return at the top level (a CommonJS file). */
function parseSource(
  acorn: { parse: (text: string, options: object) => unknown },
  text: string,
  typescript: boolean,
): ParseReply {
  let source = text;
  if (typescript) {
    try {
      source = stripTypeScriptTypes(text, { mode: "strip" });
    } catch (error) {
      return {
        ok: false,
        message: `its types cannot be stripped: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }
  const base = { ecmaVersion: "latest", locations: true, allowHashBang: true };
  try {
    return {
      ok: true,
      requests: collect(acorn.parse(source, { ...base, sourceType: "module" }) as Node),
    };
  } catch (moduleError) {
    try {
      return {
        ok: true,
        requests: collect(
          acorn.parse(source, {
            ...base,
            sourceType: "script",
            allowReturnOutsideFunction: true,
          }) as Node,
        ),
      };
    } catch (scriptError) {
      const reason = scriptError instanceof Error ? scriptError.message : String(scriptError);
      const first = moduleError instanceof Error ? moduleError.message : String(moduleError);
      return {
        ok: false,
        message: `it parses neither as a module (${first}) nor as a script (${reason})`,
      };
    }
  }
}

async function main(): Promise<void> {
  const data = workerData as { acorn: string };
  // test-select: loads scripts/lib/framework-release/vendor.ts
  const acorn = (await import(pathToFileURL(data.acorn).href)) as {
    parse: (text: string, options: object) => unknown;
  };
  parentPort?.on("message", (message: { id: number; text: string; typescript: boolean }) => {
    const reply = parseSource(acorn, message.text, message.typescript);
    parentPort?.postMessage({ id: message.id, ...reply });
  });
}

if (parentPort !== null && workerData !== null && typeof workerData === "object") void main();
