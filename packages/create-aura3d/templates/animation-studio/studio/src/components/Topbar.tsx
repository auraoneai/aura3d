/* Topbar — logo + version, breadcrumb, saved status, view toggle, Render. */
import { Icon, Logo } from "./Icon";
import type { ViewMode } from "../state/types";

const VIEW_MODES: ViewMode[] = ["Render", "Wireframe", "Storyboard", "Editorial"];

export interface TopbarProps {
  scene: string;
  onRender: () => void;
  rendering: boolean;
  viewMode: ViewMode;
  setViewMode: (m: ViewMode) => void;
  saved: boolean;
}

export function Topbar({ scene, onRender, rendering, viewMode, setViewMode, saved }: TopbarProps) {
  return (
    <header className="top">
      <div className="brand">
        <Logo size={30} />
        <div>
          <div className="wm">
            Aura3D <b>Studio</b>
          </div>
        </div>
      </div>

      <div className="crumb">
        <span className="proj">Animations</span>
        <span className="sep">/</span>
        <span className="scene">{scene}</span>
        <div className="save">
          <span className="dot" style={saved ? undefined : { background: "var(--warn)", boxShadow: "0 0 8px var(--warn)" }} />
          {saved ? "All changes saved" : "Saving…"}
        </div>
      </div>

      <div className="grow" />

      <div className="seg">
        {VIEW_MODES.map((m) => (
          <button key={m} className={viewMode === m ? "on" : ""} onClick={() => setViewMode(m)}>
            <Icon
              name={m === "Render" ? "film" : m === "Wireframe" ? "cube" : m === "Storyboard" ? "grid" : "layers"}
              size={14}
            />
            {m}
          </button>
        ))}
      </div>

      <div className="grow" />

      <button className="btn btn-warm" onClick={onRender} disabled={rendering}>
        <Icon
          name={rendering ? "render" : "play2"}
          size={15}
          style={rendering ? { animation: "sp 2s linear infinite" } : undefined}
        />
        {rendering ? "Rendering…" : "Render"}
      </button>
    </header>
  );
}
