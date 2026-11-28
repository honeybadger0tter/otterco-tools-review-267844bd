import { z } from "zod";
import { CUSTOM_DENSE_LIMITS, CUSTOM_DENSE_MODEL_ID, MAX_MEMORY_CONTEXT } from "./types.ts";
import type { ExperimentManifest, MemoryPlannerResult, PlannerInput } from "./types.ts";

export const MAX_MEMORY_IMPORT_BYTES = 24 * 1024;
export const MEMORY_CHIPS = [
  "M1", "M1 Pro", "M1 Max", "M1 Ultra", "M2", "M2 Pro", "M2 Max", "M2 Ultra",
  "M3", "M3 Pro", "M3 Max", "M3 Ultra", "M4", "M4 Pro", "M4 Max", "M5", "M5 Pro", "M5 Max", "M5 Ultra",
] as const;

const prefix = "#memory=";
const maximumFragmentLength = 1_600;
const invalidShare = "This memory planner link is invalid. Ask for a new link or start a new plan.";
const invalidImport = "Import failed. Choose a version 1 memory experiment or an observation JSON file under 24 KiB.";
const maxTokens = MAX_MEMORY_CONTEXT;

export class MemoryTransferError extends Error {
  override name = "MemoryTransferError";
}

const identifier = z.string().min(1).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const snapshotSchema = z.object({ id: identifier, contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export type SnapshotIdentity = z.infer<typeof snapshotSchema>;
export type MemorySnapshot = SnapshotIdentity & {
  models: readonly { id: string; revision: string; quantization: string }[];
  runtimes: readonly { id: string; version: string; mlxVersion?: string }[];
};

const version = z.string().max(19).regex(/^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,3})){1,3}$/);
const chip = z.enum(MEMORY_CHIPS);
const chipBin = z.string().regex(/^[1-9]\d{0,2}CPU-[1-9]\d{0,2}GPU$/);
const unit = z.enum(["GB", "GiB"]);
const capacity = z.object({ value: z.number().finite().min(1e-9).max(4096), unit }).strict();
const allowance = z.object({ value: z.number().finite().min(0).max(4096), unit }).strict();
const promptTokens = z.number().int().positive().max(maxTokens);
const newTokens = z.number().int().positive().max(maxTokens);
const prefillStep = z.number().int().positive().max(maxTokens);
const streams = z.number().int().positive().max(32);
const sweepTotals = z.array(promptTokens).max(24).optional();
const publicFields = {
  modelId: identifier, runtimeId: identifier, capacity, allowance, promptTokens, newTokens, streams,
  prefillStep: prefillStep.optional(), sweepTotals,
};
const customDense = z.object({
  layers: z.number().int().positive().max(CUSTOM_DENSE_LIMITS.layers),
  kvHeads: z.number().int().positive().max(CUSTOM_DENSE_LIMITS.kvHeads),
  keyDim: z.number().int().positive().max(CUSTOM_DENSE_LIMITS.keyDim),
  valueDim: z.number().int().positive().max(CUSTOM_DENSE_LIMITS.valueDim),
  contextLimit: promptTokens,
  fileBytes: z.number().int().positive().max(CUSTOM_DENSE_LIMITS.fileBytes).optional(),
  fileBasis: z.enum(["tensor", "shards"]).optional(),
}).strict().refine(({ fileBytes, fileBasis }) => (fileBytes === undefined) === (fileBasis === undefined), { path: ["fileBytes"] });
const localInput = z.object({
  ...publicFields,
  kvDtype: z.enum(["fp16", "unsupported"]),
  customDense: customDense.optional(),
  osVersion: version.optional(), chip: chip.optional(), chipBin: chipBin.optional(), manualPeak: capacity.optional(),
}).strict();

