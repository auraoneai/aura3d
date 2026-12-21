/**
 * Live particle simulations that collide against this frame's scene depth (`effects.gpuParticles` with
 * `depthCollision`). While any is alive the renderer gives the forward target a sampleable depth texture, so the
 * `aura.scene.depth.copy` snapshot (published after the opaque pass) exists on every render route, including
 * postprocess frames whose own effects need no depth. Tiny and dependency-free: it sits on the renderer boot path.
 */
let demand = 0;

/** Register one depth-colliding simulation; call the returned function once when it is disposed. */
export function retainParticleSceneDepthDemand(): () => void {
  demand += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    demand = Math.max(0, demand - 1);
  };
}

/** True while at least one live particle simulation collides against the scene depth. */
export function particleSceneDepthDemanded(): boolean {
  return demand > 0;
}

/** Live depth-colliding simulations (diagnostics and tests). */
export function particleSceneDepthDemandCount(): number {
  return demand;
}
