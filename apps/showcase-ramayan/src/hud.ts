/**
 * Ramayan HUD controller — renders vitals bars, active arrow diamond, radial Arrow Wheel,
 * always-on center aim reticle with target-lock feedback, world-projected enemy health bars,
 * lock-on target diamond, objective tracker, dialogue subtitle, boss bar, and flight tally.
 */
import { ARROW_COST, ARROW_LABEL, type ArrowKind, type EmberbowSnapshot } from "./sim";
import type { CameraPose } from "./presentation";

const ALL_ARROWS: readonly ArrowKind[] = ["plain", "rope", "wind", "fire"];

export interface HudController {
  update(snap: EmberbowSnapshot, cam: CameraPose, vpW: number, vpH: number): void;
  setTouchVisible(visible: boolean): void;
  showResults(snap: EmberbowSnapshot): void;
  hideResults(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`ramayan HUD missing #${id}`);
  return el as T;
};

interface EnemyBarPoolSlot {
  readonly root: HTMLDivElement;
  readonly fill: HTMLDivElement;
}

export function createHudController(onSelectArrow: (kind: ArrowKind) => void): HudController {
  const hudRoot = $("hud");
  const hpFill = $("hp-fill");
  const wardFill = $("ward-fill");
  const hpText = $("hp-num");
  const spFill = $("sp-fill");
  const spText = $("sp-num");
  const objText = $("obj-text");
  const dialogueEl = $("dialogue-bar");
  const promptEl = $("prompt-pill");
  const bannerEl = $("act-banner");
  const bannerTitle = $("banner-title");
  const bannerSub = $("banner-sub");
  const bossWrap = $("boss-hud");
  const bossFill = $("boss-hp-fill");
  const bossStaggerFill = $("boss-stagger-fill");
  const bossNum = $("boss-hp-num");
  const flightTally = $("flight-tally");
  const flightFoes = $("flight-foes");
  const flightCamps = $("flight-camps");
  const flightAssault = $("flight-assault");
  const arrowName = $("arrow-name");
  const arrowCost = $("arrow-cost");
  const arrowGlyph = $("arrow-glyph");
  const keysGround = $("keys-ground");
  const keysFlight = $("keys-flight");
  const reticle = $("reticle");
  const reticleCharge = $("reticle-charge");
  const waypointEl = $("waypoint-marker");
  const waypointLabel = $("waypoint-label");
  const lockEl = document.getElementById("lock-marker");
  const enemyBarsHost = document.getElementById("enemy-bars");
  const wheelEl = $("arrow-wheel");
  const resultsEl = $("results-screen");
  const touchLayer = $("touch-layer");

  // Pre-allocate small pool of floating enemy HP bars (zero per-frame DOM churn!)
  const enemyBarPool: EnemyBarPoolSlot[] = [];
  if (enemyBarsHost) {
    for (let i = 0; i < 8; i++) {
      const root = document.createElement("div");
      root.className = "enemy-hp-bar hidden";
      const fill = document.createElement("div");
      fill.className = "enemy-hp-fill";
      root.appendChild(fill);
      enemyBarsHost.appendChild(root);
      enemyBarPool.push({ root, fill });
    }
  }

  for (const kind of ALL_ARROWS) {
    const btn = document.getElementById(`wheel-${kind}`);
    btn?.addEventListener("click", () => onSelectArrow(kind));
  }

  return {
    setTouchVisible(visible: boolean): void {
      touchLayer.classList.toggle("hidden", !visible);
    },

    showResults(snap: EmberbowSnapshot): void {
      resultsEl.classList.remove("hidden");
      $("res-score").textContent = String(snap.metrics.score);
      $("res-hearths").textContent = `${snap.metrics.hearthsLit} / 3`;
      $("res-foes").textContent = String(snap.metrics.foesFelled);
      $("res-headshots").textContent = String(snap.metrics.headshots);
      $("res-camps").textContent = `${snap.flightCampsFreed} / ${snap.flightCampsTotal}`;
      $("res-time").textContent = `${Math.floor(snap.t / 60)}:${String(Math.floor(snap.t % 60)).padStart(2, "0")}`;
    },

    hideResults(): void {
      resultsEl.classList.add("hidden");
    },

    update(snap: EmberbowSnapshot, cam: CameraPose, vpW: number, vpH: number): void {
      const playing = snap.phase === "playing";
      hudRoot.classList.toggle("hidden", !playing);
      if (!playing) return;

      const p = snap.player;
      const hpPct = Math.max(0, Math.min(100, (p.hp / p.maxHp) * 100));
      const wardPct = Math.max(0, Math.min(100, (p.blessing / p.maxBlessing) * 100));
      hpFill.style.width = `${hpPct.toFixed(1)}%`;
      wardFill.style.width = `${wardPct.toFixed(1)}%`;
      hpText.textContent = p.blessing > 0 ? `${Math.ceil(p.hp)} + ${Math.ceil(p.blessing)}` : `${Math.ceil(p.hp)}`;

      const spPct = Math.max(0, Math.min(100, (p.spirit / p.maxSpirit) * 100));
      spFill.style.width = `${spPct.toFixed(1)}%`;
      spText.textContent = `${Math.floor(p.spirit)}`;

      objText.textContent = snap.objectiveText;

      if (snap.dialogueText) {
        dialogueEl.textContent = snap.dialogueText;
        dialogueEl.classList.remove("hidden");
      } else {
        dialogueEl.classList.add("hidden");
      }

      if (snap.promptText) {
        promptEl.textContent = snap.promptText;
        promptEl.classList.remove("hidden");
      } else {
        promptEl.classList.add("hidden");
      }

      // Act 2 Boss bar
      const showBoss = snap.act === "forest" && snap.boss.active && snap.boss.phase !== "dormant" && snap.boss.phase !== "dead";
      bossWrap.classList.toggle("hidden", !showBoss);
      if (showBoss) {
        bossFill.style.width = `${Math.max(0, (snap.boss.hp / snap.boss.maxHp) * 100).toFixed(1)}%`;
        bossStaggerFill.style.width = `${Math.max(0, Math.min(100, snap.boss.stagger)).toFixed(1)}%`;
        bossNum.textContent = `${Math.ceil(snap.boss.hp)} / ${snap.boss.maxHp}`;
      }

      // Act / Gift banner — never overlap the boss HP bar!
      if (snap.bannerTitle && !showBoss) {
        bannerTitle.textContent = snap.bannerTitle;
        bannerSub.textContent = snap.bannerSub;
        bannerEl.classList.remove("hidden");
      } else {
        bannerEl.classList.add("hidden");
      }

      // Act 4 Flight tally (top-right)
      const inFlight = snap.act === "flight";
      flightTally.classList.toggle("hidden", !inFlight);
      keysGround.classList.toggle("hidden", inFlight);
      keysFlight.classList.toggle("hidden", !inFlight);
      if (inFlight) {
        flightFoes.textContent = `${snap.flightFoesFelled} / ${snap.flightFoesTotal}`;
        flightCamps.textContent = `${snap.flightCampsFreed} / ${snap.flightCampsTotal}`;
        flightAssault.textContent = p.flightSpirit >= 100 ? "READY · PRESS Q" : `${Math.floor(p.flightSpirit)}%`;
        flightAssault.classList.toggle("ready", p.flightSpirit >= 100);
      }

      // Active arrow diamond
      const kind = p.selectedArrow;
      arrowName.textContent = ARROW_LABEL[kind];
      const cost = ARROW_COST[kind];
      arrowCost.textContent = cost === 0 ? "∞" : `${cost} SP`;
      arrowGlyph.dataset.arrow = kind;

      // Radial Arrow Wheel
      wheelEl.classList.toggle("hidden", !snap.wheelOpen);
      for (const k of ALL_ARROWS) {
        const btn = document.getElementById(`wheel-${k}`);
        if (!btn) continue;
        const unlocked = p.unlockedArrows.includes(k);
        btn.classList.toggle("locked", !unlocked);
        btn.classList.toggle("active", p.selectedArrow === k);
      }

      // Always-visible subtle center aim pip; expands into charge ring on draw/aim/flight & turns crimson-gold on target!
      reticle.classList.remove("hidden");
      const activeAim = p.aiming || p.drawing || inFlight;
      reticle.classList.toggle("active", activeAim);
      reticle.classList.toggle("on-target", Boolean(snap.aimedEnemyId));
      const scale = activeAim ? 1.25 - p.drawCharge * 0.55 : 0.62;
      reticleCharge.style.transform = `scale(${scale.toFixed(3)})`;

      // Floating world-space Enemy Health Bars (shows above alerted, damaged, or locked foes within 34m)
      let barIdx = 0;
      for (const e of snap.enemies) {
        if (barIdx >= enemyBarPool.length) break;
        if (e.state === "dead") continue;
        const dist = Math.hypot(e.x - p.x, e.z - p.z);
        if (dist > 34) continue;
        if (!e.alerted && e.hp >= e.maxHp && e.id !== snap.lockedEnemyId && e.id !== snap.aimedEnemyId) continue;
        const proj = projectToScreen(e.x, e.y + (e.kind === "giant" ? 3.5 : 2.35), e.z, cam, vpW, vpH);
        if (!proj.visible || proj.x < 10 || proj.x > vpW - 10 || proj.y < 52 || proj.y > vpH - 40) continue;
        const slot = enemyBarPool[barIdx++]!;
        slot.root.classList.remove("hidden");
        slot.root.classList.toggle("locked", e.id === snap.lockedEnemyId);
        slot.root.style.transform = `translate(${proj.x.toFixed(0)}px, ${proj.y.toFixed(0)}px)`;
        slot.fill.style.width = `${Math.max(0, Math.min(100, (e.hp / e.maxHp) * 100)).toFixed(1)}%`;
      }
      for (let i = barIdx; i < enemyBarPool.length; i++) {
        enemyBarPool[i]!.root.classList.add("hidden");
      }

      // Pulsing golden Lock-On Target Diamond on the active Tab-locked foe
      if (lockEl) {
        let lx = 0;
        let ly = 0;
        let lz = 0;
        let hasLock = false;
        if (snap.lockedEnemyId === "boss-fiend" && snap.boss.active && snap.boss.phase !== "dead") {
          lx = snap.boss.x;
          ly = snap.boss.y + 2.1;
          lz = snap.boss.z;
          hasLock = true;
        } else if (snap.lockedEnemyId) {
          const foe = snap.enemies.find((e) => e.id === snap.lockedEnemyId && e.state !== "dead");
          if (foe) {
            lx = foe.x;
            ly = foe.y + 1.3;
            lz = foe.z;
            hasLock = true;
          }
        }
        if (hasLock) {
          const proj = projectToScreen(lx, ly, lz, cam, vpW, vpH);
          if (proj.visible) {
            lockEl.classList.remove("hidden");
            lockEl.style.transform = `translate(${proj.x.toFixed(0)}px, ${proj.y.toFixed(0)}px)`;
          } else {
            lockEl.classList.add("hidden");
          }
        } else {
          lockEl.classList.add("hidden");
        }
      }

      // World-space waypoint diamond projection
      const wp = snap.waypoint;
      if (!wp.visible) {
        waypointEl.classList.add("hidden");
      } else {
        const proj = projectToScreen(wp.x, wp.y, wp.z, cam, vpW, vpH);
        const dist = Math.round(Math.hypot(wp.x - p.x, wp.z - p.z));
        if (proj.visible && dist > 4) {
          waypointEl.classList.remove("hidden");
          const cx = Math.max(36, Math.min(vpW - 36, proj.x));
          const cy = Math.max(66, Math.min(vpH - 96, proj.y));
          waypointEl.style.transform = `translate(${cx.toFixed(0)}px, ${cy.toFixed(0)}px)`;
          waypointLabel.textContent = `${wp.label} · ${dist} m`;
        } else {
          waypointEl.classList.add("hidden");
        }
      }
    }
  };
}