const observationSchema = z.object({
  artifactId: identifier,
  revision: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  quantization: z.enum(["2bit", "3bit", "4bit", "5bit", "6bit", "8bit", "16bit", "32bit", "fp16", "bf16", "unquantized"]),
  runtimeVersion: version, mlxVersion: version.optional(), osVersion: version,
  chip, chipBin,
  hostMemoryBytes: z.number().int().positive().max(4096 * 2 ** 30),
  promptTokens, newTokens: z.number().int().min(0).max(maxTokens),
  kvDtype: z.literal("fp16"), prefillStep, batch: streams,
  metric: z.literal("mlx-active-peak"), scope: z.literal("whole-run"), peakBytes: z.number().int().positive().max(4096 * 2 ** 30),
  result: z.enum(["completed", "failed"]),
}).strict();

const worksheet = z.object({
  format: z.literal("otterco-llm-memory-experiment"), version: z.literal(1), snapshot: snapshotSchema,
  input: localInput, observation: observationSchema.optional(),
}).strict().superRefine(({ input, observation }, ctx) => {
  const custom = input.modelId === CUSTOM_DENSE_MODEL_ID;
  if (custom !== Boolean(input.customDense)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["input", "customDense"], message: "Custom fields must match the model mode." });
  }
  if (custom && (input.runtimeId !== "unverified" || input.prefillStep !== undefined || input.osVersion || input.chip || input.chipBin || input.manualPeak || observation)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["input", "customDense"], message: "Only logical model settings are accepted in custom worksheets." });
  }
});
const observationFile = z.object({
  format: z.literal("otterco-mlx-observation"), version: z.literal(1), observation: observationSchema,
}).strict();
const publicInput = z.object({ ...publicFields, kvDtype: z.literal("fp16") }).strict().refine(({ modelId }) => modelId !== CUSTOM_DENSE_MODEL_ID);
const shareSchema = z.object({ version: z.literal(1), snapshot: snapshotSchema, settings: publicInput }).strict();
export type MemorySharePayload = z.infer<typeof shareSchema>;

const fieldNames = new Map([
  ["modelId", "model preset"], ["runtimeId", "runtime preset"], ["capacity", "unified memory"], ["allowance", "allowance"],
  ["promptTokens", "prompt token count"], ["newTokens", "maximum new tokens"], ["prefillStep", "prefill step"],
  ["streams", "stream count"], ["kvDtype", "cache dtype"], ["sweepTotals", "sweep total"],
  ["osVersion", "macOS version"], ["chip", "chip"], ["chipBin", "chip bin"], ["manualPeak", "entered peak"],
  ["artifactId", "observation artifact"], ["revision", "artifact revision"], ["quantization", "quantization"],
  ["runtimeVersion", "MLX-LM version"], ["mlxVersion", "MLX version"], ["peakBytes", "observed peak bytes"],
  ["hostMemoryBytes", "observed host memory"], ["batch", "observation batch size"], ["metric", "observation metric"], ["scope", "observation scope"],
  ["result", "observation result"],
  ["customDense", "custom model settings"], ["layers", "layer count"], ["kvHeads", "KV heads per layer"],
  ["keyDim", "key dimension"], ["valueDim", "value dimension"], ["contextLimit", "model context limit"], ["fileBytes", "model byte count"],
]);

function fieldName(error: z.ZodError) {
  return error.issues[0]?.path.slice().reverse().map((part) => typeof part === "string" ? fieldNames.get(part) : undefined).find(Boolean);
}

function identity({ id, contentHash }: SnapshotIdentity) {
  return { id, contentHash };
}

export function sameMemorySnapshot(left: SnapshotIdentity, right: SnapshotIdentity) {
  return left.id === right.id && left.contentHash === right.contentHash;
}

function fitsLimit(value: string) {
  return value.length <= MAX_MEMORY_IMPORT_BYTES && new TextEncoder().encode(value).length <= MAX_MEMORY_IMPORT_BYTES;
}

function publicSettings(input: PlannerInput) {
  return {
    modelId: input.modelId, runtimeId: input.runtimeId, capacity: input.capacity, allowance: input.allowance,
    promptTokens: input.promptTokens, newTokens: input.newTokens, streams: input.streams, kvDtype: input.kvDtype,
    prefillStep: input.prefillStep, sweepTotals: input.sweepTotals,
  };
}

type ExportOptions = { includeObservation?: boolean; observation?: ExperimentManifest | null; includeCustom?: boolean };

