/**
 * Shared std140 uniform groups (three.js r187 `UniformsGroup`): one GPU buffer that several draws bind, with a
 * layout fingerprint, dirty tracking so one edit uploads once however many draws use it, copy, and owner counting
 * so the buffer is released only after its last owner.
 */

import type { RenderBuffer, RenderDevice } from "../RenderDevice";
import { RenderDeviceError } from "../RenderDevice";
import type { ShaderDataValue } from "../webgpu/ShaderDataLayout";
import { UniformBlock, type Std140Field } from "./UniformBlock";

export interface UniformGroupOptions {
  /** Uniform buffer binding point the group binds to; default 0. */
  readonly binding?: number;
}

export class UniformGroup {
  /** Stable across groups with the same field names, types and std140 offsets; programs key their block on it. */
  public readonly fingerprint: string;
  private readonly block: UniformBlock;
  private owners = 1;
  private revision = 1;
  private uploadedRevision = 0;
  private uploadedGeneration: number | undefined;
  private uploadCount = 0;
  private released = false;

  constructor(
    private readonly device: RenderDevice,
    public readonly name: string,
    public readonly fields: readonly Std140Field[],
    private readonly options: UniformGroupOptions = {}
  ) {
    this.block = new UniformBlock(device, name, fields, { binding: options.binding ?? 0 });
    this.fingerprint = JSON.stringify([this.block.layout.byteSize, this.block.layout.fields.map((field) => [field.name, field.offset, field.layout.type])]);
  }

  get binding(): number { return this.block.binding; }
  get buffer(): RenderBuffer { this.assertAlive(); return this.block.buffer; }
  get disposed(): boolean { return this.released; }
  /** Number of draws or materials holding the group, including its creator. */
  get ownerCount(): number { return this.owners; }
  /** GPU uploads performed so far; one per edited revision (plus one after a device generation change). */
  get uploads(): number { return this.uploadCount; }
  get dirty(): boolean { return this.revision !== this.uploadedRevision; }

  private assertAlive(): void {
    if (this.released) throw new RenderDeviceError(`Uniform group "${this.name}" is disposed`, "UNIFORM_GROUP_DISPOSED");
  }

  set(name: string, value: ShaderDataValue): this {
    this.assertAlive();
    this.block.set(name, value);
    this.revision += 1;
    return this;
  }

  /** Upload the current values if they changed since the last upload; returns whether an upload happened. */
  prepare(): boolean {
    this.assertAlive();
    const generation = this.device.generation;
    if (!this.dirty && this.uploadedGeneration === generation) return false;
    this.block.upload();
    this.uploadedRevision = this.revision;
    this.uploadedGeneration = generation;
    this.uploadCount += 1;
    return true;
  }

  /** Upload if dirty, then bind the shared buffer at the group's binding point. */
  bind(): void {
    this.prepare();
    this.block.bind();
  }

  /** Copy the layout and current values into a new, independently owned group. */
  clone(name = this.name): UniformGroup {
    this.assertAlive();
    const copy = new UniformGroup(this.device, name, this.fields, this.options);
    copy.block.data.set(this.block.data);
    return copy;
  }

  retain(): this {
    this.assertAlive();
    this.owners += 1;
    return this;
  }

  /** Drop one owner; the GPU buffer is disposed when the last owner releases. Returns whether it was disposed. */
  release(): boolean {
    if (this.released) return true;
    this.owners -= 1;
    if (this.owners > 0) return false;
    this.released = true;
    this.block.dispose();
    return true;
  }
}
