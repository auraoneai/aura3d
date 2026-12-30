import { PAD_CENTER, RING_GATES, worldHeight } from "../../src/gameplay/course-data";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PatrolSortie } from "../../src/gameplay/sortie";
import { createPatrolRig } from "../../src/scene";
import { IMPACT_NODES, SeaImpacts } from "../../src/seaImpacts";

type V = [number, number, number];
export interface DropView {
  /** Longest a drop gets on screen in pixels at 1280x720, when, and how far away it is then. */
  readonly pixels: number; readonly second: number; readonly metres: number;
  /** Closest to the camera that a drop still shows (one pixel or more). */
  readonly nearest: number;
  /** Greatest height over the sea, and the longest time that drops stay up after a splash. */
  readonly highest: number; readonly airborne: number;
  /** Most drops that show at once. */
  readonly most: number;
}

/** Flies the autoplay patrol with its real chase camera, wrecks and spent rounds, and measures the drops as they are uploaded. */
export async function dropView(from = 0, to = 80): Promise<DropView> {
  const sortie = await PatrolSortie.createAsync(1), fx = new SeaImpacts("full", worldHeight), flight = sortie.flight;
  const state = { position: [...flight.position] as V, forward: [...flight.forward] as V, up: [...flight.up] as V }, rig = createPatrolRig(state);
  let drops: Float32Array = new Float32Array(0), splashed = 0;
  const node = (id: string) => ({ renderOrder: 0, setVisible: () => undefined, updateAttribute: () => undefined, setPosition: () => undefined, setInstanceMatrices: (m: Float32Array) => { if (id === `${IMPACT_NODES.splash}-beads`) drops = m; } });
  const nodes = new Map<string, ReturnType<typeof node>>(), get = (id: string) => { let n = nodes.get(id); if (!n) nodes.set(id, n = node(id)); return n; };
  const hit = fx.hit.bind(fx);
  let second = 0;
  fx.hit = (x, z, tall) => { if (worldHeight(x, z) < 0) splashed = second; hit(x, z, tall); };
  const out = { pixels: 0, second: 0, metres: 0, nearest: Infinity, highest: 0, airborne: 0, most: 0 };
  for (let i = 0; i * FLIGHT_DT < to && sortie.active; i++) {
    second = i * FLIGHT_DT;
    for (const event of sortie.step({} as never, false, true).events) {
      if (event.type === "fired") { const round = sortie.rounds.rounds.at(-1)!; fx.round(round.position, round.velocity); }
      if (event.type !== "drone-down") continue;
      const gate = RING_GATES[sortie.rings.nextRing]?.position ?? PAD_CENTER;
      fx.wreck(event.at, [gate[0] - event.at[0], 0, gate[2] - event.at[2]], sortie.flight.speed);
    }
    state.position = [...sortie.flight.position]; state.forward = [...sortie.flight.forward]; state.up = [...sortie.flight.up];
    const { position: eye, target, fov } = rig.update!({ dt: FLIGHT_DT } as never) as unknown as { position: V; target: V; fov: number };
    fx.frame({ get } as never, FLIGHT_DT, false, rig.eye as never);
    if (second < from) continue;
    const focal = 360 / Math.tan((fov * Math.PI) / 360), f = target.map((v, k) => v - eye[k]!), l = Math.hypot(f[0]!, f[1]!, f[2]!), fw = f.map((v) => v / l), flat = Math.hypot(fw[0]!, fw[2]!);
    const right = [-fw[2]! / flat, 0, fw[0]! / flat], up = [-fw[1]! * right[2]!, flat, fw[1]! * right[0]!];
    let showing = 0;
    for (let o = 0; o < drops.length; o += 16) {
      const at = [drops[o + 12]!, drops[o + 13]!, drops[o + 14]!];
      if (at[1]! < -50) continue;
      const e = at.map((v, k) => v - eye[k]!), dot = (a: readonly number[]): number => a[0]! * e[0]! + a[1]! * e[1]! + a[2]! * e[2]!, depth = dot(fw), metres = Math.hypot(e[0]!, e[1]!, e[2]!);
      // Half the length of the drawn ellipsoid along a screen direction: its three axes are the matrix columns.
      const half = (a: readonly number[]): number => 0.5 * Math.hypot(...[0, 4, 8].map((c) => drops[o + c]! * a[0]! + drops[o + c + 1]! * a[1]! + drops[o + c + 2]! * a[2]!));
      out.highest = Math.max(out.highest, at[1]!);
      out.airborne = Math.max(out.airborne, second - splashed);
      if (depth < 0.5) continue;
      const x = (dot(right) / depth) * focal, y = (dot(up) / depth) * focal, w = (half(right) / depth) * focal, h = (half(up) / depth) * focal;
      if (Math.abs(x) - w > 640 || Math.abs(y) - h > 360) continue;
      const pixels = 2 * Math.max(w, h);
      if (pixels < 1) continue;
      showing++;
      out.nearest = Math.min(out.nearest, metres);
      if (pixels > out.pixels) Object.assign(out, { pixels, second, metres });
    }
    out.most = Math.max(out.most, showing);
  }
  return out;
}
