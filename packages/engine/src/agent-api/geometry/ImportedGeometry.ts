import type { AuraCustomGeometrySpec, AuraGeometryGroupSpec } from "../RootGeometry.js";

type V = [number, number, number];
const { PI, cos, sin } = Math;
const turn = PI * 2;

function unit([x, y, z]: V): V {
  const length = Math.hypot(x, y, z) || 1;
  return [x / length, y / length, z / length];
}

function cross([a, b, c]: V, [x, y, z]: V): V {
  return [b * z - c * y, c * x - a * z, a * y - b * x];
}

// Preserve the source's vertex order, duplicate seams and material ranges. In
// particular, the display quality setting must never resample imported data.
class Surface {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];
  readonly groups: AuraGeometryGroupSpec[] = [];

  vertex(position: V, normal: V, u: number, v: number): void {
    this.positions.push(...position);
    this.normals.push(...normal);
    this.uvs.push(u, v);
  }

  grid(columns: number, rows: number, sample: (u: number, v: number, y: number, x: number) => void,
    cell?: (a: number, down: number, y: number) => void): void {
    if (![columns, rows].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new RangeError("Expected positive integer segment counts.");
    }
    const offset = this.positions.length / 3;
    for (let y = 0; y <= rows; y++) {
      for (let x = 0; x <= columns; x++) {
        sample(x / columns, y / rows, y, x);
        if (x === columns || y === rows) continue;
        const a = offset + y * (columns + 1) + x;
        const down = a + columns + 1;
        if (cell) cell(a, down, y);
        else this.indices.push(a, down, a + 1, down, down + 1, a + 1);
      }
    }
  }

  group(materialIndex: number): void {
    const previous = this.groups.at(-1);
    const start = previous ? previous.start + previous.count : 0;
    this.groups.push({ start, count: this.indices.length - start, materialIndex });
  }

  finish(): AuraCustomGeometrySpec {
    return {
      kind: "aura-custom-geometry",
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      uvs: new Float32Array(this.uvs),
      indices: this.indices.some(i => i >= 65535) ? new Uint32Array(this.indices) : new Uint16Array(this.indices),
      ...(this.groups.length ? { groups: this.groups } : {})
    };
  }
}

function plane(width = 1, height = 1, columns = 1, rows = 1): AuraCustomGeometrySpec {
  const mesh = new Surface();
  mesh.grid(columns, rows, (u, v) => {
    mesh.vertex([(u - 0.5) * width, (0.5 - v) * height, 0], [0, 0, 1], u, 1 - v);
  });
  return mesh.finish();
}

function box(width = 1, height = 1, depth = 1, nx = 1, ny = 1, nz = 1): AuraCustomGeometrySpec {
  const mesh = new Surface();
  const size: V = [width, height, depth];
  const segments: V = [nx, ny, nz];
  for (const axis of [0, 1, 2] as const) {
    const horizontal = axis === 0 ? 2 : 0;
    const vertical = axis === 1 ? 2 : 1;
    for (const side of [1, -1]) {
      mesh.grid(segments[horizontal], segments[vertical], (u, v) => {
        const p: V = [0, 0, 0];
        const n: V = [0, 0, 0];
        p[axis] = side * size[axis] / 2;
        n[axis] = p[axis] > 0 ? 1 : -1;
        p[horizontal] = (u - 0.5) * size[horizontal] * (axis === 0 ? -side : axis === 1 ? 1 : side);
        p[vertical] = (v - 0.5) * size[vertical] * (axis === 1 ? side : -1);
        mesh.vertex(p, n, u, 1 - v);
      });
      mesh.group(mesh.groups.length);
    }
  }
  return mesh.finish();
}

