import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lfsPointerFixtures, lfsSkipReason } from "../../support/lfsFixtures";
import {
  buildBreakawayRimNode,
  buildHoopStanchionNode,
  buildPebbledBasketballNode,
  buildTemperedBackboardNode
} from "../../../apps/showcase-aura-hoops-3d/src/art/proceduralModels";
import { assets } from "../../../apps/showcase-aura-hoops-3d/src/aura-assets.route";

const ROOT = path.resolve(__dirname, "../../..");
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "aura.assets.json"), "utf8")) as {
  assets: {
    id: string;
    type: string;
    format: string;
    url: string;
    hash: string;
    sizeBytes: number;
    provenance?: { sourceFamily?: string };
  }[];
};

function countFiniteVertices(node: unknown): number {
  const raw = (typeof (node as { toJSON?: unknown })?.toJSON === "function"
    ? (node as { toJSON(): Record<string, unknown> }).toJSON()
    : node) as Record<string, unknown>;
  let verts = 0;
  const geom = raw.geometry as { positions?: ArrayLike<number> } | undefined;
  if (geom?.positions) {
    for (let i = 0; i < geom.positions.length; i++) {
      expect(Number.isFinite(geom.positions[i])).toBe(true);
    }
    verts += geom.positions.length / 3;
  }
  for (const child of (raw.children as unknown[] | undefined) ?? []) {
    verts += countFiniteVertices(child);
  }
  return verts;
}

describe("Aura Hoops procedural equipment & audio route manifest integrity", () => {
  // The shipped route GLBs and WAVs are Git LFS objects; an unsmudged checkout skips the byte checks with the reason
  // (the catalog shape is still checked by the other cases).
  const shipped = MANIFEST.assets.filter(({ id }) => id.startsWith("hoops")).map(({ url }) => path.join("public", url));
  const pointers = lfsPointerFixtures(shipped.map((file) => path.join(ROOT, file)));
  it.skipIf(pointers.length > 0)(`checks every route asset and all 17 catalog SFX against the shipped bytes${pointers.length ? ` [skipped: ${lfsSkipReason(pointers.map((file) => path.relative(ROOT, file)))}]` : ""}`, () => {
    const catalog = MANIFEST.assets.filter(({ id }) => id.startsWith("hoops"));
    const audio = catalog.filter(({ type }) => type === "audio");
    expect(audio).toHaveLength(17);
    const models = catalog.filter(({ type }) => type === "model");
    expect(models).toHaveLength(15);
    expect(Object.keys(assets).sort()).toEqual([...models.map(({ id }) => id), "hoopsGoldChimeSfx"].sort());
    for (const { id, type, format, url, sizeBytes, hash, provenance } of catalog) {
      if (type === "model") {
        expect(format).toBe("glb");
        expect(provenance?.sourceFamily).toBe(id.startsWith("hoopsIdol") ? "idol" : "meshy");
      } else {
        expect(type).toBe("audio");
        expect(format).toBe("wav");
      }
      const data = readFileSync(path.join(ROOT, "public", url));
      expect(data.length, id).toBe(sizeBytes);
      expect("sha256-" + createHash("sha256").update(data).digest("hex"), id).toBe(hash);
      if (type === "model" || id === "hoopsGoldChimeSfx") {
        expect(assets[id as keyof typeof assets]).toMatchObject({ type, format, url, hash, sizeBytes });
      }
    }
  });

  it("ships both codec variants for every sound pack cue used alongside the gold chime", () => {
    const game = path.join(ROOT, "apps/showcase-aura-hoops-3d");
    const spec = JSON.parse(readFileSync(path.join(game, "audio/elevenlabs.spec.json"), "utf8")) as {
      music: { id: string }[]; sfx: { id: string }[];
    };
    const cues = [...spec.music, ...spec.sfx].map(({ id }) => id);
    expect(new Set(cues).size).toBe(19);
    const main = readFileSync(path.join(game, "src/main.ts"), "utf8");
    const packed = Array.from(main.matchAll(/asset: pack\("([^"]+)"\)/g), (match) => match[1]);
    expect(packed.sort()).toEqual(cues.sort());
    for (const id of cues) {
      for (const ext of ["opus.webm", "m4a"]) {
        expect(statSync(path.join(ROOT, "public/packs/aura-hoops-3d", id + "." + ext)).size).toBeGreaterThan(0);
      }
    }
  });

  it("builds sculpted multi-material procedural basketball, stanchion, tempered backboard, and breakaway rim with finite geometry", () => {
    expect(countFiniteVertices(buildPebbledBasketballNode({ overrides: [], radius: 0.121, checkSpotZ: 6, lookOriginal: false }))).toBeGreaterThan(150);
    expect(countFiniteVertices(buildHoopStanchionNode([], false))).toBeGreaterThan(80);
    expect(
      countFiniteVertices(
        buildTemperedBackboardNode({
          overrides: [],
          boardZ: -0.38,
          boardHalfW: 0.915,
          boardY0: 2.9,
          boardY1: 3.97,
          rimY: 3.05,
          lookOriginal: false
        })
      )
    ).toBeGreaterThan(60);
    expect(
      countFiniteVertices(
        buildBreakawayRimNode({
          overrides: [],
          rim: [0, 3.05, 0],
          rimR: 0.23,
          boardZ: -0.38,
          lookOriginal: false
        })
      )
    ).toBeGreaterThan(80);
  });
});
