import { test } from "@playwright/test";
import { defineLightsShadowsTests } from "./parity-lights-shadows-checks";

import { parityAdapter } from "./parity-adapter";

parityAdapter();

defineLightsShadowsTests("webgpu");