function projectToScreen(
  wx: number,
  wy: number,
  wz: number,
  cam: CameraPose,
  vpW: number,
  vpH: number
): { x: number; y: number; visible: boolean } {
  const fx = cam.lookX - cam.posX;
  const fy = cam.lookY - cam.posY;
  const fz = cam.lookZ - cam.posZ;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  const fNx = fx / fLen;
  const fNy = fy / fLen;
  const fNz = fz / fLen;

  // right = normalize(cross(forward, up(0,1,0)))
  let rx = -fNz;
  const ry = 0;
  let rz = fNx;
  const rLen = Math.hypot(rx, rz) || 1;
  rx /= rLen;
  rz /= rLen;

  // up = cross(right, forward)
  const ux = ry * fNz - rz * fNy;
  const uy = rz * fNx - rx * fNz;
  const uz = rx * fNy - ry * fNx;

  const dx = wx - cam.posX;
  const dy = wy - cam.posY;
  const dz = wz - cam.posZ;

  const cz = dx * fNx + dy * fNy + dz * fNz;
  if (cz <= 0.5) return { x: 0, y: 0, visible: false };
  const cx = dx * rx + dy * ry + dz * rz;
  const cy = dx * ux + dy * uy + dz * uz;

  const f = 1 / Math.tan(((cam.fov * Math.PI) / 180) * 0.5);
  const aspect = Math.max(0.5, vpW / Math.max(1, vpH));
  const ndcX = (cx / cz) * (f / aspect);
  const ndcY = (cy / cz) * f;

  return {
    x: (ndcX * 0.5 + 0.5) * vpW,
    y: (0.5 - ndcY * 0.5) * vpH,
    visible: true
  };
}
