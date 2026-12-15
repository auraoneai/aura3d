/**
 * Composable post-processing chain: an ordered list of passes the app builds and edits while it runs.
 *
 * `effects.*` nodes on the scene stay the simple path. A chain sits beside them at one anchor of the built-in
 * stage order (`after-depth`, `before-taa`, `after-taa`, `before-tonemap`, `after-tonemap`) and runs its passes in
 * list order, each reading the previous pass's output. A pass can also keep its output under a name (`saveAs`),
 * read a saved output as its colour input (`source`) or as an extra sampler (`reads`), leave the chain's colour
 * untouched (`swap: false`), render at a fraction of the frame (`scale`), and be limited to a region (`mask`).
 *
 * This module imports no builders, so it stays outside the import cycle of the `effects` namespace.
 */

import type { PostInsertAt } from "@aura3d/rendering/contracts";
import type { AuraCustomPostPass, AuraPostPassMask } from "../../contracts/post.js";
import { AuraRuntimeError } from "../compiler/errors.js";
import type { AuraTextureRef } from "../nodes/types.js";

/**
 * A pass, or a group of passes that belong together (a separable blur is two passes).
 *
 * @example
 * import { effects, type AuraPostChainEntry } from "@aura3d/engine";
 *
 * const entries: AuraPostChainEntry[] = [effects.pass.sepia(), effects.pass.blur({ radius: 4 })];
 */
export type AuraPostChainEntry = AuraCustomPostPass | readonly AuraCustomPostPass[];

/**
 * Options of `effects.chain(...)`.
 *
 * @example
 * import { effects, type AuraPostChainOptions } from "@aura3d/engine";
 *
 * const options: AuraPostChainOptions = { name: "fx", insertAt: "after-tonemap", passes: [effects.pass.sepia()] };
 */
export interface AuraPostChainOptions {
  /** Unique name of the chain. Pass names and saved-output names are scoped by it. */
  readonly name?: string;
  /** Where the chain runs. Falls back to the passes' authored anchor, then `after-tonemap`. */
  readonly insertAt?: PostInsertAt;
  /** Passes in execution order. */
  readonly passes: readonly AuraPostChainEntry[];
  /**
   * Sort key of the whole chain among other passes at the same anchor. Chains without one run in creation order,
   * before passes that have no order.
   */
  readonly order?: number;
  /** `false` starts the chain switched off: none of its passes run until `setChainEnabled(true)`. */
  readonly enabled?: boolean;
}

/**
 * A chain description built by `effects.chain(...)`; give it to `app.post.addChain(...)`.
 *
 * @example
 * import { effects, type AuraPostChain } from "@aura3d/engine";
 *
 * const chain: AuraPostChain = effects.chain({ name: "fx", passes: [effects.pass.greyscale()] });
 */
export interface AuraPostChain {
  readonly kind: "aura-post-chain";
  readonly name: string;
  readonly insertAt: PostInsertAt;
  readonly passes: readonly AuraCustomPostPass[];
  readonly order?: number;
  readonly enabled: boolean;
}

/**
 * Where `insert` and `move` put a pass: before or after a named pass, or at a list index.
 *
 * @example
 * import type { AuraPostChainPosition } from "@aura3d/engine";
 *
 * const beforeSepia: AuraPostChainPosition = { before: "sepia" };
 * const atTheStart: AuraPostChainPosition = { index: 0 };
 */
export interface AuraPostChainPosition {
  readonly before?: string;
  readonly after?: string;
  readonly index?: number;
}

/**
 * Live control of a chain added with `app.post.addChain(...)`.
 *
 * @example
 * import { createAuraApp, effects, scene } from "@aura3d/engine";
 *
 * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
 * const chain = app.post?.addChain?.(effects.chain({ name: "fx", passes: [effects.pass.sepia(), effects.pass.sharpen()] }));
 * chain?.setEnabled("sepia", false);
 * chain?.insert(effects.pass.rgbShift({ amount: 0.004 }), { after: "sharpen" });
 * chain?.setUniform("rgb-shift", "u_amount", 0.008);
 * chain?.remove("sharpen");
 * chain?.dispose();
 */
