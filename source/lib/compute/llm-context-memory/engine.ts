import { compareObservations } from "./observations.ts";
import { CUSTOM_DENSE_LIMITS, CUSTOM_DENSE_MODEL_ID, MAX_MEMORY_CONTEXT } from "./types.ts";
import type {
  ArtifactEstimate, ContextEstimate, CustomContextEstimate, ExperimentManifest, LogicalContextEstimate, MemoryCatalog, MemoryCrossing, MemoryInput, MemoryPlannerResult,
  ModelArtifact, PlannerInput, RuntimeProfile, SupportedModel,
} from "./types.ts";

const DECIMAL_GB = 1_000_000_000n;
const BINARY_GIB = 1_073_741_824n;
const MAX_SWEEP = 24;
const MAX_SAFE_BYTES = BigInt(Number.MAX_SAFE_INTEGER);
const FP16_BYTES = 2n;

function positiveInteger(value: number | undefined): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function tokenCount(value: number | undefined): value is number {
  return positiveInteger(value) && value <= MAX_MEMORY_CONTEXT;
}

function safeNumber(value: bigint): number | undefined {
  return value <= MAX_SAFE_BYTES ? Number(value) : undefined;
}

/** Convert the represented decimal input to whole bytes without binary floating rounding. */
export function memoryBytes(input: MemoryInput | undefined, rounding: "floor" | "ceil" | "nearest" = "floor") {
  if (!input || !Number.isFinite(input.value) || input.value < 0 || (input.unit !== "GB" && input.unit !== "GiB")) return undefined;
  const [mantissa, exponent = "0"] = input.value.toString().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const power = Number(exponent) - fraction.length;
  const scale = input.unit === "GB" ? DECIMAL_GB : BINARY_GIB;
  const amount = BigInt(whole + fraction) * scale;
  if (power >= 0) return safeNumber(amount * 10n ** BigInt(power));
  const divisor = 10n ** BigInt(-power);
  const offset = rounding === "ceil" ? divisor - 1n : rounding === "nearest" ? divisor / 2n : 0n;
  return safeNumber((amount + offset) / divisor);
}

function verifiedArtifact(source: ModelArtifact | undefined): { artifact?: ArtifactEstimate; error?: string } {
  if (!source) return { error: "The selected artifact has no reviewed tensor or shard inventory." };
  const { tensorBytes, shards, expectedShardIds } = source;
  if (tensorBytes !== undefined && !positiveInteger(tensorBytes)) return { error: "The indexed tensor byte count is invalid." };
  let shardBytes: number | undefined;
  if (shards || expectedShardIds) {
    if (!shards?.length || !expectedShardIds?.length) return { error: "The selected artifact has an incomplete shard inventory." };
    const expected = new Set(expectedShardIds);
    const seen = new Set<string>();
    let sum = 0n;
    if (expected.size !== expectedShardIds.length) return { error: "The selected artifact repeats an expected shard identifier." };
    for (const { id, bytes } of shards) {
      if (!id || seen.has(id)) return { error: "The selected artifact contains an ambiguous or repeated shard." };
      if (!expected.has(id) || !positiveInteger(bytes)) return { error: "The selected artifact has an invalid shard identifier or byte count." };
      seen.add(id);
      sum += BigInt(bytes);
    }
    if (seen.size !== expected.size) return { error: "The selected artifact is missing a required shard." };
    shardBytes = safeNumber(sum);
    if (shardBytes === undefined) return { error: "The selected artifact exceeds the supported byte range." };
    if (tensorBytes !== undefined && tensorBytes > shardBytes) return { error: "The tensor and shard byte counts disagree for this artifact." };
  }
  if (tensorBytes !== undefined) return { artifact: { basis: "tensor", bytes: tensorBytes, tensorBytes, shardBytes } };
  if (shardBytes !== undefined) return { artifact: { basis: "shards", bytes: shardBytes, shardBytes } };
  return { error: "The selected artifact has no reviewed tensor or complete shard byte count." };
}

function layersPerToken(model: SupportedModel) {
  if (!model.layers?.length) return undefined;
  let bytes = 0n;
  for (const { count, kvHeads, keyDim, valueDim } of model.layers) {
    if (![count, kvHeads, keyDim, valueDim].every(positiveInteger)) return undefined;
    bytes += BigInt(count) * BigInt(kvHeads) * (BigInt(keyDim) + BigInt(valueDim)) * FP16_BYTES;
  }
  return safeNumber(bytes);
}

