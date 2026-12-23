import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGES = join(__dirname, "../../../packages");

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (/\.ts$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) out.push(path);
  }
  return out;
}

// N8: `export const DATA = "<base64>"` infers the literal type, so tsc copies the whole payload into the .d.ts.
// A `: string` annotation (or a concatenation) keeps the declaration to one word.
describe("embedded data stays out of the declarations", () => {
  it("annotates every exported base64 payload as string", () => {
    const leaks: string[] = [];
    for (const pkg of readdirSync(PACKAGES)) {
      let files: string[] = [];
      try {
        files = sources(join(PACKAGES, pkg, "src"));
      } catch {
        continue; // package without src/
      }
      for (const file of files) {
        for (const m of readFileSync(file, "utf8").matchAll(/^export const (\w+) = ["'`][A-Za-z0-9+/=]{400,}["'`](?: as const)?;?\s*$/gm)) leaks.push(`${file.slice(PACKAGES.length + 1)}: ${m[1]}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
