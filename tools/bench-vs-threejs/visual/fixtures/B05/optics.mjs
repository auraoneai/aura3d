// Comparator-only water illumination. Both isolation controls use the
// identical shader and geometry, changing only one scalar uniform.
export function applyWaterOptics(material, scene, clock, stage) {
  const shelf = scene.nodes.find(node => node.name === "shelf");
  const ocean = scene.water.find(body => body.kind === "ocean");
  if (!shelf || !ocean || !["surface", "receiver"].includes(stage)) throw new Error("Missing B05 optical receiver");
  const [x, y, z] = shelf.position;
  const [w, h, d] = shelf.size;
  const surface = stage === "surface";
  const enabled = scene.waterIsolation !== (surface ? "no-shore" : "no-caustics");
  const scalar = v => {
    if (!Number.isFinite(v)) throw new Error("Invalid B05 optics parameter");
    return v.toExponential(10);
  };
  // For a nearly horizontal refractive surface the first-order horizontal
  // ray displacement at depth h is h*(1-1/ior)*grad(height). Its Jacobian
  // controls the concentration of refracted light on the submerged geometry.
  const curvature = ocean.waves.map(({ directionDeg, wavelength, steepness, speed }) => {
    const k = Math.PI*2 / wavelength, a = directionDeg*Math.PI/180;
    return `{
      vec2 direction = vec2(${scalar(Math.cos(a))}, ${scalar(Math.sin(a))});
      float phase = ${scalar(k)} * dot(direction, b05XZ) - ${scalar(speed*Math.sqrt(9.81*k))} * b05Clock;
      b05J -= b05Bend * ${scalar(k*steepness)} * sin(phase) * outerProduct(direction, direction);
    }`;
  }).join("\n");
  const effect = surface ? `
    vec2 b05Range = abs(b05World.xz - vec2(${scalar(x)}, ${scalar(z)})) - vec2(${scalar(w/2)}, ${scalar(d/2)});
    float b05Depth = b05World.y - ${scalar(y+h/2)};
    float b05Band = (max(b05Range.x,b05Range.y) <= 0.0 && b05Depth > 0.001)
      ? 1.0 - smoothstep(0.0, 0.18, b05Depth) : 0.0;
    float b05Lace = 0.65 + 0.35 * sin(13.0*b05World.x + b05Clock) * cos(7.0*b05World.z - b05Clock);
    outgoingLight = mix(outgoingLight, vec3(1.0), b05Gain*smoothstep(0.32,0.62,b05Band*b05Lace));`
  : `
    float b05Depth = max(0.0,-b05World.y);
    float b05Bend = b05Depth * (1.0 - 1.0/1.333);
    // Sun altitude is 35 degrees. Project along its refracted direction.
    float b05Angle = asin(cos(radians(35.0))/1.333);
    vec2 b05XZ = b05World.xz + b05Depth*tan(b05Angle)*normalize(vec2(1.0));
    mat2 b05J = mat2(1.0);
    ${curvature}
    float b05GainAtPoint = max(0.0, 1.0/max(0.1,abs(determinant(b05J))) - 1.0);
    outgoingLight *= 1.0 + b05Gain * b05GainAtPoint * exp(-0.15*b05Depth);`;
  material.customProgramCacheKey = () => "B05-optics-" + stage;
  material.onBeforeCompile = shader => {
    // The diagnostic integer mask pass shares this callback but has no
    // outgoing light and must keep its original geometry-only program.
    if (!shader.fragmentShader.includes("#include <opaque_fragment>")) {
      if (shader.fragmentShader.includes("projectedId")) return;
      throw new Error("Missing control water output stage");
    }
    if (!shader.vertexShader.includes("#include <project_vertex>")) throw new Error("Missing control water vertex stage");
    shader.uniforms.b05Clock = clock;
    shader.uniforms.b05Gain = { value: enabled ? 1 : 0 };
    shader.vertexShader = "varying vec3 b05World;\n" + shader.vertexShader.replace("#include <project_vertex>",
      "b05World = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#include <project_vertex>");
    shader.fragmentShader = "varying vec3 b05World;\nuniform float b05Clock, b05Gain;\n" +
      shader.fragmentShader.replace("#include <opaque_fragment>", effect + "\n#include <opaque_fragment>");
  };
}
