/** The listed options that are set, for a node literal: `...definedOptions(options, "rotation", "color")`. */
export function definedOptions<T extends object, K extends keyof T>(options: T, ...keys: readonly K[]): { [P in K]?: Exclude<T[P], undefined> } {
  return Object.fromEntries(keys.flatMap((key) => options[key] === undefined ? [] : [[key, options[key]]])) as { [P in K]?: Exclude<T[P], undefined> };
}
