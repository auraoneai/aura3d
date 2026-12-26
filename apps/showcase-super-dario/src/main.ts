// The guest bundle is published on the game's own route, outside the engine packages.
import release from "../../../marketing/featured/super-dario.json";

const runtime = Object.keys(release).find(name => /^play\.[0-9a-f]{12}\.js$/.test(name));
if (!runtime) throw new Error("Super Dario release has no game module");
const url = new URL(runtime, document.baseURI).href;
void import(/* @vite-ignore */ url).catch(error => {
  const status = document.getElementById("sdr-boot-status");
  if (status) status.textContent = "The game could not load. Check your connection and try again.";
  const retry = document.getElementById("sdr-boot-retry");
  if (retry) {
    retry.hidden = false;
    retry.onclick = () => location.reload();
  }
  console.error(error);
});
