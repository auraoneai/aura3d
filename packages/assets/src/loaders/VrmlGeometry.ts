export interface VrNode { kind: string; name?: string; fields: Record<string, VrValue> }
export type VrValue = number | string | boolean | number[] | VrNode | VrNode[] | null;
export const asNode = (v: VrValue | undefined): VrNode | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
export const asNums = (v: VrValue | undefined, fallback: number[]): number[] =>
  Array.isArray(v) && v.every(n => typeof n === "number") ? v as number[] : fallback;

export function indexedFaces(geometry: VrNode, maxVertices: number, maxTriangles: number) {
  const f = geometry.fields;
  if (f.convex === false) throw new Error("VRML_UNSUPPORTED_CONCAVE_FACE: convex FALSE");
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
      for (let i = 1; i+1 < face.length; i++) {
        if (indices.length >= maxTriangles*3) throw new RangeError("VRML_GEOMETRY_LIMIT: too many triangles");
        if (f.ccw === false) indices.push(face[0],face[i+1],face[i]);
        else indices.push(face[0],face[i],face[i+1]);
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

export function vrmlPrimitive({kind,fields: f}: VrNode) {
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
        n[axis] = sign;
        p[axis] = sign*half[axis];
        p[right] = (2*u-1)*half[right]*(axis === 0 ? -sign : axis === 2 ? sign : 1);
        p[up] = (2*v-1)*half[up]*(axis === 1 ? -sign : 1);
        vertex(p,n,u,v);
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
