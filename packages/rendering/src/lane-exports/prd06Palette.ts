/**
 * The shared skinning palette cache of lane prd06 and its flag reader, without the lane's shaders and depth features.
 *
 * Importing this file registers the cache with the forward pass, exactly as importing the lane did: an app that pairs
 * `@aura3d/assets` with a renderer entry other than the package root has no other import that registers it.
 */

import type { QrFlagName, QrFlagValue, QrFlags } from "../contracts/core.js";
import { registerPrd06DeformPaletteHooks } from "../program/StockRegistries.js";
import { rendererQrFlags } from "../renderer/FrameGraph.js";
import { SkinningPaletteTextureCache } from "../SkinningPaletteTextureCache.js";

/* ------------------------------------------------------------------ flags */

const SHORT_LANE: Readonly<Record<string, QrFlagName>> = {
  core: "A3D_QR_CORE",
  lighting: "A3D_QR_LIGHTING",
  post: "A3D_QR_POST",
  materials: "A3D_QR_MATERIALS",
  assets: "A3D_QR_ASSETS",
  animation: "A3D_QR_ANIMATION",
  vfx: "A3D_QR_VFX",
  camera: "A3D_QR_CAMERA",
  game: "A3D_QR_GAME",
  world: "A3D_QR_WORLD",
  tiers: "A3D_QR_TIERS",
  webgpu: "A3D_QR_WEBGPU",
  looks: "A3D_QR_LOOKS",
  compiler: "A3D_QR_COMPILER",
  strict: "A3D_QR_STRICT"
};

function shortFlagName(token: string): QrFlagName | null {
  const lower = token.toLowerCase();
  if (lower in SHORT_LANE) return SHORT_LANE[lower];
  const sub = lower.split(/[._]/);
  if (sub.length === 2 && sub[0]! in SHORT_LANE) {
    return `A3D_QR_${sub[0]!.toUpperCase()}_${sub[1]!.toUpperCase()}` as QrFlagName;
  }
  return null;
}

function applyFlagList(values: Record<string, QrFlagValue>, list: string): void {
  const trimmed = list.trim();
  if (trimmed === "all") {
    for (const flag of Object.values(SHORT_LANE)) values[flag] ??= true;
    return;
  }
  if (trimmed === "none" || trimmed === "") {
    for (const flag of Object.values(SHORT_LANE)) values[flag] ??= false;
    return;
  }
  for (const token of trimmed.split(",")) {
    const t = token.trim();
    if (!t) continue;
    const negated = t.startsWith("-");
    const body = negated ? t.slice(1) : t;
    const eq = body.indexOf("=");
    const name = shortFlagName(eq >= 0 ? body.slice(0, eq) : body);
    if (!name) continue;
    values[name] ??= negated ? false : eq >= 0 ? body.slice(eq + 1) : true;
  }
}

function readEnv(): Readonly<Record<string, string | undefined>> {
  const proc = typeof process !== "undefined" ? (process as { env?: Record<string, string | undefined> }) : undefined;
  return proc?.env ?? {};
}

function resolveEnvironmentFlags(): QrFlags {
  const values: Record<string, QrFlagValue> = {};
  const loc = typeof location !== "undefined" ? new URL(location.href) : null;
  const urlList = loc?.searchParams.get("a3d-qr");
  if (urlList !== null && urlList !== undefined) applyFlagList(values, urlList);
  const env = readEnv();
  const envList = env.A3D_QR ?? env.VITE_A3D_QR;
  if (envList !== undefined) applyFlagList(values, envList);
  for (const [name, raw] of Object.entries(env)) {
    if (!name.startsWith("A3D_QR_") || raw === undefined) continue;
    values[name as QrFlagName] ??= raw === "0" || raw === "off" || raw === "false" ? false : raw === "1" || raw === "on" || raw === "true" ? true : raw;
  }
  const frozen = Object.freeze(values) as Readonly<Partial<Record<QrFlagName, QrFlagValue>>>;
  return {
    values: frozen,
    on(name: QrFlagName): boolean {
      const v = frozen[name];
      return v !== undefined && v !== false && v !== "0" && v !== "off" && v !== "";
    }
  };
}

export function prd06QrFlags(): QrFlags {
  const installed = rendererQrFlags();
  if (Object.keys(installed.values).length > 0) return installed;
  return resolveEnvironmentFlags();
}

export function prd06FlagsOn(name: QrFlagName): boolean {
  return prd06QrFlags().on(name);
}

export const skinningPaletteCache = new SkinningPaletteTextureCache();

registerPrd06DeformPaletteHooks(skinningPaletteCache, prd06FlagsOn);
