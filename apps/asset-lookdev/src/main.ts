// The public viewer always uses the engine installed with the application.
import "./buffer-polyfill";
import { runAuraAdapter } from "./aura-adapter";
import { runLookdev } from "./run-lookdev";

void runLookdev("aura", runAuraAdapter);
