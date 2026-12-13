import { PointerLockControls } from "@aura3d/controls";

const a = document.querySelector<HTMLButtonElement>("#a")!;
const b = document.querySelector<HTMLButtonElement>("#b")!;
const camera = { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } };
const changes: boolean[] = [], errors: string[] = [];
const add = EventTarget.prototype.addEventListener;
const remove = EventTarget.prototype.removeEventListener;
const watched = new Map<EventTarget, Map<string, Set<EventListenerOrEventListenerObject>>>([a, b, document, window].map(target => [target, new Map()]));
let controls: PointerLockControls;
a.onclick = b.onclick = () => controls.lock();
EventTarget.prototype.addEventListener = function (type, callback, options) {
  const listeners = watched.get(this);
  if (listeners && callback) {
    const entries = listeners.get(type) ?? new Set();
    entries.add(callback);
    listeners.set(type, entries);
  }
  add.call(this, type, callback, options);
};
EventTarget.prototype.removeEventListener = function (type, callback, options) {
  if (callback) watched.get(this)?.get(type)?.delete(callback);
  remove.call(this, type, callback, options);
};
controls = new PointerLockControls(camera, {
  element: a, lookSpeed: 0.01, onLockChange: locked => changes.push(locked), onLockError: error => errors.push(String(error))
});

window.r187PointerLock = {
  snapshot: () => {
    const count = (target: EventTarget): number => [...(watched.get(target)?.values() ?? [])].reduce((sum, listeners) => sum + listeners.size, 0);
    return { yaw: camera.rotation.y, lock: document.pointerLockElement?.id ?? null, changes: [...changes], errors: [...errors],
      listeners: { a: count(a), b: count(b), document: count(document), window: count(window) } };
  },
  connectB: () => controls.connect(b),
  update: () => controls.update(),
  disconnect: () => {
    controls.disconnect();
    controls.dispose();
    EventTarget.prototype.addEventListener = add;
    EventTarget.prototype.removeEventListener = remove;
  }
};

declare global {
  interface Window {
    r187PointerLock: {
      snapshot: () => {
        yaw: number; lock: string | null; changes: boolean[]; errors: string[];
        listeners: Record<"a" | "b" | "document" | "window", number>;
      };
      connectB: () => void;
      update: () => boolean;
      disconnect: () => void;
    };
  }
}