function reviewedPresets(input: Pick<PlannerInput, "modelId" | "runtimeId">, snapshot: MemorySnapshot) {
  if (!snapshot.models.some(({ id }) => id === input.modelId)) return "model preset";
  if (input.runtimeId !== "unverified" && !snapshot.runtimes.some(({ id }) => id === input.runtimeId)) return "runtime preset";
  return undefined;
}

function scrubbedExperiment(input: PlannerInput, snapshot: MemorySnapshot, options: ExportOptions) {
  const settings = publicSettings(input);
  const custom = input.modelId === CUSTOM_DENSE_MODEL_ID;
  if (custom && !options.includeCustom) throw new MemoryTransferError("Choose to include custom model settings in local downloads first.");
  const scopedInput = custom ? {
    ...settings, runtimeId: "unverified", prefillStep: undefined, customDense: input.customDense,
  } : options.includeObservation ? {
    ...settings, osVersion: input.osVersion, chip: input.chip, chipBin: input.chipBin, manualPeak: input.manualPeak,
  } : settings;
  const parsed = worksheet.safeParse({
    format: "otterco-llm-memory-experiment", version: 1, snapshot: identity(snapshot), input: scopedInput,
    observation: !custom && options.includeObservation ? options.observation ?? undefined : undefined,
  });
  if (!parsed.success) throw new MemoryTransferError(`Export failed. Check the ${fieldName(parsed.error) ?? "planner settings"}.`);
  const preset = !custom && reviewedPresets(parsed.data.input, snapshot);
  if (preset) throw new MemoryTransferError(`Export failed. Choose a reviewed ${preset}.`);
  return parsed.data;
}

export function encodeMemoryExperiment(input: PlannerInput, snapshot: MemorySnapshot, options: ExportOptions = {}) {
  const encoded = JSON.stringify(scrubbedExperiment(input, snapshot, options), null, 2);
  if (!fitsLimit(encoded)) throw new MemoryTransferError("Export failed. The experiment exceeds 24 KiB.");
  return encoded;
}

