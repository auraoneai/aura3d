// Serialized by page.addInitScript. Keep all types and constants local so no Node imports cross realms.
export function trackR187Resources() {
  type Method = (this: object, ...args: unknown[]) => unknown;
  const host = window as unknown as Record<string, { prototype?: Record<string, Method> }>;
  const live: Record<string, Map<object, object>> = {};
  const created: Record<string, number> = {};
  function observe(api: string, key: string, create: string, destroy: string, resourceApi?: string) {
    const target = host[api]?.prototype;
    const owner = resourceApi ? host[resourceApi]?.prototype : target;
    const allocate = target?.[create];
    const release = owner?.[destroy];
    if (!target || !owner || !allocate || !release) return;
    const handles = new Map<object, object>();
    live[key] = handles;
    created[key] = 0;
    target[create] = function (...args) {
      const handle = allocate.apply(this, args);
      if (typeof handle === "object" && handle) {
        handles.set(handle, this);
        created[key] = (created[key] ?? 0) + 1;
      }
      return handle;
    };
    owner[destroy] = function (...args) {
      const result = release.apply(this, args);
      const handle = resourceApi ? this : args[0];
      if (typeof handle === "object" && handle && (resourceApi || handles.get(handle) === this)) handles.delete(handle);
      return result;
    };
  }
  for (const name of ["Texture", "Buffer", "Program", "Framebuffer", "Renderbuffer", "VertexArray"]) {
    observe("WebGL2RenderingContext", "gl." + name, "create" + name, "delete" + name);
  }
  for (const name of ["Texture", "Buffer", "QuerySet"]) {
    observe("GPUDevice", "gpu." + name, "create" + name, "destroy", "GPU" + name);
  }
  // Capture the cause of startup failures before a cancelled asset request
  // obscures a lost device. Explicit destruction is normal during teardown.
  const adapter = host.GPUAdapter?.prototype;
  const requestDevice = adapter?.requestDevice;
  if (adapter && requestDevice) {
    adapter.requestDevice = async function (...args) {
      const result = await requestDevice.apply(this, args) as {
        addEventListener(type: "uncapturederror", listener: (event: { error: { message: string } }) => void): void;
        lost: Promise<{ reason: string; message: string }>;
      };
      result.addEventListener("uncapturederror", event => console.error("WebGPU uncaptured error", event.error.message));
      void result.lost.then(info => {
        if (info.reason !== "destroyed") console.error("WebGPU device lost", info.reason, info.message);
      });
      return result;
    };
  }
  const device = host.GPUDevice?.prototype;
  const destroyDevice = device?.destroy;
  if (device && destroyDevice) {
    device.destroy = function (...args) {
      const value = destroyDevice.apply(this, args);
      for (const [name, handles] of Object.entries(live)) {
        if (name.startsWith("gpu.")) for (const [resource, owner] of handles) if (owner === this) handles.delete(resource);
      }
      return value;
    };
  }
  // A lost GL context retires its complete handle set. Do not erase handles owned by another live canvas.
  document.addEventListener("webglcontextlost", (event) => {
    for (const [name, handles] of Object.entries(live)) {
      if (name.startsWith("gl.")) for (const [resource, owner] of handles) {
        if ((owner as WebGL2RenderingContext).canvas === event.target) handles.delete(resource);
      }
    }
  }, true);
  Object.defineProperty(window, "__r187Resources", { value: () => ({
    created: { ...created },
    live: Object.fromEntries(Object.entries(live).map(([name, handles]) => [name, handles.size]))
  }) });
}
