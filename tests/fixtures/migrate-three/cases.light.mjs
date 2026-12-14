// Compare constructor state, including the omitted arguments that otherwise
// inherit different Aura defaults. The custom material path reads actual
// linear shader uniforms. This is not a pixel or mutable-object comparison.
const argsText = args => args.map(value => value === undefined ? "undefined" : JSON.stringify(value)).join(", ");
const hex = value => parseInt(value.slice(1), 16);
function pair(name, samples, readThree, readAura) {
  return {
    three: async ({ THREE }) => samples.flatMap(args => readThree(new THREE[name](...args))),
    aura: async ({ emit }) => samples.flatMap(args => readAura(emit(name, argsText(args))))
  };
}
const lightCases = {
  AmbientLight: [[0x3c80ff, 0.25], ["#d40", 0]],
  HemisphereLight: [[0x335588, 0xff4010, 1.6], [0x084024, undefined, 0]],
  DirectionalLight: [[0x778eca, 2], [0x1234, 0]],
  PointLight: [[0x33ab99, 3, 12.5, 1.6], [0, 0, 0, 0]],
  SpotLight: [[0x90bbf0, 4.8, 16, 0.5, 0.7, 1.75], [0x0a0a0a, 0, 0, 0.25, 0, 0]],
  RectAreaLight: [[0xaca055, 3, 1.25, 4.75], [0x172aff, 0, undefined, 5]]
};
const lights = Object.entries(lightCases).map(([name, samples]) => [
  name,
  pair(name, [[], ...samples], l => [
    l.color.getHex(), l.intensity,
    ...(l.isAmbientLight ? [] : l.position.toArray()),
    ...(l.target ? l.target.position.toArray() : []),
    ...(l.isHemisphereLight ? [l.groundColor.getHex()] : []),
    ...(l.isPointLight || l.isSpotLight ? [l.distance, l.decay] : []),
    ...(l.isSpotLight ? [l.angle, l.penumbra] : []),
    ...(l.isRectAreaLight ? [l.width, l.height, 0, 0, -1] : []),
    Number(l.castShadow)
  ], builder => {
    const l = builder.toJSON();
    if (l.light !== name.replace("Light", "").replace("Area", "").toLowerCase() || l.ignoredOptions?.length) {
      throw new Error("Wrong light or discarded arguments for " + name);
    }
    return [hex(l.color), l.intensity, ...(l.position ?? []),
      ...(l.light === "rect" ? [] : l.target ?? []),
      ...(l.light === "hemisphere" ? [hex(l.groundColor)] : []),
      ...(["point", "spot"].includes(l.light) ? [l.distance, l.decay] : []),
      ...(l.light === "spot" ? [l.angle, l.penumbra] : []),
      ...(l.light === "rect" ? [l.width, l.height, ...l.target] : []),
      Number(l.shadow ?? false)];
  })
]);

const side = value => ["front", "back", "double"].indexOf(value ?? "front");
const renderThree = m => [m.side, +m.depthTest, +m.depthWrite, +m.colorWrite, +m.wireframe];
const renderAura = m => [m.doubleSided ? 2 : side(m.side), +(m.depthTest ?? true), +(m.depthWrite ?? true),
  +(m.colorWrite ?? true), +(m.wireframe ?? false)];
const renderState = { side: 2, wireframe: true, depthTest: false, colorWrite: false, depthWrite: false };
const classic = ["MeshBasicMaterial", "MeshLambertMaterial", "MeshPhongMaterial"].map(name => {
  const lit = name !== "MeshBasicMaterial";
  const phong = name === "MeshPhongMaterial";
  return [name, pair(name, [[], [{ color: 0x71b53c, fog: false, ...renderState }],
    [{ color: 0x630bad, transparent: true, opacity: 0.35, depthWrite: false,
      ...(lit && { emissive: 0x1271ef, emissiveIntensity: 1.25 }),
      ...(phong && { specular: 0xcfcfee, shininess: 12.75 }) }]],
    m => [...renderThree(m), ...m.color.toArray(), m.opacity, +m.transparent, +m.fog,
      ...(lit ? [...m.emissive.toArray(), m.emissiveIntensity] : []),
      ...(phong ? [...m.specular.toArray(), m.shininess] : [])],
    ({ custom: m }) => {
      const u = m.uniforms;
      return [...renderAura(m), ...u.clColor.value, u.clOpacity.value, +(m.transparent ?? false), +(m.fog ?? false),
        ...(lit ? [...(u.clEmissive?.value ?? [0, 0, 0]), u.clEmissiveIntensity?.value ?? 1] : []),
        ...(phong ? [...u.clSpecular.value, u.clShininess.value] : [])];
    })];
});
const pbr = ["MeshStandardMaterial", "MeshPhysicalMaterial"].map(name => {
  const physical = name === "MeshPhysicalMaterial";
  return [name, pair(name, [[], [{ color: 0x242404, roughness: 0.34, metalness: 0.7, ...renderState }],
    [{ color: 0xfbfcfd, side: 1, emissive: 0xcacbcd, emissiveIntensity: 2.5, transparent: true, opacity: 0.6,
      ...(physical && { clearcoat: 0.7, clearcoatRoughness: 0.6, ior: 1.45, transmission: 0.55, thickness: 0.3 }) }]],
    m => [...renderThree(m), m.color.getHex(), m.roughness, m.metalness, m.emissive.getHex(), m.emissiveIntensity, +m.transparent, m.opacity,
      ...(physical ? [m.clearcoat, m.clearcoatRoughness, m.ior, m.transmission, m.thickness] : [])],
    m => [...renderAura(m), hex(m.color), m.roughness, m.metallic, hex(m.emissive ?? "#000000"), m.emissiveIntensity ?? 1,
      +(m.alphaMode === "blend"), m.opacity ?? 1, ...(physical ? [m.clearcoat ?? 0, m.clearcoatRoughness ?? 0,
        m.ior ?? 1.5, m.transmission ?? 0, m.thickness ?? 0] : [])])];
});

export const portCases = {
  ...Object.fromEntries([...lights, ...classic, ...pbr]),
  MeshNormalMaterial: pair("MeshNormalMaterial", [[], [renderState], [{ side: 1, depthWrite: false }]],
    renderThree, m => renderAura(m.custom)),
  Fog: pair("Fog", [[], [0x26482a, 2, 80], ["#eac", undefined, 45]],
    f => [f.color.getHex(), f.near, f.far, +f.isFog],
    b => { const f = b.toJSON(); return [hex(f.color), f.near, f.far, +(f.mode === "linear")]; }),
  FogExp2: pair("FogExp2", [[], [0xdab275, 0.035], [0xffaabb, 0]],
    f => [f.color.getHex(), f.density, +f.isFogExp2],
    b => { const f = b.toJSON(); return [hex(f.color), f.density, +(f.mode === "exp2")]; })
};
