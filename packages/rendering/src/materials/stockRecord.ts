import type { ShaderFeature } from "../contracts/program";

const original = new WeakSet<object>();

/**
 * Track only newly constructed, private data literals. Never wrap a user
 * registration. Any write, including mutations of nested tables, permanently
 * returns the record to descriptor-by-descriptor verification. A standard
 * assignment goes through [[DefineOwnProperty]] on the proxy receiver.
 */
export function trackStockRecord<T extends object>(record: T, tables: readonly (keyof T)[]): T {
  const handler: ProxyHandler<object> = {
    defineProperty(target, key, descriptor) {
      original.delete(owner);
      return Reflect.defineProperty(target, key, descriptor);
    },
    deleteProperty(target, key) {
      original.delete(owner);
      return Reflect.deleteProperty(target, key);
    },
    setPrototypeOf(target, prototype) {
      original.delete(owner);
      return Reflect.setPrototypeOf(target, prototype);
    }
  };
  const owner = new Proxy(record, handler) as T;
  for (const key of tables) record[key] = new Proxy(record[key] as object, handler) as T[keyof T];
  original.add(owner);
  return owner;
}

export function trackStockFeature(feature: ShaderFeature): ShaderFeature {
  return trackStockRecord(feature, ["hooks", "chunks"]);
}

export function unchangedStockRecord(record: object): boolean {
  return original.has(record);
}
