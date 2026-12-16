export interface VrNode { kind: string; name?: string; fields: Record<string, VrValue> }
export type VrValue = number | string | boolean | number[] | VrNode | VrNode[] | null;
export const asNode = (v: VrValue | undefined): VrNode | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
export const asNums = (v: VrValue | undefined, fallback: number[]): number[] =>
  Array.isArray(v) && v.every(n => typeof n === "number") ? v as number[] : fallback;

export interface VrmlMeshData {
  positions: number[];
  indices: number[];
  normals?: number[];
  texcoords?: number[];
  colors?: number[];
  mode?: 0 | 1 | 4;
}

/** Ear-clipping triangulation for planar / nearly-planar 3D polygons (supports concave VRML `convex FALSE` faces). */
function triangulateConcaveFace(face: readonly number[], positions: readonly number[], ccw: boolean): [number, number, number][] {
  if (face.length < 3) return [];
  if (face.length === 3) return [ccw ? [face[0]!, face[1]!, face[2]!] : [face[0]!, face[2]!, face[1]!]];
  // Newell normal to pick the best 2D projection plane
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < face.length; i++) {
    const a = face[i]! * 3, b = face[(i + 1) % face.length]! * 3;
    const ax = positions[a]!, ay = positions[a + 1]!, az = positions[a + 2]!;
    const bx = positions[b]!, by = positions[b + 1]!, bz = positions[b + 2]!;
    nx += (ay - by) * (az + bz);
    ny += (az - bz) * (ax + bx);
    nz += (ax - bx) * (ay + by);
  }
  const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
  const [uAxis, vAxis, flip] = az >= ax && az >= ay
    ? [0, 1, nz < 0]
    : ax >= ay
      ? [1, 2, nx < 0]
      : [2, 0, ny < 0];
  const pts = face.map((idx) => [positions[idx * 3 + uAxis]!, positions[idx * 3 + vAxis]!] as const);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    area += p[0] * q[1] - q[0] * p[1];
  }
  const orient = area < 0 ? -1 : 1;
  const cross2 = (a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) =>
    ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * orient;
  const pointInTri = (p: readonly [number, number], a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]) =>
    cross2(a, b, p) >= -1e-9 && cross2(b, c, p) >= -1e-9 && cross2(c, a, p) >= -1e-9;

  const work = face.map((_, i) => i);
  const tris: [number, number, number][] = [];
  let guard = work.length * work.length + 16;
  while (work.length > 3 && guard-- > 0) {
    let clipped = false;
    for (let i = 0; i < work.length; i++) {
      const prev = work[(i + work.length - 1) % work.length]!;
      const curr = work[i]!;
      const next = work[(i + 1) % work.length]!;
      const a = pts[prev]!, b = pts[curr]!, c = pts[next]!;
      if (cross2(a, b, c) <= 1e-12) continue;
      let contains = false;
      for (let j = 0; j < work.length; j++) {
        const idx = work[j]!;
        if (idx === prev || idx === curr || idx === next) continue;
        if (pointInTri(pts[idx]!, a, b, c)) { contains = true; break; }
      }
      if (!contains) {
        const i0 = face[prev]!, i1 = face[curr]!, i2 = face[next]!;
        tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
        work.splice(i, 1);
        clipped = true;
        break;
      }
    }
    if (!clipped) {
      // Fallback fan for degenerate/collinear remainders
      for (let i = 1; i + 1 < work.length; i++) {
        const i0 = face[work[0]!]!, i1 = face[work[i]!]!, i2 = face[work[i + 1]!]!;
        tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
      }
      break;
    }
  }
  if (work.length === 3) {
    const i0 = face[work[0]!]!, i1 = face[work[1]!]!, i2 = face[work[2]!]!;
    tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
  }
  void flip;
  return tris;
}

