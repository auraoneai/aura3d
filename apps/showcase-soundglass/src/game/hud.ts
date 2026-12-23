import { CHIMES, DOORS, PLAYER_START, ROOMS, RESONANCE_KEY, TUNING, distance, type RoomId, type SimState } from "./contract";

export interface HudActions { pause(): void; resume(): void; restart(): void; throw(): void; interact(): void; mute(): void; motion(): void; help(): void }
const element = (tag: string, className: string, html = "") => { const node = document.createElement(tag); node.className = className; node.innerHTML = html; return node; };
const button = (label: string, action: string, title = "") => `<button type="button" data-action="${action}" title="${title}">${label}</button>`;
export function mountSoundglassHud(actions: HudActions) {
  const root = element("div", "soundglass-ui", `
    <header class="sg-top"><div class="sg-wordmark"><span class="sg-monogram">S<span>♢</span></span><div><span class="sg-overline">A QUIET HEIST IN FIVE MOVEMENTS</span><h1>Soundglass</h1></div></div><div class="sg-top-actions">${button("<span>Ⅱ</span> Pause", "pause", "Pause · P or Esc")}${button("<span>◖</span> Sound on", "mute", "Toggle audio · M")}${button("<span>≈</span> Motion on", "motion", "Reduce movement")}${button("<span>↻</span><span class=\"wide-only\"> Restart</span>", "restart", "Restart · R")}</div></header>
    <section class="sg-objective" aria-label="Current objective"><span class="sg-section-number">01 / THE COMPOSITION</span><div class="sg-objective-title"><span class="sg-diamond">◇</span><h2 id="sg-objective-title">Find the resonance key</h2></div><p id="sg-objective-detail">Tune both chimes in the Archive.<br>Let a bell lead the listening sentinels away.</p><div class="sg-progress"><span class="sg-progress-step current" id="sg-step-one">I</span><i></i><span id="sg-step-two" class="sg-progress-step">II</span><i></i><span id="sg-step-three" class="sg-progress-step">III</span><span class="sg-progress-label" id="sg-progress-label">EXTRACT THE KEY</span></div></section>
    <section class="sg-score"><div><span class="sg-overline">COMPOSITION</span><strong id="sg-time">03:30</strong><span id="sg-tension" class="sg-status">UNHURRIED</span></div><div class="sg-bells-icon">♭<span id="sg-bells">5</span></div><span class="sg-overline">BRASS BELLS</span><span id="sg-cooldown" class="sg-status">READY TO THROW</span></section>
    <aside class="sg-map" aria-label="Conservatory floor plan"><div class="sg-map-head"><span>CONSERVATORY / 01</span><span>◇</span></div><div class="sg-map-grid" id="sg-map-grid"></div><span id="sg-room" class="sg-status">THE VESTIBULE</span></aside>
    <section class="sg-sound-panel" aria-label="Visual sound caption"><div class="sg-sound-wave" aria-hidden="true">${"<i></i>".repeat(24)}</div><div><span class="sg-overline">ACOUSTIC FIELD</span><p id="sg-sound"><span class="sg-key-dot"></span>Only your footsteps.</p><small id="sg-sound-detail">Keep your distance from the listening sentinels.</small></div></section>
    <section class="sg-tutorial" id="sg-tutorial"><button class="sg-tutorial-close" data-action="help" aria-label="Dismiss field notes">×</button><span class="sg-overline">FIELD NOTES / FIRST VISIT</span><p><kbd>WASD</kbd> move softly <span>·</span> <kbd>Shift</kbd> hurry, loudly<br><kbd>Space</kbd> throw a bell to the gold marker<br><kbd>E</kbd> open, tune, recover, or take<br><small>Aim with your pointer. Touch: joystick + bell.<br>Close doors to muffle the next chamber.</small></p></section>
    <div class="sg-prompt-wrap"><div id="sg-prompt" class="sg-prompt"><kbd>E</kbd><div><strong>Find the resonant passage</strong><span>The listening garden is just ahead.</span></div></div><div class="sg-control-hint"><kbd>Q</kbd> THROW FORWARD <span>·</span> <kbd>SHIFT</kbd> HURRY <span>·</span> <kbd>P</kbd> PAUSE</div></div>
    <div class="sg-touch-controls" aria-label="Touch controls"><div class="sg-joystick" id="sg-joystick" aria-label="Movement joystick"><span>MOVE</span><i id="sg-stick"></i></div><div class="sg-touch-actions"><button id="sg-touch-interact" aria-label="Interact"><b>E</b> USE</button><button id="sg-touch-throw" aria-label="Throw bell">♭<span>BELL</span></button></div></div>
    <div class="sg-toast" role="status" id="sg-toast" aria-live="polite"></div>
    <div class="sg-modal-wrap" id="sg-modal" hidden><section class="sg-modal" role="dialog" aria-modal="true" aria-labelledby="sg-modal-title"><span class="sg-overline" id="sg-modal-overline">A MOMENT BETWEEN NOTES</span><div class="sg-modal-emblem">◈</div><h2 id="sg-modal-title">The conservatory waits.</h2><p id="sg-modal-description">Sentinels, bells and sound paths are frozen.</p><div id="sg-result-stats" hidden></div><div class="sg-modal-actions">${button("Continue listening", "resume")}${button("Begin again", "restart")}</div><span class="sg-modal-controls">P / Esc to resume · R to restart</span><p class="sg-teaching">Open a passage. Throw a bell through it.<br>A sound only works when a listener can hear it.<br><strong>Every cue has a visual caption.</strong></p></section></div>
    <div class="sg-sr-only" aria-label="Sentinel states" id="sg-guard-states"></div>
  `);
  document.body.append(root);
  const query = <T extends HTMLElement = HTMLElement>(selector: string): T => root.querySelector<T>(selector)!;
  const modal = query("#sg-modal");
  const tutorial = query("#sg-tutorial");
  const input = { moveX: 0, moveZ: 0 };
  try { if (localStorage.getItem("soundglass-taught") === "1") tutorial.hidden = true; } catch { /* storage can be disabled */ }
  root.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const action = target.closest<HTMLButtonElement>("[data-action]")?.dataset.action as keyof HudActions | undefined;
    if (!action) return;
    actions[action]();
    if (action === "help") { tutorial.hidden = true; try { localStorage.setItem("soundglass-taught", "1"); } catch { /* no persistence necessary */ } }
  });
  root.addEventListener("keydown", (event) => { if (event.target instanceof HTMLButtonElement && event.code === "Space") { event.preventDefault(); event.stopPropagation(); } });
  const pad = query("#sg-joystick");
  const stick = query("#sg-stick");
  let joystickPointer: number | null = null;
  const moveStick = (event: PointerEvent) => {
    if (joystickPointer !== event.pointerId) return;
    const box = pad.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2, y = event.clientY - box.top - box.height / 2;
    const length = Math.hypot(x, y); const scale = length > box.width * 0.35 ? box.width * 0.35 / length : 1;
    input.moveX = x / (box.width * 0.35) * (scale < 1 ? scale : 1);
    input.moveZ = y / (box.height * 0.35) * (scale < 1 ? scale : 1);
    stick.style.transform = `translate(${x * scale}px, ${y * scale}px)`;
  };
  pad.addEventListener("pointerdown", (event) => { event.preventDefault(); joystickPointer = event.pointerId; pad.setPointerCapture(event.pointerId); moveStick(event); });
  pad.addEventListener("pointermove", moveStick);
  const release = () => { joystickPointer = null; input.moveX = 0; input.moveZ = 0; stick.style.transform = ""; };
  pad.addEventListener("pointerup", release); pad.addEventListener("pointercancel", release); pad.addEventListener("lostpointercapture", release);
  const send = (callback: () => void) => (event: PointerEvent) => { event.preventDefault(); callback(); };
  query("#sg-touch-throw").addEventListener("pointerdown", send(actions.throw), { passive: false });
  query("#sg-touch-interact").addEventListener("pointerdown", send(actions.interact), { passive: false });
  let modalMode = "";
  const mapGrid = query("#sg-map-grid");
  mapGrid.innerHTML = (Object.keys(ROOMS) as RoomId[]).map((id) => `<div class="map-room map-${id}"><span>${ROOMS[id].short}</span><i></i></div>`).join("");
  return {
    getInput: () => ({ ...input }),
    render(state: SimState, extra: { paused: boolean; muted: boolean; reducedMotion: boolean; help: boolean }) {
      const seconds = Math.floor(state.frame / 60);
      query("#sg-time").textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
      query("#sg-bells").textContent = String(state.player.bells);
      query("#sg-cooldown").textContent = state.throwCooldown > 0 ? `SETTLING ${state.throwCooldown.toFixed(1)}s` : state.player.bells ? "READY TO THROW" : "RECOVER A BELL";
      query("#sg-room").textContent = ROOMS[state.room].name;
      query("#sg-objective-title").textContent = state.hasKey ? "Return to the Vestibule" : state.chimes.every(Boolean) ? "Take the resonance key" : "Find the resonance key";
      const count = state.chimes.filter(Boolean).length;
      query("#sg-objective-detail").innerHTML = state.hasKey ? "The alarm lattice is awake.<br>Reach the gold exit before its sweep completes.<br><strong>Move softly. Keep your distance.</strong>" : count === 2 ? "The vault is open, south of the Fern Gallery.<br>A bell can pull the Custodian away.<br><strong>Take the key. Then return here.</strong>" : `Tune both chimes in the Archive. <strong>${count}/2 tuned.</strong><br>Let a bell lead the listening sentinels away.<br>Close doors to muffle your passage.`;
      query("#sg-step-one").className = `sg-progress-step ${count > 0 ? "done" : "current"}`;
      query("#sg-step-two").className = `sg-progress-step ${state.hasKey ? "done" : count === 2 ? "current" : ""}`;
      query("#sg-step-three").className = "sg-progress-step";
      query("#sg-progress-label").textContent = state.hasKey ? `${Math.round(state.alertFrames / 60)}s / 120s ALARM` : `${count} / 2 CHIMES`;
      query("#sg-tension").textContent = state.sentinels.some((g) => g.mood === "investigate") ? "LISTENERS STIR" : state.sentinels.some((g) => g.mood === "listen") ? "A LISTENER PAUSES" : state.hasKey ? "LATTICE AWAKE" : "UNHURRIED";
      query("#sg-tension").classList.toggle("is-alert", state.sentinels.some((g) => g.mood === "listen" || g.mood === "investigate"));
      const sound = state.sounds.at(-1);
      const soundNames = { footstep: "Soft footfall", hurry: "Loud footfall", bell: "A brass bell rings", door: "A resonant door carries", resonance: "A chime sings" };
      query("#sg-sound").innerHTML = `<span class="sg-key-dot"></span>${sound ? soundNames[sound.kind] : "Only your footsteps."}`;
      const pathText = state.heardRooms.length ? state.heardRooms.map((room) => `${ROOMS[room.room].short.toLowerCase()} ${Math.round(room.loudness * 100)}%`).join(" → ") : "Marble absorbs the sound";
      query("#sg-sound-detail").textContent = sound ? `${sound.kind.toUpperCase()} · ${Math.round(sound.loudness * 100)} dB / ${pathText}` : "Keep your distance from the listening sentinels.";
      query("#sg-sound").classList.toggle("loud", Boolean(sound && sound.loudness > 0.5));
      const prompt = query("#sg-prompt");
      if (state.prompt) prompt.innerHTML = `<kbd>E</kbd><div><strong>${state.prompt.text}</strong><span>${state.prompt.detail}</span></div>`;
      else prompt.innerHTML = `<span class="sg-diamond">◇</span><div><strong>${state.hasKey ? "Return to the exit" : count ? "Follow the gold diamond to the next chime" : "Find the first chime"}</strong><span>Hold Space? No: press Space to throw toward your pointer.</span></div>`;
      root.querySelectorAll<HTMLElement>(".map-room").forEach((room) => {
        const id = [...room.classList].find((value) => value.startsWith("map-"))?.slice(4);
        room.classList.toggle("here", ROOMS[state.room].name === ROOMS[id as RoomId]?.name);
        const dot = room.querySelector<HTMLElement>("i")!;
        dot.title = id === "vault" ? "Resonance key" : ROOMS[id as RoomId]?.short ?? "";
      });
      const cue = state.cues.at(-1);
      const toast = query("#sg-toast");
      toast.innerHTML = cue ? `<span>${cue.text}</span><small>${cue.detail}</small>` : "";
      toast.dataset.tone = cue?.tone ?? "quiet";
      query("#sg-guard-states").innerHTML = state.sentinels.map((guard) => `<p>${guard.name}: ${guard.mood}. ${guard.mood === "investigate" ? "Moving to a last-heard sound." : "Distance from you: " + distance(guard, state.player).toFixed(1) + " metres."}</p>`).join("");
      query<HTMLButtonElement>('[data-action="mute"]').innerHTML = `<span>◖</span> ${extra.muted ? "Sound off" : "Sound on"}`;
      query<HTMLButtonElement>('[data-action="mute"]').setAttribute("aria-pressed", String(extra.muted));
      query<HTMLButtonElement>('[data-action="motion"]').innerHTML = `<span>≈</span> ${extra.reducedMotion ? "Motion reduced" : "Motion on"}`;
      query<HTMLButtonElement>('[data-action="motion"]').setAttribute("aria-pressed", String(extra.reducedMotion));
      query("#sg-toast").classList.toggle("is-visible", Boolean(cue));
      const nextMode = extra.paused ? "paused" : state.phase;
      if (nextMode !== modalMode) {
        modalMode = nextMode;
        modal.hidden = nextMode === "playing";
        if (!modal.hidden) {
          query("#sg-modal-overline").textContent = nextMode === "paused" ? "A MOMENT BETWEEN NOTES" : nextMode === "won" ? "THE FINAL MOVEMENT / RESOLVED" : "THE COMPOSITION / INTERRUPTED";
          query("#sg-modal-title").textContent = nextMode === "paused" ? "The conservatory waits." : nextMode === "won" ? "Silence, with the key." : "The listeners found you.";
          query("#sg-modal-description").textContent = nextMode === "paused" ? "Sentinels, bells and sound paths are frozen." : state.reason;
          query<HTMLButtonElement>('[data-action="resume"]').hidden = nextMode !== "paused";
          query("#sg-modal-controls").textContent = nextMode === "paused" ? "P / Esc to resume · R to restart" : "R to begin a new composition";
          query("#sg-tutorial").hidden = true;
          const stats = query("#sg-result-stats");
          stats.hidden = nextMode === "paused";
          stats.innerHTML = `<div><strong>${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}</strong><span>COMPOSITION</span></div><div><strong>${count}/2</strong><span>CHIMES TUNED</span></div><div><strong>${state.pathSwitches}</strong><span>PASSAGES CHANGED</span></div>`;
          query<HTMLButtonElement>(nextMode === "paused" ? '[data-action="resume"]' : '[data-action="restart"]').focus({ preventScroll: true });
        }
      }
    },
    dispose() { release(); root.remove(); }
  };
}
