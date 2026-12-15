import type { TextureMipLevel, TexturePixelData } from "../Texture";

export interface MipBox {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

interface Edit {
  readonly revision: number;
  readonly previous: number;
  readonly box: MipBox;
}

/** Bound metadata only. Pixel values always come from the latest retained mip. */
export class MipEdits {
  private readonly entries: Edit[] = [];

  append(edit: Edit): void {
    this.entries.push(edit);
    if (this.entries.length > 64) this.entries.shift();
  }

  since(previous: number, current: number, mip: TextureMipLevel, pixelBytes: number) {
    const edits = this.entries.filter(edit => edit.revision > previous);
    if (!edits.length || edits[0]!.previous > previous || edits[edits.length - 1]!.revision !== current) return null;
    const boxes: MipBox[] = [];
    for (const edit of edits) {
      let box = edit.box;
      // A merged box can itself overlap a previously disjoint edit.
      for (let i = 0; i < boxes.length;) {
        const other = boxes[i]!;
        if (box.x >= other.x + other.width || other.x >= box.x + box.width
          || box.y >= other.y + other.height || other.y >= box.y + box.height
          || box.z >= other.z + other.depth || other.z >= box.z + box.depth) {
          i++;
          continue;
        }
        const x = Math.min(box.x, other.x), y = Math.min(box.y, other.y), z = Math.min(box.z, other.z);
        box = {
          x, y, z,
          width: Math.max(box.x + box.width, other.x + other.width) - x,
          height: Math.max(box.y + box.height, other.y + other.height) - y,
          depth: Math.max(box.z + box.depth, other.z + other.depth) - z
        };
        boxes.splice(i, 1);
        i = 0;
      }
      boxes.push(box);
    }
    return boxes.map(box => ({ ...box, data: packBox(mip, box, pixelBytes) }));
  }
}

function packBox(mip: TextureMipLevel, box: MipBox, pixelBytes: number): TexturePixelData {
  const rowBytes = box.width * pixelBytes;
  const data = mip.data.slice(0, rowBytes * box.height * box.depth / mip.data.BYTES_PER_ELEMENT);
  const source = new Uint8Array(mip.data.buffer, mip.data.byteOffset, mip.data.byteLength);
  const target = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  for (let z = 0; z < box.depth; z++) {
    for (let y = 0; y < box.height; y++) {
      const offset = (((box.z + z) * mip.height + box.y + y) * mip.width + box.x) * pixelBytes;
      target.set(source.subarray(offset, offset + rowBytes), (z * box.height + y) * rowBytes);
    }
  }
  return data;
}