export interface AuraPostChainHandle {
  readonly name: string;
  /** Pass names in execution order. */
  passes(): readonly string[];
  /** True when the pass exists, is enabled and the chain is enabled. */
  isEnabled(passName: string): boolean;
  /** Enable or skip one pass; a skipped pass hands its input to the next pass unchanged. */
  setEnabled(passName: string, enabled: boolean): void;
  /** Enable or skip the whole chain. */
  setChainEnabled(enabled: boolean): void;
  /** Change one uniform of a pass. No shader rebuild. */
  setUniform(passName: string, key: string, value: number | readonly number[]): void;
  /** Replace one texture of a pass, or remove it with `null`. */
  setTexture(passName: string, key: string, texture: AuraTextureRef | null): void;
  /** Add a pass or a group of passes; without a position they go to the end. */
  insert(entry: AuraPostChainEntry, position?: AuraPostChainPosition): void;
  /** Take a pass out of the chain. */
  remove(passName: string): void;
  /** Move a pass to another place in the chain. */
  move(passName: string, position: AuraPostChainPosition): void;
  /** Remove every pass of the chain from the app. */
  dispose(): void;
}

const fail = (message: string): never => { throw new AuraRuntimeError("invalid-material-spec", message); };
const NAME = /^[A-Za-z_][\w.-]*$/;
const UNIFORM = /^[A-Za-z_]\w*$/;
const ANCHORS: readonly PostInsertAt[] = ["after-depth", "before-taa", "after-taa", "before-tonemap", "after-tonemap"];
const defaultPassAnchor = Symbol("defaultPostPassAnchor");
type PostPassWithDefaultAnchor = AuraCustomPostPass & { readonly [defaultPassAnchor]?: PostInsertAt };

export function withDefaultPostPassAnchor(pass: AuraCustomPostPass): AuraCustomPostPass {
  return Object.assign(pass, { [defaultPassAnchor]: pass.insertAt });
}

function resolveChainAnchor(name: string, passes: readonly PostPassWithDefaultAnchor[], requested?: PostInsertAt): PostInsertAt {
  if (requested !== undefined && !ANCHORS.includes(requested)) fail(`effects.chain insertAt ${String(requested)} is not a post anchor`);
  let anchor = requested;
  for (const pass of passes) {
    if (pass.insertAt === undefined || pass.insertAt === pass[defaultPassAnchor]) continue;
    if (!ANCHORS.includes(pass.insertAt)) fail(`chain "${name}": pass "${pass.name}" has an invalid post anchor`);
    if (anchor !== undefined && anchor !== pass.insertAt) {
      fail(`chain "${name}": pass "${pass.name}" requires "${pass.insertAt}", but the chain runs at "${anchor}"`);
    }
    anchor = pass.insertAt;
  }
  return anchor ?? "after-tonemap";
}

/**
 * Validate the chain fields of a pass (`saveAs`, `source`, `reads`, `swap`, `scale`, `mask`) and return the ones
 * that are set, for spreading into an `AuraCustomPostPass`.
 */
