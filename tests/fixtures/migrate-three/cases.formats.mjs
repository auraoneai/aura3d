const ply = `ply
format ascii 1.0
element vertex 4
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 1
property list uchar int vertex_indices
end_header
-1 0 0 77 120 255
1 0 0 0 255 180
1 2 0 23 150 70
-1 2 0 255 0 255
4 0 1 2 3
`;
const points = `ply
format ascii 1.0
element vertex 2
property double x
property double y
property double z
property float u
property float v
end_header
2.375 3 0 0.2 0.9
1 0 -7 0.3 0.8
`;
const stl = ["roof", "floor"].map((name, i) => `solid ${name}
facet normal 0 0 ${i ? -2 : 0}
outer loop
vertex -1 0 0
vertex 1 0 0
vertex 0 2 ${i}
endloop
endfacet
endsolid ${name}
`).join("");

function binary() {
  const bytes = new Uint8Array(184);
  bytes.set(new TextEncoder().encode("COLOR="));
  bytes.set([222, 11, 34, 108], 6);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 2, true);
  for (let i = 0; i < 2; i++) {
    const start = 84 + i * 50;
    [0, 0, 4, 0, 0, 0, 3, 0, 0, 0, 4, i].forEach((v, k) => view.setFloat32(start + k * 4, v, true));
    view.setUint16(start + 48, i ? 0x8000 : 0x674a, true);
  }
  return bytes.buffer;
}

function inspect(mesh) {
  const result = [+(mesh.hasColors ?? false), mesh.alpha ?? -1, mesh.boundingSphere?.radius ?? -1];
  for (const group of mesh.groups) result.push(group.start, group.count, group.materialIndex);
  for (const label of mesh.userData.groupNames ?? []) result.push(label.length);
  for (const a of [mesh.getIndex(), ...["position", "normal", "uv", "color"].map((k) => mesh.getAttribute(k))]) {
    if (!a) { result.push(-1); continue; }
    result.push(a.count, a.itemSize, a.array.BYTES_PER_ELEMENT, +a.normalized, a.getX(0), ...a.array);
  }
  return result;
}

async function exercise(name, load, invoke) {
  const samples = name === "PLYLoader" ? [ply, points] : [stl, binary()];
  if (!load) {
    const loader = invoke({});
    return samples.flatMap((sample) => inspect(loader.parse(sample)));
  }
  const previous = globalThis.fetch;
  const polyfill = !globalThis.ProgressEvent;
  if (polyfill) globalThis.ProgressEvent = class extends Event {
    constructor(type, info) { super(type); Object.assign(this, info); }
  };
  try {
    const result = [];
    for (const sample of samples) {
      globalThis.fetch = async () => new Response(sample);
      const mesh = await new Promise((done, fail) => {
        const value = invoke({ url: "https://fixtures.invalid/mesh", done, progress: undefined, fail });
        result.push(+(value === undefined));
      });
      result.push(...inspect(mesh));
    }
    return result;
  } finally {
    globalThis.fetch = previous;
    if (polyfill) delete globalThis.ProgressEvent;
  }
}

export const portCases = {};
for (const name of ["PLYLoader", "STLLoader"]) {
  for (const load of [false, true]) {
    const key = name + (load ? ".load" : "");
    portCases[key] = {
      three: async ({ addon }) => {
        const Loader = (await addon(`loaders/${name}.js`))[name];
        return exercise(name, load, (bindings) => load ? new Loader().load(...Object.values(bindings)) : new Loader());
      },
      aura: ({ emit }) => exercise(name, load, (bindings) => emit(key, Object.keys(bindings).join(", "), bindings))
    };
  }
}
