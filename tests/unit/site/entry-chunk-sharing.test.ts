// A shared engine chunk that imports one game's entry chunk makes every other game run that game's main.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error the build script is plain JavaScript
import { assertEntryChunksNotShared } from "../../../marketing/scripts/build-showcase-routes.mjs";

const dirs: string[] = [];
function site(chunks: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "a3d-entry-"));
  dirs.push(dir);
  mkdirSync(join(dir, "assets"));
  for (const [name, code] of Object.entries(chunks)) writeFileSync(join(dir, "assets", name), code);
  for (const page of ["a", "b"]) {
    mkdirSync(join(dir, "apps", page), { recursive: true });
    writeFileSync(join(dir, "apps", page, "index.html"), `<script type="module" crossorigin src="/assets/${page}-1.js"></script>`);
  }
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("assertEntryChunksNotShared", () => {
  it("accepts pages that meet only in shared chunks, and a lazy chunk that reads its own page", () => {
    const dir = site({ "a-1.js": 'import{c}from"./core-1.js";import("./extra-1.js");export{c as x};', "b-1.js": 'import"./core-1.js";', "core-1.js": "", "extra-1.js": 'import{x}from"./a-1.js";' });
    expect(() => assertEntryChunksNotShared(dir)).not.toThrow();
  });

  it("names the page whose code another page would run", () => {
    const dir = site({ "a-1.js": "", "b-1.js": 'const l=()=>import("./core-1.js");', "core-1.js": 'const m=()=>import("./actor-1.js");', "actor-1.js": 'import{c}from"./a-1.js";' });
    expect(() => assertEntryChunksNotShared(dir)).toThrow("b loads the page code of a (actor-1.js imports a-1.js)");
  });
});
