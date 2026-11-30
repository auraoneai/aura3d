// Apps whose models use a built-in non-glTF format (OBJ, FBX, STL, ...) without
// passing `formatRegistry`. Such actors release their parser lease
// asynchronously, so the owning app must drain them on disposal exactly as it
// does for an app-supplied registry. Kept apart from TypedGLBActor so the app
// core can ask without importing the actor module.
const owners = new WeakSet<object>();

/** Record that this app owner mounted a model through the built-in format registry. */
export function markBuiltinModelFormatOwner(owner: object | undefined): void {
  if (owner) owners.add(owner);
}

/** True once an actor of this app owner loaded a built-in non-glTF model format. */
export function ownerUsesBuiltinModelFormats(owner: object): boolean {
  return owners.has(owner);
}
