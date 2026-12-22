/**
 * `renderer.resolution`, `msaa` and `compile` accepted any value before 6.5.0 (they did nothing). A value the option
 * cannot use must not stop an app that mounted then, so it is dropped here and reported once; strict apps keep it and get
 * the resolver's own error. `renderer.debug` needs no entry: its resolver reads anything unknown as off.
 */
import type { AuraCreateAppOptions } from "../nodes/types.js";
import { resolveRendererCompileOption } from "./frameLoop.js";
import { validResolution } from "./pixelRatio.js";
import { resolveRendererMsaaOption } from "./rendererMsaa.js";

const RESOLVERS: Readonly<Record<string, (value: unknown) => unknown>> = {
  resolution: (value) => validResolution(value as Parameters<typeof validResolution>[0]),
  msaa: resolveRendererMsaaOption,
  compile: resolveRendererCompileOption
};

export function checkedRendererOptions(options: AuraCreateAppOptions): { readonly options: AuraCreateAppOptions; readonly notes: readonly string[] } {
  const renderer = options.renderer as Readonly<Record<string, unknown>> | undefined;
  if (!renderer || options.strict === true || renderer.strictMount === true) return { options, notes: [] };
  const notes: string[] = [];
  const kept: Record<string, unknown> = { ...renderer };
  for (const [key, resolve] of Object.entries(RESOLVERS)) {
    try {
      resolve(renderer[key]);
    } catch (error) {
      delete kept[key];
      notes.push(`OPTION_IGNORED createAuraApp: ${error instanceof Error ? error.message : String(error)}. The option is ignored.`);
    }
  }
  return notes.length ? { options: { ...options, renderer: kept as AuraCreateAppOptions["renderer"] }, notes } : { options, notes };
}
