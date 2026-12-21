/* EditorialPanel — Unified Remotion 2D Hybrid Editorial & YouTube Broadcast Factory UI. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./Icon";
import {
  composeEditorial,
  fetchEditorialState,
  runBroadcastStep,
  runRender,
  runSceneCommand
} from "../state/backend";
import type {
  BroadcastQcGateInfo,
  BroadcastQcReport,
  BroadcastStepId,
  EditorialAspectRatio,
  EditorialCompositionId,
  EditorialCutawayCard,
  EditorialOverlayCard,
  EditorialRatioTarget,
  EditorialStateResponse,
  EpisodeDocument
} from "../state/types";

interface CompositionMeta {
  id: EditorialCompositionId;
  label: string;
  ratio: EditorialAspectRatio | "dual";
  tag: string;
  featured?: boolean;
}

const COMPOSITIONS: readonly CompositionMeta[] = [
  { id: "ShortsVertical", label: "Shorts Vertical", ratio: "9:16", tag: "YouTube Shorts · Safe Area", featured: true },
  { id: "DocMaster16x9", label: "Doc Master 16:9", ratio: "16:9", tag: "Mini-Doc · Chapters & PiP", featured: true },
  { id: "EpisodeCut", label: "Episode Cut", ratio: "dual", tag: "Narrative Master" },
  { id: "Demo30", label: "Demo 30s", ratio: "16:9", tag: "Product Walkthrough" },
  { id: "Trailer15", label: "Trailer 15s", ratio: "16:9", tag: "High-Pace Teaser" },
  { id: "Hero3D12", label: "Hero 3D 12s", ratio: "16:9", tag: "Pure Aura3D Showcase" },
  { id: "Data15", label: "Data 15s", ratio: "16:9", tag: "Metrics & Callouts" },
  { id: "Portrait12", label: "Portrait 12s", ratio: "9:16", tag: "Vertical Spotlight" },
  { id: "Voice20", label: "Voice 20s", ratio: "16:9", tag: "Narrated Explainer" }
];

const OVERLAY_KINDS: readonly EditorialOverlayCard["kind"][] = [
  "title",
  "chapter",
  "lower-third",
  "date-stamp",
  "callout",
  "metric",
  "end-card"
];

const CUTAWAY_LAYOUTS: readonly EditorialCutawayCard["layout"][] = ["pip", "split", "full-frame"];

interface PipelineStageDef {
  id: "audio-sync" | "repace" | "render-plates" | "compose" | "mix" | "qc" | "thumbnail" | "publish-dry-run";
  label: string;
  cli: string;
  icon: string;
}

const PIPELINE_STAGES: readonly PipelineStageDef[] = [
  { id: "audio-sync", label: "Audio Sync", cli: "animation-scene audio-sync --dry-run", icon: "mic" },
  { id: "repace", label: "Repace", cli: "animation-scene repace", icon: "sliders" },
  { id: "render-plates", label: "Render Plates", cli: "animation-scene render --export-plates --format both", icon: "film" },
  { id: "compose", label: "Compose", cli: "animation-scene compose", icon: "layers" },
  { id: "mix", label: "Mix -14 LUFS", cli: "animation-scene mix", icon: "sound" },
  { id: "qc", label: "Broadcast QC", cli: "animation-scene qc --allow-silent", icon: "check" },
  { id: "thumbnail", label: "Thumbnail", cli: "animation-scene thumbnail", icon: "image" },
  { id: "publish-dry-run", label: "Publish Dry-Run", cli: "animation-scene publish --dry-run", icon: "share" }
];

export interface EditorialPanelProps {
  data: EpisodeDocument;
  docExists: boolean;
  onRefreshDocument: () => Promise<unknown>;
  onToast: (msg: string, kind: "ok" | "tip") => void;
}

function escapeShellArg(value: string): string {
  return value.replace(/["\\]/g, "").trim();
}

function formatQcGateSummary(key: string, gate: BroadcastQcGateInfo): { label: string; detail: string } {
  switch (key) {
    case "ffprobeStream":
      return { label: "FFprobe", detail: gate.reason ?? (gate.passed ? "H.264 / yuv420p" : "Stream invalid") };
    case "realGpuProvenance":
      return {
        label: "GPU",
        detail: typeof gate.glRenderer === "string" ? gate.glRenderer : gate.reason ?? (gate.passed ? "Real GPU" : "Software renderer")
      };
    case "dHashMotionDelta": {
      const minD = typeof gate.minHammingDistance === "number" ? gate.minHammingDistance : null;
      const maxD = typeof gate.maxHammingDistance === "number" ? gate.maxHammingDistance : null;
      return {
        label: "dHash",
        detail: minD !== null && maxD !== null ? `Δ ${minD}..${maxD}` : gate.reason ?? (gate.passed ? "Motion verified" : "Duplicate frames")
      };
    }
    case "audioLoudness": {
      const lufs = typeof gate.integratedLufs === "number" ? `${gate.integratedLufs.toFixed(1)} LUFS` : null;
      return { label: "LUFS", detail: gate.skipped ? "Silent bypass" : lufs ?? gate.reason ?? (gate.passed ? "-14 LUFS" : "Out of spec") };
    }
    case "avSync": {
      const drift = typeof gate.driftSec === "number" ? `${Math.round(gate.driftSec * 1000)}ms` : null;
      return { label: "Sync", detail: gate.skipped ? "Silent bypass" : drift ?? gate.reason ?? (gate.passed ? "<=33ms" : "Drift exceeded") };
    }
    case "flashSafetyWcag": {
      const maxF = typeof gate.maxGeneralFlashesPerSec === "number" ? `${gate.maxGeneralFlashesPerSec}/s` : null;
      return { label: "Flash", detail: maxF ? `WCAG ${maxF}` : gate.reason ?? (gate.passed ? "WCAG Safe" : "Flash violation") };
    }
    case "paidTierRights":
      return { label: "Rights", detail: gate.skipped ? "Silent bypass" : gate.reason ?? (gate.passed ? "PAID_TIERS" : "Unverified tier") };
    case "captionsAndVariety":
      return { label: "Variety", detail: gate.reason ?? (gate.passed ? "Captions + Rhythm" : "Variety warning") };
    case "textSafety": {
      const issues = typeof gate.issueCount === "number" ? `${gate.issueCount} issue${gate.issueCount === 1 ? "" : "s"}` : null;
      return { label: "Text", detail: gate.reason ?? (gate.passed ? "Readcheck clean" : issues ?? "Text unsafe") };
    }
    case "slopLint": {
      const floor = typeof gate.floor === "number" ? gate.floor : 0;
      const reflex = typeof gate.reflexUnwaived === "number" ? gate.reflexUnwaived : 0;
      const finish = typeof gate.finish === "number" ? gate.finish : 0;
      const waived = Array.isArray(gate.waived) ? gate.waived.length : 0;
      const house = gate.houseStyle === true ? " · house style" : "";
      if (gate.skipped) return { label: "Slop", detail: gate.reason ?? "Skipped" };
      return {
        label: "Slop",
        detail: gate.passed
          ? `Clean${finish > 0 ? ` · ${finish} note${finish === 1 ? "" : "s"}` : ""}${waived > 0 ? ` · ${waived} waived` : ""}${house}`
          : `${floor} floor · ${reflex} reflex${waived > 0 ? ` · ${waived} waived` : ""}${house}`
      };
    }
    case "slideshowRisk": {
      const frac = typeof gate.flaggedFraction === "number" ? `${Math.round(gate.flaggedFraction * 100)}% static` : null;
      const advisory = gate.advisory === true && gate.risky === true ? " (advisory)" : "";
      if (gate.skipped) return { label: "Motion plan", detail: gate.reason ?? "Skipped" };
      return { label: "Motion plan", detail: frac ? `${frac}${advisory}` : gate.reason ?? (gate.passed ? "Moving shots" : "Slideshow risk") };
    }
    default:
      return { label: key, detail: gate.reason ?? (gate.passed ? "PASS" : "FAIL") };
  }
}

function summarizeFailedQcGates(report: BroadcastQcReport | null): string | null {
  if (!report || report.passed) return null;
  const failed = Object.entries(report.gates)
    .filter(([, g]) => !g.passed)
    .map(([k, g]) => `${k}${g.reason ? ` (${g.reason})` : ""}`);
  if (failed.length === 0) return null;
  return `QC failed: ${failed.join(" · ")}`;
}

export function EditorialPanel({ data, docExists, onRefreshDocument, onToast }: EditorialPanelProps) {
  const [state, setState] = useState<EditorialStateResponse | null>(null);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState<number>(-1);
  const [progressLabel, setProgressLabel] = useState<string>("waiting");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastCli, setLastCli] = useState<string>("animation-scene compose");
  const [lastOutput, setLastOutput] = useState<string>("");
  const [previewSlot, setPreviewSlot] = useState<"16:9" | "9:16" | "master">("16:9");
  const [mediaBust, setMediaBust] = useState<number>(() => Date.now());

  // Editable editorial settings synced from document
  const [composition, setComposition] = useState<EditorialCompositionId>("ShortsVertical");
  const [ratioTarget, setRatioTarget] = useState<EditorialRatioTarget>("9:16");
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [brandTitle, setBrandTitle] = useState<string>("");
  const [accentColor, setAccentColor] = useState<string>("#7b7bff");
  const [burnCaptions, setBurnCaptions] = useState<boolean>(true);
  const [wordHighlight, setWordHighlight] = useState<boolean>(true);
  const [shortsSafe, setShortsSafe] = useState<boolean>(true);

  // Inline overlay add form
  const [ovId, setOvId] = useState("ov-1");
  const [ovKind, setOvKind] = useState<EditorialOverlayCard["kind"]>("callout");
  const [ovHeadline, setOvHeadline] = useState("");
  const [ovStart, setOvStart] = useState("1");
  const [ovEnd, setOvEnd] = useState("5");
  const [ovMetric, setOvMetric] = useState("");

  // Inline cutaway add / fetch form
  const [cwId, setCwId] = useState("cw-1");
  const [cwLayout, setCwLayout] = useState<EditorialCutawayCard["layout"]>("pip");
  const [cwImage, setCwImage] = useState("");
  const [cwStart, setCwStart] = useState("4");
  const [cwEnd, setCwEnd] = useState("9");
  const [cwCredit, setCwCredit] = useState("");
  const [fetchSource, setFetchSource] = useState<"nasa" | "wikimedia">("nasa");
  const [fetchQuery, setFetchQuery] = useState("");

  const progressEs = useRef<EventSource | null>(null);

  const loadEditorial = useCallback(async () => {
    const res = await fetchEditorialState();
    setState(res);
    setMediaBust(Date.now());
    const ed = res.editorial ?? data.editorial;
    if (ed) {
      setComposition(ed.composition);
      setFps(ed.fps);
      setBrandTitle(ed.brandTitle ?? "");
      setAccentColor(ed.accentColor ?? "#7b7bff");
      setBurnCaptions(ed.burnCaptions !== false);
      setWordHighlight(ed.wordHighlightCaptions !== false);
      setShortsSafe(ed.shortsSafeArea !== false);
      if (ed.aspectRatios.includes("16:9") && ed.aspectRatios.includes("9:16")) {
        setRatioTarget("both");
      } else if (ed.aspectRatios.includes("9:16")) {
        setRatioTarget("9:16");
      } else {
        setRatioTarget("16:9");
      }
    }
    if (res.outputs.masterMp4) setPreviewSlot("master");
    else if (res.outputs.mp49x16 && !res.outputs.mp416x9) setPreviewSlot("9:16");
    else if (res.outputs.mp416x9) setPreviewSlot("16:9");
  }, [data.editorial]);

  useEffect(() => {
    void loadEditorial();
  }, [loadEditorial]);

  useEffect(
    () => () => {
      progressEs.current?.close();
      progressEs.current = null;
    },
    []
  );

  const openProgressStream = useCallback(() => {
    progressEs.current?.close();
    const es = new EventSource("/api/render-progress");
    progressEs.current = es;
    setProgressPct(-1);
    setProgressLabel("waiting");
    es.onmessage = (ev) => {
      try {
        const d = JSON.parse(ev.data) as { current: number; total: number; label: string; pct: number };
        if (d.label === "waiting") return;
        setProgressPct(d.pct);
        setProgressLabel(d.label || "rendering");
      } catch {}
    };
    es.onerror = () => {
      /* stream closes naturally on completion */
    };
    return es;
  }, []);

  const closeProgressStream = useCallback((es: EventSource | null) => {
    es?.close();
    if (progressEs.current === es) progressEs.current = null;
  }, []);

  const editorial = state?.editorial ?? data.editorial ?? null;
  const overlays = editorial?.overlays ?? [];
  const cutaways = editorial?.cutaways ?? [];
  const qcReport = state?.qcReport ?? null;
  const outputs = state?.outputs ?? {};
  const hasPlates = Boolean(state?.plateManifest16x9 || state?.plateManifest9x16);
  const hasAnyVideo = Boolean(outputs.masterMp4 || outputs.mp416x9 || outputs.mp49x16);
  const isEmptyState = !hasPlates && !hasAnyVideo;
  const isBusy = busyStage !== null;

  const activeVideoUrl = useMemo(() => {
    const raw =
      previewSlot === "master"
        ? outputs.masterMp4 ?? outputs.mp416x9 ?? outputs.mp49x16
        : previewSlot === "9:16"
          ? outputs.mp49x16 ?? outputs.masterMp4 ?? outputs.mp416x9
          : outputs.mp416x9 ?? outputs.masterMp4 ?? outputs.mp49x16;
    return raw ? `${raw}?t=${mediaBust}` : null;
  }, [mediaBust, outputs.masterMp4, outputs.mp416x9, outputs.mp49x16, previewSlot]);

  const qcFailureSummary = useMemo(() => summarizeFailedQcGates(qcReport), [qcReport]);

  const commitEditorialSpec = async (overrides?: {
    composition?: EditorialCompositionId;
    ratio?: EditorialRatioTarget;
    fps?: 24 | 30 | 60;
    captions?: boolean;
    wordHighlight?: boolean;
    shortsSafe?: boolean;
  }) => {
    if (isBusy || !docExists) return;
    const nextComp = overrides?.composition ?? composition;
    const nextRatio = overrides?.ratio ?? ratioTarget;
    const nextFps = overrides?.fps ?? fps;
    const nextCaptions = overrides?.captions ?? burnCaptions;
    const nextWord = overrides?.wordHighlight ?? wordHighlight;
    const nextSafe = overrides?.shortsSafe ?? shortsSafe;

    const ratiosArg = nextRatio === "both" ? "16:9,9:16" : nextRatio;
    const parts = [
      `editorial set --composition ${nextComp}`,
      `--fps ${nextFps}`,
      `--ratios ${ratiosArg}`,
      `--captions ${nextCaptions ? "on" : "off"}`,
      `--word-highlight ${nextWord ? "on" : "off"}`,
      `--shorts-safe ${nextSafe ? "on" : "off"}`
    ];
    if (brandTitle.trim()) parts.push(`--brand "${escapeShellArg(brandTitle)}"`);
    if (accentColor.trim()) parts.push(`--accent "${escapeShellArg(accentColor)}"`);
    const cmd = parts.join(" ");
    setLastCli(`animation-scene ${cmd}`);
    setErrorMsg(null);
    const res = await runSceneCommand(cmd);
    if (!res.ok) {
      setErrorMsg(res.output || res.error || "Failed to update editorial config");
      return;
    }
    await onRefreshDocument();
    await loadEditorial();
    onToast(`Editorial updated · ${nextComp} (${nextRatio})`, "ok");
  };

  const handleSelectComposition = (meta: CompositionMeta) => {
    const nextRatio: EditorialRatioTarget =
      meta.ratio === "9:16" ? "9:16" : meta.ratio === "16:9" ? "16:9" : ratioTarget;
    setComposition(meta.id);
    setRatioTarget(nextRatio);
    if (meta.id === "ShortsVertical") setShortsSafe(true);
    if (docExists) {
      void commitEditorialSpec({
        composition: meta.id,
        ratio: nextRatio,
        shortsSafe: meta.id === "ShortsVertical" ? true : shortsSafe
      });
    }
  };

  const handleAddOverlay = async () => {
    if (isBusy || !docExists) return;
    if (!ovId.trim() || !ovHeadline.trim()) {
      setErrorMsg("Overlay requires an ID and headline.");
      return;
    }
    const parts = [
      `editorial overlay --id ${escapeShellArg(ovId)}`,
      `--kind ${ovKind}`,
      `--headline "${escapeShellArg(ovHeadline)}"`,
      `--start ${ovStart}`,
      `--end ${ovEnd}`
    ];
    if (ovMetric.trim()) parts.push(`--metric "${escapeShellArg(ovMetric)}"`);
    const cmd = parts.join(" ");
    setLastCli(`animation-scene ${cmd}`);
    setErrorMsg(null);
    const res = await runSceneCommand(cmd);
    if (!res.ok) {
      setErrorMsg(res.output || "Overlay rejected by validator");
      return;
    }
    setOvHeadline("");
    setOvMetric("");
    setOvId(`ov-${overlays.length + 2}`);
    await onRefreshDocument();
    await loadEditorial();
    onToast(`Overlay "${ovId}" added`, "ok");
  };

  const handleRemoveOverlay = async (id: string) => {
    if (isBusy || !docExists) return;
    const cmd = `editorial overlay --remove --id ${escapeShellArg(id)}`;
    setLastCli(`animation-scene ${cmd}`);
    setErrorMsg(null);
    const res = await runSceneCommand(cmd);
    if (!res.ok) {
      setErrorMsg(res.output || "Failed to remove overlay");
      return;
    }
    await onRefreshDocument();
    await loadEditorial();
  };

  const handleAddCutaway = async () => {
    if (isBusy || !docExists) return;
    if (!cwId.trim() || !cwImage.trim()) {
      setErrorMsg("Cutaway requires an ID and image path.");
      return;
    }
    const parts = [
      `editorial cutaway --id ${escapeShellArg(cwId)}`,
      `--image "${escapeShellArg(cwImage)}"`,
      `--layout ${cwLayout}`,
      `--start ${cwStart}`,
      `--end ${cwEnd}`
    ];
    if (cwCredit.trim()) parts.push(`--credit "${escapeShellArg(cwCredit)}"`);
    const cmd = parts.join(" ");
    setLastCli(`animation-scene ${cmd}`);
    setErrorMsg(null);
    const res = await runSceneCommand(cmd);
    if (!res.ok) {
      setErrorMsg(res.output || "Cutaway rejected by validator");
      return;
    }
    setCwImage("");
    setCwCredit("");
    setCwId(`cw-${cutaways.length + 2}`);
    await onRefreshDocument();
    await loadEditorial();
    onToast(`Cutaway "${cwId}" added`, "ok");
  };

  const handleFetchCutaway = async () => {
    if (isBusy || !docExists) return;
    if (!fetchQuery.trim()) {
      setErrorMsg("Enter a NASA or Wikimedia search query to fetch an archival cutaway.");
      return;
    }
    setBusyStage("fetch-cutaway");
    setErrorMsg(null);
    const id = escapeShellArg(cwId || `cw-${cutaways.length + 1}`);
    const cmd = `editorial fetch-cutaway --query "${escapeShellArg(fetchQuery)}" --id ${id} --start ${cwStart} --end ${cwEnd} --source ${fetchSource} --layout ${cwLayout}`;
    setLastCli(`animation-scene ${cmd}`);
    const res = await runSceneCommand(cmd);
    setBusyStage(null);
    if (!res.ok) {
      setErrorMsg(res.output || "Archival cutaway fetch failed");
      return;
    }
    setFetchQuery("");
    setCwId(`cw-${cutaways.length + 2}`);
    setLastOutput(res.output);
    await onRefreshDocument();
    await loadEditorial();
    onToast(`Archival cutaway fetched (${fetchSource.toUpperCase()})`, "ok");
  };

  const handleRemoveCutaway = async (id: string) => {
    if (isBusy || !docExists) return;
    const cmd = `editorial cutaway --remove --id ${escapeShellArg(id)}`;
    setLastCli(`animation-scene ${cmd}`);
    setErrorMsg(null);
    const res = await runSceneCommand(cmd);
    if (!res.ok) {
      setErrorMsg(res.output || "Failed to remove cutaway");
      return;
    }
    await onRefreshDocument();
    await loadEditorial();
  };

  const runCompose = async (renderPlates: boolean) => {
    if (isBusy) return;
    setBusyStage(renderPlates ? "render-and-compose" : "compose");
    setErrorMsg(null);
    const cli = `animation-scene compose --composition ${composition} --ratio ${ratioTarget}${renderPlates ? " --render-plates" : ""}`;
    setLastCli(cli);
    const es = openProgressStream();
    try {
      const res = await composeEditorial({ composition, ratio: ratioTarget, renderPlates });
      setLastOutput(res.output ?? "");
      if (!res.ok) {
        setErrorMsg(res.error || res.output || "Editorial compose failed");
        return;
      }
      await loadEditorial();
      onToast(`Composed ${composition} (${ratioTarget})`, "ok");
    } finally {
      closeProgressStream(es);
      setBusyStage(null);
    }
  };

  const runPipelineStage = async (stage: PipelineStageDef) => {
    if (isBusy) return;
    if (stage.id === "compose") {
      await runCompose(false);
      return;
    }
    if (stage.id === "render-plates") {
      setBusyStage("render-plates");
      setErrorMsg(null);
      setLastCli(`animation-scene render --aspect ${ratioTarget} --export-plates --format both`);
      const es = openProgressStream();
      try {
        const res = await runRender({ lowFi: true, aspect: ratioTarget, exportPlates: true, format: "both" });
        setLastOutput(res.output ?? "");
        if (!res.ok) {
          setErrorMsg(res.error || res.output || "3D plate render failed");
          return;
        }
        await loadEditorial();
        onToast(`3D plates exported (${ratioTarget})`, "ok");
      } finally {
        closeProgressStream(es);
        setBusyStage(null);
      }
      return;
    }

    setBusyStage(stage.id);
    setErrorMsg(null);
    setLastCli(stage.cli);
    const opts: Record<string, unknown> =
      stage.id === "audio-sync"
        ? { dryRun: true }
        : stage.id === "repace"
          ? { format: ratioTarget === "9:16" ? "short" : "long-form" }
          : stage.id === "qc"
            ? { allowSilent: !state?.beatSheet }
            : {};

    try {
      const res = await runBroadcastStep(stage.id as BroadcastStepId, opts);
      setLastOutput(res.output ?? "");
      await onRefreshDocument();
      await loadEditorial();
      if (!res.ok) {
        setErrorMsg(res.error || res.output || `${stage.label} failed`);
        return;
      }
      onToast(`${stage.label} completed`, "ok");
    } finally {
      setBusyStage(null);
    }
  };

  const stageDone = (id: PipelineStageDef["id"]): boolean => {
    switch (id) {
      case "audio-sync":
        return Boolean(state?.beatSheet);
      case "repace":
        return data.shots.length >= 3;
      case "render-plates":
        return hasPlates;
      case "compose":
        return Boolean(outputs.mp416x9 || outputs.mp49x16);
      case "mix":
        return Boolean(outputs.masterMp4);
      case "qc":
        return Boolean(qcReport?.passed);
      case "thumbnail":
        return Boolean(outputs.thumbnailPng);
      case "publish-dry-run":
        return false;
    }
  };

  const stageFailed = (id: PipelineStageDef["id"]): boolean => id === "qc" && qcReport !== null && !qcReport.passed;

  const audioCost =
    typeof state?.beatSheet?.estimatedCostUsd === "number"
      ? `$${state.beatSheet.estimatedCostUsd.toFixed(2)} audio`
      : "$0.00 offline";

  return (
    <section className="panel ed-panel" data-testid="editorial-panel">
      {/* Header strip */}
      <div className="panel-h ed-header">
        <Icon name="layers" size={15} style={{ color: "var(--acc)" }} />
        <span className="ttl">Editorial &amp; Broadcast Factory</span>
        <span className="ed-cost-badge" title="100% Aura3D 6.4.1 real-GPU + Remotion local render — zero paid generative video APIs">
          $0.00 video render · {audioCost}
        </span>
        <span className="sp" />
        <div className="ed-ratio-pills" role="group" aria-label="Aspect ratio">
          {(["16:9", "9:16", "both"] as EditorialRatioTarget[]).map((r) => (
            <button
              key={r}
              className={"ed-pill" + (ratioTarget === r ? " on" : "")}
              disabled={isBusy}
              onClick={() => {
                setRatioTarget(r);
                if (docExists) void commitEditorialSpec({ ratio: r });
              }}
            >
              {r === "both" ? "Both" : r}
            </button>
          ))}
        </div>
        <button
          className="btn btn-primary ed-ctl"
          disabled={isBusy || !docExists}
          onClick={() => void runCompose(isEmptyState)}
          title="Compose 3D plates with Remotion editorial layer"
        >
          <Icon name={isBusy ? "render" : "play2"} size={14} style={isBusy ? { animation: "sp 1.6s linear infinite" } : undefined} />
          {isBusy ? "Running…" : isEmptyState ? "Render Plates & Compose" : "Compose"}
        </button>
      </div>

      {/* Broadcast Pipeline Strip */}
      <div className="ed-pipeline" role="toolbar" aria-label="Broadcast pipeline">
        {PIPELINE_STAGES.map((stage, idx) => {
          const running = busyStage === stage.id || (stage.id === "compose" && busyStage === "render-and-compose");
          const done = stageDone(stage.id);
          const failed = stageFailed(stage.id);
          return (
            <div key={stage.id} className="ed-pipe-step-wrap">
              <button
                className={
                  "ed-pipe-btn" +
                  (running ? " running" : done ? " done" : failed ? " fail" : "")
                }
                disabled={isBusy || !docExists}
                onClick={() => void runPipelineStage(stage)}
                title={stage.cli}
              >
                <span className="ed-pipe-num">{idx + 1}</span>
                <Icon
                  name={running ? "render" : done ? "check" : failed ? "x" : stage.icon}
                  size={12}
                  style={running ? { animation: "sp 1.4s linear infinite" } : undefined}
                />
                <span>{stage.label}</span>
              </button>
              {idx < PIPELINE_STAGES.length - 1 && <span className="ed-pipe-arrow">›</span>}
            </div>
          );
        })}
      </div>

      {/* State 3: Loading / SSE Progress */}
      {isBusy && (
        <div className="ed-progress-banner" data-testid="editorial-loading">
          <div className="ed-progress-top">
            <span className="spin" />
            <span className="ed-progress-lbl">
              Running <b>{busyStage}</b> · {progressLabel}
            </span>
            <span className="ed-metric">
              {progressPct >= 0 ? `${Math.round(progressPct)}%` : "streaming…"}
            </span>
          </div>
          <div className="prog">
            <i style={{ width: `${progressPct >= 0 ? Math.min(100, Math.max(4, progressPct)) : 38}%` }} />
          </div>
        </div>
      )}

      {/* State 4: Inline Error Banner (stderr OR failed QC gate) */}
      {(errorMsg || qcFailureSummary) && (
        <div className="ed-error-banner" role="alert" data-testid="editorial-error">
          <Icon name="x" size={14} style={{ color: "var(--bad)", flex: "0 0 auto" }} />
          <div className="ed-error-text">
            <b>{errorMsg ? "Pipeline Error" : "Broadcast QC Failed"}</b>
            <pre>{errorMsg ?? qcFailureSummary}</pre>
          </div>
          {errorMsg && (
            <button className="hicon" onClick={() => setErrorMsg(null)} title="Dismiss error">
              <Icon name="x" size={13} />
            </button>
          )}
        </div>
      )}

      {/* Main 2-column dense operator body */}
      <div className="ed-body">
        {/* Left: 9 Compositions + Editorial Config + Overlays & Cutaways Tables */}
        <div className="ed-left">
          <div className="ed-sec-h">
            <span>Compositions (9)</span>
            <span className="ed-metric">{composition}</span>
          </div>
          <div className="ed-comp-grid">
            {COMPOSITIONS.map((c) => {
              const active = composition === c.id;
              return (
                <button
                  key={c.id}
                  className={"ed-comp-card" + (active ? " on" : "") + (c.featured ? " featured" : "")}
                  disabled={isBusy}
                  onClick={() => handleSelectComposition(c)}
                >
                  <div className="ed-comp-top">
                    <span className="ed-comp-id">{c.id}</span>
                    <span className={"ed-comp-ratio " + (c.ratio === "9:16" ? "r-vert" : "r-land")}>
                      {c.ratio === "dual" ? "16:9 · 9:16" : c.ratio}
                    </span>
                  </div>
                  <div className="ed-comp-tag">{c.tag}</div>
                </button>
              );
            })}
          </div>

          {/* Compact 32px config bar */}
          <div className="ed-config-bar">
            <label className="ed-field-inline">
              <span>FPS</span>
              <select
                className="ed-input ed-ctl"
                value={fps}
                disabled={isBusy}
                onChange={(e) => {
                  const next = Number(e.target.value) as 24 | 30 | 60;
                  setFps(next);
                  if (docExists) void commitEditorialSpec({ fps: next });
                }}
              >
                <option value={24}>24</option>
                <option value={30}>30</option>
                <option value={60}>60</option>
              </select>
            </label>
            <button
              className={"ed-toggle ed-ctl" + (burnCaptions ? " on" : "")}
              disabled={isBusy}
              onClick={() => {
                const next = !burnCaptions;
                setBurnCaptions(next);
                if (docExists) void commitEditorialSpec({ captions: next });
              }}
            >
              Captions {burnCaptions ? "ON" : "OFF"}
            </button>
            <button
              className={"ed-toggle ed-ctl" + (wordHighlight ? " on" : "")}
              disabled={isBusy}
              onClick={() => {
                const next = !wordHighlight;
                setWordHighlight(next);
                if (docExists) void commitEditorialSpec({ wordHighlight: next });
              }}
            >
              Word Highlight
            </button>
            <button
              className={"ed-toggle ed-ctl" + (shortsSafe ? " on" : "")}
              disabled={isBusy}
              onClick={() => {
                const next = !shortsSafe;
                setShortsSafe(next);
                if (docExists) void commitEditorialSpec({ shortsSafe: next });
              }}
            >
              Shorts Safe Area
            </button>
            <input
              className="ed-input ed-ctl ed-brand-in"
              placeholder="Brand title…"
              value={brandTitle}
              onChange={(e) => setBrandTitle(e.target.value)}
            />
            <input
              className="ed-input ed-ctl ed-accent-in"
              placeholder="#7b7bff"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
            />
            <button className="btn ed-ctl" disabled={isBusy || !docExists} onClick={() => void commitEditorialSpec()}>
              Apply
            </button>
          </div>

          {/* Inline Overlays Table (34px rows) */}
          <div className="ed-table-card">
            <div className="ed-sec-h">
              <span>Timed Overlays ({overlays.length})</span>
              <span className="ed-code-hint">editorial overlay</span>
            </div>
            <div className="ed-table-scroll">
              {overlays.length === 0 ? (
                <div className="ed-table-empty">No kinetic overlays yet — add a title, chapter, date-stamp, or metric callout below.</div>
              ) : (
                overlays.map((ov) => (
                  <div key={ov.id} className="ed-row">
                    <span className="ed-row-id">{ov.id}</span>
                    <span className="ed-row-kind">{ov.kind}</span>
                    <span className="ed-row-main" title={ov.headline}>
                      {ov.headline}
                      {ov.metricValue ? <b className="ed-row-metric"> · {ov.metricValue}</b> : null}
                    </span>
                    <span className="ed-metric">
                      {ov.startSec.toFixed(1)}–{ov.endSec.toFixed(1)}s
                    </span>
                    <button
                      className="hicon"
                      disabled={isBusy}
                      onClick={() => void handleRemoveOverlay(ov.id)}
                      title={`Remove overlay ${ov.id}`}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="ed-add-row">
              <input className="ed-input ed-ctl ed-w-id" value={ovId} onChange={(e) => setOvId(e.target.value)} placeholder="id" />
              <select
                className="ed-input ed-ctl ed-w-kind"
                value={ovKind}
                onChange={(e) => setOvKind(e.target.value as EditorialOverlayCard["kind"])}
              >
                {OVERLAY_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
              <input
                className="ed-input ed-ctl ed-w-grow"
                value={ovHeadline}
                onChange={(e) => setOvHeadline(e.target.value)}
                placeholder="Headline text…"
              />
              <input
                className="ed-input ed-ctl ed-w-metric"
                value={ovMetric}
                onChange={(e) => setOvMetric(e.target.value)}
                placeholder="Metric"
              />
              <input className="ed-input ed-ctl ed-w-sec" value={ovStart} onChange={(e) => setOvStart(e.target.value)} placeholder="0" />
              <input className="ed-input ed-ctl ed-w-sec" value={ovEnd} onChange={(e) => setOvEnd(e.target.value)} placeholder="4" />
              <button className="btn ed-ctl" disabled={isBusy || !docExists} onClick={() => void handleAddOverlay()}>
                + Overlay
              </button>
            </div>
          </div>

          {/* Inline Archival Cutaways Table (34px rows) */}
          <div className="ed-table-card">
            <div className="ed-sec-h">
              <span>Archival Cutaways ({cutaways.length})</span>
              <span className="ed-code-hint">editorial cutaway · fetch-cutaway</span>
            </div>
            <div className="ed-table-scroll">
              {cutaways.length === 0 ? (
                <div className="ed-table-empty">No archival cutaways attached — add a local still or fetch PD/CC-BY media from NASA/Wikimedia.</div>
              ) : (
                cutaways.map((cw) => (
                  <div key={cw.id} className="ed-row">
                    <span className="ed-row-id">{cw.id}</span>
                    <span className="ed-row-kind">{cw.layout}</span>
                    <span className="ed-row-main" title={cw.imagePath}>
                      {cw.imagePath}
                      {cw.sourceCredit ? <span className="ed-row-credit"> · {cw.sourceCredit}</span> : null}
                    </span>
                    <span className="ed-metric">
                      {cw.startSec.toFixed(1)}–{cw.endSec.toFixed(1)}s
                    </span>
                    <button
                      className="hicon"
                      disabled={isBusy}
                      onClick={() => void handleRemoveCutaway(cw.id)}
                      title={`Remove cutaway ${cw.id}`}
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="ed-add-row">
              <input className="ed-input ed-ctl ed-w-id" value={cwId} onChange={(e) => setCwId(e.target.value)} placeholder="id" />
              <select
                className="ed-input ed-ctl ed-w-kind"
                value={cwLayout}
                onChange={(e) => setCwLayout(e.target.value as EditorialCutawayCard["layout"])}
              >
                {CUTAWAY_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
              <input
                className="ed-input ed-ctl ed-w-grow"
                value={cwImage}
                onChange={(e) => setCwImage(e.target.value)}
                placeholder="dist/episodes/cutaways/cassini.jpg"
              />
              <input
                className="ed-input ed-ctl ed-w-metric"
                value={cwCredit}
                onChange={(e) => setCwCredit(e.target.value)}
                placeholder="Credit"
              />
              <input className="ed-input ed-ctl ed-w-sec" value={cwStart} onChange={(e) => setCwStart(e.target.value)} placeholder="4" />
              <input className="ed-input ed-ctl ed-w-sec" value={cwEnd} onChange={(e) => setCwEnd(e.target.value)} placeholder="9" />
              <button className="btn ed-ctl" disabled={isBusy || !docExists} onClick={() => void handleAddCutaway()}>
                + Cutaway
              </button>
            </div>
            <div className="ed-add-row">
              <select
                className="ed-input ed-ctl ed-w-kind"
                value={fetchSource}
                onChange={(e) => setFetchSource(e.target.value as "nasa" | "wikimedia")}
              >
                <option value="nasa">NASA (PD)</option>
                <option value="wikimedia">Wikimedia (CC)</option>
              </select>
              <input
                className="ed-input ed-ctl ed-w-grow"
                value={fetchQuery}
                onChange={(e) => setFetchQuery(e.target.value)}
                placeholder="Fetch public-domain archival image — e.g. Saturn rings Cassini"
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleFetchCutaway();
                }}
              />
              <button className="btn ed-ctl" disabled={isBusy || !docExists || !fetchQuery.trim()} onClick={() => void handleFetchCutaway()}>
                Fetch Archival
              </button>
            </div>
          </div>
        </div>

        {/* Right: Empty Plate CTA OR Completed Preview + Broadcast QC + 1280x720 Thumbnail */}
        <div className="ed-right">
          {isEmptyState ? (
            /* State 2: Empty (No Plate Yet) */
            <div className="ed-empty-card" data-testid="editorial-empty">
              <Icon name="film" size={28} style={{ color: "var(--acc)" }} />
              <div className="ed-empty-ttl">No 3D plates rendered yet</div>
              <div className="ed-empty-sub">
                Render deterministic Aura3D 6.4.1 real-GPU plates (`16:9` / `9:16`) and composite them directly through Remotion at <b>$0.00</b> video-generation cost.
              </div>
              <button
                className="btn btn-primary ed-ctl"
                disabled={isBusy || !docExists}
                onClick={() => void runCompose(true)}
              >
                <Icon name="play2" size={14} />
                Render 3D Plates &amp; Compose
              </button>
              {!docExists && <div className="ed-empty-hint">Generate or load a working scene first.</div>}
            </div>
          ) : (
            /* State 5: Completed Preview */
            <div className="ed-preview-card" data-testid="editorial-preview">
              <div className="ed-sec-h">
                <span>Output Preview</span>
                <div className="ed-ratio-pills">
                  <button
                    className={"ed-pill" + (previewSlot === "16:9" ? " on" : "")}
                    disabled={!outputs.mp416x9}
                    onClick={() => setPreviewSlot("16:9")}
                  >
                    16:9
                  </button>
                  <button
                    className={"ed-pill" + (previewSlot === "9:16" ? " on" : "")}
                    disabled={!outputs.mp49x16}
                    onClick={() => setPreviewSlot("9:16")}
                  >
                    9:16
                  </button>
                  <button
                    className={"ed-pill" + (previewSlot === "master" ? " on" : "")}
                    disabled={!outputs.masterMp4}
                    onClick={() => setPreviewSlot("master")}
                  >
                    Master
                  </button>
                </div>
              </div>
              <div className={"ed-video-frame" + (previewSlot === "9:16" ? " vert" : "")}>
                {activeVideoUrl ? (
                  <video key={activeVideoUrl} src={activeVideoUrl} controls playsInline preload="metadata" />
                ) : (
                  <div className="ed-video-placeholder">
                    Plates ready ({state?.plateManifest16x9 ? "16:9" : ""} {state?.plateManifest9x16 ? "9:16" : ""}) — click <b>Compose</b> to render MP4.
                  </div>
                )}
              </div>
              {/* Plate provenance strip */}
              {(state?.plateManifest16x9 || state?.plateManifest9x16) && (
                <div className="ed-plate-meta">
                  {(() => {
                    const m = (previewSlot === "9:16" ? state?.plateManifest9x16 : state?.plateManifest16x9) ?? state?.plateManifest16x9 ?? state?.plateManifest9x16;
                    if (!m) return null;
                    return (
                      <>
                        <span className="ed-metric">
                          {m.width ?? "?"}×{m.height ?? "?"} @ {m.fps ?? "?"}fps
                        </span>
                        <span className="ed-metric">{m.frameCount ?? "?"} frames</span>
                        <span className={"ed-badge " + (m.realGpuVerified ? "ok" : "warn")}>
                          {m.backend?.toUpperCase() ?? "GPU"} · {m.glRenderer ?? "unverified"}
                        </span>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* Broadcast QC Card (9 gates on 1.1 reports, 11 on 1.2) */}
          <div className="ed-qc-card">
            <div className="ed-sec-h">
              <span>{qcReport ? `${Object.keys(qcReport.gates).length}-Gate` : "Broadcast"} QC</span>
              {qcReport ? (
                <span className={"ed-badge " + (qcReport.passed ? "ok" : "bad")}>
                  {qcReport.passed
                    ? `${Object.keys(qcReport.gates).length}/${Object.keys(qcReport.gates).length} PASS`
                    : `FAIL ${Object.values(qcReport.gates).filter((g) => !g.passed).length}`}
                </span>
              ) : (
                <span className="ed-badge">Not Run</span>
              )}
            </div>
            {qcReport ? (
              <div className="ed-qc-grid">
                {Object.entries(qcReport.gates).map(([key, gate]) => {
                  const info = formatQcGateSummary(key, gate);
                  return (
                    <div
                      key={key}
                      className={"ed-qc-pill " + (gate.passed ? "ok" : "bad")}
                      title={`${key}: ${info.detail}`}
                    >
                      <Icon name={gate.passed ? "check" : "x"} size={11} />
                      <span className="ed-qc-k">{info.label}</span>
                      <span className="ed-qc-v">{info.detail}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="ed-table-empty">
                Run <b>Broadcast QC</b> to verify FFprobe stream, Real-GPU provenance, Non-Duplicate dHash Motion Delta, -14 LUFS loudness, A/V sync, WCAG flash safety, PAID_TIERS rights, shot variety, text safety, slop lint &amp; slideshow risk.
              </div>
            )}
            {qcReport?.gates.slopLint?.findings && qcReport.gates.slopLint.findings.length > 0 ? (
              <ul className="ed-table-empty" style={{ listStyle: "none", margin: "6px 0 0" }} aria-label="Slop lint findings">
                {qcReport.gates.slopLint.findings.slice(0, 8).map((f, i) => (
                  <li
                    key={`${f.rule}-${i}`}
                    style={{ color: f.tier === "finish" || f.waived ? "var(--tx-faint)" : "var(--bad)" }}
                    title={f.message}
                  >
                    <b>{f.tier}</b> {f.rule}
                    {typeof f.t === "number" ? ` @ ${f.t.toFixed(1)}s` : ""}
                    {f.waived ? " (waived)" : ""}
                  </li>
                ))}
                {qcReport.gates.slopLint.findings.length > 8 ? <li>+{qcReport.gates.slopLint.findings.length - 8} more (scene slop)</li> : null}
              </ul>
            ) : null}
            {qcReport?.gates.slideshowRisk?.risky && qcReport.gates.slideshowRisk.flaggedShots?.length ? (
              <div className="ed-table-empty" title={qcReport.gates.slideshowRisk.reason}>
                Static shots: {qcReport.gates.slideshowRisk.flaggedShots.join(", ")}
              </div>
            ) : null}
            {qcReport?.cost ? (
              <div className="ed-table-empty">
                Spend: ${qcReport.cost.totalUsd.toFixed(4)}
                {Object.keys(qcReport.cost.byRoute).length > 0
                  ? ` (${Object.entries(qcReport.cost.byRoute).map(([route, usd]) => `${route} $${usd.toFixed(4)}`).join(", ")})`
                  : ""}
              </div>
            ) : null}
          </div>

          {/* 1280x720 YouTube Thumbnail Card */}
          <div className="ed-thumb-card">
            <div className="ed-sec-h">
              <span>Thumbnail (1280×720)</span>
              <button
                className="btn ed-ctl"
                disabled={isBusy || !docExists}
                onClick={() => void runPipelineStage(PIPELINE_STAGES[6]!)}
              >
                <Icon name="image" size={12} />
                Generate
              </button>
            </div>
            {outputs.thumbnailPng ? (
              <img
                className="ed-thumb-img"
                src={`${outputs.thumbnailPng}?t=${mediaBust}`}
                alt="1280×720 YouTube broadcast thumbnail"
              />
            ) : (
              <div className="ed-table-empty">No 1280×720 thumbnail rendered yet.</div>
            )}
          </div>

          {/* CLI echo footer */}
          <div className="ed-cli-echo" title={lastOutput || lastCli}>
            <span className="pr">$</span>
            <code>{lastCli}</code>
          </div>
        </div>
      </div>
    </section>
  );
}
