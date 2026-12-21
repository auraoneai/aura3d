/**
 * C-17 (PRD 05): SHA-256 pins for model variant files whose manifest records no digest.
 *
 * `aura3d assets typegen --route` records `variants.sourceHash` / `variants.mobileHash`, and the loader checks
 * a variant against that digest (`verification: "manifest"`). A typed module generated before the digests were
 * recorded has none. Such a file never loads unchecked: on its first load the runtime fetches it, computes its
 * SHA-256 and pins the digest to the file's absolute URL; the model load itself then runs with that digest as its
 * integrity, so the bytes the parser sees are checked against it (`verification: "first-load-pinned"`). Every later
 * load of the same URL, in this page or (where `localStorage` is available) a later session, reuses the pin
 * (`verification: "pinned"`) and fails with `AssetIntegrityError` if the served bytes changed.
 *
 * Variant files from `aura3d assets optimize` are content-addressed (`<id>.<hash8>.mobile.glb`), so a pin never
 * goes stale for them. A deliberately replaced file under the same URL needs `clearAssetVariantPins(url)` or, better,
 * a regenerated typed module that records its digest.
 */
import { fetchBytes } from "@aura3d/assets/runtime";
import type { AssetRequestOptions } from "@aura3d/assets/browser";

/** How a variant file's SHA-256 is established. */
export type AssetVariantVerification =
  /** The manifest (typed module) recorded the variant's digest. */
  | "manifest"
  /** The optimized file: its own `hash` / integrity applies. */
  | "optimized"
  /** No manifest digest: the runtime computes and pins one on the first load (see the module comment). */
  | "pin-on-first-load"
  /** No manifest digest: this load computed the digest and pinned it. */
  | "first-load-pinned"
  /** No manifest digest: this load was checked against a digest pinned by an earlier load. */
  | "pinned";

const STORAGE_KEY = "aura3d.assetVariantPins.v1";
const MAX_PINS = 256;
const memory = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();
let storageLoaded = false;

interface PinStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

function storage(): PinStorage | undefined {
  try {
    const candidate = (globalThis as { localStorage?: PinStorage }).localStorage;
    return candidate && typeof candidate.getItem === "function" && typeof candidate.setItem === "function" ? candidate : undefined;
  } catch { return undefined; }
}

function loadStorage(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return;
    for (const [url, digest] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof digest === "string" && /^sha256-[a-f0-9]{64}$/.test(digest) && !memory.has(url)) memory.set(url, digest);
    }
  } catch { /* An unreadable store keeps the in-memory pins only. */ }
}

function persist(): void {
  const store = storage();
  if (!store) return;
  while (memory.size > MAX_PINS) memory.delete(memory.keys().next().value as string);
  try { store.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(memory))); } catch { /* Quota or privacy mode: memory pins still apply. */ }
}

function absoluteUrl(url: string): string {
  try {
    const base = (globalThis as { location?: { href?: string } }).location?.href ?? "http://localhost/";
    return new URL(url, base).href;
  } catch { return url; }
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw Object.assign(new Error("SHA-256 is unavailable; cannot verify an unhashed asset variant"), { name: "AssetIntegrityError" });
  const digest = await subtle.digest("SHA-256", bytes);
  return `sha256-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The digest pinned for `url` by an earlier load, if any (memory first, then `localStorage`). */
export function pinnedAssetVariantDigest(url: string): string | undefined {
  loadStorage();
  return memory.get(absoluteUrl(url));
}

/**
 * The digest a hashless variant file loads against: the existing pin (`"pinned"`), or the SHA-256 of the bytes fetched
 * now, which becomes the pin (`"first-load-pinned"`). Concurrent first loads of one URL share one fetch.
 * The request's policy (credentials, origins, signal, `maxBytes`) applies to the fetch.
 */
export async function pinAssetVariantDigest(url: string, request?: AssetRequestOptions & { readonly signal?: AbortSignal }):
Promise<{ readonly digest: string; readonly verification: "first-load-pinned" | "pinned" }> {
  const key = absoluteUrl(url);
  const existing = pinnedAssetVariantDigest(url);
  if (existing) return { digest: existing, verification: "pinned" };
  let pending = inflight.get(key);
  if (!pending) {
    const { integrity: _integrity, expectedUrl: _expectedUrl, ...policy } = (request ?? {}) as AssetRequestOptions & Record<string, unknown>;
    pending = fetchBytes(url, request?.signal, undefined, policy as AssetRequestOptions).then(sha256).then((digest) => {
      memory.set(key, digest);
      persist();
      return digest;
    }).finally(() => { inflight.delete(key); });
    inflight.set(key, pending);
  }
  return { digest: await pending, verification: "first-load-pinned" };
}

/** Forget the pin for one URL, or every pin (memory and `localStorage`) when called without one. */
export function clearAssetVariantPins(url?: string): void {
  loadStorage();
  if (url === undefined) memory.clear();
  else memory.delete(absoluteUrl(url));
  const store = storage();
  if (!store) return;
  try {
    if (memory.size === 0) store.removeItem(STORAGE_KEY);
    else persist();
  } catch { /* ignore */ }
}

/** Test seam: drop memory pins and re-read `localStorage` on the next lookup. */
export function resetAssetVariantPinsForTests(): void {
  memory.clear();
  inflight.clear();
  storageLoaded = false;
}