function sphere(radius = 1, columns = 32, rows = 16, start = 0, sweep = turn, polar = 0, span = PI): AuraCustomGeometrySpec {
  const mesh = new Surface();
  columns = Math.max(3, columns);
  rows = Math.max(2, rows);
  const south = polar + span >= PI;
  mesh.grid(columns, rows, (u, v, row) => {
    const y = radius * cos(polar + span * v);
    const r = Math.sqrt(radius ** 2 - y ** 2);
    const angle = start + u * sweep;
    const p: V = [-r * cos(angle), y, r * sin(angle)];
    const offset = row === 0 && polar === 0 ? 0.5 : row === rows && south ? -0.5 : 0;
    mesh.vertex(p, unit(p), u + offset / columns, 1 - v);
  }, (a, b, row) => {
    if (row || polar > 0) mesh.indices.push(a + 1, a, b + 1);
    if (row < rows - 1 || !south) mesh.indices.push(a, b, b + 1);
  });
  return mesh.finish();
}

function cylinder(top = 1, bottom = 1, height = 1, sides = 32, rows = 1, open = false, start = 0, sweep = turn): AuraCustomGeometrySpec {
  const mesh = new Surface();
  mesh.grid(sides, rows, (u, v) => {
    const r = top + (bottom - top) * v;
    const x = sin(start + sweep * u);
    const z = cos(start + sweep * u);
    mesh.vertex([r * x, height * (0.5 - v), r * z], unit([x, (bottom - top) / height, z]), u, 1 - v);
  }, () => { /* cylinder faces are column-major */ });
  for (let i = 0; i < sides; i++) {
    for (let j = 0; j < rows; j++) {
      const a = i + j * (sides + 1);
      const b = a + sides + 1;
      if (top > 0 || j > 0) mesh.indices.push(a, b, a + 1);
      if (bottom > 0 || j < rows - 1) mesh.indices.push(b, b + 1, a + 1);
    }
  }
  mesh.group(0);
  if (!open) for (const sign of [1, -1]) {
    const r = sign > 0 ? top : bottom;
    if (r <= 0) continue;
    const center = mesh.positions.length / 3;
    const y = sign * height / 2;
    for (let i = 0; i < sides; i++) mesh.vertex([0, y, 0], [0, sign, 0], 0.5, 0.5);
    for (let i = 0; i <= sides; i++) {
      const angle = start + i / sides * sweep;
      mesh.vertex([r * sin(angle), y, r * cos(angle)], [0, sign, 0], (1 + cos(angle)) / 2, (1 + sign * sin(angle)) / 2);
      if (i === sides) break;
      const rim = center + sides + i;
      mesh.indices.push(sign > 0 ? rim : rim + 1, sign > 0 ? rim + 1 : rim, center + i);
    }
    mesh.group(sign > 0 ? 1 : 2);
  }
  return mesh.finish();
}

function capsule(radius = 1, height = 1, cap = 4, sides = 8, body = 1): AuraCustomGeometrySpec {
  const mesh = new Surface();
  cap = Math.max(1, cap);
  sides = Math.max(3, sides);
  body = Math.max(1, body);
  const rows = cap * 2 + body;
  mesh.grid(sides, rows, (u, _, row) => {
    const middle = Math.min(body, Math.max(0, row - cap));
    const latitude = (row - cap - middle) / cap * PI / 2;
    const r = radius * cos(latitude);
    const normal: V = [-r * cos(turn * u), radius * sin(latitude), r * sin(turn * u)];
    const h = middle / body * height;
    const v = (h + radius * (latitude + PI / 2)) / (height + PI * radius);
    mesh.vertex([normal[0], normal[1] + h - height / 2, normal[2]], unit(normal),
      u + (row === 0 ? 0.5 : row === rows ? -0.5 : 0) / sides, v);
  }, (a, b) => mesh.indices.push(a, a + 1, b, a + 1, b + 1, b));
  return mesh.finish();
}

