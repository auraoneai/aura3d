import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Rollup } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auraDecodersPlugin } from "../../../packages/assets/src/vite/auraDecoders";

/** `vite build` narrows imports from the Aura3D packages: same bundle, far fewer parsed modules. */
const dir = realpathSync(mkdtempSync(join(tmpdir(), "aura-narrow-")));
const FILES: Readonly<Record<string, string>> = {
  "package.json": '{"type":"module","private":true}',
  "node_modules/@aura3d/kit/package.json": JSON.stringify({ name: "@aura3d/kit", type: "module", sideEffects: ["./dist/setup.js", "./dist/lanes.js"], exports: { ".": "./dist/index.js", "./more": "./dist/more.js" } }),
  "node_modules/@aura3d/kit/dist/index.js": `
    import { renamed as local } from "./used.js";
    import * as shapes from "./shapes.js";
    export { local as viaImport, shapes };
    export * as tools from "./tools.js";
    export { used, default as fallback } from "./used.js";
    export { unused } from "./unused.js";
    export * from "./star.js";
    export * from "./lanes.js";
    export { fromSetup } from "./setup.js";
    export const own = "own";`,
  "node_modules/@aura3d/kit/dist/used.js": `export const used = "used"; export const renamed = "renamed"; export default "default";`,
  "node_modules/@aura3d/kit/dist/unused.js": `import "./deep.js"; export const unused = "UNUSED";`,
  "node_modules/@aura3d/kit/dist/deep.js": `export const deep = 1;`,
  "node_modules/@aura3d/kit/dist/lanes.js": `export { twice } from "./star.js"; export const lane = "lane"; globalThis.lanesRan = true;`,
  "star-only.js": `import { starred } from "@aura3d/kit"; export const result = [starred];`,
  "lane.js": `import { lane } from "@aura3d/kit"; export const result = [lane];`,
  "node_modules/@aura3d/kit/dist/star.js": `export const { starred, other: [second] } = { starred: "starred", other: ["second"] }; export const twice = "twice";`,
  "twice.js": `import { twice } from "@aura3d/kit"; export const result = [twice];`,
  "node_modules/@aura3d/kit/dist/setup.js": `export { deeper as fromSetup } from "./deeper.js"; globalThis.setupRan = true;`,
  "node_modules/@aura3d/kit/dist/deeper.js": `export const deeper = "deeper";`,
  "node_modules/@aura3d/kit/dist/tools.js": `export const hammer = () => "hammer"; export const saw = () => "SAW";`,
  "node_modules/@aura3d/kit/dist/shapes.js": `export const box = "box";`,
  "node_modules/@aura3d/kit/dist/more.js": `export { used as again } from "./index.js";`,
  "app.js": `import { used, fallback, viaImport, starred, second, tools, shapes, fromSetup } from "@aura3d/kit";
import { again } from "@aura3d/kit/more";
export { used as reexported } from "@aura3d/kit";
export const result = [used, fallback, viaImport, starred, second, tools.hammer(), shapes.box, fromSetup, again];`,
  "mixed.js": `import { own, used } from "@aura3d/kit"; export const result = [own, used];`,
  "narrow.js": `import { used } from "@aura3d/kit"; export const result = [used];`
};
beforeAll(() => {
  for (const [file, content] of Object.entries(FILES)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), content); }
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function bundle(entry: string, plugins: unknown[]): Promise<{ result: unknown; reexported?: unknown; modules: string[]; code: string }> {
  const modules: string[] = [];
  const output = await build({
    root: dir, configFile: false, logLevel: "error",
    plugins: [...plugins as [], { name: "list", moduleParsed(info: { id: string }) { modules.push(info.id.split("/").at(-1)!); } }],
    build: { write: false, minify: false, lib: { entry: join(dir, entry), formats: ["es"] } }
  }) as Rollup.RollupOutput[];
  const { code } = output[0]!.output[0];
  const loaded = await import(`data:text/javascript,${encodeURIComponent(code)}`) as { result: unknown; reexported?: unknown };
  return { ...loaded, modules, code };
}
const narrow = (): unknown[] => [{ ...auraDecodersPlugin(), closeBundle: undefined }];

describe("narrowed imports on vite build", () => {
  it("loads only the declaring module", async () => {
    const before = await bundle("narrow.js", []);
    const after = await bundle("narrow.js", narrow());
    expect(before.modules).toEqual(expect.arrayContaining(["index.js", "unused.js", "deep.js"]));
    expect(after.modules.sort()).toEqual(["narrow.js", "used.js"]);
    expect(after.result).toEqual(["used"]);
  });

  it("resolves renames, defaults, namespaces, stars, patterns and re-exports to the same values", async () => {
    const before = await bundle("app.js", []);
    const after = await bundle("app.js", narrow());
    expect(after.result).toEqual(before.result);
    expect(after.reexported).toBe("used");
    expect(after.modules).not.toContain("unused.js");
    expect(after.code).not.toContain("SAW");
  });

  it("sees past a star re-export of a module with side effects that lacks the name", async () => {
    const after = await bundle("star-only.js", narrow());
    expect(after.result).toEqual(["starred"]);
    expect(after.modules.sort()).toEqual(["star-only.js", "star.js"]);
    const twice = await bundle("twice.js", narrow());
    expect(twice.result).toEqual(["twice"]);
    expect(twice.modules).not.toContain("unused.js");
    expect(twice.code, "the route with side effects still runs").toContain("lanesRan");
    const lane = await bundle("lane.js", narrow());
    expect(lane.result).toEqual(["lane"]);
    expect(lane.modules).not.toContain("unused.js");
    expect(lane.code).toContain("lanesRan");
  });

  it("keeps the setup of a module its package lists as having side effects", async () => {
    expect((await bundle("app.js", narrow())).code).toContain("setupRan");
  });

  it("keeps an export the package entry declares itself", async () => {
    expect((await bundle("mixed.js", narrow())).result).toEqual(["own", "used"]);
  });

  it("can be switched off", async () => {
    expect((await bundle("narrow.js", [{ ...auraDecodersPlugin({ narrowImports: false }), closeBundle: undefined }])).modules).toContain("unused.js");
  });
});