export function indexedFaces(geometry: VrNode, maxVertices: number, maxTriangles: number): VrmlMeshData {
  const f = geometry.fields;
  const concave = f.convex === false;
  const points = asNums(asNode(f.coord)?.fields.point, []);
  const order = asNums(f.coordIndex, []);
  if (asNode(f.coord)?.kind !== "Coordinate" || points.length % 3 || points.length/3 > maxVertices) {
    throw new Error("VRML_GEOMETRY: invalid Coordinate");
  }
  const faces = order.reduce((total, v, i) => total + Number(v !== -1 && (i === 0 || order[i-1] === -1)), 0);
  function channel(key: string, kind: string, field: string, width: number) {
    const node = asNode(f[key]), indices = asNums(f[key + "Index"], []);
    if (!node && !indices.length) return undefined;
    const values = asNums(node?.fields[field], []);
    const perVertex = f[key + "PerVertex"] !== false;
    if (node?.kind !== kind || !values.length || values.length % width) throw new Error("VRML_GEOMETRY: invalid " + key);
    if (indices.length && (perVertex
      ? indices.length !== order.length || indices.some((v,i) => (v === -1) !== (order[i] === -1))
      : indices.length !== faces)) throw new Error("VRML_INDEX: mismatched " + key + " indices");
    const data: number[] = [];
    function index(position: number, face: number) {
      const id = perVertex ? indices[position] ?? order[position] : indices[face] ?? face;
      if (!Number.isSafeInteger(id) || id < 0 || id >= values.length/width) throw new Error("VRML_INDEX: invalid " + key);
      return id;
    }
    function append(id: number) {
      const v = values.slice(id*width, (id+1)*width);
      if (key === "color" && v.some(c => c < 0 || c > 1)) throw new Error("VRML_COLOR: invalid component");
      if (key === "normal") {
        const length = Math.hypot(...v);
        if (!length) throw new Error("VRML_NORMAL: zero vector");
        data.push(...v.map(c => c/length));
      } else data.push(...v);
    }
    return {data,index,append};
  }
  const normal = channel("normal","Normal","vector",3);
  const uv = channel("texCoord","TextureCoordinate","point",2);
  const color = channel("color","Color","color",3);
  const positions: number[] = [], indices: number[] = [], face: number[] = [];
  const vertices = new Map<string,number>();
  let faceIndex = 0;
  for (let k = 0; k <= order.length; k++) {
    const p = order[k] ?? -1;
    if (p === -1) {
      if (!face.length) continue;
      if (face.length < 3) throw new Error("VRML_GEOMETRY: face has fewer than three vertices");
      if (concave && face.length > 3) {
        const tris = triangulateConcaveFace(face, positions, f.ccw !== false);
        if (indices.length + tris.length * 3 > maxTriangles * 3) throw new RangeError("VRML_GEOMETRY_LIMIT: too many triangles");
        for (const tri of tris) indices.push(tri[0], tri[1], tri[2]);
      } else {
        for (let i = 1; i+1 < face.length; i++) {
          if (indices.length >= maxTriangles*3) throw new RangeError("VRML_GEOMETRY_LIMIT: too many triangles");
          if (f.ccw === false) indices.push(face[0]!,face[i+1]!,face[i]!);
          else indices.push(face[0]!,face[i]!,face[i+1]!);
        }
      }
      face.length = 0;
      faceIndex++;
      continue;
    }
    if (!Number.isSafeInteger(p) || p < 0 || p >= points.length/3) throw new Error("VRML_INDEX: coordinate outside array");
    const n = normal?.index(k,faceIndex), t = uv?.index(k,faceIndex), c = color?.index(k,faceIndex);
    const key = [p,n,t,c].join("/");
    let id = vertices.get(key);
    if (id === undefined) {
      id = vertices.size;
      if (id >= maxVertices) throw new RangeError("VRML_GEOMETRY_LIMIT: too many corners");
      vertices.set(key,id);
      positions.push(...points.slice(p*3,p*3+3));
      normal?.append(n!);
      uv?.append(t!);
      color?.append(c!);
    }
    face.push(id);
  }
  return {positions, indices, normals: normal?.data, texcoords: uv?.data, colors: color?.data};
}

