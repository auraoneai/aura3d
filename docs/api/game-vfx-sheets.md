# createFlipbookAtlas and createGradingLut: procedural VFX sheets and grading LUTs

`import { createFlipbookAtlas, createGradingLut } from "@aura3d/engine/game"`

Flipbook VFX and a colour grade with no image assets, extracted from the live games' shared VFX pack. Both build RGBA8 `texture.data` arrays in plain TypeScript, so they behave the same headless, in a worker, on WebGPU and on WebGL2, and the same arguments always give the same bytes.

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";
import { createFlipbookAtlas, createGradingLut } from "@aura3d/engine/game";

const sparks = createFlipbookAtlas("sparks", [255, 206, 112]);
const app = createAuraApp("#app", {
  scene: scene().add(effects.flipbook({
    name: "scrape-sparks",
    texture: sparks.texture, // a live texture handle; no cast, no fetch
    spriteColumns: sparks.columns,
    spriteRows: sparks.rows,
    frameRate: 30, size: 1.2, blend: "additive", loop: true
  }).runtime({ id: "scrape-sparks" }))
});

const lut = createGradingLut("cinema-warm"); // 256 x 16 strip, size 16: pass as output: { lut: { texture: lut.texture, size: lut.size, intensity: 0.28 } }
console.log(app, sparks.frameCount, lut.size); // 32 frames, 16
```

- **Flipbook kinds.** `sparks` (radial rays), `muzzle` (6 rays), `dust` (soft puff), `ink` (lobed splat), `plasma` (swirl) and `ripple` (expanding ring). Each sheet is 8 x 4 cells of 48 px (384 x 192, `frameCount` 32), sRGB, played left to right then top to bottom; alpha fades over the sequence.
- **Tint.** `tint` is sRGB 0..255 (default `[255, 210, 120]`); the core of each frame blends toward white.
- **Grading LUTs.** `cinema-warm`, `broadcast-crisp` and `cyber-neon` are S-curves with a warm, saturated or neon cast. The strip is `size * size` x `size` (default 16, so 256 x 16), linear, ready for `output.lut`.
- **Live handle, no load.** `texture` is a `texture.data` handle: the particle pass samples it directly (straight alpha, no fetch) and batches by handle, so build each sheet once and reuse it. Pass it without a cast (an `as never` cast hides a type mismatch and can draw the built-in fireball sheet instead).
- **Hand-made sheets.** For painted or generated sprite sheets admitted as typed texture assets, follow the `aura3d-game-art` skill (`packages/aura3d-cli/skills/aura3d-game-art/SKILL.md`).
- **Prove it.** Hash the sheet bytes in a unit test (they are deterministic) and judge the look on a real GPU capture, not the counters.