/** MLX-LM feeds prompt chunks through all but the last prompt token, then decodes in one-token steps. */
function modeledCacheTokens(prompt: number, generated: number, prefillStep: number, chunk: number) {
  const roundChunk = (tokens: number) => Math.ceil(tokens / chunk) * chunk;
  const total = prompt + generated;
  if (prefillStep % chunk === 0) return roundChunk(total);

  let offset = 0;
  let allocated = 0;
  const prefillTokens = prompt - 1;
  while (offset < prefillTokens) {
    const append = Math.min(prefillStep, prefillTokens - offset);
    if (offset + append > allocated) {
      if (offset % chunk !== 0) allocated = offset;
      allocated += roundChunk(append);
    }
    offset += append;
  }
  // Once the one-token steps fill the existing array, each further growth adds one cache chunk.
  return total <= allocated ? allocated : allocated + roundChunk(total - allocated);
}

function contextEstimate(promptTokens: number, newTokens: number, artifact: ArtifactEstimate, kvPerToken: number, budget: number, chunk?: { step: number; prefill: number }): ContextEstimate | undefined {
  const totalTokens = promptTokens + newTokens;
  const allocatedContextTokens = chunk ? modeledCacheTokens(promptTokens, newTokens, chunk.prefill, chunk.step) : null;
  const perToken = BigInt(kvPerToken);
  const logical = BigInt(totalTokens) * perToken;
  const allocated = allocatedContextTokens === null ? null : BigInt(allocatedContextTokens) * perToken;
  const persistentBytes = safeNumber(BigInt(artifact.bytes) + (allocated ?? logical));
  if (persistentBytes === undefined) return undefined;
  const headroomBytes = budget - persistentBytes;
  return {
    totalTokens, promptTokens, newTokens, logicalKvBytes: Number(logical), allocatedContextTokens,
    allocatedKvBytes: allocated === null ? null : Number(allocated), persistentBytes, headroomBytes,
    withinBudget: headroomBytes >= 0,
  };
}

function logicalCrossing(input: PlannerInput, cap: number, artifact: ArtifactEstimate, budget: number, kvPerToken: number): MemoryCrossing {
  const minimum = input.newTokens + 1;
  const room = BigInt(budget) - BigInt(artifact.bytes);
  if (room < BigInt(minimum) * BigInt(kvPerToken)) return { basis: "logical", status: "over-all", firstOverTokens: minimum };
  const largest = Number(room / BigInt(kvPerToken));
  if (largest >= cap) return { basis: "logical", status: "within-all", lastWithinTokens: cap };
  return { basis: "logical", status: "crossed", lastWithinTokens: largest, firstOverTokens: largest + 1 };
}

function sampledCrossing(sweep: readonly ContextEstimate[]): MemoryCrossing {
  const firstOver = sweep.findIndex((point) => !point.withinBudget);
  if (firstOver < 0) return { basis: "sampled-allocation", status: "within-all", lastWithinTokens: sweep.at(-1)?.totalTokens };
  const changes = sweep.flatMap((point, index) => index && point.withinBudget !== sweep[index - 1].withinBudget ? [index] : []);
  if (!changes.length) return { basis: "sampled-allocation", status: "over-all", firstOverTokens: sweep[firstOver].totalTokens };
  const previous = sweep[changes[0] - 1];
  const next = sweep[changes[0]];
  return {
    basis: "sampled-allocation", status: changes.length > 1 ? "multiple" : "crossed",
    lastWithinTokens: previous.withinBudget ? previous.totalTokens : next.totalTokens,
    firstOverTokens: previous.withinBudget ? next.totalTokens : previous.totalTokens,
  };
}

function checkedModel(modelId: string, catalog: MemoryCatalog, errors: string[]) {
  const matches = catalog.models.filter(({ id }) => id === modelId);
  if (matches.length !== 1) {
    errors.push("Select one reviewed artifact revision and quantization. The selected artifact is missing or ambiguous.");
    return undefined;
  }
  const model = matches[0];
  if (!model.revision?.trim() || !model.quantization?.trim()) errors.push("The artifact revision or quantization is undocumented.");
  if (model.architecture !== "dense-full-attention" || model.modality !== "text") {
    errors.push("This model’s architecture is outside the single-stream dense full-attention text scope.");
  }
  if (!tokenCount(model.trainedContext)) errors.push("The artifact has no valid documented trained context limit.");
  return model;
}

function checkedRuntime(runtimeId: string, catalog: MemoryCatalog, errors: string[]): RuntimeProfile | undefined {
  if (runtimeId === "unverified") return undefined;
  const matches = catalog.runtimes.filter(({ id }) => id === runtimeId);
  if (matches.length !== 1) {
    errors.push("Select a reviewed runtime or choose an unverified runtime for a logical-only model.");
    return undefined;
  }
  const runtime = matches[0];
  if (runtime.contextCap !== undefined && !tokenCount(runtime.contextCap)) errors.push("The runtime context limit needs verification.");
  return runtime;
}

