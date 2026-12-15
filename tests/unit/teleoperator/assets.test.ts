import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { CATALOG_IDS, assets } from "../../../apps/showcase-teleoperator/src/aura-assets";

const root = resolve(__dirname, "../../..");
const appSrc = (file: string): string => readFileSync(join(root, "apps/showcase-teleoperator/src", file), "utf8");

describe("grid dispatch per-app asset manifest (RH-06, C6, 100% @aura3d/engine procedural)", () => {
  it("does not import the root asset catalog", () => {
    for (const file of ["main.ts", "scene.ts", "sim.ts", "aura-assets.ts"]) expect(appSrc(file)).not.toMatch(/src\/aura-assets["']/);
  });
  it("ships zero GLB model entries (all vehicles, landmarks, buildings, and commuters are @aura3d/engine procedural)", () => {
    expect(Object.keys(assets)).toHaveLength(0);
    expect(Object.keys(CATALOG_IDS)).toHaveLength(0);
    for (const file of ["main.ts", "scene.ts", "aura-assets.ts", "art/proceduralModels.ts"]) {
      expect(appSrc(file), file).not.toMatch(/\.glb\b/);
    }
  });
  it("game keys and ids carry no real brand names", () => {
    const brands = /waymo|cybercab|cybertruck|corvette|tesla|jaguar|mindblown/i;
    for (const key of Object.keys(assets)) expect(key).not.toMatch(brands);
    for (const file of ["main.ts", "scene.ts", "sim.ts", "rules.ts", "hud.ts", "touch.ts", "audio.ts", "../index.html", "../package.json", "../route-health.json"]) {
      const text = file === "aura-assets.ts" ? "" : appSrc(file);
      expect(text, file).not.toMatch(brands);
    }
  });
});

describe("grid dispatch route assets", () => {
  it("every route-local model has a provenance record, a brand-free key, and an admitted file in the shared public tree", async () => {
    const { assets: routeAssets } = await import("../../../apps/showcase-teleoperator/src/aura-assets.route");
    const keys = Object.keys(routeAssets);
    const meshy = ["gdSfBrownstone", "gdSfOfficeTower", "gdSfPyramid", "gdSfVictorian"];
    expect(keys.filter((key) => !meshy.includes(key))).toHaveLength(30);
    expect(keys).toEqual(expect.arrayContaining(meshy));
    const catalog = JSON.parse(readFileSync(join(root, "aura.assets.json"), "utf8")) as {
      assets: { id: string; provenance?: { evidence?: string[] } }[];
    };
    for (const key of keys) {
      expect(key).toMatch(/^gd[A-Z]/);
      expect(key).not.toMatch(/waymo|cybercab|cybertruck|corvette|tesla|jaguar|zoox|transamerica|coit/i);
      const { url, hash } = routeAssets[key as keyof typeof routeAssets];
      if (meshy.includes(key)) {
        const entry = catalog.assets.find((item) => item.id === key);
        expect(entry, key).toMatchObject({
          type: "model", format: "glb", url, hash,
          provenance: { sourceFamily: "meshy", license: "Proprietary", sourcePath: `public${url}` }
        });
        // invariant: a catalog entry must trace its admission to this route’s model manifest.
        expect(entry?.provenance?.evidence?.join(" ")).toContain("apps/showcase-teleoperator/src/meshy-assets.ts");
      } else {
        const provDir = "apps/showcase-teleoperator/assets/idol";
        const prov = JSON.parse(readFileSync(join(root, provDir, `${key}.idol.json`), "utf8")) as { schema: string; key: string };
        expect(prov.schema).toBe("aura3d.idol-provenance/1");
        expect(prov.key).toBe(key);
      }
      expect(existsSync(join(root, "public", url)), url).toBe(true);
    }
  });
});
