export type MemoryUnit = "GB" | "GiB";
export type MemoryInput = { value: number; unit: MemoryUnit };

export type Evidence = { url: string; revision: string; scope: string; checkedOn?: string };

export type KVLayerGroup = { count: number; kvHeads: number; keyDim: number; valueDim: number };

export const CUSTOM_DENSE_MODEL_ID = "custom-dense";
export const MAX_MEMORY_CONTEXT = 2_000_000;
export const CUSTOM_DENSE_LIMITS = { layers: 512, kvHeads: 1024, keyDim: 4096, valueDim: 4096, fileBytes: 4096 * 2 ** 30 } as const;

export type CustomDenseModel = {
  layers?: number;
  kvHeads?: number;
  keyDim?: number;
  valueDim?: number;
  contextLimit?: number;
  fileBytes?: number;
  fileBasis?: "tensor" | "shards";
};

export type ModelArtifact = {
  tensorBytes?: number;
  shards?: readonly { id: string; bytes: number }[];
  expectedShardIds?: readonly string[];
};

export type SupportedModel = {
  id: string;
  label: string;
  revision: string;
  quantization: string;
  architecture: "dense-full-attention" | "unsupported" | "hybrid" | "rotating" | "sliding" | "speculative";
  modality: "text" | "multimodal";
  layers: readonly KVLayerGroup[];
  trainedContext: number;
  artifact: ModelArtifact;
  evidence?: readonly Evidence[];
};

export type RuntimeProfile = {
  id: string;
  label: string;
  version: string;
  mlxVersion?: string;
  contextCap?: number;
  prefillStep?: number;
  /** Present only for a reviewed runtime using the full-cache MLX-LM stepwise allocation rule. */
  cacheChunkTokens?: number;
  evidence?: readonly Evidence[];
};

export type PlannerInput = {
  modelId: string;
  customDense?: CustomDenseModel;
  runtimeId: string;
  capacity: MemoryInput;
  allowance: MemoryInput;
  promptTokens: number;
  newTokens: number;
  kvDtype: "fp16" | "unsupported";
  streams: number;
  prefillStep?: number;
  osVersion?: string;
  chip?: string;
  chipBin?: string;
  manualPeak?: MemoryInput;
  sweepTotals?: number[];
};

export type ExperimentManifest = {
  artifactId: string;
  revision: string;
  quantization: string;
  runtimeVersion: string;
  mlxVersion?: string;
  osVersion: string;
  chip: string;
  chipBin: string;
  hostMemoryBytes: number;
  promptTokens: number;
  newTokens: number;
  kvDtype: "fp16";
  prefillStep: number;
  batch: number;
  metric: "mlx-active-peak";
  scope: "whole-run";
  peakBytes: number;
  result: "completed" | "failed";
};

export type ReviewedObservation = { manifest: ExperimentManifest; evidence: readonly Evidence[] };

export type MemoryCatalog = {
  models: readonly SupportedModel[];
  runtimes: readonly RuntimeProfile[];
  observations: readonly ReviewedObservation[];
};

export type ArtifactEstimate = {
  basis: "tensor" | "shards";
  bytes: number;
  tensorBytes?: number;
  shardBytes?: number;
};

export type LogicalContextEstimate = {
  totalTokens: number;
  promptTokens: number;
  newTokens: number;
  logicalKvBytes: number;
};

export type CustomContextEstimate = LogicalContextEstimate & {
  artifactAndCache?: { bytes: number; budgetDifferenceBytes: number };
};

export type ContextEstimate = LogicalContextEstimate & {
  allocatedKvBytes: number | null;
  allocatedContextTokens: number | null;
  persistentBytes: number;
  headroomBytes: number;
  withinBudget: boolean;
};

export type MemoryCrossing = {
  basis: "logical" | "sampled-allocation";
  status: "within-all" | "over-all" | "crossed" | "multiple";
  lastWithinTokens?: number;
  firstOverTokens?: number;
};

type ObservationState = "match" | "different" | "unknown";

export type ObservationField = {
  id: string;
  label: string;
  state: ObservationState;
  expected?: string | number;
  observed?: string | number;
};

export type ObservationComparison = {
  manifest: ExperimentManifest;
  provenance: "reviewed" | "visitor";
  evidence: readonly Evidence[];
  state: ObservationState;
  fields: ObservationField[];
  calibration?: { modeledPersistentBytes: number; observedPeakBytes: number; differenceBytes: number };
};

export type ObservationResult = {
  manualPeakBytes?: number;
  identity: ObservationField[];
  comparisons: ObservationComparison[];
};

export type MemoryPlannerResult = {
  errors: string[];
  model?: SupportedModel;
  runtime?: RuntimeProfile;
  hostBytes?: number;
  allowanceBytes?: number;
  budgetBytes?: number;
  artifact?: ArtifactEstimate;
  contextCap?: number;
  prefillStep?: number;
  kvBytesPerToken?: number;
  allocationNote?: string;
  custom?: {
    current: CustomContextEstimate;
    sweep: CustomContextEstimate[];
    file?: { bytes: number; basis: "tensor" | "shards" };
  };
  current?: ContextEstimate;
  sweep: ContextEstimate[];
  sweepNotes: string[];
  crossing?: MemoryCrossing;
  observations: ObservationResult;
};
