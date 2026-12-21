# @aura3d/asset-index

Search, ranking, profiles and source adapters over open, licence-clear 3D
model, texture and HDRI sources. It is the layer behind `aura3d assets search`
and `aura3d assets resolve` in [`@aura3d/cli`](../aura3d-cli/README.md).
There is no hosted catalog: adapters query each source at build time, and the
CLI admits the chosen file into the project's typed manifest. Scenes then use
`model(assets.<name>)` from `@aura3d/engine`, never a raw URL or a guessed model id.

## Example

```ts
import { FederatedResolver, defaultAdapters, isAutoPullable } from "@aura3d/asset-index";

const resolver = new FederatedResolver({ adapters: defaultAdapters(), limit: 5 });
const result = await resolver.resolve({ text: "wooden crate", constraints: { redistributableOnly: true } });
for (const { asset, score } of result.candidates) {
  console.log(asset.id, score, isAutoPullable(asset));
}
console.log(result.warnings); // a source that failed shows up here instead of failing the query
```

## Public API

- `FederatedResolver`: queries every adapter in parallel, dedupes, filters by
  constraints, ranks (keyword `scoreAsset` by default, or a `ranker` you pass)
  and returns the top candidates plus per-source warnings.
- `defaultAdapters()`: the zero-auth sources used for auto-pull: the animation
  starter pack, Khronos glTF samples, OS3A, Poly Haven, ambientCG and the
  jsDelivr CC0 mirror.
- Adapter factories: `createKhronosAdapter`, `createOS3AAdapter`,
  `createPolyHavenAdapter`, `createAmbientCgAdapter`, `createJsDelivrMirrorAdapter`,
  `createAnimationStarterPackAdapter`, `createAuraLibraryAdapter` (the project's
  curated `aura.library.json`), `createPolyPizzaAdapter`, `createSketchfabAdapter`
  and `createMarketplaceDeepLinkAdapter`. Key-gated and marketplace sources are
  opt-in; marketplace results are links for a person to download, not pulls.
- `AuraCanonicalAsset`: the normalised record shared by the resolver and the CLI
  (format, access, licence, bounds, intended role).
- `isAutoPullable`, `normalizeLicense`: an asset is auto-pullable only when it is
  a direct download under a verified, redistributable licence.
- `scoreAsset`, `matchesConstraints`: ranking and constraint helpers.
- `embeddingRanker`, `LocalHashEmbedding`, `cosineSimilarity`, `assetEmbeddingText`:
  an optional semantic ranker for `FederatedResolver({ ranker })`.
- `gameAssetProfileDefinitions`, `getGameAssetProfileDefinition`,
  `evaluateGameAssetProfile`: game profiles such as `fighting-character`
  (rigged, with usable clips).
- `animationAssetProfiles`, `evaluateAnimationAssetProfile`,
  `isAnimationAssetProfile`: animation-studio profiles (character, prop, set,
  environment).
- `animationStarterPack`, `animationStarterPackAssets`, `animationStarterPackSummary`:
  the built-in starter pack used by the animation templates.

## Related

- [Asset workflow](../../docs/agents/asset-workflow.md): the resolve ladder and admission rules.
- [Asset selection](../../docs/agents/asset-selection.md): which source to use for which role.
- [`@aura3d/assets`](../assets/README.md): the runtime loaders that read the admitted files.