export function indexedLines(geometry: VrNode, maxVertices: number, maxSegments: number): VrmlMeshData {
  const f = geometry.fields;
  const points = asNums(asNode(f.coord)?.fields.point, []);
  const order = asNums(f.coordIndex, []);
  if (asNode(f.coord)?.kind !== "Coordinate" || points.length % 3 || points.length / 3 > maxVertices) {
    throw new Error("VRML_GEOMETRY: invalid Coordinate");
  }
  const colorNode = asNode(f.color);
  const colorValues = colorNode ? asNums(colorNode.fields.color, []) : undefined;
  const colorIndex = asNums(f.colorIndex, []);
  const colorPerVertex = f.colorPerVertex !== false;
  if (colorNode && (colorNode.kind !== "Color" || !colorValues?.length || colorValues.length % 3)) {
    throw new Error("VRML_GEOMETRY: invalid color");
  }
  const positions: number[] = [], indices: number[] = [], colors: number[] | undefined = colorValues ? [] : undefined;
  let polylineIndex = 0;
  let prevVert = -1;
  const vertexCount = points.length / 3;
  for (let k = 0; k <= order.length; k++) {
    const p = order[k] ?? -1;
    if (p === -1) {
      if (prevVert !== -1) polylineIndex++;
      prevVert = -1;
      continue;
    }
    if (!Number.isSafeInteger(p) || p < 0 || p >= vertexCount) throw new Error("VRML_INDEX: coordinate outside array");
    const vid = positions.length / 3;
    if (vid >= maxVertices) throw new RangeError("VRML_GEOMETRY_LIMIT: too many vertices");
    positions.push(points[p * 3]!, points[p * 3 + 1]!, points[p * 3 + 2]!);
    if (colors && colorValues) {
      const ci = colorPerVertex ? (colorIndex[k] ?? p) : (colorIndex[polylineIndex] ?? polylineIndex);
      if (!Number.isSafeInteger(ci) || ci < 0 || ci >= colorValues.length / 3) throw new Error("VRML_INDEX: invalid color");
      colors.push(colorValues[ci * 3]!, colorValues[ci * 3 + 1]!, colorValues[ci * 3 + 2]!);
    }
    if (prevVert !== -1) {
      if (indices.length / 2 >= maxSegments) throw new RangeError("VRML_GEOMETRY_LIMIT: too many line segments");
      indices.push(prevVert, vid);
    }
    prevVert = vid;
  }
  return { positions, indices, colors, mode: 1 };
}

export function pointSet(geometry: VrNode, maxVertices: number): VrmlMeshData {
  const f = geometry.fields;
  const points = asNums(asNode(f.coord)?.fields.point, []);
  if (asNode(f.coord)?.kind !== "Coordinate" || !points.length || points.length % 3 || points.length / 3 > maxVertices) {
    throw new Error("VRML_GEOMETRY: invalid Coordinate");
  }
  const colorNode = asNode(f.color);
  const colors = colorNode ? asNums(colorNode.fields.color, []) : undefined;
  if (colorNode && (colorNode.kind !== "Color" || !colors || colors.length !== points.length)) {
    throw new Error("VRML_GEOMETRY: invalid PointSet color");
  }
  const count = points.length / 3;
  const indices = Array.from({ length: count }, (_, i) => i);
  return { positions: [...points], indices, colors: colors ? [...colors] : undefined, mode: 0 };
}