export function validatedPostChainFields(options: Pick<AuraCustomPostPass, "saveAs" | "source" | "reads" | "swap" | "scale" | "mask" | "outputs">):
  Pick<AuraCustomPostPass, "saveAs" | "source" | "reads" | "swap" | "scale" | "mask" | "outputs"> {
  const out: { -readonly [K in "saveAs" | "source" | "reads" | "swap" | "scale" | "mask" | "outputs"]?: AuraCustomPostPass[K] } = {};
  if (options.outputs !== undefined) {
    const outputs = options.outputs;
    if (!Array.isArray(outputs) || outputs.length === 0 || outputs.length > 3) fail("post pass outputs must list 1 to 3 extra outputs");
    const names = new Set<string>();
    for (const output of outputs) {
      const name = typeof output === "string" ? output : output?.name;
      const format = typeof output === "string" ? undefined : output?.format;
      if (typeof name !== "string" || !NAME.test(name) || names.has(name)) fail("post pass outputs need distinct names");
      if (format !== undefined && format !== "rgba8" && format !== "rgba16f") fail(`post pass output "${name}" format must be rgba8 or rgba16f`);
      names.add(name);
    }
    out.outputs = outputs;
  }
  if (options.saveAs !== undefined) {
    const names = typeof options.saveAs === "string" ? [options.saveAs] : options.saveAs;
    if (!Array.isArray(names) || names.length === 0 || names.some((name) => typeof name !== "string" || !NAME.test(name))) fail("post pass saveAs must be a name or a list of names");
    out.saveAs = options.saveAs;
  }
  if (options.source !== undefined) {
    if (typeof options.source !== "string" || !NAME.test(options.source)) fail("post pass source must be the saveAs name of an earlier pass");
    out.source = options.source;
  }
  if (options.reads !== undefined) {
    if (typeof options.reads !== "object" || options.reads === null) fail("post pass reads must map sampler uniform names to saved names");
    for (const [uniform, name] of Object.entries(options.reads)) {
      if (!UNIFORM.test(uniform) || typeof name !== "string" || !NAME.test(name)) fail(`post pass reads entry "${uniform}" must map a sampler uniform name to a saved name`);
    }
    out.reads = options.reads;
  }
  if (options.swap !== undefined) {
    if (typeof options.swap !== "boolean") fail("post pass swap must be a boolean");
    out.swap = options.swap;
  }
  if (options.scale !== undefined) {
    if (typeof options.scale !== "number" || !Number.isFinite(options.scale) || options.scale < 0.0625 || options.scale > 1) fail("post pass scale must be between 0.0625 and 1");
    out.scale = options.scale;
  }
  if (options.mask !== undefined) {
    const mask = options.mask;
    if (typeof mask !== "object" || mask === null) fail("post pass mask must be an object");
    const hasTexture = mask.texture !== undefined, hasBuffer = mask.buffer !== undefined;
    if (hasTexture === hasBuffer) fail("post pass mask needs exactly one of texture or buffer");
    if (hasTexture && mask.texture!.kind !== "aura-texture-ref") fail("post pass mask texture must be a live texture handle");
    if (hasBuffer && (typeof mask.buffer !== "string" || !NAME.test(mask.buffer))) fail("post pass mask buffer must be the saveAs name of an earlier pass");
    if (mask.invert !== undefined && typeof mask.invert !== "boolean") fail("post pass mask invert must be a boolean");
    if (mask.opacity !== undefined && (!Number.isFinite(mask.opacity) || mask.opacity < 0 || mask.opacity > 1)) fail("post pass mask opacity must be between 0 and 1");
    out.mask = mask;
  }
  return out;
}

const MAIN = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;
const MASK_SAMPLER = "a3d_passMask";
const MASK_PARAMS = "a3d_passMaskParams";

/**
 * Turn a pass's `mask` into shader code: the pass's `main` is renamed and a new `main` blends its output over the
 * pass input by the mask's red channel. The result carries no `mask` field and is otherwise the same pass.
 */
