/**
 * AUDIT row 40 USD binary crate case: fixtures/formats/usd/colour-cube.usdc (written by OpenUSD usdcat) through
 * `model(assets.x)` and the built-in USD format.
 *   usdc        the .usdc layer
 *   usdc-usda   the same stage from colour-cube.usda, for a side-by-side comparison capture
 * Stage: a 1 m cube inheriting its mesh from class /CubeProto, centred at y 0.5 on a 4 x 4 m light grey (0.8)
 * ground, uniform displayColor from the selected "primaries" variant: -Z red, +Z green, bottom blue, top yellow,
 * -X magenta, +X cyan. It spins 360 deg about Y over 2 s; `&t=0` pins the rest pose, where the camera sees the
 * yellow top, cyan +X face (right) and green +Z face (left).
 */
import { camera, createAuraApp, defineAuraAssets, lights, model, scene } from "@aura3d/engine";
import manifest from "../../../fixtures/formats/usd/manifest.json";
import { fixtureUrl, type FormatsVerifyMount } from "./types";
import { modelDiag } from "./vox";

export const mount: FormatsVerifyMount = async (canvas, backend, q) => {
  const file = (q.get("case") === "usdc-usda" ? "colour-cube.usda" : "colour-cube.usdc") as keyof typeof manifest;
  const pinned = q.get("t");
  const time = pinned === null ? undefined : Number(pinned);
  const assets = defineAuraAssets({ stage: { type: "model", format: file.endsWith("c") ? "usdc" : "usda", url: fixtureUrl(`usd/${file}`), sha256: manifest[file].sha256 } });
  const subject = model(assets.stage, { name: "stage", scaleMode: "world" }).runtime({ id: "stage" })
    .animate({ clip: "USD stage animation", ...(time !== undefined && Number.isFinite(time) ? { loop: false, captureTime: time } : { loop: true }) });
  const app = createAuraApp(canvas, {
    scene: scene().background("#101418")
      .add(lights.ambient({ intensity: 0.8 }))
      .add(lights.sun({ elevationDeg: 45, azimuthDeg: 30, intensity: 2.2 }))
      .camera(camera.perspective({ position: [2.4, 2, 3], target: [0, 0.5, 0], fov: 45 }))
      .add(subject),
    renderer: { backend, allowFallback: false }
  } as never);
  return { app, diag: () => ({ ...modelDiag(app, file, "stage"), captureTime: time }) };
};
