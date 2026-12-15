import { onGeometryDispose, type Geometry } from "../Geometry";

// Weak keys avoid retaining scene geometry for diagnostics. A counter belongs
// to a single device generation and counts each submitted identity once.
type Counter = { generation?: number; live: number };
const devices = new WeakMap<object, Counter>();
const owners = new WeakMap<Geometry, Set<Counter>>();
onGeometryDispose(geometry => {
  const counters = owners.get(geometry);
  if (!counters) return;
  for (const counter of counters) counter.live--;
  owners.delete(geometry);
});

type Device = { readonly generation?: number; readonly contextLost?: boolean };
export function trackGeometries(device: Device, items: readonly { readonly geometry: Geometry }[]): void {
  let counter = devices.get(device);
  if (!counter || counter.generation !== device.generation) {
    counter = { generation: device.generation, live: 0 };
    devices.set(device, counter);
  }
  for (const { geometry } of items) {
    if (geometry.disposed) continue;
    let counters = owners.get(geometry);
    if (!counters) owners.set(geometry, counters = new Set());
    if (counters.has(counter)) continue;
    counters.add(counter);
    counter.live++;
  }
}

export function geometryCount(device: Device): number {
  const counter = devices.get(device);
  return counter && !device.contextLost && counter.generation === device.generation ? counter.live : 0;
}

export function resetGeometryCount(device: Device): void {
  devices.delete(device);
}