export function lowerPostPassMask(pass: AuraCustomPostPass): AuraCustomPostPass {
  const mask: AuraPostPassMask | undefined = pass.mask;
  if (!mask) return pass;
  if (pass.fragment.wgsl) fail(`post pass "${pass.name}": a masked pass cannot carry an authored wgsl fragment`);
  const extra = [...pass.fragment.glsl.matchAll(/layout\s*\(\s*location\s*=\s*([1-3])\s*\)\s*out\s+vec4\s+(\w+)\s*;/g)];
  if (pass.outputs && pass.outputs.length !== extra.length) fail(`post pass "${pass.name}": mask requires declared outputs`);
  if (mask.reference !== undefined && (!Number.isInteger(mask.reference) || mask.reference < 1 || mask.reference > 255)) fail("invalid mask reference");
  if (!MAIN.test(pass.fragment.glsl)) fail(`post pass "${pass.name}": a masked pass needs a void main()`);
  const glsl = `uniform sampler2D ${MASK_SAMPLER};
uniform vec2 ${MASK_PARAMS};
${pass.fragment.glsl.replace(MAIN, "void a3d_maskedMain()")}
void main() {
  a3d_maskedMain();
  float a3d_m = texture(${MASK_SAMPLER}, v_uv).r;
  ${mask.reference ? `a3d_m = 1.0 - step(0.5, abs(a3d_m * 255.0 - ${mask.reference}.0));` : ""}
  a3d_m = mix(a3d_m, 1.0 - a3d_m, ${MASK_PARAMS}.x);
  outColor = mix(texture(u_color, v_uv), outColor, clamp(a3d_m * ${MASK_PARAMS}.y, 0.0, 1.0));
  ${extra.map(([, , name]) => `${name} = mix(texture(u_color, v_uv), ${name}, clamp(a3d_m * ${MASK_PARAMS}.y, 0.0, 1.0));`).join("\n  ")}
}
`;
  const { mask: _mask, ...rest } = pass;
  return {
    ...rest,
    fragment: { glsl },
    uniforms: { ...pass.uniforms, [MASK_PARAMS]: [mask.invert ? 1 : 0, mask.opacity ?? 1] },
    ...(mask.texture ? { textures: { ...pass.textures, [MASK_SAMPLER]: mask.texture } } : {}),
    ...(mask.buffer ? { reads: { ...pass.reads, [MASK_SAMPLER]: mask.buffer } } : {})
  };
}

let chainSequence = 0;

/**
 * Build a chain description from passes in execution order. Groups of passes are flattened.
 */
export function createPostChain(options: AuraPostChainOptions): AuraPostChain {
  if (typeof options !== "object" || options === null || !Array.isArray(options.passes)) fail("effects.chain requires { passes: [...] }");
  const name = options.name ?? `chain-${++chainSequence}`;
  if (!NAME.test(name)) fail(`effects.chain name "${name}" must start with a letter and contain letters, digits, ".", "_" or "-"`);
  if (options.order !== undefined && !Number.isFinite(options.order)) fail("effects.chain order must be a finite number");
  const passes = flatten(options.passes);
  assertUniqueNames(name, passes);
  validateBufferOrder(name, passes);
  const insertAt = resolveChainAnchor(name, passes, options.insertAt);
  return { kind: "aura-post-chain", name, insertAt, passes, ...(options.order !== undefined ? { order: options.order } : {}), enabled: options.enabled !== false };
}

function flatten(entries: readonly AuraPostChainEntry[]): AuraCustomPostPass[] {
  const out: AuraCustomPostPass[] = [];
  for (const entry of entries) {
    for (const pass of Array.isArray(entry) ? entry as readonly AuraCustomPostPass[] : [entry as AuraCustomPostPass]) {
      if (!pass || typeof pass !== "object" || typeof pass.name !== "string" || typeof pass.fragment?.glsl !== "string") {
        fail("a chain entry must be a pass built by effects.shaderPass or effects.pass.*");
      }
      out.push(pass);
    }
  }
  return out;
}

function assertUniqueNames(chain: string, passes: readonly AuraCustomPostPass[]): void {
  const seen = new Set<string>();
  for (const pass of passes) {
    if (seen.has(pass.name)) fail(`chain "${chain}" has two passes named "${pass.name}"; give one of them a name`);
    seen.add(pass.name);
  }
}

function validateBufferOrder(chain: string, passes: readonly AuraCustomPostPass[]): void {
  const outputs = passes.map(pass => [
    ...(typeof pass.saveAs === "string" ? [pass.saveAs] : pass.saveAs ?? []),
    ...(pass.outputs ?? []).map(output => typeof output === "string" ? output : output.name)
  ]);
  const declared = new Set(outputs.flat());
  const available = new Set<string>();
  for (const [index, pass] of passes.entries()) {
    const reads = [pass.source, ...Object.values(pass.reads ?? {}), pass.mask?.buffer];
    for (const buffer of reads) {
      if (buffer !== undefined && declared.has(buffer) && !available.has(buffer)) {
        fail(`chain "${chain}": pass "${pass.name}" reads buffer "${buffer}" before it is saved`);
      }
    }
    for (const name of outputs[index]!) available.add(name);
  }
}

