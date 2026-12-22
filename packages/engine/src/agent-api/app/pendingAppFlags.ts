// Flags of apps that have not booted yet: the part of mountedApp.ts every app loads at startup.

/**
 * `qualityRebuild` declarations of public facades that have not booted yet. World builders called right
 * after `createAuraApp` (before `await app.ready()`) read them, so they decide with the app's flags as
 * they would with a booted core app (`world/flags.ts`). Released when the core app takes over or the
 * facade is disposed.
 */
export const pendingDeclarations = new Map<object, unknown>();

export function declarePendingAppFlags(facade: object, source: unknown): () => void {
  pendingDeclarations.set(facade, source ?? null);
  return () => { pendingDeclarations.delete(facade); };
}

/** The pending facades and their `qualityRebuild` declarations (`null` = none declared). */
export function pendingAppFlagDeclarations(): ReadonlyMap<object, unknown> {
  return pendingDeclarations;
}
