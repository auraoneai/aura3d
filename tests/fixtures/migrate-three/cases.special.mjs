// Snapshot constructor fields from independent source objects and the emitted
// native specs. Shader selection checks do not qualify device pixels.
function materialPair(name, samples, fromSource, fromSpec) {
  return {
    three: async ({ THREE }) => samples.flatMap(opts => {
      const m = new THREE[name](opts);
      return [m.side, +m.depthWrite, +m.depthTest, +m.colorWrite, +(m.wireframe ?? false), +m.transparent, ...fromSource(m)];
    }),
    aura: async ({ emit }) => samples.flatMap(opts => {
      const { custom: m } = emit(name, JSON.stringify(opts));
      if (!m.glsl?.fragment || !m.wgsl?.fragment) throw new Error("Missing shader pair");
      return [["front","back","double"].indexOf(m.side ?? "front"), +(m.depthWrite ?? !m.transparent),
        +(m.depthTest ?? true), +(m.colorWrite ?? true), +(m.wireframe ?? false), +(m.transparent ?? false), ...fromSpec(m)];
    })
  };
}
const coefficients = Array.from({length: 27}, (_, i) => (i - 12) / 16);
const receiver = { depthWrite: false, fog: false };
export const portCases = {
  LightProbe: {
    three: async ({THREE}) => [new THREE.LightProbe(), new THREE.LightProbe(undefined, 0),
      new THREE.LightProbe(new THREE.SphericalHarmonics3().fromArray(coefficients), 2.5)]
      .flatMap(l => [...l.position.toArray(), l.intensity, ...l.sh.toArray()]),
    aura: async ({emit}) => ["", "undefined, 0", `new THREE.SphericalHarmonics3().fromArray(${JSON.stringify(coefficients)}), 2.5`]
      .flatMap(args => {
        const l = emit("LightProbe", args).toJSON();
        if (l.light !== "probe") throw new Error("Expected probe");
        return [...l.position, l.intensity, ...l.sh];
      })
  },
  MeshDepthMaterial: materialPair("MeshDepthMaterial", [{}, {side: 1, wireframe: true, depthWrite: false},
    {side: 2, depthPacking: 3200, colorWrite: false, depthTest: false}],
    m => [+m.isMeshDepthMaterial, m.depthPacking === 3200 ? 1 : 0],
    m => [+m.glsl.fragment.includes("0.5 - 0.5 * clipZW.x / clipZW.y"), +m.wgsl.fragment.includes("1.0 - zw.x / zw.y")]),
  MeshToonMaterial: materialPair("MeshToonMaterial", [{}, {color: 0x801aff, side: 2, fog: false, wireframe: true},
    {color: "#ab8010", emissive: 0x110057, emissiveIntensity: 1.5, transparent: true, opacity: 0.35, depthWrite: false}],
    m => [...m.color.toArray(), ...m.emissive.toArray(), m.emissiveIntensity, m.opacity, +m.fog],
    m => {
      if (![m.glsl, m.wgsl].every(s => s.fragment.includes("clSoftThreshold(dot(N, L)"))) throw new Error("Unexpected toon curve");
      const u = m.uniforms;
      return [...u.clColor.value, ...(u.clEmissive?.value ?? [0,0,0]), u.clEmissiveIntensity?.value ?? 1, u.clOpacity.value, +(m.fog ?? false)];
    }),
  ShadowMaterial: materialPair("ShadowMaterial", [receiver, {...receiver, side: 2, color: 0x112277, opacity: 0.6},
    {...receiver, color: "#c07a20", depthTest: false, opacity: 0}],
    m => [...m.color.toArray(), m.opacity, +m.fog],
    m => [...m.uniforms.shadowColor.value, m.uniforms.shadowOpacity.value, +(m.fog ?? false)])
};