function torus(radius = 1, tube = 0.4, sides = 12, loops = 48, arc = turn, start = 0, sweep = turn): AuraCustomGeometrySpec {
  const mesh = new Surface();
  mesh.grid(loops, sides, (u, v) => {
    const x = cos(u * arc);
    const y = sin(u * arc);
    const dr = tube * cos(start + v * sweep);
    const z = tube * sin(start + v * sweep);
    mesh.vertex([(radius + dr) * x, (radius + dr) * y, z], unit([dr * x, dr * y, z]), u, v);
  }, (a, b) => mesh.indices.push(b, a, b + 1, a, a + 1, b + 1));
  return mesh.finish();
}

function torusKnot(radius = 1, tube = 0.4, loops = 64, sides = 8, p = 2, q = 3): AuraCustomGeometrySpec {
  const mesh = new Surface();
  const center = (t: number): V => {
    const r = radius * (1 + cos(q / p * t) / 2);
    return [r * cos(t), r * sin(t), radius * sin(q / p * t) / 2];
  };
  let origin: V, binormal: V, normal: V;
  mesh.grid(sides, loops, (v, u, _, column) => {
    if (!column) {
      const t = u * p * turn;
      origin = center(t);
      const [x, y, z] = center(t + 0.01);
      const tangent: V = [x - origin[0], y - origin[1], z - origin[2]];
      binormal = unit(cross(tangent, origin));
      normal = unit(cross(binormal, tangent));
    }
    const displacement = (i: 0 | 1 | 2) => tube * (sin(v * turn) * binormal[i] - cos(v * turn) * normal[i]);
    const delta: V = [displacement(0), displacement(1), displacement(2)];
    mesh.vertex([origin[0] + delta[0], origin[1] + delta[1], origin[2] + delta[2]], unit(delta), u, v);
  });
  return mesh.finish();
}

function lathe(points: readonly { x: number; y: number }[] = [{ x: 0, y: -0.5 }, { x: 0.5, y: 0 }, { x: 0, y: 0.5 }],
  sides = 12, start = 0, sweep = turn): AuraCustomGeometrySpec {
  const mesh = new Surface();
  const last = points.length - 1;
  mesh.grid(last, sides, (v, u, _, i) => {
    const angle = start + u * Math.max(0, Math.min(turn, sweep));
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(last, i + 1)]!;
    const point = points[i]!;
    const [radial, up] = unit([b.y - a.y, a.x - b.x, 0]);
    mesh.vertex([point.x * sin(angle), point.y, point.x * cos(angle)], [radial * sin(angle), up, radial * cos(angle)], u, v);
  }, (a, b) => mesh.indices.push(a, b, a + 1, b + 1, a + 1, b));
  return mesh.finish();
}

