import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../../..");
const json = (path: string) => JSON.parse(readFileSync(resolve(root, path), "utf8")) as Record<string, any>;
const version: string = json("package.json").version;
const templates = ["packages/create-aura3d/templates", "templates"].flatMap((dir) =>
  readdirSync(resolve(root, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => `${dir}/${name}/package.json`));

describe("template Aura3D versions", () => {
  it.each(templates)("%s uses the version being released", (path) => {
    const manifest = json(path);
    const pins = { ...manifest.dependencies, ...manifest.devDependencies } as Record<string, string>;
    const aura = Object.entries(pins).filter(([name]) => name.startsWith("@aura3d/"));
    expect(aura.length).toBeGreaterThan(0);
    for (const [name, pin] of aura) expect(pin, name).toBe(version);
  });

  it("the release tools move every template to the next version", () => {
    const next = version.replace(/\d+$/, (patch) => String(Number(patch) + 1));
    const tool = (args: string[]): string => {
      try { return execFileSync(process.execPath, args, { cwd: root, encoding: "utf8" }); }
      catch (error) { return (error as { stdout: string }).stdout; } // --check exits 1 when files would change
    };
    const prepared = JSON.parse(tool(["tools/release/prepare-version.mjs", next, "--check"])).changed as string[];
    expect(prepared).toEqual(expect.arrayContaining(templates));
  });
});
