import { fetchBytes, LoadContext, mergeAssetRequestOptions } from "@aura3d/assets/runtime";
import type { AssetLoader, AssetLoadRequest } from "@aura3d/assets/browser";
import { parseTypeface, type AuraTypeface, type AuraTypefaceData } from "./TypefaceText.js";

/** Register with AssetManager for shared, reference-counted typeface.json acquisitions. */
export class TypefaceLoader implements AssetLoader<AuraTypeface> {
  readonly type = "typeface";

  canLoad(request: AssetLoadRequest): boolean {
    return request.type === this.type || (!request.type && /\.typeface\.json(?:[?#]|$)/i.test(request.url));
  }

  parse(data: AuraTypefaceData): AuraTypeface {
    return parseTypeface(data);
  }

  async load(request: AssetLoadRequest, context: LoadContext): Promise<AuraTypeface> {
    const url = context.dependencyChain.at(-1) === request.url ? request.url : context.resolve(request.url);
    const signal = context.signalFor(request.signal);
    const policy = mergeAssetRequestOptions(context.requestOptionsFor(request.url), request);
    const bytes = await fetchBytes(url, signal, (event) => request.onProgress?.({
      url: request.url, phase: "document", loadedBytes: event.loaded,
      ...(event.total === undefined ? {} : { totalBytes: event.total })
    }), { ...policy, maxBytes: policy.maxBytes ?? 16 * 1024 * 1024 });
    signal?.throwIfAborted();
    return this.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  }
}

/** Fetch and parse a vector font with the asset transport's policy, progress and cancellation. */
export function loadTypeface(url: string, options: Omit<AssetLoadRequest, "url" | "type"> = {}): Promise<AuraTypeface> {
  return new TypefaceLoader().load({ ...options, url }, new LoadContext());
}
