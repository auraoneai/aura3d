import { readFileSync } from "node:fs";
import { createHumanoidDriver, parseGlbJson, readIdolSkeleton, type HumanoidDriver } from "../../../apps/showcase-port-shared/idol/humanoid";

export const fileLoader = async (url: string): Promise<HumanoidDriver> => {
  const bytes = readFileSync(`public${url}`);
  return createHumanoidDriver(readIdolSkeleton(parseGlbJson(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))));
};
