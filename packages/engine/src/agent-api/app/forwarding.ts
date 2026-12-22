/**
 * A stand-in for an object that exists only once the full runtime has loaded. Until `live()` returns the object, members
 * come from `pending`; afterwards everything goes to the object itself. A method read before the switch forwards after it.
 */
export interface ForwardingOptions {
  /** Members that never forward; also the proxy target, so a caller's own assignments land here. */
  readonly own?: object;
  /** Assignment before the live object exists; return false to store the value on `own`. */
  readonly set?: (key: string, value: unknown) => boolean;
  /** Whether an unforwarded member exists (`in`). */
  readonly has?: (key: string) => boolean;
  /** Members the live object lacks keep answering from `pending`. */
  readonly fallback?: boolean;
}

type Method = (...args: unknown[]) => unknown;

export function forwarding<T extends object>(
  live: () => object | undefined,
  pending: (key: string) => unknown,
  { own = {}, set, has, fallback }: ForwardingOptions = {}
): T {
  const methods = new Map<PropertyKey, Method>();
  const read = (key: PropertyKey): unknown => {
    // Never a thenable, so the stand-in can be returned from an async function.
    if (key === "then") return undefined;
    const target = live();
    return target && (!fallback || key in target) ? Reflect.get(target, key, target) : typeof key === "string" ? pending(key) : undefined;
  };
  const proxy = new Proxy(own, {
    get(target, key, receiver) {
      if (Reflect.has(target, key)) return Reflect.get(target, key, receiver);
      const value = read(key);
      if (typeof value !== "function") return value;
      let method = methods.get(key);
      if (!method) {
        methods.set(key, method = (...args) => {
          const active = live(), result = (read(key) as Method | undefined)?.apply(active, args);
          return active && result === active ? proxy : result;
        });
      }
      return method;
    },
    set(target, key, value) {
      const active = live();
      if (active && !Reflect.has(target, key)) return Reflect.set(active, key, value, active);
      return (typeof key === "string" && set?.(key, value)) || Reflect.set(target, key, value);
    },
    has(target, key) {
      const active = live();
      return Reflect.has(target, key) || Boolean(active && Reflect.has(active, key)) || (typeof key === "string" && Boolean(has?.(key)));
    }
  });
  return proxy as T;
}