export function reproductionMarkdown(input: PlannerInput, snapshot: MemorySnapshot, plan?: MemoryPlannerResult | null, options: ExportOptions = {}) {
  const exported = scrubbedExperiment(input, snapshot, options);
  const settings = exported.input;
  if (settings.customDense) {
    const { layers, kvHeads, keyDim, valueDim, contextLimit, fileBytes, fileBasis } = settings.customDense;
    const lines = [
      "# Custom dense model context estimate", "",
      "This calculation uses visitor-supplied model settings for a dense, full-attention text model with a uniform layout, FP16 keys and values, and one stream.", "",
      `- Layers: ${layers}. KV heads per layer: ${kvHeads}. Key dimension: ${keyDim}. Value dimension: ${valueDim}.`,
      `- Entered model context limit: ${contextLimit} tokens.`,
      `- Context: ${settings.promptTokens} prompt tokens and up to ${settings.newTokens} new tokens.`,
      `- Unified memory: ${settings.capacity.value} ${settings.capacity.unit}. OS and other-app allowance: ${settings.allowance.value} ${settings.allowance.unit}.`,
    ];
    if (plan?.custom) lines.push(`- Logical FP16 KV cache: ${plan.custom.current.logicalKvBytes} bytes at ${plan.custom.current.totalTokens} total tokens.`);
    if (fileBytes !== undefined) lines.push(`- Entered ${fileBasis === "tensor" ? "tensor payload" : "total on-disk shard size"}: ${fileBytes} bytes.`);
    const subtotal = plan?.custom?.current.artifactAndCache;
    if (subtotal && plan?.budgetBytes !== undefined) {
      lines.push(`- Model storage and logical cache subtotal: ${subtotal.bytes} bytes. Planning budget: ${plan.budgetBytes} bytes.`);
    }
    if (settings.sweepTotals?.length) lines.push(`- Requested sweep: ${settings.sweepTotals.join(", ")} total tokens.`);
    lines.push("", "Measure loaded model size, runtime allocation, and whole-run peak on your Mac.", "");
    return lines.join("\n");
  }
  const model = snapshot.models.find(({ id }) => id === settings.modelId);
  const runtime = snapshot.runtimes.find(({ id }) => id === settings.runtimeId);
  const effectivePrefill = settings.prefillStep ?? plan?.prefillStep;
  const lines = [
    "# MLX context and peak memory reproduction", "",
    `Catalog snapshot \`${snapshot.id}\` with SHA-256 \`${snapshot.contentHash}\`.`, "",
    `- Model preset \`${settings.modelId}\`${model ? `, revision \`${model.revision}\`, ${model.quantization}` : ""}`,
    `- Runtime ${runtime ? `MLX-LM ${runtime.version}${runtime.mlxVersion ? ` with MLX ${runtime.mlxVersion}` : ""}` : "unverified"}`,
    `- ${settings.promptTokens} prompt tokens including the template and up to ${settings.newTokens} new tokens`,
    `- ${settings.streams} concurrent stream${settings.streams === 1 ? "" : "s"} with ${settings.kvDtype === "fp16" ? "FP16 KV" : "unsupported KV packing"}`,
    `- Unified memory ${settings.capacity.value} ${settings.capacity.unit} and OS/other apps allowance ${settings.allowance.value} ${settings.allowance.unit}`,
  ];
  if (effectivePrefill) lines.push(`- Prefill step ${effectivePrefill} tokens`);
  if (settings.osVersion) lines.push(`- macOS ${settings.osVersion}`);
  if (settings.chip) lines.push(`- ${settings.chip}${settings.chipBin ? ` with bin ${settings.chipBin}` : ""}`);
  if (settings.sweepTotals?.length) lines.push(`- Context sweep totals ${settings.sweepTotals.join(", ")} tokens`);
  if (plan?.current && plan.artifact) {
    lines.push("", "## Modeled components", "",
      `- ${plan.artifact.basis === "tensor" ? "Artifact tensor metadata" : "Unique on-disk shard proxy"} ${plan.artifact.bytes} bytes`,
      `- Logical KV payload ${plan.current.logicalKvBytes} bytes at ${plan.current.totalTokens} total tokens`,
      `- Runtime-chunked KV payload ${plan.current.allocatedKvBytes === null ? "unverified" : `${plan.current.allocatedKvBytes} bytes`}`,
      `- Modeled persistent allocation ${plan.current.persistentBytes} bytes. Allocator overhead and temporary buffers remain unmodeled.`);
  }
  if (settings.manualPeak || exported.observation) {
    lines.push("", "## Separate visitor observations", "", "A whole-run MLX active peak is separate from the modeled allocation and does not measure system RAM or RSS.");
    if (settings.manualPeak) lines.push(`- Entered unverified peak ${settings.manualPeak.value} ${settings.manualPeak.unit}`);
    if (exported.observation) lines.push("", "```json", JSON.stringify(exported.observation, null, 2), "```");
  }
  lines.push("", "## Local measurement steps", "",
    "1. Use the pinned artifact and exact MLX-LM and MLX versions. Record the macOS version, chip, bin and unified-memory bytes.",
    "2. Prepare synthetic text locally and count prompt tokens after applying the actual template. Fix FP16 KV, the prefill step, batch one, and the generation limit.",
    "3. Choose low, medium and high contexts within the verified cap. Run at least three fresh processes per condition and record the exact prompt and generation counts.",
    "4. Synchronize the work and reset the MLX peak metric before loading the model. Measure the whole run across model load, prefill and generation. Synchronize again before reading mlx.core.get_peak_memory, then record the byte count, whole-run scope and outcome.", "");
  return lines.join("\n");
}

export function parseMemoryExperiment(json: string): { input?: PlannerInput; snapshot?: SnapshotIdentity; observation?: ExperimentManifest } {
  if (!fitsLimit(json)) throw new MemoryTransferError(invalidImport);
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw new MemoryTransferError(invalidImport); }
  const format = typeof value === "object" && value !== null && "format" in value ? value.format : undefined;
  const parsed = (format === "otterco-llm-memory-experiment" ? worksheet
    : format === "otterco-mlx-observation" ? observationFile : observationSchema).safeParse(value);
  if (!parsed.success) {
    const field = fieldName(parsed.error);
    throw new MemoryTransferError(field ? `Import failed. Check the ${field} in the experiment file.` : invalidImport);
  }
  if ("input" in parsed.data) return { input: parsed.data.input, snapshot: parsed.data.snapshot, observation: parsed.data.observation };
  return { observation: "observation" in parsed.data ? parsed.data.observation : parsed.data };
}

function pack(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function prepareMemoryShare(input: PlannerInput, snapshot: MemorySnapshot) {
  if (input.modelId === CUSTOM_DENSE_MODEL_ID) throw new MemoryTransferError("Share links require a reviewed model preset. You can download custom settings locally.");
  const parsed = shareSchema.safeParse({ version: 1, snapshot: identity(snapshot), settings: publicSettings(input) });
  if (!parsed.success) throw new MemoryTransferError(`Check the ${fieldName(parsed.error) ?? "planner settings"} before sharing.`);
  const preset = reviewedPresets(parsed.data.settings, snapshot);
  if (preset) throw new MemoryTransferError(`Choose a reviewed ${preset} before sharing.`);
  const fragment = prefix + pack(new TextEncoder().encode(JSON.stringify(parsed.data)));
  if (fragment.length > maximumFragmentLength) throw new MemoryTransferError("Too much to fit in a link. Export a file instead.");
  return { payload: parsed.data, fragment };
}

function unpackShare(fragment: string) {
  try {
    if (!fragment.startsWith(prefix) || fragment.length > maximumFragmentLength) throw new Error();
    const encoded = fragment.slice(prefix.length);
    if (!/^[a-zA-Z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
    if (pack(bytes) !== encoded) throw new Error();
    const parsed = shareSchema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (!parsed.success) throw new Error();
    return parsed.data;
  } catch {
    throw new MemoryTransferError(invalidShare);
  }
}

export function parseMemoryShare(fragment: string, current: MemorySnapshot, history: readonly MemorySnapshot[] = []) {
  const payload = unpackShare(fragment);
  const matchesCurrent = sameMemorySnapshot(payload.snapshot, current);
  const original = matchesCurrent ? current : history.find((entry) => sameMemorySnapshot(payload.snapshot, entry));
  if (original && reviewedPresets(payload.settings, original)) throw new MemoryTransferError(invalidShare);
  const state = {
    snapshot: payload.snapshot,
    status: matchesCurrent ? "current" as const : original ? "different" as const : "unavailable" as const,
  };
  return reviewedPresets(payload.settings, current)
    ? { ...state, payload: original ? payload : null, canRecompute: false as const }
    : { ...state, payload, canRecompute: true as const };
}

export function recomputeMemoryShare(payload: MemorySharePayload, snapshot: MemorySnapshot): PlannerInput {
  const parsed = shareSchema.safeParse(payload);
  if (!parsed.success || reviewedPresets(parsed.data.settings, snapshot)) {
    throw new MemoryTransferError("Some presets in this link are unavailable. Choose reviewed presets in a new plan.");
  }
  return parsed.data.settings;
}

const costUsage = z.enum(["development-testing", "personal-evaluation", "other"]);
export type CostUsage = z.infer<typeof costUsage>;

export function prepareCostComparison(minimumBytes: number, usage: CostUsage) {
  if (!Number.isSafeInteger(minimumBytes) || minimumBytes <= 0 || !costUsage.safeParse(usage).success) {
    throw new MemoryTransferError("Calculate a memory lower bound and choose a usage category to preview cost settings.");
  }
  const gb = minimumBytes / 1_000_000_000;
  const minimumMemoryBand = gb <= 32 ? "up-to-32-gb" : gb <= 64 ? "over-32-up-to-64-gb"
    : gb <= 96 ? "over-64-up-to-96-gb" : "over-96-gb";
  const payload = { version: 1 as const, minimumMemoryBand, usage, basis: "modeled-lower-bound" as const };
  return { payload, text: JSON.stringify(payload, null, 2) };
}
