/** A showcase that calls `shadows.vsm()` must put the node itself in its scene: `postPass` alone draws no shadow. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { mountVsm } from "../../../examples/shared/vsm-node";

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name.startsWith("dist") || name === "public" || name === "assets") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("shadows.vsm in the showcase apps", () => {
  it("no app mounts the inert post pass", () => {
    const apps = join(process.cwd(), "apps");
    const offenders = readdirSync(apps).map((app) => join(apps, app, "src")).filter((dir) => statSync(dir, { throwIfNoEntry: false })?.isDirectory())
      .flatMap(sources).filter((file) => /addPostPass\?*\.*\(\s*[\w.]*vsm\.postPass/i.test(readFileSync(file, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("mountVsm adds a switched-on node, returns its remover, and leaves a switched-off one out", () => {
    const add = vi.fn(() => ({ id: "n1" })), remove = vi.fn();
    const app = { nodes: { add, remove } } as never;
    const builder = (enabled?: boolean) => ({ toJSON: () => ({ kind: "effect", effect: "virtual-shadow-maps", ...(enabled === undefined ? {} : { enabled }) }) }) as never;
    expect(mountVsm(app, builder(false))).toBeUndefined();
    expect(add).not.toHaveBeenCalled();
    mountVsm(app, builder())!();
    expect(add).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith("n1");
  });
});
