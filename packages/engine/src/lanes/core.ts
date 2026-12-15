/**
 * Core lane registrations required by every `createAuraApp` mount.
 */
import "./prd01.js";
import "./prd02.js";
import "./prd03.js";
import "./prd08.js";
import "./prd11.js";
import "./prd12.js";
import "./prd15.js";
import { registerNodeHandler, nodeHandlerFor } from "../contracts/compiler.js";
import { skyNodeHandler } from "../agent-api/compiler/sky.js";

if (nodeHandlerFor("sky") === undefined) {
  registerNodeHandler(skyNodeHandler);
}

export { ensureOptionalLanesForScene } from "./optionalLoader.js";
