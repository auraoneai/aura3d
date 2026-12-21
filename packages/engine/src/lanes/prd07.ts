// PRD-07 lane barrel (engine side) — contract registrations for VFX /
// particles / atmospherics. Importing this file wires C-38 app extensions
// (`effects`, `atmosphere`), C-31 diagnostics sections, the C-36 `sky` node
// handler and `setFog` handle extension, look-lint rules, option coverage,
// and CLI/codemod registrations. Everything behind A3D_QR_VFX sub-flags at
// factory time, so flag-off keeps the PR 0a stubs.

import { registerAppExtension } from "../contracts/app";
import { registerDiagnosticsSection } from "../contracts/diagnostics";
import { registerNodeHandler } from "../contracts/compiler";
import { registerNodeHandleExtension } from "../contracts/runtimeNodes";
import type { AuraHeightFogSpec } from "../contracts/atmosphere";
import type { AuraApp } from "../agent-api/nodes/types/runtime";
import { bindPrd07AppRuntimeOwner, createEffectsExtension, disposePrd07SystemFor, prd07AppDisposed, prd07MountAuthorityFor, prd07SystemFor } from "../agent-api/vfx/effects-api";
import { bindAtmosphereRuntimeOwner, createAtmosphereExtension, disposeAtmosphereExtension } from "../agent-api/vfx/atmosphere-api";
import { collectEffectsSection, collectAtmosphereSection } from "../agent-api/vfx/diagnostics";
import { registerPrd07LookLintRules } from "../agent-api/vfx/lookLint";
import { skyNodeHandler } from "../agent-api/compiler/sky";
import { registerPrd07OptionCoverage } from "../agent-api/compiler/effects";
import { setParticleUpdateMsProvider } from "../agent-api/nodes/particles";
import { hillaireSkyAmbient, lastParticleUpdateMs, registerPrd07RenderingLane, skyFrame } from "@aura3d/rendering";
import { registerEnvironmentSource } from "../contracts/environment";
import { prd02LightTerms } from "../agent-api/compiler/environment";

registerPrd07RenderingLane();

// P1-T3 — particle budget diagnostics read the measured `particles` scope
// through this seam (nodes/ may not value-import @aura3d/rendering).
setParticleUpdateMsProvider(lastParticleUpdateMs);

// C-38 — app.effects and app.atmosphere. createAuraApp's extension loop calls
// create() with {flags, options}; the factories return stubs when the flag is
// off so flag-off apps are byte-identical.
try {
  registerAppExtension({
    id: "prd07.effects",
    owner: "prd07",
    flag: "A3D_QR_VFX",
    member: "effects",
    create: (app, ctx) => createEffectsExtension(app, ctx),
    dispose: (value) => {
      (value as { clear?: () => void }).clear?.();
      prd07AppDisposed(value as object);
    }
  });
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("REGISTRY_DUPLICATE:prd07.effects"))) throw error;
}

try {
  registerAppExtension({
    id: "prd07.atmosphere",
    owner: "prd07",
    // GU47 E-B: the real atmosphere (live fog state and the compiler/fog.ts binding) installs under A3D_QR_VFX,
    // A3D_QR_VFX_SKY or A3D_QR_VFX_FOG alone (createAtmosphereExtension); it is not a sky-flag extension.
    flag: "A3D_QR_VFX",
    member: "atmosphere",
    create: (app, ctx) => createAtmosphereExtension(app, ctx)
  });
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("REGISTRY_DUPLICATE:prd07.atmosphere"))) throw error;
}

// C-09 `prd07.sky` (scene-signal, 100): a `sky.hillaire(...)` scene with no authored environment is lit by its own
// sky instead of the neutral studio room. The diffuse fill is the sky's analytic irradiance as an up/down hemisphere
// pair (open sky above, sunlit ground bounce below) and reflections see the sky's mean radiance, all evaluated on the
// CPU from the same atmosphere the sky program draws, so WebGL2 and WebGPU light the scene identically (no cube
// capture or GPU readback). `captureEnvironment: false` on the sky keeps the neutral room.
type SkyNodeLike = { readonly kind?: string; readonly spec?: { readonly model?: string }; readonly captureEnvironment?: boolean; readonly children?: readonly SkyNodeLike[] };
function findHillaireSky(nodes: readonly SkyNodeLike[]): SkyNodeLike | undefined {
  for (const node of nodes) {
    if (node.kind === "sky") return node.spec?.model === "hillaire" ? node : undefined;
    const nested = node.children ? findHillaireSky(node.children) : undefined;
    if (nested) return nested;
  }
  return undefined;
}
const round = (v: number): number => Math.round(v * 1e4) / 1e4;
try {
  registerEnvironmentSource({
    id: "prd07.sky",
    owner: "prd07",
    flag: "A3D_QR_LIGHTING",
    priority: 100,
    resolve(snapshot) {
      const node = findHillaireSky(snapshot.nodes as unknown as readonly SkyNodeLike[]);
      if (!node || node.captureEnvironment === false) return undefined;
      const hillaire = skyFrame(node.spec as Parameters<typeof skyFrame>[0]).hillaire;
      if (!hillaire) return undefined;
      const ambient = hillaireSkyAmbient(hillaire);
      const terms = prd02LightTerms(snapshot);
      const add = (a: readonly number[], b?: readonly number[]): [number, number, number] =>
        [round(a[0]! + (b?.[0] ?? 0)), round(a[1]! + (b?.[1] ?? 0)), round(a[2]! + (b?.[2] ?? 0))];
      // An authored hemisphere with another "up" keeps its own term; the sky term then rides in the probe only.
      const authoredUp = terms.hemisphere?.direction;
      const sameUp = !authoredUp || (authoredUp[0] === 0 && authoredUp[1] === 1 && authoredUp[2] === 0);
      return {
        kind: "scene-signal",
        probe: { radiance: [round(ambient.meanRadiance[0]), round(ambient.meanRadiance[1]), round(ambient.meanRadiance[2])] },
        intensity: 1,
        diffuseIntensity: 1,
        specularIntensity: 1,
        rotation: 0,
        background: false,
        ambient: terms.ambient,
        hemisphere: sameUp
          ? { ...(terms.hemisphere?.probeSH ? { probeSH: terms.hemisphere.probeSH } : {}), sky: add(ambient.skyIrradiance, terms.hemisphere?.sky),
              ground: add(ambient.groundIrradiance, terms.hemisphere?.ground), direction: [0, 1, 0] }
          : terms.hemisphere
      };
    }
  });
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("REGISTRY_DUPLICATE"))) throw error;
}

