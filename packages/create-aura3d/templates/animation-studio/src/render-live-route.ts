/**
 * render-live-route.ts — the live 3D route ENTRY (the generic player).
 *
 * This file contains NO scene-specific content. It loads whatever EpisodeDocument is
 * injected (a Director-GENERATED scene, the working document, or an explicitly chosen
 * example) and hands it to the GENERIC `scene-player`, which can render ANY document.
 *
 * IMPORTANT: there is NO content fixture as the default. When nothing is injected the
 * route plays a neutral EMPTY placeholder and prints a clear "no scene loaded" message.
 * The Moon Garden scene is now an EXAMPLE (`src/examples/moon-garden.example.ts`) and is
 * used ONLY when explicitly requested — never as the default render path.
 *
 * This is the bridge for both project goals:
 * generalization = a Director GENERATES documents; studio = an agent EDITS documents.
 */

import { mountScenePlayer, type MountScenePlayerOptions } from "./scene-player";
import { emptyDocument, EMPTY_DOCUMENT_NOTICE } from "./empty-document";
import type { EpisodeDocument } from "./episode-document";

function parseRouteOptionsFromUrl(): MountScenePlayerOptions {
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const rawAspect = params.get("aspect")?.trim();
  const aspect = rawAspect === "9:16" ? "9:16" : rawAspect === "16:9" ? "16:9" : undefined;

  const rawAlpha = params.get("alpha")?.trim().toLowerCase();
  const alphaMode =
    rawAlpha === "1" || rawAlpha === "true" || rawAlpha === "premultiplied"
      ? "premultiplied"
      : rawAlpha === "0" || rawAlpha === "false" || rawAlpha === "opaque"
        ? "opaque"
        : undefined;

  const rawBackend = params.get("backend")?.trim().toLowerCase();
  const backend =
    rawBackend === "webgpu" || rawBackend === "webgl2" || rawBackend === "auto"
      ? rawBackend
      : undefined;

  const rawWidth = Number(params.get("width") ?? "");
  const rawHeight = Number(params.get("height") ?? "");
  const width = Number.isFinite(rawWidth) && rawWidth >= 64 ? Math.floor(rawWidth) : undefined;
  const height = Number.isFinite(rawHeight) && rawHeight >= 64 ? Math.floor(rawHeight) : undefined;

  const rawQuality = params.get("quality")?.trim().toLowerCase();
  const quality = rawQuality === "final" ? "final" : rawQuality === "preview" ? "preview" : undefined;

  return {
    ...(aspect ? { aspect } : {}),
    ...(alphaMode ? { alphaMode } : {}),
    ...(backend ? { backend } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(quality ? { quality } : {})
  };
}

// The capture script / studio injects the scene to render (any document) via this global.
// If nothing is injected we fall back to the generic EMPTY placeholder — never a fixture.
const injected = (window as Window & { __AURA_EPISODE_DOCUMENT__?: EpisodeDocument }).__AURA_EPISODE_DOCUMENT__;
const documentToPlay = injected ?? emptyDocument;
if (!injected) {
  console.warn(EMPTY_DOCUMENT_NOTICE);
}

void mountScenePlayer(documentToPlay, parseRouteOptionsFromUrl()).catch((error: unknown) => {
  const diagnostics = (error as { diagnostics?: readonly string[] })?.diagnostics;
  const baseMessage = error instanceof Error ? error.message : String(error);
  const message = diagnostics && diagnostics.length > 0 ? `${baseMessage} :: ${diagnostics.join(" | ")}` : baseMessage;
  const liveWindow = window as Window & { __AURA_LIVE_ROUTE_ERROR__?: string };
  liveWindow.__AURA_LIVE_ROUTE_ERROR__ = message;
  const root = document.querySelector<HTMLDivElement>("#app");
  if (root) {
    root.innerHTML = `<pre style="color:#f88;background:#0b0f1a;padding:24px;white-space:pre-wrap;">scene-player failed: ${message}</pre>`;
  }
  console.error("scene-player failed", error);
});
