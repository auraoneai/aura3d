import { Vector2 } from "../Vector2.js";
import { CurveBase } from "./CurveBase.js";

/** 2D ellipse arc — three.js `EllipseCurve` parity. */
export class EllipseCurve extends CurveBase<Vector2> {
  readonly isEllipseCurve = true as const;

  constructor(
    readonly aX = 0,
    readonly aY = 0,
    readonly xRadius = 1,
    readonly yRadius = 1,
    readonly aStartAngle = 0,
    readonly aEndAngle = Math.PI * 2,
    readonly aClockwise = false,
    readonly aRotation = 0
  ) {
    super();
  }

  getPoint(t: number): Vector2 {
    const twoPi = Math.PI * 2;
    // Reduce endpoints separately so opposite finite extremes cannot overflow
    // on subtraction, and a small sweep remains visible beside a huge start.
    const reduce = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
    const start = reduce(this.aStartAngle);
    const sweep = this.aEndAngle - this.aStartAngle;
    const samePoints = Math.abs(sweep) < Number.EPSILON;
    // Preserve exact whole turns at ordinary magnitudes. At large magnitudes
    // remainder by a rounded 2π loses the low bits of the endpoint.
    let deltaAngle = Math.abs(sweep) <= 1e6
      ? sweep % twoPi
      : (reduce(this.aEndAngle) - start) % twoPi;
    if (samePoints) deltaAngle = 0;
    else if (Math.abs(deltaAngle) < Number.EPSILON) deltaAngle = this.aClockwise ? -twoPi : twoPi;
    else if (this.aClockwise && deltaAngle > 0) deltaAngle -= twoPi;
    else if (!this.aClockwise && deltaAngle < 0) deltaAngle += twoPi;

    const angle = start + t * deltaAngle;
    let x = this.aX + this.xRadius * Math.cos(angle);
    let y = this.aY + this.yRadius * Math.sin(angle);

    if (this.aRotation !== 0) {
      const cos = Math.cos(this.aRotation);
      const sin = Math.sin(this.aRotation);
      const tx = x - this.aX;
      const ty = y - this.aY;
      x = tx * cos - ty * sin + this.aX;
      y = tx * sin + ty * cos + this.aY;
    }

    return new Vector2(x, y);
  }

  clone(): this {
    const copy = new EllipseCurve(
      this.aX, this.aY, this.xRadius, this.yRadius,
      this.aStartAngle, this.aEndAngle, this.aClockwise, this.aRotation
    );
    copy.arcLengthDivisions = this.arcLengthDivisions;
    return copy as this;
  }
}
