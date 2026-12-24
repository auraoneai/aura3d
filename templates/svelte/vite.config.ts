import { auraDecodersPlugin } from "@aura3d/assets/vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [svelte(), auraDecodersPlugin()] });
