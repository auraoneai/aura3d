import { test } from "@playwright/test";
import { defineCubeCameraTests } from "./parity-cube-camera-checks";

import { parityAdapter } from "./parity-adapter";

parityAdapter();

defineCubeCameraTests("webgpu");