interface LivePass {
  readonly name: string;
  /** The app's pass with its uniforms and textures copied, so the handle can change them. */
  readonly authored: AuraCustomPostPass;
  readonly uniforms: Record<string, number | readonly number[]>;
  readonly textures: Record<string, AuraTextureRef>;
  enabled: boolean;
}

/** Sort key base of chains without an `order`: after the named slots (10 to 40), before passes with no order. */
const CHAIN_ORDER_BASE = 1_000_000;
let handleSequence = 0;
export function allocatePostChainOrder(): number {
  return CHAIN_ORDER_BASE + (handleSequence++) * 4096;
}

/**
 * Register a chain's passes through `addPass` and return the handle that edits them. `addPass` is the app's
 * `addPostPass`; a structural change (insert, remove, move) re-registers the chain in its new order, and the
 * shader programs are reused.
 */
export function createPostChainHandle(chain: AuraPostChain, addPass: (pass: AuraCustomPostPass) => () => void): AuraPostChainHandle {
  if (!chain || chain.kind !== "aura-post-chain") fail("addChain expects a chain built by effects.chain(...)");
  const insertAt = resolveChainAnchor(chain.name, chain.passes, chain.insertAt);
  const baseOrder = chain.order ?? allocatePostChainOrder();
  const live: LivePass[] = chain.passes.map(toLive);
  let chainEnabled = chain.enabled;
  let releases: Array<() => void> = [];
  let disposed = false;

  function toLive(pass: AuraCustomPostPass): LivePass {
    return { name: pass.name, authored: pass, uniforms: { ...pass.uniforms }, textures: { ...pass.textures }, enabled: pass.enabled !== false };
  }
  const scoped = (name: string): string => `${chain.name}:${name}`;
  const find = (passName: string): LivePass => live.find((entry) => entry.name === passName) ?? fail(`chain "${chain.name}" has no pass named "${passName}"`);

  function validate(entries: readonly LivePass[]): void {
    validateBufferOrder(chain.name, entries.map(entry => entry.authored));
    // The last pass that hands its output on must be full size, or the stages after the chain would read a small frame.
    const last = [...entries].reverse().find((entry) => entry.authored.swap !== false && !entry.authored.outputs);
    if (last && last.authored.scale !== undefined && last.authored.scale !== 1) {
      fail(`chain "${chain.name}": the last pass ("${last.name}") must render at full size; add a full-size pass after it or drop its scale`);
    }
  }

  function register(): void {
    for (const release of releases.splice(0)) release();
    const added: Array<() => void> = [];
    try {
      live.forEach((entry, index) => {
        const authored = entry.authored;
        const saveAs = authored.saveAs === undefined ? undefined : (typeof authored.saveAs === "string" ? [authored.saveAs] : authored.saveAs).map(scoped);
        // Lower the mask here so the pass handed to the app keeps this entry's live uniform and texture records.
        const lowered = lowerPostPassMask({
          ...authored,
          name: `${chain.name}.${entry.name}`,
          insertAt,
          order: baseOrder + index,
          ...(saveAs ? { saveAs } : {}),
          ...(authored.source !== undefined ? { source: scoped(authored.source) } : {}),
          ...(authored.reads ? { reads: Object.fromEntries(Object.entries(authored.reads).map(([uniform, name]) => [uniform, scoped(name)])) } : {}),
          ...(authored.mask?.buffer ? { mask: { ...authored.mask, buffer: scoped(authored.mask.buffer) } } : {}),
          ...(authored.outputs ? { outputs: authored.outputs.map((output) => typeof output === "string" ? scoped(output) : { ...output, name: scoped(output.name) }) } : {})
        });
        if (lowered.uniforms) for (const [key, value] of Object.entries(lowered.uniforms)) if (!(key in entry.uniforms)) entry.uniforms[key] = value;
        if (lowered.textures) for (const [key, value] of Object.entries(lowered.textures)) if (!(key in entry.textures)) entry.textures[key] = value;
        const pass: AuraCustomPostPass = { ...lowered, uniforms: entry.uniforms, textures: entry.textures };
        // `enabled` is read every frame from this object, so the handle switches a pass without re-registering.
        Object.defineProperty(pass, "enabled", { enumerable: true, get: () => chainEnabled && entry.enabled });
        added.push(addPass(pass));
      });
    } catch (error) {
      for (const release of added) release();
      throw error;
    }
    releases = added;
  }

  function update(next: LivePass[]): void {
    validate(next);
    const before = [...live];
    live.splice(0, live.length, ...next);
    try { register(); } catch (error) { live.splice(0, live.length, ...before); register(); throw error; }
  }

  function indexFor(position: AuraPostChainPosition | undefined, entries = live): number {
    if (!position) return entries.length;
    const given = [position.before, position.after, position.index].filter((value) => value !== undefined).length;
    if (given !== 1) fail("a chain position needs exactly one of before, after or index");
    if (position.index !== undefined) {
      if (!Number.isInteger(position.index) || position.index < 0 || position.index > entries.length) fail(`chain "${chain.name}": index ${position.index} is out of range`);
      return position.index;
    }
    const anchorName = (position.before ?? position.after)!;
    const anchor = entries.findIndex(entry => entry.name === anchorName);
    if (anchor < 0) fail(`chain "${chain.name}" has no pass named "${anchorName}"`);
    return position.before !== undefined ? anchor : anchor + 1;
  }
  const assertLive = (): void => { if (disposed) fail(`chain "${chain.name}" was disposed`); };

  validate(live);
  register();
  return {
    name: chain.name,
    passes: () => live.map((entry) => entry.name),
    isEnabled: (passName) => !disposed && chainEnabled && (live.find((entry) => entry.name === passName)?.enabled ?? false),
    setEnabled(passName, enabled) {
      assertLive();
      if (typeof enabled !== "boolean") fail("setEnabled expects a boolean");
      find(passName).enabled = enabled;
    },
    setChainEnabled(enabled) {
      assertLive();
      if (typeof enabled !== "boolean") fail("setChainEnabled expects a boolean");
      chainEnabled = enabled;
    },
    setUniform(passName, key, value) {
      assertLive();
      const valid = typeof value === "number" ? Number.isFinite(value) : Array.isArray(value) && value.length > 0 && value.length <= 4096 && value.every(Number.isFinite);
      if (!UNIFORM.test(key) || !valid) fail(`setUniform(${passName}, ${key}) expects a uniform name and a finite number or a 1–4096 number array`);
      find(passName).uniforms[key] = value;
    },
    setTexture(passName, key, texture) {
      assertLive();
      if (!UNIFORM.test(key) || (texture !== null && texture?.kind !== "aura-texture-ref")) fail(`setTexture(${passName}, ${key}) expects a sampler uniform name and a live texture handle or null`);
      const entry = find(passName);
      if (texture === null) delete entry.textures[key];
      else entry.textures[key] = texture;
    },
    insert(entry, position) {
      assertLive();
      const added = flatten([entry]);
      assertUniqueNames(chain.name, [...live.map((item) => item.authored), ...added]);
      resolveChainAnchor(chain.name, added, insertAt);
      const next = [...live];
      next.splice(indexFor(position), 0, ...added.map(toLive));
      update(next);
    },
    remove(passName) {
      assertLive();
      const entry = find(passName);
      update(live.filter(candidate => candidate !== entry));
    },
    move(passName, position) {
      assertLive();
      const entry = find(passName);
      const next = live.filter(candidate => candidate !== entry);
      next.splice(indexFor(position, next), 0, entry);
      update(next);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const release of releases.splice(0)) release();
    }
  };
}
