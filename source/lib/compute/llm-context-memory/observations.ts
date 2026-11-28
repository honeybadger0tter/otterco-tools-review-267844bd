import type {
  ContextEstimate, Evidence, ExperimentManifest, ObservationComparison, ObservationField,
  ObservationResult, PlannerInput, ReviewedObservation, RuntimeProfile, SupportedModel,
} from "./types.ts";

const fields = [
  ["artifactId", "Artifact preset"], ["revision", "Artifact revision"], ["quantization", "Artifact quantization"],
  ["runtimeVersion", "MLX-LM version"], ["mlxVersion", "MLX core version"], ["osVersion", "macOS version"],
  ["chip", "Chip"], ["chipBin", "Chip bin"], ["hostMemoryBytes", "Host unified-memory bytes"],
  ["promptTokens", "Prompt tokens including template"], ["newTokens", "Generated tokens"], ["kvDtype", "KV dtype"],
  ["prefillStep", "Prefill step"], ["batch", "Batch size"], ["metric", "Peak metric"], ["scope", "Measurement scope"],
] as const;

type Identity = Partial<Record<typeof fields[number][0], string | number>>;

function present(value: string | number | undefined): value is string | number {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0;
  return typeof value === "string" && value.trim().length > 0;
}

function compareField(id: string, label: string, expected: string | number | undefined, observed: string | number | undefined): ObservationField {
  const known = present(expected) && present(observed);
  return { id, label, expected, observed, state: !known ? "unknown" : expected === observed ? "match" : "different" };
}

function compareObservation(manifest: ExperimentManifest, expected: Identity, provenance: ObservationComparison["provenance"], evidence: readonly Evidence[], current?: ContextEstimate): ObservationComparison {
  const compared = fields.map(([id, label]) => compareField(id, label, expected[id], manifest[id]));
  if (!present(manifest.peakBytes)) compared.push({ id: "peak", label: "Whole-run peak", state: "unknown" });
  if (!(["completed", "failed"] as const).includes(manifest.result)) compared.push({ id: "result", label: "Run result", state: "unknown" });
  if (provenance === "reviewed" && !evidence.length) compared.push({ id: "provenance", label: "Observation provenance", state: "unknown" });
  if (!current) compared.push({ id: "planningScope", label: "Modeled planning conditions", state: "unknown" });
  const state = compared.some((field) => field.state === "different") ? "different"
    : compared.some((field) => field.state === "unknown") ? "unknown" : "match";
  const calibration = state === "match" && manifest.result === "completed" && current ? {
    modeledPersistentBytes: current.persistentBytes,
    observedPeakBytes: manifest.peakBytes,
    differenceBytes: manifest.peakBytes - current.persistentBytes,
  } : undefined;
  return { manifest, provenance, evidence, state, fields: compared, calibration };
}

export function compareObservations(input: PlannerInput, options: {
  model?: SupportedModel;
  runtime?: RuntimeProfile;
  hostBytes?: number;
  prefillStep?: number;
  manualPeakBytes?: number;
  current?: ContextEstimate;
  reviewed: readonly ReviewedObservation[];
  visitor?: ExperimentManifest;
}): ObservationResult {
  const { model, runtime, hostBytes, prefillStep, manualPeakBytes, current, reviewed, visitor } = options;
  const expected: Identity = {
    artifactId: model?.id,
    revision: model?.revision,
    quantization: model?.quantization,
    runtimeVersion: runtime?.version,
    mlxVersion: runtime?.mlxVersion,
    osVersion: input.osVersion?.trim(),
    chip: input.chip?.trim(),
    chipBin: input.chipBin?.trim(),
    hostMemoryBytes: hostBytes,
    promptTokens: input.promptTokens,
    newTokens: input.newTokens,
    kvDtype: input.kvDtype,
    prefillStep,
    batch: input.streams,
    metric: "mlx-active-peak",
    scope: "whole-run",
  };
  const identity: ObservationField[] = fields.map(([id, label]) => ({ id, label, expected: expected[id], state: present(expected[id]) ? "match" : "unknown" }));
  const comparisons = reviewed.filter(({ manifest }) => manifest.artifactId === model?.id)
    .map(({ manifest, evidence }) => compareObservation(manifest, expected, "reviewed", evidence, current));
  if (visitor) comparisons.push(compareObservation(visitor, expected, "visitor", [], current));
  return { manualPeakBytes, identity, comparisons };
}
