// Derive probes from the actual submitted WGSL. Never alter the display
// module, bind a synthetic light or substitute an analytic visibility value.
const splitCall = "let visibility = a3dSampleSplit(world, n, l, frag, sun);";
const fragmentEntry = /@fragment fn fs_main\(input: FragmentInput, @builtin\(front_facing\) frontFacing: bool\) -> (?:@location\(0\) )?(\w+) \{/;

export function isForward(vertex, fragment) {
  return vertex?.includes("output.worldPosition = world.xyz;") &&
    fragment?.includes("let color = select(litColor,") && fragmentEntry.test(fragment) &&
    !fragment.includes("material.sceneGuide") && !fragment.includes("let velocity =");
}

function fogProbe(fragment) {
  // Sample each depth on the optical axis. The PRD-07 path may use radial
  // distance or eye depth, so both inputs must describe the same point.
  if (fragment.includes("fn a3dPrd07FogAmount(")) return `
    let b04Forward = -vec3f(frame.view[0].z, frame.view[1].z, frame.view[2].z);
    let b04Fog = a3dPrd07FogAmount(frame.cameraPositionNear.xyz + b04Forward * b04Depth, b04Depth);`;
  const exp = fragment.match(/let fogDensity = material\.fogParams\.z;\s+let fogDistance = fogDensity \* fogDepth;\s+let fogAmount = [^;]+;/);
  if (!exp) throw new Error("B04 missing submitted fog shader");
  return exp[0].replace("fogDepth;", "b04Depth;").replace("let fogAmount", "let b04Fog");
}

export function probeModules(vertex, fragment, role) {
  if (!isForward(vertex,fragment) || !["receiver","tree","blade","roots"].includes(role)) {
    throw new Error("Unsupported B04 forward shader");
  }
  const roots = role === "roots";
  const origin = role === "tree" || roots;
  if (origin) {
    if (!vertex.includes("instance3: vec4f")) throw new Error("B04 requires instanced tree and root draws");
    const varying = vertex.match(/struct VertexOutput\s*\{([^}]*)\}/)?.[1];
    const location = Array.from({ length: 16 }, (_,i) => i).find(i => !varying?.includes("@location("+i+")"));
    if (!varying || location === undefined) throw new Error("No free B04 pivot varying");
    const field = ` @location(${location}) @interpolate(flat) b04Origin: vec3f, `;
    vertex = vertex.replace("struct VertexOutput {", "struct VertexOutput {" + field)
      .replace("return output;", "output.b04Origin = (material.model * instanceMatrix[3]).xyz;\n  return output;");
    fragment = fragment.replace("struct FragmentInput {", "struct FragmentInput {" + field);
  }
  if (roots) {
    vertex = vertex.replace("@vertex fn vs_main(", "@vertex fn vs_main(@builtin(instance_index) b04Index: u32, ")
      .replace("return output;", `
  let b04Pixel = vec2f(f32(b04Index % 512u), f32(b04Index / 512u)) + 0.5;
  output.position = select(vec4f(2.,2.,2.,1.),
    vec4f(b04Pixel.x / 256. - 1., 1. - b04Pixel.y / 128., 0., 1.),
    length(position) < 0.000001);
  return output;`);
  }
  let output;
  if (role === "receiver") {
    if (!fragment.includes(splitCall)) throw new Error("B04 missing submitted cascade sampler");
    fragment = fragment.replace("fn a3dCascadeVisibility(", `var<private> b04Visibility: vec2f = vec2f(-1.0);
fn a3dCascadeVisibility(`).replace(splitCall, `${splitCall}
  let b04Saved = a3dSplit;
  a3dSplit = 0u;
  b04Visibility.x = a3dSampleSplit(world, n, l, frag, sun);
  a3dSplit = 1u;
  b04Visibility.y = a3dSampleSplit(world, n, l, frag, sun);
  a3dSplit = b04Saved;`);
    output = `let b04Depth = f32(u32(input.position.x) % 5u) * 20.;
  ${fogProbe(fragment)}
  return vec4f(b04Visibility, 1.0 - b04Fog, 1.0);`;
  } else if (roots) {
    output = "return B04Roots(vec4f(input.worldPosition,1.),vec4f(input.b04Origin,1.));";
  } else output = role === "tree" ? "return vec4f(input.b04Origin,2.);" : "return vec4f(0.,0.,0.,3.);";

  // Retain alpha discard, texture use and visibility side effects from the
  // submitted fragment. Its own color and optional guide outputs are ignored.
  fragment = fragment.replace(fragmentEntry, "fn b04Display(input: FragmentInput, frontFacing: bool) -> $1 {") + `
${roots ? "struct B04Roots { @location(0) world: vec4f, @location(1) origin: vec4f }" : ""}
@fragment fn fs_main(input: FragmentInput, @builtin(front_facing) frontFacing: bool) -> ${roots ? "B04Roots" : "@location(0) vec4f"} {
  let b04DisplayResult = b04Display(input, frontFacing);
  ${output}
}
`;
  return { vertex, fragment };
}