function sweepAt<T extends LogicalContextEstimate>(input: PlannerInput, cap: number, current: T, estimateAt: (prompt: number, generated: number) => T | undefined) {
  const notes: string[] = [];
  const requested = input.sweepTotals ?? [];
  if (requested.length > MAX_SWEEP) notes.push(`The sweep accepts up to ${MAX_SWEEP} requested contexts.`);
  const points = new Map([[current.totalTokens, current]]);
  let ignored = false;
  for (const total of requested.slice(0, MAX_SWEEP)) {
    if (!tokenCount(total) || total <= input.newTokens || total > cap) {
      ignored = true;
      continue;
    }
    if (points.has(total)) continue;
    const point = estimateAt(total - input.newTokens, input.newTokens);
    if (point) points.set(total, point);
    else ignored = true;
  }
  if (ignored) notes.push("Some sweep points were outside the modeled range. Use whole context counts above the new-token reservation and within the context cap.");
  return { sweep: [...points.values()].sort((a, b) => a.totalTokens - b.totalTokens), notes };
}

function checkedHost(input: PlannerInput, errors: string[]) {
  const hostBytes = memoryBytes(input.capacity);
  const allowanceBytes = memoryBytes(input.allowance, "ceil");
  if (!hostBytes) errors.push("Enter a positive host capacity in GB or GiB.");
  if (allowanceBytes === undefined) errors.push("Enter a nonnegative allowance in GB or GiB.");
  if (hostBytes !== undefined && allowanceBytes !== undefined && allowanceBytes > hostBytes) errors.push("The OS and other-app allowance exceeds host capacity.");
  const budgetBytes = hostBytes !== undefined && allowanceBytes !== undefined && allowanceBytes <= hostBytes ? hostBytes - allowanceBytes : undefined;
  return { hostBytes, allowanceBytes, budgetBytes };
}

function checkWorkload(input: PlannerInput, errors: string[]) {
  if (input.streams !== 1) errors.push("This planner supports one stream at batch size one.");
  if (input.kvDtype !== "fp16") errors.push("This planner covers FP16 keys and values. Other cache formats need a separate model.");
  if (!tokenCount(input.promptTokens) || !tokenCount(input.newTokens)) errors.push("Enter positive whole counts for prompt and new tokens.");
}

function customDensePlan(input: PlannerInput): MemoryPlannerResult {
  const errors: string[] = [];
  const host = checkedHost(input, errors);
  checkWorkload(input, errors);
  const result: MemoryPlannerResult = { ...host, errors, sweep: [], sweepNotes: [], observations: { identity: [], comparisons: [] } };
  const { layers, kvHeads, keyDim, valueDim, contextLimit, fileBytes, fileBasis } = input.customDense ?? {};
  const within = (value: number | undefined, limit: number): value is number => positiveInteger(value) && value <= limit;
  const dimensionsValid = within(layers, CUSTOM_DENSE_LIMITS.layers) && within(kvHeads, CUSTOM_DENSE_LIMITS.kvHeads) &&
    within(keyDim, CUSTOM_DENSE_LIMITS.keyDim) && within(valueDim, CUSTOM_DENSE_LIMITS.valueDim);
  if (!dimensionsValid) errors.push("Enter supported positive whole counts for layers, KV heads, and key and value dimensions.");
  const contextValid = tokenCount(contextLimit);
  if (!contextValid) errors.push("Enter the model’s context limit as a positive whole number up to 2,000,000 tokens.");
  else if (input.promptTokens + input.newTokens > contextLimit) errors.push(`Prompt plus new tokens exceeds the ${contextLimit.toLocaleString("en-US")}-token limit you entered.`);
  let file: NonNullable<MemoryPlannerResult["custom"]>["file"];
  if (fileBasis !== undefined || fileBytes !== undefined) {
    if ((fileBasis === "tensor" || fileBasis === "shards") && within(fileBytes, CUSTOM_DENSE_LIMITS.fileBytes)) file = { bytes: fileBytes, basis: fileBasis };
    else errors.push("Choose a model size source and enter its exact whole byte count up to 4 TiB, or leave it blank.");
  }
  const { budgetBytes } = host;
  if (errors.length || !dimensionsValid || !contextValid || budgetBytes === undefined) return result;

  const perToken = BigInt(layers) * BigInt(kvHeads) * (BigInt(keyDim) + BigInt(valueDim)) * FP16_BYTES;
  const estimateAt = (promptTokens: number, newTokens: number): CustomContextEstimate | undefined => {
    const totalTokens = promptTokens + newTokens;
    const logical = BigInt(totalTokens) * perToken;
    const logicalKvBytes = safeNumber(logical);
    if (logicalKvBytes === undefined) return undefined;
    const estimate = { totalTokens, promptTokens, newTokens, logicalKvBytes };
    if (!file) return estimate;
    const bytes = safeNumber(BigInt(file.bytes) + logical);
    if (bytes === undefined) return undefined;
    return { ...estimate, artifactAndCache: { bytes, budgetDifferenceBytes: budgetBytes - bytes } };
  };
  const current = estimateAt(input.promptTokens, input.newTokens);
  if (!current) {
    errors.push("This estimate exceeds the supported exact byte range.");
    return result;
  }
  const { sweep, notes } = sweepAt(input, contextLimit, current, estimateAt);
  return { ...result, contextCap: contextLimit, kvBytesPerToken: Number(perToken), custom: { current, sweep, file }, sweepNotes: notes };
}

