import type { VerifyCase } from "../caseTypes";
import { SHADOW_CASES } from "./shadows";

/** Every case this route serves, in the order the cases JSON lists them. */
export const VERIFY_CASES: readonly VerifyCase[] = [...SHADOW_CASES];
