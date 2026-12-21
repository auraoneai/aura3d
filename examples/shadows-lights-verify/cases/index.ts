import type { VerifyCase } from "../caseTypes";
import { ALPHA_CASES } from "./alpha";
import { AREA_CASES } from "./area";
import { RAY_TRACED_CASES } from "./raytraced";
import { SHADOW_CASES } from "./shadows";
import { SHADOWS_2_CASES } from "./shadows2";

/** Every case this route serves, in the order the cases JSON lists them. */
export const VERIFY_CASES: readonly VerifyCase[] = [...SHADOW_CASES, ...RAY_TRACED_CASES, ...AREA_CASES, ...ALPHA_CASES, ...SHADOWS_2_CASES];
