import { textureFormatInfo, isIntegerTextureFormat } from "../textures/TextureFormatInfo";
import type { RenderTargetDescriptor } from "../RenderDevice";

export interface ViewIdentity {
  readonly generation: number;
  readonly app: number;
  readonly view: string | number;
  readonly subview: string;
  readonly revision: number;
}
export interface ViewAttachment {
  readonly role: string;
  readonly format: string;
  readonly width: number;
  readonly height: number;
  readonly samples: number;
  readonly ownership: "transient" | "history" | "borrowed";
  readonly initialized?: boolean;
  readonly resolve?: "average" | "frontmost";
}
export interface ViewPass {
  readonly name: string;
  readonly reads: readonly { readonly role: string; readonly samples: number }[];
  readonly writes: readonly string[];
}
export interface ViewLease extends ViewAttachment {
  readonly key: string;
  readonly slot: number;
  readonly firstUse: number;
  readonly lastUse: number;
  readonly bytes: number;
  readonly load: "clear" | "load";
  readonly store: "store" | "discard";
}
export interface ViewResourcePlan extends ViewIdentity {
  readonly passes: readonly ViewPass[];
  readonly leases: readonly ViewLease[];
  readonly transientBytes: number;
  readonly pipelineKey: string;
}

/** Passes arrive in submission order. Each role denotes one version of a resource. */
export function compileViewResourcePlan(id: ViewIdentity, attachments: readonly ViewAttachment[], passes: readonly ViewPass[]): ViewResourcePlan {
  const fail = (message: string): never => { throw new Error(`View ${id.view}/${id.subview}: ${message}`); };
  const resources = new Map(attachments.map(a => [a.role, a]));
  if (resources.size !== attachments.length) fail("duplicate attachment role");
  const producer = new Map<string, number>();
  const last = new Map<string, number>();
  passes.forEach((p, index) => {
    let samples: number | undefined;
    for (const role of p.writes) {
      const a = resources.get(role) ?? fail(`${p.name} writes unknown ${role}`);
      const prior = producer.get(role);
      if (prior !== undefined) fail(`${passes[prior]!.name} and ${p.name} both write ${role}`);
      if (samples !== undefined && a.samples !== samples) fail(`${p.name} attachment sample mismatch on ${role}`);
      samples = a.samples;
      producer.set(role, index);
      last.set(role, index);
    }
  });
  passes.forEach((p, index) => {
    for (const { role, samples } of p.reads) {
      const a = resources.get(role) ?? fail(`${p.name} reads unknown ${role}`);
      const writer = producer.get(role);
      const source = writer === undefined ? "external" : passes[writer]!.name;
      if (writer === index) fail(`${p.name} feedback on ${role}`);
      if (writer !== undefined && writer > index) fail(`${p.name} reads ${role} before ${source} (cycle or invalid order)`);
      if (writer === undefined && (!a.initialized || a.ownership === "transient")) fail(`${p.name} reads uninitialized ${role}`);
      if (a.samples !== samples && !(samples === 1 && a.resolve)) fail(`${source} to ${p.name} sample mismatch on ${role}`);
      last.set(role, index);
    }
  });
  const slots: { signature: string; end: number; bytes: number }[] = [];
  const leases = attachments.filter(a => last.has(a.role)).sort((a, b) => (producer.get(a.role) ?? 0) - (producer.get(b.role) ?? 0)).map(a => {
    const firstUse = producer.get(a.role) ?? 0;
    const lastUse = last.get(a.role)!;
    const pixelBytes = textureFormatInfo(a.format)?.bytesPerPixel ?? (a.format === "depth16" ? 2 :
      a.format === "depth32f-stencil8" ? 8 : ["depth24", "depth32f", "depth24-stencil8"].includes(a.format) ? 4 : undefined);
    if (!pixelBytes || ![a.width, a.height, a.samples].every(n => Number.isSafeInteger(n) && n > 0)) return fail(`invalid attachment ${a.role}`);
    if (a.resolve && (a.samples === 1 || (a.resolve === "average" && (isIntegerTextureFormat(a.format) || a.format.startsWith("depth"))))) {
      fail(`invalid resolve for ${a.role}`);
    }
    const bytes = a.width * a.height * pixelBytes * (a.samples + (a.resolve ? 1 : 0));
    if (!Number.isSafeInteger(bytes)) fail(`invalid byte size for ${a.role}`);
    const signature = JSON.stringify([a.width, a.height, a.format, a.samples, a.resolve]);
    const key = JSON.stringify([id.generation, id.app, id.view, id.subview, a.role, signature, id.revision]);
    let slot = a.ownership === "transient" ? slots.findIndex(s => s.signature === signature && s.end < firstUse) : -1;
    if (slot < 0) slot = slots.push({ signature: a.ownership === "transient" ? signature : "", end: lastUse, bytes: a.ownership === "transient" ? bytes : 0 }) - 1;
    else slots[slot]!.end = lastUse;
    return Object.freeze<ViewLease>({ ...a, firstUse, lastUse, bytes, key, slot, load: a.initialized ? "load" : "clear",
      store: a.ownership !== "transient" || lastUse > firstUse ? "store" : "discard" });
  });
  return Object.freeze({ ...id, leases: Object.freeze(leases),
    passes: Object.freeze(passes.map(p => Object.freeze({ name: p.name, reads: Object.freeze(p.reads.map(r => Object.freeze({ ...r }))), writes: Object.freeze([...p.writes]) }))),
    pipelineKey: JSON.stringify(passes.map(p => [p.name, p.reads, p.writes.map(role => [role, resources.get(role)!.format, resources.get(role)!.samples])])),
    transientBytes: slots.reduce((sum, slot) => sum + slot.bytes, 0) });
}

export function planForwardAttachments(base: RenderTargetDescriptor, guides: boolean, limit = Infinity) {
  if (!guides || limit < 3 || base.colorAttachments) return { primary: base, fallback: null };
  const primary: RenderTargetDescriptor = { ...base, colorAttachments: [
    { format: base.format ?? "rgba8" }, { format: "rgba16f" }, { format: "rgba16f" }
  ] };
  return { primary, fallback: base };
}

export interface InspectedView extends ViewIdentity {
  readonly width: number;
  readonly height: number;
  readonly output: "canvas" | "view" | "external";
  readonly attachments: readonly ViewAttachment[];
  readonly drawIds: readonly string[];
  readonly requestedGuides: boolean;
  readonly resolvedGuides: boolean;
  readonly executedGuides: boolean;
}

export function inspectForwardResources(view: InspectedView): ViewResourcePlan {
  const writes = view.attachments.map(a => a.role);
  const reads = view.attachments.filter(a => a.role !== "depth" && a.ownership === "transient")
    .map(a => ({ role: a.role, samples: a.resolve ? 1 : a.samples }));
  return compileViewResourcePlan(view, view.attachments, [
    { name: "forward", writes, reads: [] },
    ...(reads.length ? [{ name: "post-input", reads, writes: [] }] : [])
  ]);
}
