import { createProbeLighting } from "../probeLighting.js";
import { lights } from "./lights.js";

export const lighting = createProbeLighting(lights.lightProbe);