export function elevationGrid(geometry: VrNode, maxVertices: number, maxTriangles: number): VrmlMeshData {
  const f = geometry.fields;
  const xDim = Number(f.xDimension ?? 0), zDim = Number(f.zDimension ?? 0);
  const xSpace = Number(f.xSpacing ?? 1), zSpace = Number(f.zSpacing ?? 1);
  if (!Number.isSafeInteger(xDim) || xDim < 2 || !Number.isSafeInteger(zDim) || zDim < 2 || !(xSpace > 0) || !(zSpace > 0)) {
    throw new Error("VRML_GEOMETRY: invalid ElevationGrid dimensions");
  }
  const count = xDim * zDim;
  const triCount = (xDim - 1) * (zDim - 1) * 2;
  if (count > maxVertices || triCount > maxTriangles) throw new RangeError("VRML_GEOMETRY_LIMIT: ElevationGrid exceeds limits");
  const heights = asNums(f.height, []);
  const positions: number[] = [], texcoords: number[] = [], indices: number[] = [];
  for (let z = 0; z < zDim; z++) {
    for (let x = 0; x < xDim; x++) {
      const h = heights[z * xDim + x] ?? 0;
      positions.push(x * xSpace, h, z * zSpace);
      texcoords.push(x / (xDim - 1), z / (zDim - 1));
    }
  }
  const ccw = f.ccw !== false;
  for (let z = 0; z < zDim - 1; z++) {
    for (let x = 0; x < xDim - 1; x++) {
      const a = z * xDim + x, b = a + 1, c = a + xDim, d = c + 1;
      if (ccw) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const normals = new Array<number>(count * 3).fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i]! * 3, ib = indices[i + 1]! * 3, ic = indices[i + 2]! * 3;
    const ux = positions[ib]! - positions[ia]!, uy = positions[ib + 1]! - positions[ia + 1]!, uz = positions[ib + 2]! - positions[ia + 2]!;
    const vx = positions[ic]! - positions[ia]!, vy = positions[ic + 1]! - positions[ia + 1]!, vz = positions[ic + 2]! - positions[ia + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const off of [ia, ib, ic]) { normals[off]! += nx; normals[off + 1]! += ny; normals[off + 2]! += nz; }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (len > 1e-12) { normals[i]! /= len; normals[i + 1]! /= len; normals[i + 2]! /= len; }
    else { normals[i] = 0; normals[i + 1] = 1; normals[i + 2] = 0; }
  }
  const colorNode = asNode(f.color);
  const colors = colorNode ? asNums(colorNode.fields.color, []) : undefined;
  return { positions, normals, texcoords, indices, ...(colors && colors.length === count * 3 ? { colors: [...colors] } : {}) };
}

