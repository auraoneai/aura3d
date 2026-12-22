/**
 * Module specifiers in emitted JS, for tools/finalize-dist. A specifier never contains whitespace, parentheses or
 * semicolons; without that limit the bare-import arm also matched string text such as `"scalar-atlas import")`,
 * swallowed everything up to the next quote, and skipped the real `import("@aura3d/rendering/...")` after it (4.7.4
 * shipped that import unrewritten, so `vite build` of the hello-world template failed).
 */
export function specifierPattern(): RegExp {
  return /\b(from\s*["']|import\s*\(\s*["']|import\s*["'])([^"'\s();]+)(["'])/g;
}

/**
 * Bare `@aura3d/<workspace>` imports in a root-dist JS file. The root tarball ships every workspace package under
 * dist/<package>/, so it may reach another one only through a relative path (or the public `@aura3d/engine`
 * self-reference); a consumer installs only `@aura3d/engine` and cannot resolve the rest.
 */
export function findBareWorkspaceImports(source: string, workspacePackages: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']@aura3d\/([a-z0-9-]+)(?:\/[^"']*)?["']/g)) {
    const name = match[1]!;
    if (name !== "engine" && workspacePackages.has(name)) found.push(match[0]);
  }
  return found;
}

/** A bare directory specifier (`.` or `..`) that NodeNext cannot resolve without an explicit index file. */
export function isDirectorySpecifier(specifier: string): boolean {
  return specifier === "." || specifier === "..";
}

/** `..` -> `../index.js`, `.` -> `./index.js`. */
export function directoryIndexSpecifier(specifier: string): string {
  return `${specifier}/index.js`;
}

/**
 * Character ranges `[start, end)` of the comments in a TypeScript declaration file. String and template literals
 * are skipped, so a literal type such as `"assets/**"` does not open a comment.
 *
 * finalize-dist rewrites module specifiers in emitted files. A JSDoc `@example` in a declaration file is text for
 * the developer who reads it in an editor: it must keep the public specifier (`from "@aura3d/engine"`), which is
 * the only one a consumer can resolve. Rewriting it to a path inside the tarball made every shipped example
 * import from a file the reader cannot name.
 */
export function declarationCommentRanges(source: string): [number, number][] {
  const ranges: [number, number][] = [];
  let index = 0;
  while (index < source.length) {
    const char = source[index]!;
    const next = source[index + 1];
    if (char === "/" && next === "*") {
      const close = source.indexOf("*/", index + 2);
      const end = close < 0 ? source.length : close + 2;
      ranges.push([index, end]);
      index = end;
    } else if (char === "/" && next === "/") {
      const newline = source.indexOf("\n", index + 2);
      const end = newline < 0 ? source.length : newline;
      ranges.push([index, end]);
      index = end;
    } else if (char === '"' || char === "'" || char === "`") {
      index += 1;
      while (index < source.length && source[index] !== char) {
        // A backslash escapes the next character; an unterminated quote ends at the line break.
        if (source[index] === "\\") index += 1;
        else if (char !== "`" && source[index] === "\n") break;
        index += 1;
      }
      index += 1;
    } else {
      index += 1;
    }
  }
  return ranges;
}

/** True when `offset` lies inside one of the sorted, non-overlapping `ranges`. */
export function offsetInRanges(offset: number, ranges: readonly (readonly [number, number])[]): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [start, end] = ranges[middle]!;
    if (offset < start) high = middle - 1;
    else if (offset >= end) low = middle + 1;
    else return true;
  }
  return false;
}

/**
 * Declaration emit can name another workspace package's source by a path from the repository root
 * (`import("/packages/rendering/src/world/index.js")`). Returns that package and the file under its `src/`.
 */
export function workspaceSourceSpecifier(specifier: string): { readonly packageName: string; readonly file: string } | null {
  const match = /^\/packages\/([a-z0-9-]+)\/src\/(.+)$/i.exec(specifier);
  return match ? { packageName: match[1]!, file: match[2]! } : null;
}

/**
 * The root package declares the Rapier and Recast engines as optional peers. A consumer without them must still
 * typecheck with `skipLibCheck: false`, so each declaration line that names one is allowed to stay unresolved (the
 * types are exact whenever the peer is installed).
 */
export function tolerateOptionalPeerTypes(declaration: string): string {
  return declaration.replace(
    /^(?!\s*(?:\*|\/\/))(?=.*(?:\bfrom |\bimport\()"(?:@dimforge\/rapier3d-compat|recast-navigation)(?:\/[^"]*)?")/gm,
    "// @ts-ignore optional peer dependency\n"
  );
}
