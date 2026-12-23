import type { AuraApp } from "@aura3d/engine";
import { DOORS, type DoorId, type SimState } from "./contract";
import type { SoundglassSim } from "./sim";
export interface SoundglassRig {
  render(state: SimState): void;
  metrics(): Record<string, number>;
}
export function createSoundglassRig(app: AuraApp): SoundglassRig {
  const ids = ["fern", "echo", "archive", "vault"];
  let previousSound = -1;
  let lastSeen: { x: number; z: number; at: number } | null = null;
  let soundUpdates = 0;
  const render = (state: SimState): void => {
    const reduced = document.documentElement.dataset.motion === "reduced";
    const seconds = state.frame / 60;
    app.nodes.get("visitor")?.setPosition(state.player.x, reduced ? 0 : Math.abs(Math.sin(seconds * 8)) * 0.028, state.player.z).setRotation(0, state.player.heading, 0);
    ids.forEach((id) => {
      const guard = state.sentinels.find((entry) => entry.id === id);
      const node = app.nodes.get(`sentinel-${id}`);
      if (guard && node) node.setPosition(guard.x, 0, guard.z).setRotation(0, guard.heading, 0);
      app.nodes.get(`heard-indicator-${id}`)?.setVisible(Boolean(guard?.mood !== "patrol" && guard?.mood !== "return"));
    });
    (Object.keys(state.doors) as DoorId[]).forEach((id) => {
      const open = state.doors[id].amount;
      const node = app.nodes.get(`door-${id}`);
      if (!node) return;
      // A lifted glass leaf remains visible without occluding a nearby listener.
      node.setPosition(DOORS[id].x, open * 2.75, DOORS[id].z);
    });
    for (let i = 0; i < 2; i++) app.nodes.get(`chime-active-${i}`)?.setVisible(state.chimes[i]);
    const key = app.nodes.get("resonance-key");
    key?.setVisible(!state.hasKey).setPosition(10, reduced ? 1.45 : 1.45 + Math.sin(seconds * 1.6) * 0.15, -9.4).setRotation(0, reduced ? 0.4 : seconds * 0.5, 0);
    app.nodes.get("exit-marker")?.setVisible(true);
    const thrown = state.bells.filter((b) => b.active).slice(-7);
    for (let i = 0; i < 7; i++) {
      const bell = thrown[i];
      const node = app.nodes.get(`thrown-bell-${i}`);
      if (!bell) { node?.setVisible(false); continue; }
      const t = bell.flight > 0 ? 1 - bell.flight / 0.56 : 1;
      node?.setVisible(true).setPosition(bell.fromX + (bell.x - bell.fromX) * t, reduced ? 0 : Math.sin(t * Math.PI) * 1.4, bell.fromZ + (bell.z - bell.fromZ) * t).setRotation(reduced ? 0 : seconds * 4, bell.pitch * 6, 0);
    }
    const aim = app.nodes.get("aim-ring");
    const aimBell = app.nodes.get("aim-bell");
    const ready = state.throwCooldown <= 0 && state.player.bells > 0;
    aim?.setVisible(ready).setPosition(state.lastAim.x, 0.08, state.lastAim.z);
    aimBell?.setVisible(ready).setPosition(state.lastAim.x, reduced ? 0.08 : 0.12 + Math.sin(seconds * 2) * 0.06, state.lastAim.z);
    const latest = state.sounds.filter((sound) => sound.kind !== "footstep" && sound.kind !== "hurry").at(-1);
    if (latest && latest.id !== previousSound) { previousSound = latest.id; lastSeen = { x: latest.x, z: latest.z, at: state.frame }; soundUpdates++; }
    for (let i = 0; i < 8; i++) {
      const node = app.nodes.get(`sound-wave-${i}`);
      const pulse = lastSeen ? Math.max(0, (state.frame - lastSeen.at) / 75 - i * 0.2) : -1;
      const radius = reduced ? 1.2 + i * 0.12 : 0.5 + pulse * 7.5;
      node?.setVisible(Boolean(lastSeen && pulse >= 0 && pulse <= 1.3 && !reduced))
        .setPosition(lastSeen?.x ?? 0, 0.095, lastSeen?.z ?? 0).setScale(radius || 0.01);
      // Reduced-motion swaps animated ripples for eight persistent short labels in the HUD.
    }
    const portrait = window.innerWidth < window.innerHeight;
    app.camera?.setPose({ position: portrait ? [-37, 49, 53] : [-28, 36, 42], target: [0, 0.25, 1.5], fov: portrait ? 51 : 43 });
  };
  return { render, metrics: () => ({ soundUpdates, sharedScene: 1 }) };
}
export type { SoundglassSim };