export function extrusion(geometry: VrNode, maxVertices: number, maxTriangles: number): VrmlMeshData {
  const f = geometry.fields;
  const rawCross = asNums(f.crossSection, [1, 1, 1, -1, -1, -1, -1, 1, 1, 1]);
  const rawSpine = asNums(f.spine, [0, 0, 0, 0, 1, 0]);
  const rawScale = asNums(f.scale, [1, 1]);
  const rawOrient = asNums(f.orientation, [0, 0, 1, 0]);
  if (rawCross.length < 4 || rawCross.length % 2 || rawSpine.length < 6 || rawSpine.length % 3) {
    throw new Error("VRML_GEOMETRY: invalid Extrusion crossSection or spine");
  }
  const crossCount = rawCross.length / 2;
  const spineCount = rawSpine.length / 3;
  if (crossCount * spineCount > maxVertices) throw new RangeError("VRML_GEOMETRY_LIMIT: Extrusion exceeds vertex limit");
  const spine: [number, number, number][] = [];
  for (let i = 0; i < spineCount; i++) spine.push([rawSpine[i * 3]!, rawSpine[i * 3 + 1]!, rawSpine[i * 3 + 2]!]);
  const cross: [number, number][] = [];
  for (let i = 0; i < crossCount; i++) cross.push([rawCross[i * 2]!, rawCross[i * 2 + 1]!]);

  const norm = (v: [number, number, number]): [number, number, number] => {
    const l = Math.hypot(v[0], v[1], v[2]);
    return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
  };
  const cross3 = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]
  ];
  const dot3 = (a: [number, number, number], b: [number, number, number]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const sub3 = (a: [number, number, number], b: [number, number, number]): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  const rotAxisAngle = (v: [number, number, number], axis: [number, number, number], angle: number): [number, number, number] => {
    if (Math.abs(angle) < 1e-12) return v;
    const k = norm(axis);
    if (!k[0] && !k[1] && !k[2]) return v;
    const c = Math.cos(angle), s = Math.sin(angle);
    const kv = cross3(k, v), d = dot3(k, v);
    return [
      v[0] * c + kv[0] * s + k[0] * d * (1 - c),
      v[1] * c + kv[1] * s + k[1] * d * (1 - c),
      v[2] * c + kv[2] * s + k[2] * d * (1 - c)
    ];
  };

  let prevZ: [number, number, number] = [0, 0, 1];
  const positions: number[] = [], texcoords: number[] = [], indices: number[] = [];
  for (let i = 0; i < spineCount; i++) {
    const prev = spine[Math.max(0, i - 1)]!;
    const curr = spine[i]!;
    const next = spine[Math.min(spineCount - 1, i + 1)]!;
    const yAxis = norm(sub3(next, prev));
    const y: [number, number, number] = (yAxis[0] || yAxis[1] || yAxis[2]) ? yAxis : [0, 1, 0];
    let z = norm(cross3(sub3(next, curr), sub3(prev, curr)));
    if (!z[0] && !z[1] && !z[2]) {
      const ref: [number, number, number] = Math.abs(dot3(y, prevZ)) < 0.99 ? prevZ : (Math.abs(y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]);
      z = norm(cross3(ref, y));
      if (!z[0] && !z[1] && !z[2]) z = [0, 0, 1];
    } else if (dot3(z, prevZ) < 0) {
      z = [-z[0], -z[1], -z[2]];
    }
    prevZ = z;
    const x = norm(cross3(y, z));
    z = norm(cross3(x, y));

    const sx = rawScale.length >= (i + 1) * 2 ? rawScale[i * 2]! : rawScale[0] ?? 1;
    const sz = rawScale.length >= (i + 1) * 2 ? rawScale[i * 2 + 1]! : rawScale[1] ?? 1;
    const oBase = rawOrient.length >= (i + 1) * 4 ? i * 4 : 0;
    const oAxis: [number, number, number] = [rawOrient[oBase] ?? 0, rawOrient[oBase + 1] ?? 0, rawOrient[oBase + 2] ?? 1];
    const oAngle = rawOrient[oBase + 3] ?? 0;

    for (let j = 0; j < crossCount; j++) {
      const local: [number, number, number] = rotAxisAngle([cross[j]![0] * sx, 0, cross[j]![1] * sz], oAxis, oAngle);
      positions.push(
        curr[0] + x[0] * local[0] + y[0] * local[1] + z[0] * local[2],
        curr[1] + x[1] * local[0] + y[1] * local[1] + z[1] * local[2],
        curr[2] + x[2] * local[0] + y[2] * local[1] + z[2] * local[2]
      );
      texcoords.push(j / Math.max(1, crossCount - 1), i / Math.max(1, spineCount - 1));
    }
  }
  const ccw = f.ccw !== false;
  for (let i = 0; i < spineCount - 1; i++) {
    for (let j = 0; j < crossCount - 1; j++) {
      const a = i * crossCount + j, b = a + 1, c = a + crossCount, d = c + 1;
      if (indices.length + 6 > maxTriangles * 3) throw new RangeError("VRML_GEOMETRY_LIMIT: Extrusion exceeds triangle limit");
      if (ccw) indices.push(a, b, c, b, d, c);
      else indices.push(a, c, b, b, c, d);
    }
  }
  const capRing = (ringOffset: number, flipCap: boolean) => {
    const ring = Array.from({ length: crossCount }, (_, j) => ringOffset + j);
    const firstPt = cross[0]!, lastPt = cross[crossCount - 1]!;
    if (crossCount > 3 && Math.hypot(firstPt[0] - lastPt[0], firstPt[1] - lastPt[1]) < 1e-6) ring.pop();
    if (ring.length < 3) return;
    const tris = triangulateConcaveFace(ring, positions, flipCap ? !ccw : ccw);
    for (const tri of tris) indices.push(tri[0], tri[1], tri[2]);
  };
  if (f.beginCap !== false) capRing(0, true);
  if (f.endCap !== false) capRing((spineCount - 1) * crossCount, false);
  return { positions, texcoords, indices };
}