// C-31 — diagnostics sections.
try {
  registerDiagnosticsSection({
    id: "prd07.effects",
    owner: "prd07",
    flag: "A3D_QR_VFX",
    key: "effects",
    collect: (app) => collectEffectsSection(app)
  });
  registerDiagnosticsSection({
    id: "prd07.atmosphere",
    owner: "prd07",
    flag: "A3D_QR_VFX",
    key: "atmosphere",
    collect: (app) => collectAtmosphereSection(app)
  });
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("REGISTRY_DUPLICATE"))) throw error;
}

// C-36 — sky node handler.
try {
  registerNodeHandler(skyNodeHandler);
} catch (error) {
  if (!(error instanceof Error && error.message.startsWith("NODE_HANDLER_DUPLICATE"))) throw error;
}

// C-36 — handle.setFog for fog effect nodes: node-handle writes merge into the
// app's live fog state. GU47 E-B: into the spec of the handle's own fog node
// (app-level setFog only applies to node-free scenes or with overrideSceneFog).
registerNodeHandleExtension({
  id: "prd07.setFog",
  owner: "prd07",
  flag: "A3D_QR_VFX",
  member: "setFog",
  appliesTo: ["effect"],
  create: (handle, app) => (partial: Partial<AuraHeightFogSpec>) => {
    if (app && prd07SystemFor(app)?.atmosphere.setNodeFogByRuntimeId(handle.id, partial)) return;
    const atmosphere = (app as { atmosphere?: { setFog(s: Partial<AuraHeightFogSpec>, o?: { overrideSceneFog?: boolean }): void } } | undefined)?.atmosphere;
    atmosphere?.setFog(partial, { overrideSceneFog: true });
  }
});

// P1-T18 / §6.8 — look lint.
registerPrd07LookLintRules();

// P1-T15 — option coverage rows.
registerPrd07OptionCoverage();

// Register PRD-07 app lifecycle hooks so createAuraAppCore does not statically
// pull ProductionEffectSystem/VFX into minimal apps that never touch effects/sky/weather.
const PRD07_APP_HOOKS = Symbol.for("aura3d.prd07.appHooks");
const PRD07_PENDING_OWNERS = Symbol.for("aura3d.prd07.pendingAppOwners");
const LATE_APP_EXTENSION_SYNC = Symbol.for("aura3d.lateAppExtensionSync");
const prd07Hooks = {
  bindAtmosphereRuntimeOwner,
  disposeAtmosphereExtension,
  bindPrd07AppRuntimeOwner,
  disposePrd07SystemFor,
  prd07MountAuthorityFor,
  prd07SystemFor
};
(globalThis as Record<symbol, unknown>)[PRD07_APP_HOOKS] = prd07Hooks;
const lateSyncCallbacks = (globalThis as Record<symbol, Set<() => void> | undefined>)[LATE_APP_EXTENSION_SYNC];
if (lateSyncCallbacks && lateSyncCallbacks.size > 0) {
  for (const sync of [...lateSyncCallbacks]) {
    try { sync(); } catch { /* ignore late sync failure on disposed app */ }
  }
}
const pendingOwners = (globalThis as Record<symbol, Array<{ readonly app: AuraApp; readonly owner: object }> | undefined>)[PRD07_PENDING_OWNERS];
if (pendingOwners && pendingOwners.length > 0) {
  for (const entry of pendingOwners.splice(0, pendingOwners.length)) {
    bindPrd07AppRuntimeOwner(entry.app, entry.owner);
    bindAtmosphereRuntimeOwner(entry.app, entry.owner);
  }
}

export { skyNodeHandler } from "../agent-api/compiler/sky";
export { PRD07_DIAGNOSTIC_ONLY_FIELDS } from "../agent-api/compiler/diagnosticOnly.prd07";
export * from "../agent-api/vfx";
