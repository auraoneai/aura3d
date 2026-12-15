import { filterRadiance, type FilterRequest } from "./pmremFilter.js";

self.onmessage = async ({ data }: MessageEvent<FilterRequest | null>) => {
  if (data === null) {
    self.postMessage(null);
    return;
  }
  try {
    const result = await filterRadiance(data);
    self.postMessage(result, { transfer: [result.sh9.buffer, ...result.levels.flatMap(level => level.faces.map(face => face.buffer))] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
