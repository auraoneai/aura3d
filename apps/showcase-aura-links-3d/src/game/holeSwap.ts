/**
 * Changes the hole without a new renderer. `app.setScene` retires the renderer and with it every linked shader program: a hole change
 * linked about 370 programs again and stood still for two seconds or more. Everything that differs from hole to hole is one group; when the
 * rest of the scene (course look, lights, sky, golfer) is the same, only that group is replaced. The engine builds the new group before it
 * drops the old one, so shared programs stay, and it frees the old hole's buffers and textures.
 */
import type { AuraApp, AuraNodeInput } from "@aura3d/engine";

export const HOLE_NODE_ID = "links-hole";

export interface HoleParts {
  /** Everything outside the hole group, as text: equal text means the mounted scene can stay. */
  readonly fixed: string;
  readonly hole: AuraNodeInput;
  /** Frees what the game itself made for this hole, once another hole has taken its place. */
  readonly release?: () => void;
}

export class HoleSwap {
  private readonly parts = new WeakMap<object, HoleParts>();
  private mounted: string | null = null;
  private current: HoleParts | undefined;
  private revision = 0;

  /** Remembers what `scene` was built from. */
  record<T extends object>(scene: T, parts: HoleParts): T {
    this.parts.set(scene, parts);
    return scene;
  }

  /** `scene` was handed to the app whole. Swaps start once it has mounted. */
  mount(scene: object, ready: Promise<unknown> | undefined): void {
    const revision = ++this.revision;
    this.current = this.parts.get(scene);
    const fixed = this.current?.fixed ?? null;
    this.mounted = null;
    void ready?.then(() => { if (revision === this.revision) this.mounted = fixed; }).catch(() => undefined);
  }

  /** Puts the hole of `scene` into the mounted scene. False when it needs `setScene`. */
  swap(app: Pick<AuraApp, "nodes">, scene: object): boolean {
    const next = this.parts.get(scene);
    if (!next || next.fixed !== this.mounted || !app.nodes.add) return false;
    try {
      app.nodes.add(next.hole);
    } catch (error) {
      console.warn("[links] hole swap failed, mounting the whole scene", error);
      return false;
    }
    this.current?.release?.();
    this.current = next;
    return true;
  }
}
