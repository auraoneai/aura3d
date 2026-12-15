export interface WebGpuAdapterEvidence {
  readonly isFallbackAdapter?: boolean;
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
}

/** The classifier also handles incomplete captures and render-only requests. */
export interface WebGpuEvidence {
  readonly adapter?: WebGpuAdapterEvidence | null;
  readonly backend?: string;
  readonly dispatch?: {
    readonly workgroups?: readonly number[];
    readonly readbackExact?: boolean;
    readonly invocations?: number;
    readonly outputValues?: readonly number[];
  };
  readonly render?: { readonly frames?: number };
  readonly pixels?: { readonly meanLuma?: number; readonly nonBlackRatio?: number };
}

export type MissingEvidence = "adapter" | "backend" | "dispatch" | "rendering" | "pixels";
export type WebGpuClassification =
  | { claim: "none"; missing: [MissingEvidence, ...MissingEvidence[]] }
  | { claim: "software-webgpu" | "real-gpu"; missing: [] };

export function isSoftwareAdapter(adapter: WebGpuAdapterEvidence | null | undefined): boolean;
export function classifyWebGpuEvidence(
  evidence: WebGpuEvidence | null | undefined,
  options?: { readonly requireDispatch?: boolean }
): WebGpuClassification;