function mix(a: V, b: V, t: number): V {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// A triangle straddling the longitude seam needs a separate UV for each
// side. Keep the unindexed topology, even when neighboring positions match.
function facet(mesh: Surface, a: V, b: V, c: V, smooth: boolean): void {
  const longitude = Math.atan2(a[2] + b[2] + c[2], -(a[0] + b[0] + c[0]));
  const face = [a, b, c];
  const u = face.map(([x, , z]) => {
    if (x === 0 && z === 0) return longitude / turn + 0.5;
    const value = Math.atan2(z, -x) / turn + 0.5;
    return longitude < 0 && value === 1 ? 0 : value;
  });
  const wraps = Math.min(...u) < 0.1 && Math.max(...u) > 0.9;
  const difference = (v: V, w: V): V => [
    Math.fround(v[0]) - Math.fround(w[0]), Math.fround(v[1]) - Math.fround(w[1]), Math.fround(v[2]) - Math.fround(w[2])
  ];
  const flat = unit(cross(difference(c, b), difference(a, b)));
  face.forEach((point, i) => {
    const [x, y, z] = point;
    const v = 0.5 + Math.atan2(y, Math.hypot(x, z)) / PI;
    const s = u[i]!;
    mesh.vertex(point, smooth ? unit(point) : flat, wraps && s < 0.2 ? s + 1 : s, v);
  });
}

function polyhedron(vertices: readonly number[], indices: readonly number[], radius = 1, detail = 0): AuraCustomGeometrySpec {
  if (!Number.isSafeInteger(detail) || detail < 0 || vertices.length % 3 || indices.length % 3 ||
      indices.some(i => !Number.isInteger(i) || i < 0 || i >= vertices.length / 3)) {
    throw new RangeError("Expected complete xyz positions, triangle indices in range and nonnegative integer detail.");
  }
  const mesh = new Surface();
  const n = detail + 1;
  const point = (k: number): V => {
    const i = indices[k]! * 3;
    return [vertices[i]!, vertices[i + 1]!, vertices[i + 2]!];
  };
  for (let k = 0; k < indices.length; k += 3) {
    const a = point(k), b = point(k + 1), c = point(k + 2);
    // Project successive rows of the triangular lattice onto the sphere.
    const row = (i: number): V[] => {
      const left = mix(a, c, i / n), right = mix(b, c, i / n);
      return Array.from({ length: n - i + 1 }, (_, j) => {
        const [x, y, z] = unit(i === n ? left : mix(left, right, j / (n - i)));
        return [radius * x, radius * y, radius * z];
      });
    };
    let current = row(0);
    for (let i = 1; i <= n; i++) {
      const next = row(i);
      for (let j = 0; j < next.length; j++) {
        facet(mesh, current[j + 1]!, next[j]!, current[j]!, detail > 0);
        if (j + 1 < next.length) facet(mesh, current[j + 1]!, next[j + 1]!, next[j]!, true);
      }
      current = next;
    }
  }
  return mesh.finish();
}

function solid(vertices: V[], faces: number[][]) {
  const triangles = faces.flatMap(face => face.slice(2).flatMap((index, i) => [face[0]!, face[i + 1]!, index]));
  return (radius = 1, detail = 0): AuraCustomGeometrySpec => polyhedron(vertices.flat(), triangles, radius, detail);
}

const phi = (1 + Math.sqrt(5)) / 2;
const inv = 1 / phi;
const tetrahedron = solid([
  [1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]
], [[2, 1, 0], [0, 3, 2], [1, 3, 0], [2, 3, 1]]);
const octahedron = solid([
  [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]
], [[0, 2, 4, 3, 5, 2], [1, 2, 5, 3, 4, 2]]);
const icosahedron = solid([
  [-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0],
  [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi],
  [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]
], [
  [0, 11, 5, 1, 7, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4, 2, 6, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]
]);
const dodecahedron = solid([
  [-1, -1, -1], [-1, -1, 1], [-1, 1, -1], [-1, 1, 1], [1, -1, -1], [1, -1, 1], [1, 1, -1], [1, 1, 1],
  [0, -inv, -phi], [0, -inv, phi], [0, inv, -phi], [0, inv, phi],
  [-inv, -phi, 0], [-inv, phi, 0], [inv, -phi, 0], [inv, phi, 0],
  [-phi, 0, -inv], [phi, 0, -inv], [-phi, 0, inv], [phi, 0, inv]
], [
  [3, 11, 7, 15, 13], [7, 19, 17, 6, 15], [17, 4, 8, 10, 6], [8, 0, 16, 2, 10],
  [0, 12, 1, 18, 16], [6, 10, 2, 13, 15], [2, 16, 18, 3, 13], [18, 1, 9, 11, 3],
  [4, 14, 12, 0, 8], [11, 9, 5, 19, 7], [19, 5, 14, 4, 17], [1, 12, 14, 5, 9]
]);

/** Fixed-layout procedural geometry for imported meshes. Pass the result to geometry.custom. */
export const importedGeometry = { box, plane, sphere, cylinder, capsule, torus, torusKnot, lathe, polyhedron, tetrahedron, octahedron, icosahedron, dodecahedron };