export function vrmlPrimitive({kind,fields: f}: VrNode): VrmlMeshData {
  const positions: number[] = [], normals: number[] = [], texcoords: number[] = [], indices: number[] = [];
  function vertex(point: number[], normal: number[], u: number, v: number) {
    positions.push(...point);
    normals.push(...normal);
    texcoords.push(u,v);
    return positions.length/3-1;
  }
  function positive(n: number) {
    if (!(n > 0)) throw new Error("VRML_GEOMETRY: expected positive dimension");
    return n;
  }
  if (kind === "Box") {
    const half = asNums(f.size,[2,2,2]).map(d => positive(d)/2);
    // Each face has a separate seam, with +U pointing right as seen from outside.
    for (const [axis, sign, right, up] of [[2,1,0,1],[2,-1,0,1],[0,1,2,1],[0,-1,2,1],[1,1,0,2],[1,-1,0,2]]) {
      const first = positions.length/3;
      for (const [u,v] of [[0,0],[1,0],[1,1],[0,1]]) {
        const p = [0,0,0], n = [0,0,0];
        n[axis!] = sign!;
        p[axis!] = sign!*half[axis!]!;
        p[right!] = (2*u!-1)*half[right!]!*(axis === 0 ? -sign! : axis === 2 ? sign! : 1);
        p[up!] = (2*v!-1)*half[up!]!*(axis === 1 ? -sign! : 1);
        vertex(p,n,u!,v!);
      }
      indices.push(first,first+1,first+2,first,first+2,first+3);
    }
  } else if (["Cone","Cylinder","Sphere"].includes(kind)) {
    const sphere = kind === "Sphere", cone = kind === "Cone";
    const radius = positive((f.radius ?? f.bottomRadius ?? 1) as number);
    const height = positive((f.height ?? 2) as number);
    const slices = 32, rows = sphere ? 16 : 1;
    if (f.side !== false) {
      for (let i = 0; i <= rows; i++) {
        const v = i/rows, latitude = Math.PI*(v-.5);
        const slope = sphere ? latitude : cone ? Math.atan2(radius,height) : 0;
        const r = radius*(sphere ? Math.cos(latitude) : cone ? 1-v : 1);
        const y = sphere ? radius*Math.sin(latitude) : (v-.5)*height;
        for (let j = 0; j <= slices; j++) {
          const u = j/slices, angle = 2*Math.PI*(u-.5);
          const x = Math.sin(angle), z = Math.cos(angle);
          const b = vertex([r*x,y,r*z],[x*Math.cos(slope),Math.sin(slope),z*Math.cos(slope)],u,v);
          if (!i || !j) continue;
          const a = b - slices - 2;
          if (!sphere || i > 1) indices.push(a,a+1,b);
          if (!(sphere || cone) || i < rows) indices.push(a,b,b-1);
        }
      }
    }
    if (!sphere) for (const sign of [-1,1]) {
      if (sign > 0 ? cone || f.top === false : f.bottom === false) continue;
      const y = sign*height/2, n = [0,sign,0];
      const center = vertex([0,y,0],n,.5,.5);
      for (let j = 0; j <= slices; j++) {
        const angle = sign*2*Math.PI*j/slices, x = Math.sin(angle), z = Math.cos(angle);
        const id = vertex([radius*x,y,radius*z],n,.5+.5*x,.5-sign*.5*z);
        if (j) indices.push(center,id-1,id);
      }
    }
  } else throw new Error("VRML_UNSUPPORTED_GEOMETRY: " + kind);
  return {positions,normals,texcoords,indices};
}
