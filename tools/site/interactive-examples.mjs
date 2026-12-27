export const interactiveExamples = [
  { slug: "directing-stage", title: "Live 4-Toggle Directing Stage", sources: ["main", "world", "shaders", "geometry", "aura-assets"], description: "Direct one persistent 60 fps WebGPU highland gorge in real time: flip Low Sun/Lantern, Clear/Rain, Still/Gust, and Close/High/Orbit, or drive a bespoke emerald grand tourer live." },
  { slug: "ember-courier", title: "Ember Courier", description: "Guide an armored courier through a night-shift port and dash between three relay beacons in this interactive Aura3D character example." },
  { slug: "vesper-gt", title: "Vesper GT", description: "Orbit an oxblood grand touring coupe, inspect its front wheel and switch between daylight and tungsten lighting in the Aura3D studio." },
  { slug: "relay-workcell", title: "Relay Workcell", additionalSources: ["kinematics"], description: "Follow an industrial robot as it picks up a part, moves it through its workcell and places it at its destination in an interactive Aura3D simulation." },
  { slug: "material-yard", title: "Material Yard", sources: ["main", "stage", "shapes", "layout", "budgets", "drive", "tracks", "skin", "stream", "view", "runtime"], description: "Drive a small dozer through beds of dry sand, wet sand, snow and mud, then pour water into a tank with spray and foam. The beds and the tank are simulated live in your browser." },
];

const commonSources = ["main", "stage", "aura-assets"];

/** @returns {Array<[string, string]>} */
export function sceneSourceEntries() {
  return interactiveExamples.flatMap(({ slug, sources, additionalSources = [] }) => {
    const files = sources ?? [...commonSources, ...additionalSources];
    return files.map((file) => [
      `/apps/${slug}/${file}.ts.txt`, `apps/${slug}/src/${file}.ts`
    ]);
  });
}
