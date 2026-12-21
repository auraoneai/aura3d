// Options-truth GPU verification: `effects.flipbook({ atlas, frameStagger })` (audit row 31 a/b).
// The sheet is an inline data texture: 4 frames laid out as a per-frame rect list (atlas JSON shape 3) in a 64x64
// image whose quadrants are solid red / green / blue / white; the "flipbook-stagger" case uses the same sheet as a
// 2x2 grid with frameRate 0, so a sprite's colour is only its staggered start frame.
import { camera, effects, primitives, scene, texture, type AuraSceneBuilder } from "@aura3d/engine";

const SIZE = 64;
const QUAD: readonly (readonly [number, number, number])[] = [[255, 40, 40], [40, 255, 40], [40, 80, 255], [255, 255, 255]];

/** 64x64 RGBA8 sheet, quadrant q (row-major from the top-left) filled with QUAD[q]; rows uploaded bottom-up. */
function sheet() {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const imageRow = SIZE - 1 - y; // data row 0 is the bottom image row
      const q = (imageRow < SIZE / 2 ? 0 : 2) + (x < SIZE / 2 ? 0 : 1);
      const [r, g, b] = QUAD[q]!;
      const o = (y * SIZE + x) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
  }
  return texture.data({ width: SIZE, height: SIZE, data, colorSpace: "srgb" });
}

export function buildFlipbookCase(caseId: string): AuraSceneBuilder {
  const sheetTexture = sheet();
  const base = scene().background("#101418").camera(camera.perspective({ position: [0, 0, 6], target: [0, 0, 0], fov: 50 }))
    .add(primitives.plane({ name: "backdrop", size: [20, 20], position: [0, 0, -3], rotation: [Math.PI / 2, 0, 0], material: { color: "#202830" } as never }));
  if (caseId === "flipbook-atlas") {
    // Frame rects deliberately out of grid order: frame 0 = blue (bottom-left), frame 1 = white (bottom-right).
    // frameRate 0 + loop pins the left sprite on frame 0; the right sprite starts 22 s in at 0.05 fps → frame 1 for the next 18 s.
    const atlas = { width: SIZE, height: SIZE, frames: [[0, 32, 32, 32], [32, 32, 32, 32], [0, 0, 32, 32], [32, 0, 32, 32]] as const };
    return base
      .add(effects.flipbook({ name: "atlas-frame0", texture: sheetTexture, atlas, frameRate: 0, color: "#ffffff", size: 2, position: [-1.4, 0, 0], blend: "alpha" }))
      .add(effects.flipbook({ name: "atlas-frame1", texture: sheetTexture, atlas, frameRate: 0.05, prewarm: 22, color: "#ffffff", size: 2, position: [1.4, 0, 0], blend: "alpha" }));
  }
  if (caseId === "flipbook-stagger") {
    // Eight sprites in a row, one node per sprite with different seeds, frameRate 0: with frameStagger 1 their start
    // frames (colours) differ; the top row is the same with no stagger (all frame 0 = red).
    let s = base;
    for (let i = 0; i < 8; i++) {
      s = s.add(effects.flipbook({ name: `stagger-${i}`, texture: sheetTexture, spriteColumns: 2, spriteRows: 2, frameRate: 0, color: "#ffffff", frameStagger: 1, seed: 101 + i * 977, size: 0.7, position: [-3.15 + i * 0.9, -0.9, 0] }))
        .add(effects.flipbook({ name: `lockstep-${i}`, texture: sheetTexture, spriteColumns: 2, spriteRows: 2, frameRate: 0, color: "#ffffff", seed: 101 + i * 977, size: 0.7, position: [-3.15 + i * 0.9, 0.9, 0] }));
    }
    return s;
  }
  throw new Error(`unknown flipbook case ${caseId}`);
}
