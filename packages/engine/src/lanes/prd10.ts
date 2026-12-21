/**
 * Lane prd10 barrel (CONTRACTS.md §3.8): C-26 real provide + the C-38 `world`
 * app extension. `app.world` resolves `worldQueriesSlot.get(flags)` so flag-off
 * apps get the C-26 stub and flag-on apps get the PRD-10 queries.
 */
import { registerAppExtension } from "../contracts/app.js";
import { worldQueriesSlot } from "../contracts/world.js";
import { createWorldQueries, setWorldFlags } from "../agent-api/world/queries.js";
import { createWorldRuntime } from "../agent-api/world/runtime.js";
import { registerWorldFramePasses } from "../production-runtime/world/WorldFramePasses.js";
import { registerWorldDiagnosticsSection } from "../production-runtime/world/WorldDiagnostics.js";
import { registerWorldNodeHandlers } from "../agent-api/compiler/world.js";
import { AuraSceneBuilder } from "../agent-api/nodes/scene.js";
import { primitives } from "../agent-api/nodes/primitives.js";
import { registerWorldPhase6 } from "../agent-api/world/register.js";
import { setScatterLowering, setSunLowering } from "../agent-api/sceneMath.lookLowering.js";
import { lowerSunNode } from "../agent-api/world/sunLowering.js";
import { lowerScatterNode } from "../agent-api/world/scatterLowering.js";
import { registerPrd10WindFeatures, registerPrd10FoliageLobe, registerPrd10UnderwaterFeatures, registerPrd10Chunks } from "@aura3d/rendering/world";
import { withStockDepthRegistration } from "@aura3d/rendering/contracts";
// 10-CHUNKS: explicit call — the lanes barrel's side-effect registration is
// dropped by "sideEffects": false in chunked builds. T0-23: imported through
// the `@aura3d/rendering/world` subpath, not a cross-package relative path.
import "../agent-api/compiler/diagnosticOnly.prd10.js";
import { setPracticalScaleProvider } from "../agent-api/compiler/practicalEmission.js";
import { worldPracticalScale } from "../production-runtime/world/PracticalScale.js";

worldQueriesSlot.provide(createWorldQueries);

registerAppExtension({
  id: "prd10.world",
  owner: "prd10",
  flag: "A3D_QR_WORLD",
  member: "world",
  create: (app, ctx) => {
    setWorldFlags(app, ctx.flags);
    const impl = worldQueriesSlot.get(ctx.flags);
    // Flag on → provided impl: bind the full runtime (⊃ AuraWorldQueries) and
    // register providers for world nodes already declared on the scene.
    if (worldQueriesSlot.provided && impl === createWorldQueries) {
      const rawScene = (ctx.options as { scene?: unknown } | undefined)?.scene;
      const scene = rawScene instanceof AuraSceneBuilder ? rawScene.toJSON() : rawScene;
      return createWorldRuntime(app, { scene: scene ?? (primitives ? undefined : undefined) });
    }
    return impl(app); // flag-off: frozen C-26 stub
  }
});

registerPrd10Chunks();
registerWorldFramePasses();
registerWorldDiagnosticsSection();
registerWorldNodeHandlers();
// Scatter nodes (world.scatter, kits, world.place*) draw as instances.model nodes spliced in at flatten time.
setScatterLowering(lowerScatterNode);
// A biome or time of day lights the scene with its sun, spliced in the same way.
setSunLowering(lowerSunNode);
// C-10: `practical: true` emission follows the biome / time-of-day practical scale.
setPracticalScaleProvider(worldPracticalScale);
// T6.x — C-34 lint rules + C-09 env sources (biome @300, timeOfDay @250).
registerWorldPhase6();
// T3.3/T3.4: Path G program-cache features (wind deform + foliage lobe) —
// registered unconditionally; the registries gate them on A3D_QR_WORLD.
withStockDepthRegistration(() => registerPrd10WindFeatures());
registerPrd10FoliageLobe();
// T4.5: `prd10.caustics` ShaderFeature + `prd10.underwaterDistortion` post pass
// (A3D_QR_WORLD-gated by the registries).
registerPrd10UnderwaterFeatures();
