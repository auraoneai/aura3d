export {
  PRESENTATION_ACTIVITY_EVENT,
  shouldEnablePresentationMode,
  createPresentationMode
} from "./PresentationMode.js";

export type {
  PresentationActivityStatus,
  PresentationActivityInput,
  PresentationActivityItem,
  PresentationCameraPose,
  PresentationAppLike,
  PresentationHudPosition,
  PresentationModeOptions,
  PresentationModeController
} from "./PresentationMode.js";

export {
  HOT_STATE_STORE_SYMBOL,
  createHotState,
  preserveHotState,
  emitAiActivity
} from "./HotState.js";

export type {
  ViteHotContext,
  HotStateHandle,
  PreserveHotStateHandle
} from "./HotState.js";
