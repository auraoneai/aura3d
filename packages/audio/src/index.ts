export { AudioBus } from "./AudioBus";
export { AudioClip } from "./AudioClip";
export type { AudioClipOptions } from "./AudioClip";
export { AudioFileManager, validateEpisodeAudioAssets } from "./AudioFileManager";
export type {
  AudioDecodeContextLike,
  EpisodeAudioAssetDiagnostic,
  EpisodeAudioAssetReadiness,
  EpisodeAudioAssetRequirement,
  AudioFileAssetLike,
  AudioFileCacheStats,
  AudioFileFetchOptions,
  AudioFileFetchResponseLike,
  AudioFileInput,
  AudioFileLease,
  AudioFileManagerOptions,
  AudioFileProgress,
  AudioCodecCandidate,
  AudioFileRequest,
  ResolvedAudioFileRequest
} from "./AudioFileManager";
export { createAudioTimelineMixSnapshot, defaultAudioTimelineBusForRole, validateAudioCaptionSync, AudioTimelineTrack } from "./AudioTimelineTrack";
export type {
  AudioCaptionCue,
  AudioCaptionSyncIssue,
  AudioCaptionSyncReport,
  AudioTimelineBusMix,
  AudioTimelineClip,
  AudioTimelineClipOptions,
  AudioTimelineEnvelopePoint,
  AudioTimelineMixOptions,
  AudioTimelineMixSnapshot,
  AudioTimelineSample,
  AudioTimelineTrackOptions,
  AudioTimelineTrackRole
} from "./AudioTimelineTrack";
export { audioWaveformPeakRange, createAudioWaveform, createAudioWaveformPath, createAudioWaveformReviewData, sampleAudioWaveformAtTime } from "./AudioWaveform";
export type {
  AudioWaveformData,
  AudioWaveformInput,
  AudioWaveformOptions,
  AudioWaveformPathOptions,
  AudioWaveformPathPoint,
  AudioWaveformPeak,
  AudioWaveformReviewData,
  AudioWaveformReviewStem,
  AudioWaveformReviewStemView
} from "./AudioWaveform";
export { AudioContextManager } from "./AudioContextManager";
export type { AudioContextLike, AudioContextManagerOptions, AudioContextState } from "./AudioContextManager";
export type { AudioEffect } from "./AudioEffect";
export { AudioListener } from "./AudioListener";
export type { AudioListenerOptions, Vec3Like } from "./AudioListener";
export { AudioAnalyser, createAudioAnalyser } from "./AudioAnalyser";
export type { AudioAnalyserOptions } from "./AudioAnalyser";
export { AudioMixer, createAudioMixerEvidence, createAnimationAudioMixer } from "./AudioMixer";
export type { AudioMixerBusEvidence, AudioMixerEvidence, AnimationAudioMixer, AnimationAudioMixerOptions } from "./AudioMixer";
export { AudioSource, createAudioFilter } from "./AudioSource";
export type { AudioSourceOptions, AudioSourceState, AudioSourceInputKind, AudioFilterOptions } from "./AudioSource";
export { createMediaElementAudioSourceAdapter, createMediaStreamAudioSourceAdapter, createExternalAudioNodeAdapter } from "./AudioSourceAdapters";
export type {
  AudioSourceAdapter,
  AudioSourceAdapterOptions,
  MediaElementAudioSourceAdapterOptions,
  MediaStreamAudioSourceAdapterOptions,
  ExternalAudioNodeAdapterOptions,
  AudioSourceAdapterOwnership,
  AudioSourceAdapterContext
} from "./AudioSourceAdapters";
export {
  PositionalEmitter,
  applyOcclusionToGain,
  computeConeGain,
  computeDistanceAttenuation,
  computeDopplerShift,
  occlusionLowpassFrequency,
  resolveOcclusion
} from "./PositionalEmitter";
export type {
  ConeOptions,
  DistanceAttenuationModel,
  DistanceAttenuationOptions,
  DopplerOptions,
  OcclusionHook,
  PositionalEmitterEvidence,
  PositionalEmitterOptions
} from "./PositionalEmitter";
export { attachFocusPolicy, createGameMixer, focusHandlersForMixer } from "./GameMixer";
export type {
  FocusEventTargetLike,
  FocusMutePolicy,
  FocusPolicyHandlers,
  GameMixer,
  GameMixerBusLevel,
  GameMixerEvidence,
  GameMixerOptions
} from "./GameMixer";
export { FootstepPlayer } from "./Footsteps";
export type { FootId, FootPlantEvent, FootstepEvidence, FootstepPlayerOptions } from "./Footsteps";
export { AudioSystem } from "./AudioSystem";
export { SceneAudioBridge } from "./SceneAudioBridge";
export type { SceneAudioSourceBinding, SceneAudioEmitterBinding } from "./SceneAudioBridge";
export { SpatialAudio } from "./SpatialAudio";
export type { SpatialAudioOptions } from "./SpatialAudio";
export { FilterEffect } from "./effects/Filter";
export { ReverbEffect } from "./effects/Reverb";
export { createGameSoundEngine } from "./game-sound/GameSoundEngine";
// C-25 contract stub (CONTRACTS.md): the engine's `gameSoundSlot` uses this as
// its flag-off implementation; lane prd09 provides the real factory above.
export { createGameSoundEngine as createStubGameSoundEngine } from "./contracts/gameSound";
export type { GameSoundOptions, GameSoundRequest, GameSoundPlayHandle, SoundCueSpec, AudioAssetRef, EngineLoopSpec, GameBusId } from "./game-sound/GameSoundEngine";
export type { SoundGraphContext } from "./game-sound/types";
export { createMasterChain, safetyClipCurve } from "./game-sound/MasterChain";
export { createSpatialNode, occlusionHz } from "./game-sound/SpatialVoice";
export { createEngineLoop, gainsForRpm } from "./game-sound/EngineLoop";
export { MusicControllerImpl } from "./game-sound/MusicController";
export { createReverbSend, IR_BUDGET_SECONDS, PRESET_IR_SECONDS } from "./game-sound/ReverbSend";
export { probeFormat, formatExtension } from "./game-sound/formatProbe";
export { measureLoudness, gainForTarget, MASTERING_TARGETS } from "./game-sound/loudness";
export type { LoudnessInput, LoudnessMeasurement, SfxMasteringClass } from "./game-sound/loudness";
export { VoicePool } from "./game-sound/Voice";
export type { VoiceCueSpec, VoiceRecord, VoicePriority } from "./game-sound/Voice";
export { syncListener } from "./game-sound/listenerSync";
export type { ListenerLike } from "./game-sound/listenerSync";

export * from "./synth";
