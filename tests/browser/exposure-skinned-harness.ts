// Mounts the bench skinned-character Aura3D scene against the workspace engine (not the published package), so the
// exposure change can be measured before it ships. The scene source is the bench's own, unmodified.
import { runBench } from "../../tools/bench-vs-threejs/shared/glue";
import { SHA256 } from "../../tools/bench-vs-threejs/skinned-character/aura/assets.generated";
import { start } from "../../tools/bench-vs-threejs/skinned-character/aura/scene";

/*
 * The bench scene pins its model with `SHA256.soldier`. The tracked `assets.generated.ts` holds an all-zero value that
 * only the bench build (`harness/build-all.mjs`) overwrites with the digest of the file it copies; this harness never runs
 * that build, so the engine's integrity check refused the model ("SHA-256 integrity mismatch for /model.glb") and nothing
 * drew. Supply the digest the same way the build does: `?soldier-sha256=<hex>` from the spec (computed from the fixture on
 * disk), otherwise the digest of the bytes this page is served.
 */
async function soldierDigest(): Promise<string> {
  const fromSpec = new URLSearchParams(location.search).get("soldier-sha256");
  if (fromSpec && /^[0-9a-f]{64}$/.test(fromSpec)) return fromSpec;
  const bytes = await (await fetch("/model.glb")).arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

void soldierDigest().then((digest) => {
  (SHA256 as { soldier: string }).soldier = digest;
  return runBench("skinned-character-aura", start);
});
