/* Inspector / Properties — context panel for the current selection + 6.4.1 Set & Look controls. */
import { Fragment, type ReactNode } from "react";
import { Icon } from "./Icon";
import { cap, fmt, shade } from "../state/util";
import type {
  CosmicStagePreset,
  DioramaArchetype,
  EpisodeDocument,
  Selection,
  SetLookPostPassId,
  SetRenderHost,
  SetTemplate641Id
} from "../state/types";

const STANDARD_CLIP_IDS = [
  "idle", "talk", "gesture", "point", "nod", "wave",
  "walk", "run", "react",
  "sit", "shrug", "cross_arms", "salute", "shake_head"
];

const SET_TEMPLATES_641: readonly { id: SetTemplate641Id; label: string }[] = [
  { id: "studio", label: "Studio Cyclorama" },
  { id: "garage", label: "Garage Workshop" },
  { id: "office", label: "Sunlit Office" },
  { id: "kitchen", label: "Warm Kitchen" },
  { id: "moon-garden", label: "Moon Garden" },
  { id: "space-station", label: "Space Station" },
  { id: "meadow", label: "Clover Meadow" },
  { id: "cosmic-stage", label: "Cosmic Stage (Wedge #1)" },
  { id: "history-diorama", label: "History Diorama (Wedge #2)" },
  { id: "broadcast-desk", label: "Broadcast Desk (Wedge #3)" }
];

const LOOK_POST_PASSES: readonly { id: SetLookPostPassId; label: string }[] = [
  { id: "none", label: "None (Clean)" },
  { id: "kodak-2383", label: "Kodak 2383 Film" },
  { id: "tungsten-500t", label: "Tungsten 500T" },
  { id: "edinburgh-35mm", label: "Edinburgh 35mm" },
  { id: "engraving-hatch", label: "Engraving Hatch (NPR)" },
  { id: "painted-valley", label: "Painted Valley" },
  { id: "oil-paint", label: "Oil Paint" },
  { id: "watercolour", label: "Watercolour" },
  { id: "moebius-ink", label: "Moebius Ink" }
];

const RENDER_HOSTS: readonly { id: SetRenderHost; label: string }[] = [
  { id: "auto", label: "Auto (6.4.1 Smart)" },
  { id: "aura-app", label: "createAuraApp (Full 6.4.1)" },
  { id: "low-level", label: "Low-Level Renderer" }
];

const COSMIC_PRESETS: readonly CosmicStagePreset[] = [
  "earth-saturn-rings",
  "kerr-black-hole",
  "mars-orbit",
  "nebula-deep"
];

const DIORAMA_ARCHETYPES: readonly DioramaArchetype[] = [
  "tactical-map",
  "artifact-pedestal",
  "architectural-relief",
  "naval-coast",
  "timeline-zoom"
];

function Field({
  label,
  icon,
  value,
  mono,
  act,
  chev
}: {
  label: string;
  icon?: string;
  value: ReactNode;
  mono?: boolean;
  act?: boolean;
  chev?: boolean;
}) {
  return (
    <div className={"field" + (act ? " act" : "")}>
      <div className="fl">
        {icon && <Icon name={icon} size={11} />}
        {label}
      </div>
      <div className={"fv" + (mono ? " mono" : "")}>
        {value}
        {chev && (
          <span className="chev">
            <Icon name="chevD" size={13} />
          </span>
        )}
      </div>
    </div>
  );
}

function Sec({ children }: { children: ReactNode }) {
  return (
    <div className="insp-sec">
      {children}
      <span className="ln" />
    </div>
  );
}

export interface InspectorProps {
  data: EpisodeDocument;
  sel: Selection | null;
  onRunCommand?: (cmd: string) => void;
}

