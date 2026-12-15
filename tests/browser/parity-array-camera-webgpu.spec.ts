import { test } from "@playwright/test";
import { defineArrayCameraTests } from "./parity-array-camera-checks";

import { parityAdapter } from "./parity-adapter";

parityAdapter();

defineArrayCameraTests("webgpu");