export function calculateMemoryPlan(input: PlannerInput, catalog: MemoryCatalog, localExperiment?: ExperimentManifest): MemoryPlannerResult {
  if (input.modelId === CUSTOM_DENSE_MODEL_ID) return customDensePlan(input);
  const errors: string[] = [];
  const model = checkedModel(input.modelId, catalog, errors);
  const runtime = checkedRuntime(input.runtimeId, catalog, errors);
  const { hostBytes, allowanceBytes, budgetBytes } = checkedHost(input, errors);
  const manualPeakBytes = memoryBytes(input.manualPeak, "nearest");
  if (input.manualPeak && !manualPeakBytes) errors.push("Enter a positive whole-run peak in GB or GiB.");
  checkWorkload(input, errors);
  if (input.prefillStep !== undefined && !tokenCount(input.prefillStep)) errors.push("Enter a positive whole prefill step or use the reviewed runtime default.");

  const contextCap = model && tokenCount(model.trainedContext) ? Math.min(model.trainedContext, runtime?.contextCap ?? model.trainedContext) : undefined;
  const prefillStep = input.prefillStep ?? runtime?.prefillStep;
  const kvBytesPerToken = model && layersPerToken(model);
  if (model && !kvBytesPerToken) errors.push("The artifact needs valid layer counts, KV heads, and both key and value dimensions.");
  const weight = model && verifiedArtifact(model.artifact);
  const artifact = weight?.artifact;
  if (weight?.error) errors.push(weight.error);
  const total = input.promptTokens + input.newTokens;
  if (contextCap !== undefined && Number.isSafeInteger(total) && total > contextCap) errors.push(`Prompt plus new tokens exceeds the documented ${contextCap.toLocaleString("en-US")}-token cap.`);

  const chunk = tokenCount(prefillStep) && tokenCount(runtime?.cacheChunkTokens) ? { step: runtime.cacheChunkTokens, prefill: prefillStep } : undefined;
  const allocationNote = chunk
    ? "Modeled final cache capacity uses the reviewed prefill and token-step allocation rule for the full token count, assuming the actual cache uses FP16."
    : "The cache estimate uses logical FP16 payload. Verify the runtime’s allocation rule and actual dtype before planning peak memory.";
  const outcome = (current?: ContextEstimate) => compareObservations(input, {
    model, runtime, hostBytes, prefillStep, manualPeakBytes: manualPeakBytes || undefined, current,
    reviewed: catalog.observations, visitor: localExperiment,
  });
  const base = { errors, model, runtime, hostBytes, allowanceBytes, budgetBytes, artifact, contextCap, prefillStep, kvBytesPerToken, allocationNote };
  if (errors.length || contextCap === undefined || budgetBytes === undefined || !artifact || !kvBytesPerToken) {
    return { ...base, sweep: [], sweepNotes: [], observations: outcome() };
  }
  const estimateAt = (prompt: number, generated: number) => contextEstimate(prompt, generated, artifact, kvBytesPerToken, budgetBytes, chunk);
  const current = estimateAt(input.promptTokens, input.newTokens);
  if (!current) {
    errors.push("This estimate exceeds the supported exact byte range.");
    return { ...base, sweep: [], sweepNotes: [], observations: outcome() };
  }
  const { sweep, notes } = sweepAt(input, contextCap, current, estimateAt);
  const crossing = chunk ? sampledCrossing(sweep) : logicalCrossing(input, contextCap, artifact, budgetBytes, kvBytesPerToken);
  return { ...base, current, sweep, sweepNotes: notes, crossing, observations: outcome(current) };
}

export type { ExperimentManifest, PlannerInput, MemoryPlannerResult } from "./types.ts";
