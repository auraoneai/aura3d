import { redactAssetUrl } from "./AssetLoader";

/** Lifecycle state of an {@link AssetHandle}: `"ready"` until its last reference is released, then `"disposed"`. */
export type AssetHandleStatus = "ready" | "disposed";

/**
 * What an {@link AssetHandle} wraps: an `id` unique within its owner, the `url` and loader `type` it came
 * from, the loaded `value`, and an optional `dispose` callback run once when the last reference is released.
 */
export interface AssetHandleOptions<T> {
  readonly id: string;
  readonly url: string;
  readonly type: string;
  readonly value: T;
  readonly dispose?: (value: T) => void | Promise<void>;
}

/**
 * A reference-counted owner of one loaded asset. A new handle starts with one reference. Each `retain()`
 * adds one and each `release()` removes one, and the release that reaches zero marks the handle disposed and
 * then awaits its `dispose` callback. Reading `value`, retaining or releasing a disposed handle throws.
 *
 * @example
 * import { AssetHandle } from "@aura3d/engine/assets";
 *
 * const handle = new AssetHandle({
 *   id: "asset-1", url: "/audio/click.wav", type: "audio", value: new Float32Array(480),
 *   dispose: () => console.log("freed")
 * });
 * handle.retain();                     // refCount 2
 * console.log(await handle.release()); // 1
 * console.log(await handle.release()); // logs "freed", then 0; handle.status is now "disposed"
 */
export class AssetHandle<T> {
  readonly id: string;
  readonly url: string;
  readonly type: string;

  private readonly valueRef: T;
  private readonly disposer?: (value: T) => void | Promise<void>;
  private retainCount = 1;
  private currentStatus: AssetHandleStatus = "ready";

  constructor(options: AssetHandleOptions<T>) {
    this.id = options.id;
    this.url = options.url;
    this.type = options.type;
    this.valueRef = options.value;
    this.disposer = options.dispose;
  }

  /** `"ready"` or `"disposed"`. */
  get status(): AssetHandleStatus {
    return this.currentStatus;
  }

  /** Outstanding references. Starts at 1 and reaches 0 when disposed. */
  get refCount(): number {
    return this.retainCount;
  }

  get disposed(): boolean {
    return this.currentStatus === "disposed";
  }

  /** The loaded asset. Throws once the handle is disposed. */
  get value(): T {
    this.assertAlive();
    return this.valueRef;
  }

  /** Add one reference and return the handle. Throws once the handle is disposed. */
  retain(): this {
    this.assertAlive();
    this.retainCount += 1;
    return this;
  }

  /**
   * Release one owned reference. The final release marks the handle disposed
   * before invoking the disposer, so concurrent releases cannot dispose twice.
   * Releasing an already disposed handle is an error, even if disposal failed.
   */
  async release(): Promise<number> {
    this.assertAlive();
    this.retainCount -= 1;

    if (this.retainCount === 0) {
      this.currentStatus = "disposed";
      await this.disposer?.(this.valueRef);
    }

    return this.retainCount;
  }

  /** Throws if the handle is disposed. The message redacts the URL, and the id as well unless it is a short plain identifier. */
  assertAlive(): void {
    if (this.currentStatus === "disposed") {
      // IDs are caller-controlled and may themselves contain signed URLs.
      const safeId = /^[a-zA-Z0-9._-]{1,128}$/.test(this.id) ? this.id : "<redacted>";
      throw new Error(`Asset handle ${safeId} for ${redactAssetUrl(this.url)} has been disposed`);
    }
  }
}
