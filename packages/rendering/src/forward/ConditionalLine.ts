type Point = readonly [number, number, number];
export type ConditionalLine = readonly [Point, Point, Point, Point];

/** LDraw type 5 edges appear when both neighbouring faces project to the same side.
 * Use homogeneous determinants to avoid dividing by a small endpoint w. */
export function conditionalLineVisible(edge: ConditionalLine, model: ArrayLike<number> | undefined, viewProjection: ArrayLike<number> | undefined): boolean {
  function project([x, y, z]: Point) {
    let w = 1;
    function transform(m: ArrayLike<number>) {
      const row = (i: number) => x * m[i]! + y * m[i + 4]! + z * m[i + 8]! + w * m[i + 12]!;
      [x, y, z, w] = [row(0), row(1), row(2), row(3)];
    }
    if (model) transform(model);
    if (viewProjection) transform(viewProjection);
    return { x, y, w };
  }
  const a = project(edge[0]), b = project(edge[1]);
  if (a.w <= 0 && b.w <= 0) return false;
  const dx = a.y * b.w - b.y * a.w, dy = b.x * a.w - a.x * b.w;
  const dw = a.x * b.y - b.x * a.y;
  if (dx === 0 && dy === 0) return false;
  const side = ({ x, y, w }: ReturnType<typeof project>) => (dx * x + dy * y + dw * w) * w;
  return side(project(edge[2])) * side(project(edge[3])) >= 0;
}
