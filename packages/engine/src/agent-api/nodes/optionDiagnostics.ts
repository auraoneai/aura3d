// Beat-three.js WP-S.1 (decision 5): a builder never accepts an option and silently drops it.
//
// Builders run at module scope with no app or compile context, and an existing app that passes a stray key must
// keep building, so the guard does not throw. It records the unread keys on the node (`ignoredOptions`); the
// compiler turns each note into an `option-ignored` degradation (compileScene.ts), which lands in
// `app.diagnostics()` and throws only under strict mode, the same channel unknown node kinds already use.

import type { AuraMaterialSpec } from "./types.js";
export { ignoredOptionMessages, SOLAR_SHADER_FIELDS, PBR_UNRENDERED_OPTIONS, noteUnrenderedOptions, normalizeThreeMaterialAliases, noteMaterialGuesses } from "./materialOptionNotes.js";

/** Keys of `options` that are set (not `undefined`) and not in `valid`. */
export function unreadOptionKeys(options: unknown, valid: readonly string[]): readonly string[] {
  if (options === undefined || options === null || typeof options !== "object" || Array.isArray(options)) return [];
  return Object.keys(options).filter((key) => !valid.includes(key) && (options as Record<string, unknown>)[key] !== undefined);
}

/**
 * E3-06 (guessable API): three.js option names that Aura3D spells differently. Each entry lists the Aura3D names
 * that replace the three.js one, in preference order; `suggestOption` picks the first that the builder reads.
 * The names a builder accepts as an alias never reach this table (they are read, not ignored).
 */
export const THREE_OPTION_HINTS: Readonly<Record<string, readonly string[]>> = {
  castShadow: ["shadow"],
  receiveShadow: ["receiveShadow"],
  metalness: ["metallic"],
  map: ["texture"],
  normalMap: ["normal"],
  aoMap: ["occlusionMap"],
  side: ["doubleSided"],
  fogDensity: ["density"],
  fieldOfView: ["fov"],
  lookat: ["lookAt"],
  colour: ["color"]
};

/** Optimal-string-alignment distance (Levenshtein plus adjacent transposition); option names are short. */
export function editDistance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => [i, ...Array<number>(y.length).fill(0)]);
  for (let j = 1; j <= y.length; j++) d[0]![j] = j;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
    }
  }
  return d[x.length]![y.length]!;
}

/** The valid option that `key` most likely meant: a documented three.js alias first, else the nearest spelling. */
export function suggestOption(key: string, valid: readonly string[]): string | undefined {
  const hinted = THREE_OPTION_HINTS[key]?.find((name) => valid.includes(name));
  if (hinted !== undefined) return hinted;
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of valid) {
    const d = editDistance(key, candidate);
    if (d < bestDistance) { best = candidate; bestDistance = d; }
  }
  return best !== undefined && bestDistance <= Math.max(1, Math.floor(Math.min(key.length, best.length) / 3)) ? best : undefined;
}

export function formatIgnoredOptions(builder: string, unread: readonly string[], valid: readonly string[]): string {
  const didYouMean = unread
    .map((key) => ({ key, suggestion: suggestOption(key, valid) }))
    .filter((entry): entry is { key: string; suggestion: string } => entry.suggestion !== undefined)
    .map((entry) => `"${entry.key}" -> "${entry.suggestion}"`);
  return `OPTION_IGNORED ${builder}: option${unread.length === 1 ? "" : "s"} ${unread.map((key) => `"${key}"`).join(", ")} ` +
    `${unread.length === 1 ? "is" : "are"} not read by this builder, so ${unread.length === 1 ? "it has" : "they have"} no effect. ` +
    `Valid options: ${valid.join(", ")}` +
    (didYouMean.length > 0 ? `. Did you mean ${didYouMean.join(", ")}?` : "");
}

/** `{}` when every key is read, else `{ ignoredOptions: [message] }`; spread it into the node literal. */
export function ignoredOptionsNote(builder: string, options: unknown, valid: readonly string[]): { readonly ignoredOptions?: readonly string[] } {
  const unread = unreadOptionKeys(options, valid);
  return unread.length === 0 ? {} : { ignoredOptions: [formatIgnoredOptions(builder, unread, valid)] };
}

export const unrenderedMaterialOptions = new WeakMap<object, readonly string[]>();

/** The OPTION_IGNORED notes `material.pbr` / `material.metal` recorded for `spec` (S5-WP19-04). */
export function materialIgnoredOptions(spec: AuraMaterialSpec | undefined): readonly string[] {
  return (spec && unrenderedMaterialOptions.get(spec)) ?? [];
}

