import { assertCustomAttributeName } from "../RootGeometry.js";

/** Float records indexed by stable source slot. Stride and offset are measured in floats. */
export interface AuraInstanceAttribute {
  readonly data: Float32Array | readonly number[];
  readonly itemSize: 1 | 2 | 3 | 4;
  readonly stride?: number;
  readonly offset?: number;
  /** Number of instances sharing a record. Editing any member edits that group. */
  readonly meshPerAttribute?: number;
}
export type AuraInstanceAttributes = Readonly<Record<string, AuraInstanceAttribute>>;
export interface AuraInstanceAttributeOptions {
  readonly instanceAttributes?: AuraInstanceAttributes;
}
export interface InstanceField {
  readonly shaderName: string;
  readonly components: 1 | 2 | 3 | 4;
  readonly data: Float32Array;
  readonly stride: number;
  readonly offset: number;
  readonly divisor: number;
}

/** Copy each backing store only once, preserving aliases across fields. */
export function instanceFields(attributes: AuraInstanceAttributes, count: number): InstanceField[] {
  const copies = new Map<AuraInstanceAttribute["data"], Float32Array>();
  return Object.keys(attributes).sort().map(shaderName => {
    assertCustomAttributeName(shaderName);
    const { itemSize: components, data: source, stride = components, offset = 0, meshPerAttribute: divisor = 1 } = attributes[shaderName]!;
    if (![1, 2, 3, 4].includes(components) || !Number.isSafeInteger(stride) || !Number.isSafeInteger(offset)
      || offset < 0 || offset + components > stride || !Number.isSafeInteger(divisor) || divisor < 1
      || source.length !== Math.ceil(count / divisor) * stride) {
      throw new RangeError(`Invalid instance attribute ${shaderName} layout or count for ${count} instances`);
    }
    let data = copies.get(source);
    if (!data) {
      data = Float32Array.from(source);
      if (!data.every(Number.isFinite)) throw new RangeError(`Instance attribute ${shaderName} must contain finite float32 values`);
      copies.set(source, data);
    }
    return { shaderName, components, data, stride, offset, divisor };
  });
}

export function setInstanceField(fields: readonly InstanceField[] | undefined, count: number, index: number, name: string, value: ArrayLike<number>): void {
  const field = fields?.find(f => f.shaderName === name);
  if (!field) throw new Error(`Unknown instance attribute ${name}`);
  if (!Number.isSafeInteger(index) || index < 0 || index >= count || value.length !== field.components) {
    throw new RangeError(`Invalid index or component count for instance attribute ${name}`);
  }
  const record = Float32Array.from(value);
  if (!record.every(Number.isFinite)) throw new RangeError(`Instance attribute ${name} must contain finite float32 values`);
  field.data.set(record, Math.floor(index / field.divisor) * field.stride + field.offset);
}

/** Mirror the batch's visibility, LOD and sorting permutation without renumbering logical slots. */
export function packInstanceFields(fields: readonly InstanceField[], slots: readonly number[]) {
  return fields.map(({ shaderName, components, divisor, data, stride, offset }) => {
    const packed = new Float32Array(slots.length * components);
    slots.forEach((slot, row) => {
      const start = Math.floor(slot / divisor) * stride + offset;
      packed.set(data.subarray(start, start + components), row * components);
    });
    return { shaderName, components, data: packed };
  });
}
