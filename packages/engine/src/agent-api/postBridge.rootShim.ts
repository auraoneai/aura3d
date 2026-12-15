import {
  collectExposureSection as _collectExposureSection,
  collectPostSection as _collectPostSection,
  createPrd03PostSurface as _createPrd03PostSurface,
  latestSubmittedPostprocess as _latestSubmittedPostprocess,
  recordAuthoredPostContext as _recordAuthoredPostContext,
  resetAuthoredPostContext as _resetAuthoredPostContext,
  resetSubmittedPostprocess as _resetSubmittedPostprocess
} from "./postBridge.js";
import { createProductionRuntimePostprocess as _createProductionRuntimePostprocess } from "./compiler/postprocess.js";

export const collectExposureSection = _collectExposureSection;
export const collectPostSection = _collectPostSection;
export const createPrd03PostSurface = _createPrd03PostSurface;
export const latestSubmittedPostprocess = _latestSubmittedPostprocess;
export const recordAuthoredPostContext = _recordAuthoredPostContext;
export const resetAuthoredPostContext = _resetAuthoredPostContext;
export const resetSubmittedPostprocess = _resetSubmittedPostprocess;
export const createProductionRuntimePostprocess = _createProductionRuntimePostprocess;