export function Inspector({ data, sel, onRunCommand }: InspectorProps) {
  if (!sel) {
    return (
      <section className="panel insp">
        <div className="panel-h">
          <Icon name="sliders" size={15} style={{ color: "var(--tx-dim)" }} />
          <span className="ttl">Inspector</span>
        </div>
        <div className="insp-empty">
          <Icon name="sliders" size={26} style={{ color: "var(--tx-faint)", opacity: 0.6 }} />
          <div>Nothing selected.</div>
          <div>Select a shot, character, set, or prop — or describe a scene in the Director Console.</div>
        </div>
      </section>
    );
  }
  const typeLabel = ({ shot: "Shot", cast: "Character", set: "Set", prop: "Prop" } as Record<string, string>)[sel.type] || "—";
  let body: ReactNode = null;

  if (sel.type === "shot") {
    const s = data.shots.find((x) => x.id === sel.id) || data.shots[0];
    const idx = data.shots.indexOf(s) + 1;
    const beats = data.beats.filter((b) => b.shot === s.id);
    const look = data.look;
    body = (
      <Fragment>
        <div className="insp-hero" style={{ backgroundImage: "url(" + s.frame + ")" }}>
          <div className="ov" />
          <div className="tag">{"SHOT " + String(idx).padStart(2, "0")}</div>
          <div className="cap">
            <div className="nm">{s.name}</div>
            <div className="sub">{s.cam}</div>
          </div>
        </div>
        <div className="prop-grid">
          <Field label="Duration" icon="history" value={s.dur + "s"} mono />
          <Field label="Lens" icon="camera" value={s.cam.split("·")[1] || s.cam} mono />
          <Field label="In" value={fmt(s.start)} mono />
          <Field label="Out" value={fmt(s.start + s.dur)} mono />
        </div>
        <div className="prop-grid one">
          <Field label="Framing" icon="frame" value={s.cam.split("·")[0]} />
        </div>
        {look && (
          <Fragment>
            <Sec>Stage &amp; Look (6.4.1)</Sec>
            <div className="prop-grid one">
              <Field
                label="Set (10 templates)"
                icon="globe"
                value={
                  <select
                    className="insp-select"
                    value={look.templateId}
                    disabled={!onRunCommand}
                    onChange={(e) => onRunCommand?.(`set ${e.target.value}`)}
                  >
                    {SET_TEMPLATES_641.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                }
              />
            </div>
            <div className="prop-grid">
              <Field
                label="Post-Pass"
                icon="sparkles"
                value={
                  <select
                    className="insp-select"
                    value={look.lookPostPass}
                    disabled={!onRunCommand}
                    onChange={(e) => onRunCommand?.(`set-look --post ${e.target.value}`)}
                  >
                    {LOOK_POST_PASSES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                }
              />
              <Field
                label="Render Host"
                icon="bolt"
                value={
                  <select
                    className="insp-select"
                    value={look.renderHost}
                    disabled={!onRunCommand}
                    onChange={(e) => onRunCommand?.(`set-look --render-host ${e.target.value}`)}
                  >
                    {RENDER_HOSTS.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.label}
                      </option>
                    ))}
                  </select>
                }
              />
            </div>
          </Fragment>
        )}
        <Sec>Cast in shot</Sec>
        <div className="castrow">
          {s.who.map((id) => {
            const c = data.cast.find((x) => x.id === id);
            if (!c) return null;
            return (
              <div key={id} className="castchip">
                <span className="d" style={{ background: c.color }}>
                  {c.glyph}
                </span>
                {c.name}
              </div>
            );
          })}
        </div>
        <Sec>{beats.length + " beat" + (beats.length === 1 ? "" : "s") + " · director plan"}</Sec>
        {beats.length ? (
          <div className="beat-plan">
            {beats.map((b) => {
              const speaker = data.cast.find((x) => x.id === b.who);
              const listener = data.cast.find((x) => x.id === b.listener);
              return (
                <div key={b.id} className="beat-row" data-testid="director-beat">
                  <div className="beat-line">“{cap(b.text)}”</div>
                  <div className="beat-intents">
                    <span className="beat-chip cam" title="camera framing">{b.camera}</span>
                    <span className="beat-chip spk" title="speaker action">
                      {(speaker?.name ?? b.who)} · {b.speakingIntent}
                    </span>
                    {b.listener && (
                      <span className="beat-chip lst" title="listener reaction">
                        {(listener?.name ?? b.listener)} · {b.listenerIntent}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="insp-note">No dialogue beats yet — direct one from the console.</div>
        )}
      </Fragment>
    );
  } else if (sel.type === "cast") {
    const c = data.cast.find((x) => x.id === sel.id) || data.cast[0];
    const appears = data.shots.filter((s) => s.who.includes(c.id)).length;
    body = (
      <Fragment>
        <div className="insp-avatar" style={{ background: "linear-gradient(150deg," + c.color + "," + shade(c.color) + ")" }}>
          {c.glyph}
        </div>
        <div className="insp-name">{c.name}</div>
        <div className="insp-sub">{c.kind}</div>
        <div className="prop-grid">
          <Field label="Lines" icon="mic" value={c.lines || 0} mono />
          <Field label="In shots" icon="film" value={appears} mono />
          <Field
            label="Accent"
            value={
              <span style={{ display: "flex", alignItems: "center", gap: 7 }}>
                <span style={{ width: 13, height: 13, borderRadius: 4, background: c.color }} />
                {c.color}
              </span>
            }
          />
        </div>
        <div className="prop-grid one">
          <Field
            label="Default clip"
            icon="film"
            value={
              <select
                disabled
                value={c.defaultClip ?? "idle"}
                style={{
                  width: "100%",
                  background: "transparent",
                  color: "inherit",
                  border: "none",
                  fontFamily: "var(--mono)",
                  fontSize: 12,
                  cursor: "not-allowed"
                }}
              >
                {STANDARD_CLIP_IDS.map((id) => (
                  <option key={id} value={id}>{id}</option>
                ))}
              </select>
            }
          />
        </div>
        <div className="prop-grid">
          <Field label="Mouth morph" icon="mic" value={c.mouthMorphIndex ?? -1} mono />
          <Field
            label="Foot IK"
            icon="zap"
            value={
              <input
                type="checkbox"
                disabled
                checked={!!c.footIk}
                style={{ cursor: "not-allowed" }}
              />
            }
          />
        </div>
        <div className="prop-grid one">
          <Field
            label="Grade intent"
            value={
              <span className="beat-chip cam" style={{ fontSize: 10 }}>
                {c.gradeAwareIntent ?? "—"}
              </span>
            }
          />
        </div>
        <div className="insp-note">
          {c.name + " is rigged and assignable to any beat. Type \"cast\" commands in the console to re-pose or re-cast."}
        </div>
      </Fragment>
    );
  } else if (sel.type === "set") {
    const o = data.sets.find((x) => x.id === sel.id) || data.sets[0];
    const look = o?.look ?? data.look;
    body = (
      <Fragment>
        <div className="insp-avatar" style={{ background: "linear-gradient(150deg,#2b3350,#1a2032)", fontSize: 22 }}>
          <Icon name={o?.icon ?? "globe"} size={26} style={{ color: "var(--acc)" }} />
        </div>
        <div className="insp-name">{o?.name ?? "Set"}</div>
        <div className="insp-sub">{"Aura3D 6.4.1 Set · " + (look?.templateId ?? "studio")}</div>

        <Sec>Set Template (10 Built-In)</Sec>
        <div className="prop-grid one">
          <Field
            label="Template"
            icon="globe"
            value={
              <select
                className="insp-select"
                value={look?.templateId ?? "studio"}
                disabled={!onRunCommand}
                onChange={(e) => onRunCommand?.(`set ${e.target.value}`)}
              >
                {SET_TEMPLATES_641.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            }
          />
        </div>

        <Sec>6.4.1 Look &amp; Render Host</Sec>
        <div className="prop-grid">
          <Field
            label="Style"
            icon="wand"
            value={
              <select
                className="insp-select"
                value={look?.style ?? "pbr"}
                disabled={!onRunCommand}
                onChange={(e) => onRunCommand?.(`set-look --style ${e.target.value}`)}
              >
                <option value="pbr">PBR 6.4.1</option>
                <option value="toon">Toon Cel</option>
              </select>
            }
          />
          <Field
            label="Render Host"
            icon="bolt"
            value={
              <select
                className="insp-select"
                value={look?.renderHost ?? "auto"}
                disabled={!onRunCommand}
                onChange={(e) => onRunCommand?.(`set-look --render-host ${e.target.value}`)}
              >
                {RENDER_HOSTS.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.label}
                  </option>
                ))}
              </select>
            }
          />
        </div>

        <div className="prop-grid one">
          <Field
            label="Film / NPR Post-Pass"
            icon="sparkles"
            value={
              <select
                className="insp-select"
                value={look?.lookPostPass ?? "none"}
                disabled={!onRunCommand}
                onChange={(e) => onRunCommand?.(`set-look --post ${e.target.value}`)}
              >
                {LOOK_POST_PASSES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            }
          />
        </div>

        {look?.templateId === "cosmic-stage" && (
          <div className="prop-grid one">
            <Field
              label="Cosmic Preset"
              icon="planet"
              value={
                <select
                  className="insp-select"
                  value={look.cosmicPreset ?? "earth-saturn-rings"}
                  disabled={!onRunCommand}
                  onChange={(e) => onRunCommand?.(`set-look --cosmic ${e.target.value}`)}
                >
                  {COSMIC_PRESETS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              }
            />
          </div>
        )}

        {look?.templateId === "history-diorama" && (
          <div className="prop-grid one">
            <Field
              label="Diorama Archetype"
              icon="layers"
              value={
                <select
                  className="insp-select"
                  value={look.dioramaArchetype ?? "tactical-map"}
                  disabled={!onRunCommand}
                  onChange={(e) => onRunCommand?.(`set-look --diorama ${e.target.value}`)}
                >
                  {DIORAMA_ARCHETYPES.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              }
            />
          </div>
        )}

        <Sec>6.4.1 Environment Toggles</Sec>
        <div className="insp-toggles">
          <button
            className={"ed-toggle" + (look?.vsmShadows ? " on" : "")}
            disabled={!onRunCommand}
            onClick={() => onRunCommand?.(`set-look --vsm ${look?.vsmShadows ? "off" : "on"}`)}
          >
            VSM Shadows
          </button>
          <button
            className={"ed-toggle" + (look?.botanicalFoliage ? " on" : "")}
            disabled={!onRunCommand}
            onClick={() => onRunCommand?.(`set-look --foliage ${look?.botanicalFoliage ? "off" : "on"}`)}
          >
            Foliage
          </button>
          <button
            className={"ed-toggle" + (look?.crystalWater ? " on" : "")}
            disabled={!onRunCommand}
            onClick={() => onRunCommand?.(`set-look --water ${look?.crystalWater ? "off" : "on"}`)}
          >
            Water
          </button>
          <button
            className={"ed-toggle" + (look?.auroraNightSky ? " on" : "")}
            disabled={!onRunCommand}
            onClick={() => onRunCommand?.(`set-look --aurora ${look?.auroraNightSky ? "off" : "on"}`)}
          >
            Aurora
          </button>
        </div>
      </Fragment>
    );
  } else {
    const o = data.props.find((x) => x.id === sel.id) || data.props[0];
    body = (
      <Fragment>
        <div className="insp-avatar" style={{ background: "linear-gradient(150deg,#2b3350,#1a2032)", fontSize: 22 }}>
          <Icon name={o.icon} size={26} style={{ color: "var(--acc)" }} />
        </div>
        <div className="insp-name">{o.name}</div>
        <div className="insp-sub">{typeLabel + " · " + o.meta}</div>
        <div className="prop-grid">
          <Field label="Type" value={o.meta} mono />
        </div>
        <div className="insp-note">Linked into the working document. Place or clear props via “dress …” / “clear-props”.</div>
      </Fragment>
    );
  }

  return (
    <section className="panel insp">
      <div className="panel-h">
        <Icon name="sliders" size={15} style={{ color: "var(--tx-dim)" }} />
        <span className="ttl">Inspector</span>
        <span className="sp" />
        <span
          style={{
            fontFamily: "var(--mono)",
            fontSize: 10,
            color: "var(--acc)",
            background: "rgba(123,123,255,.12)",
            border: "1px solid rgba(123,123,255,.25)",
            padding: "2px 7px",
            borderRadius: 6
          }}
        >
          {typeLabel}
        </span>
      </div>
      <div className="insp-scroll">{body}</div>
    </section>
  );
}
