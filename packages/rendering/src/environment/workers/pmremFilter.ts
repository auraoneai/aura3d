import { equirectRgbImage, equirectToCubeFaces } from "../HdrEquirect.js";
import { floatToHalf } from "../probeBuild.js";
import { projectCubeToSH9 } from "../SphericalHarmonics.js";
import { prefilterCooperatively, prefilterCubeGGX } from "./cpuPrefilter.js";

export interface FilterRequest {
  faceSize: number;
  samples: number;
  input: { width: number; height: number; data: Float32Array } | { faces: readonly Float32Array[] };
}

export interface FilteredRadiance {
  sh9: Float32Array;
  levels: { size: number; faces: Uint16Array[] }[];
}

/** Only packed radiance crosses back to the renderer. Textures remain caller-owned. */
export async function filterRadiance({ input, samples, faceSize }: FilterRequest, cooperative?: AbortSignal): Promise<FilteredRadiance> {
  const faces = "faces" in input ? input.faces : equirectToCubeFaces(equirectRgbImage(input.width, input.height, input.data), faceSize);
  const result = cooperative
    ? await prefilterCooperatively({ faces, faceSize }, samples, cooperative)
    : prefilterCubeGGX({ faces, faceSize }, { samples });
  return {
    sh9: projectCubeToSH9(faces, faceSize),
    levels: result.levels.map(level => ({
      size: level.faceSize,
      faces: level.faces.map(face => {
        const packed = new Uint16Array(face.length);
        for (let i = 0; i < face.length; i++) packed[i] = floatToHalf(face[i]!);
        return packed;
      })
    }))
  };
}
