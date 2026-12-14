import ts from "typescript";

const snapshots = {
  AxesHelper: "Literal axis size with the six linear vertex colors.",
  PolarGridHelper: "Literal radius, sectors, rings, divisions and alternating colors. Limit 4096 segments per static snapshot.",
  BoxHelper: "Inline Mesh with a centered single-segment BoxGeometry and default material.",
  CameraHelper: "Inline untransformed PerspectiveCamera with a symmetric frustum, orientation marker and crosshairs.",
  PointLightHelper: "Inline PointLight at the origin with the wireframe sphere.",
  SpotLightHelper: "Inline SpotLight at its initial transform and target, with a finite cone.",
  DirectionalLightHelper: "Inline DirectionalLight with the initial transform, light plane and target ray."
};
export const ports = Object.fromEntries(Object.entries(snapshots).map(([name, description]) => [name, {
  target: "lines.segments", engineImport: "lines",
  note: description + " Bakes a static line snapshot. Rebuild after moving the subject or changing its properties."
}]));

type V = [number, number, number];
type Input = ts.Expression | undefined;
type Args = readonly ts.Expression[];
const absent = (e: Input) => !e || (ts.isIdentifier(e) && e.text === "undefined");
function num(e: Input, fallback: number): number {
  if (absent(e)) return fallback;
  if (e && ts.isNumericLiteral(e)) return Number(e.text);
  return NaN;
}
function tint(e: Input, fallback: string): string {
  if (absent(e)) return fallback;
  if (e && ts.isStringLiteral(e) && /^#[\da-f]{6}$/i.test(e.text)) return e.text;
  const n = num(e, NaN);
  return Number.isInteger(n) && n >= 0 && n < 0x1000000 ? "#" + n.toString(16).padStart(6, "0") : "";
}
function ctor(e: Input, name: string, count: number): Args | null {
  if (!e || !ts.isNewExpression(e) || e.typeArguments || e.expression.getText() !== "THREE." + name) return null;
  const args = e.arguments ?? [];
  return args.length <= count ? args : null;
}

class Stroke {
  readonly positions: number[] = [];
  readonly colors: string[] = [];
  segment(from: V, to: V, color: string, end = color) {
    this.positions.push(...from.map(Math.fround), ...to.map(Math.fround));
    this.colors.push(color, end);
  }
  ring(corners: V[], color: string) {
    corners.forEach((p, i) => this.segment(p, corners[(i + 1) % corners.length]!, color));
  }
  emit() {
    if (!this.positions.length || !this.positions.every(Number.isFinite) || !this.colors.every(Boolean)) return null;
    return `lines.segments(${JSON.stringify({positions: this.positions, colors: this.colors})})`;
  }
}

const origin: V = [0, 0, 0];
function polar(args: Args, stroke: Stroke) {
  const r = num(args[0], 10), spokes = num(args[1], 16), rings = num(args[2], 8), steps = num(args[3], 64);
  if (args.length > 6 || !(r > 0) || ![spokes, rings, steps].every(Number.isSafeInteger) ||
      spokes < 0 || rings < 1 || steps < 3 || spokes + rings * steps > 4096) return null;
  const odd = tint(args[4], "#444444"), even = tint(args[5], "#888888");
  if (!odd || !even) return null;
  const point = (radius: number, t: number): V => [radius * Math.sin(2 * Math.PI * t), 0, radius * Math.cos(2 * Math.PI * t)];
  if (spokes > 1) for (let i = 0; i < spokes; i++) stroke.segment(origin, point(r, i / spokes), i % 2 ? odd : even);
  for (let i = 0; i < rings; i++) {
    const radius = r - r / rings * i;
    stroke.ring(Array.from({length: steps}, (_, j) => point(radius, j / steps)), i % 2 ? odd : even);
  }
  return stroke.emit();
}

function box(args: Args, stroke: Stroke) {
  const mesh = ctor(args[0], "Mesh", 1);
  const dimensions = mesh && ctor(mesh[0], "BoxGeometry", 3);
  if (args.length > 2 || !dimensions) return null;
  const x = num(dimensions[0], 1) / 2, y = num(dimensions[1], 1) / 2, z = num(dimensions[2], 1) / 2;
  if (!(Math.min(x, y, z) > 0)) return null;
  const face = (depth: number): V[] => [[x, y, depth], [-x, y, depth], [-x, -y, depth], [x, -y, depth]];
  const front = face(z), back = face(-z), color = tint(args[1], "#ffff00");
  stroke.ring(front, color);
  stroke.ring(back, color);
  front.forEach((p, i) => stroke.segment(p, back[i]!, color));
  return stroke.emit();
}

function camera(args: Args, stroke: Stroke) {
  const lens = ctor(args[0], "PerspectiveCamera", 4);
  if (args.length !== 1 || !lens) return null;
  const fov = num(lens[0], 50), aspect = num(lens[1], 1), near = num(lens[2], 0.1), far = num(lens[3], 2000);
  if (!(fov > 0 && fov < 180 && aspect > 0 && far > near && near > 0)) return null;
  const scale = Math.tan(fov * Math.PI / 360);
  const vertex = (z: number, x: number, y: number): V => [x * z * scale * aspect, y * z * scale, -z];
  const face = (z: number) => [vertex(z,-1,-1),vertex(z,1,-1),vertex(z,-1,1),vertex(z,1,1)];
  const front = face(near), back = face(far);
  for (const points of [front,back]) stroke.ring([points[0]!,points[1]!,points[3]!,points[2]!], "#ffaa00");
  front.forEach((p, i) => stroke.segment(p, back[i]!, "#ffaa00"));
  front.forEach(p => stroke.segment(origin, p, "#ff0000"));
  stroke.ring([vertex(near,0.7,1.1),vertex(near,-0.7,1.1),vertex(near,0,2)], "#00aaff");
  stroke.segment([0,0,-near], [0,0,-far], "#ffffff");
  stroke.segment(origin, [0,0,-near], "#333333");
  for (const z of [near, far]) {
    stroke.segment(vertex(z,-1,0),vertex(z,1,0),"#333333");
    stroke.segment(vertex(z,0,-1),vertex(z,0,1),"#333333");
  }
  return stroke.emit();
}

function light(name: string, args: Args, stroke: Stroke) {
  const spot = name === "SpotLightHelper", point = name === "PointLightHelper";
  const source = ctor(args[0], name.slice(0, -"Helper".length), spot ? 4 : point ? 3 : 2);
  if (!source || args.length > (spot ? 2 : 3)) return null;
  const tintOfLight = tint(source[0], "#ffffff");
  const color = tint(args[spot ? 1 : 2], tintOfLight);
  const size = spot ? 1 : num(args[1], 1);
  if (!tintOfLight || !(size > 0) || !(num(source[1],1) >= 0) || !(num(source[2],0) >= 0)) return null;
  if (point) {
    // The default low-resolution sphere consists of two triangle fans.
    const equator: V[] = [[-size,0,0], [0,0,size], [size,0,0], [0,0,-size]];
    for (const y of [size, -size]) equator.forEach((p,i) => {
      const next = equator[(i+1)%4]!;
      stroke.ring(y > 0 ? [[0,y,0],p,next] : [next,p,[0,y,0]], color);
    });
    return stroke.emit();
  }
  // At the default light pose the aim and up vectors are collinear.
  // r187 disambiguates roll by adding 1e-4 on Z before normalization.
  const sine = 1 / Math.hypot(1, 1e-4), cosine = sine * 1e-4;
  const world = (x: number, y: number, z: number): V => [x, 1 + y * cosine - z * sine, y * sine + z * cosine];
  if (!spot) {
    stroke.ring([world(-size,size,0),world(size,size,0),world(size,-size,0),world(-size,-size,0)],color);
    stroke.segment(world(0,0,0),world(0,0,1),color);
  } else {
    const angle = num(source[3], Math.PI / 3), distance = num(source[2],0) || 1000;
    if (!(angle > 0 && angle < Math.PI / 2)) return null;
    const r = distance * Math.tan(angle);
    for (const end of [[0,0],[r,0],[-r,0],[0,r],[0,-r]]) stroke.segment(world(0,0,0),world(end[0]!,end[1]!,distance),color);
    stroke.ring(Array.from({length:32},(_, i) => world(r * Math.cos(i * Math.PI / 16),r * Math.sin(i * Math.PI / 16),distance)),color);
  }
  return stroke.emit();
}

export function emitPort(name: string, raw: string): string | null {
  if (!Object.hasOwn(ports, name)) return null;
  const file = ts.createSourceFile("helper.ts", `f(${raw})`, ts.ScriptTarget.Latest, true);
  const stmt = file.statements[0];
  if ((file as ts.SourceFile & { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.length ||
      file.statements.length !== 1 || !stmt || !ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression) ||
      stmt.expression.end !== file.end || stmt.expression.expression.getText() !== "f") return null;
  const args = stmt.expression.arguments;
  const stroke = new Stroke();
  if (name === "AxesHelper") {
    const r = num(args[0], 1);
    if (args.length > 1 || !(r > 0)) return null;
    stroke.segment(origin,[r,0,0],"#ff0000","color(srgb-linear 1 0.6 0)");
    stroke.segment(origin,[0,r,0],"#00ff00","color(srgb-linear 0.6 1 0)");
    stroke.segment(origin,[0,0,r],"#0000ff","color(srgb-linear 0 0.6 1)");
    return stroke.emit();
  }
  if (name === "PolarGridHelper") return polar(args, stroke);
  if (name === "BoxHelper") return box(args, stroke);
  if (name === "CameraHelper") return camera(args, stroke);
  return light(name, args, stroke);
}
