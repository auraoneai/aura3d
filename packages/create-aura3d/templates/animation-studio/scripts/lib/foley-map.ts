/** Sound choices for a document: its style pack's map, or the defaults when it has no known pack. */
import { DEFAULT_FOLEY_MAP, type FoleyMap } from "../../src/audio/foley-auto.js";
import { loadStylePacks } from "../../src/style-pack.js";

export function foleyMapFor(stylePackId: string | undefined): FoleyMap {
  if (!stylePackId) return DEFAULT_FOLEY_MAP;
  return loadStylePacks().find((p) => p.id === stylePackId)?.audio.foleyMap ?? DEFAULT_FOLEY_MAP;
}
