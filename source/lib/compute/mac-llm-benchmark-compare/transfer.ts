import { z } from "zod";
import {
  BACKENDS, CACHE_STATES, CACHE_TYPES, CHECK_KEYS, CHECK_LABELS, FACTOR_EVIDENCE, FACTOR_IDS, FACTOR_LABELS,
  MAX_MEMORY_BYTES, MAX_RATE, MAX_SAMPLES, MAX_TOKENS, MEMORY_METRICS, POWER_STATES, PROTOCOLS,
  normalizeBenchEvidenceValue, type BenchRun, type ComparisonCheckKey, type EvidenceKey,
} from "./model.ts";
import { compareBenchmarks, type BenchmarkComparison, type ComparisonCheckState } from "./comparison.ts";

const format = "otterco-llama-bench-issue-report";
const prefix = "#bench=";
const maxFragmentLength = 8_000;
const invalidShare = "This benchmark share link is invalid. Ask for a fresh link or start a new comparison.";
const invalidReport = "Choose valid normalized benchmark rows before copying, exporting or sharing.";

export class BenchmarkTransferError extends Error {
  override name = "BenchmarkTransferError";
}

const tokens = z.number().int().min(0).max(MAX_TOKENS);
const bytes = z.number().int().positive().max(MAX_MEMORY_BYTES);
const rate = z.number().finite().min(0).max(MAX_RATE);
const displayStatus = z.enum(["match", "different", "unknown", "varied", "incompatible"]);
const repeatCount = z.number().int().positive().max(MAX_SAMPLES);
const repeats = repeatCount.nullable();
const throughput = z.discriminatedUnion("statistic", [
  z.object({ statistic: z.literal("median"), tokensPerSecond: rate, min: rate, max: rate, repeats: repeatCount }).strict(),
  z.object({ statistic: z.literal("mean"), tokensPerSecond: rate, sd: rate, repeats }).strict(),
  z.object({ statistic: z.literal("invalid"), repeats: z.literal(null) }).strict(),
]);

const workload = z.object({
  kind: z.enum(["pp", "tg", "mixed", "invalid"]),
  promptTokens: tokens.nullable(), generationTokens: tokens.nullable(), depth: tokens.nullable(),
}).strict();
const memory = z.object({ metric: z.enum(MEMORY_METRICS), bytes }).strict();
const recipe = z.object({
  backend: z.enum(BACKENDS).nullable(), protocol: z.enum(PROTOCOLS).nullable(), cacheState: z.enum(CACHE_STATES).nullable(),
  powerState: z.enum(POWER_STATES).nullable(), hostMemoryBytes: bytes.nullable(),
  gpuOffloadLayers: z.number().int().min(0).max(65_536).nullable(), threads: z.number().int().min(1).max(1024).nullable(),
  batch: tokens.refine((value) => value > 0).nullable(), microBatch: tokens.refine((value) => value > 0).nullable(),
  cacheKey: z.enum(CACHE_TYPES).nullable(), cacheValue: z.enum(CACHE_TYPES).nullable(),
  attention: z.enum(["on", "off"]).nullable(),
}).strict();
const runSchema = z.object({ workload, throughput, memory: memory.nullable(), recipe }).strict();
const check = z.object({ key: z.enum(CHECK_KEYS), state: displayStatus }).strict();
const reportSchema = z.object({
  format: z.literal(format), version: z.literal(1), evidence: z.literal("aggregate-summary"),
  source: z.literal("synthetic").optional(),
  factor: z.enum(FACTOR_IDS), status: z.enum(["single", "descriptive", "isolated", "reproducibility"]),
  a: runSchema, b: runSchema.nullable(),
  deltaPercent: z.number().finite().min(-100).nullable(),
  memoryDeltaBytes: z.number().int().min(-(MAX_MEMORY_BYTES - 1)).max(MAX_MEMORY_BYTES - 1).nullable(),
  checks: z.array(check).max(CHECK_KEYS.length).refine((items) => new Set(items.map(({ key }) => key)).size === items.length),
}).strict();

export type BenchmarkIssueReport = z.infer<typeof reportSchema>;
type ReportRun = BenchmarkIssueReport["a"];

function runIsConsistent(run: ReportRun) {
  const { promptTokens, generationTokens, kind } = run.workload;
  const actualKind = promptTokens === null || generationTokens === null || promptTokens === 0 && generationTokens === 0 ? "invalid"
    : promptTokens === 0 ? "tg" : generationTokens === 0 ? "pp" : "mixed";
  const stats = run.throughput;
  if (actualKind !== kind) return false;
  if (stats.statistic !== "median") return true;
  if (stats.repeats === 1) return stats.min === stats.tokensPerSecond && stats.max === stats.tokensPerSecond;
  if (stats.repeats === 2 && stats.tokensPerSecond !== (stats.min + stats.max) / 2) return false;
  return stats.min <= stats.tokensPerSecond && stats.tokensPerSecond <= stats.max;
}

const publicRecipeKeys = [
  ["backend", "backend"], ["protocol", "protocol"], ["cacheState", "cacheState"], ["powerState", "powerState"],
  ["memoryBytes", "hostMemoryBytes"], ["gpuOffload", "gpuOffloadLayers"], ["threads", "threads"],
  ["batch", "batch"], ["microBatch", "microBatch"], ["cacheKey", "cacheKey"], ["cacheValue", "cacheValue"], ["attention", "attention"],
] as const satisfies readonly (readonly [EvidenceKey, keyof ReportRun["recipe"]])[];

function knownState(a: string | number | null, b: string | number | null, mayVary = false): ComparisonCheckState {
  if (a === null || b === null) return "unknown";
  return a === b ? "match" : mayVary ? "varied" : "different";
}

function aggregateDelta(a: ReportRun["throughput"], b: ReportRun["throughput"]) {
  if (a.statistic === "invalid" || b.statistic === "invalid" || a.tokensPerSecond <= 0 || b.tokensPerSecond <= 0) return null;
  const delta = 100 * (b.tokensPerSecond / a.tokensPerSecond - 1);
  return Number.isFinite(delta) ? delta : null;
}

function publicChecksMatch(a: ReportRun, b: ReportRun, checks: ReadonlyMap<ComparisonCheckKey, ComparisonCheckState>,
  allowedVariation: ReadonlySet<string>, delta: number | null) {
  const memoryStatus = knownState(a.memory?.metric ?? null, b.memory?.metric ?? null);
  const expected: [ComparisonCheckKey, ComparisonCheckState][] = [
    ["factor", "match"],
    ["workload", a.workload.kind === "invalid" || a.workload.kind !== b.workload.kind ? "incompatible" : "match"],
    ["prompt", knownState(a.workload.promptTokens, b.workload.promptTokens)],
    ["generation", knownState(a.workload.generationTokens, b.workload.generationTokens)],
    ["depth", knownState(a.workload.depth, b.workload.depth)],
    ["statistic", a.throughput.statistic === "invalid" || a.throughput.statistic !== b.throughput.statistic ? "incompatible" : "match"],
    ["throughput", delta === null ? "incompatible" : "match"],
    ["repeats", knownState(a.throughput.repeats, b.throughput.repeats)],
    ["memoryMetric", memoryStatus === "different" ? "incompatible" : memoryStatus],
  ];
  for (const [key, recipeKey] of publicRecipeKeys) {
    const left = a.recipe[recipeKey];
    const right = b.recipe[recipeKey];
    const state = key === "backend" && (left === "other" || right === "other") ? "unknown" : knownState(left, right, allowedVariation.has(key));
    expected.push([key, state]);
  }
  return expected.every(([key, state]) => checks.get(key) === state);
}

function reportIsConsistent(report: BenchmarkIssueReport) {
  const { a, b, status, deltaPercent, memoryDeltaBytes } = report;
  if (!runIsConsistent(a) || (b && !runIsConsistent(b))) return false;
  if (!b || status === "single") return !b && status === "single" && deltaPercent === null && memoryDeltaBytes === null && report.checks.length === 0;
  const allowedVariation = new Set<string>(FACTOR_EVIDENCE[report.factor]);
  const controls = report.checks.filter(({ key }) => key !== "memoryMetric");
  if (report.checks.length !== CHECK_KEYS.length || controls.some(({ key, state }) => state === "varied" && !allowedVariation.has(key))) return false;

  const expectedDelta = aggregateDelta(a.throughput, b.throughput);
  const checks = new Map(report.checks.map(({ key, state }) => [key, state]));
  if (!publicChecksMatch(a, b, checks, allowedVariation, expectedDelta)) return false;
  const comparable = controls.every(({ state }) => state === "match" || state === "varied");
  const recordedStatus = comparable ? controls.some(({ state }) => state === "varied") ? "isolated" : "reproducibility" : "descriptive";
  if (status !== recordedStatus) return false;
  const expectedMemoryDelta = comparable && a.memory && b.memory && checks.get("memoryMetric") === "match" ? b.memory.bytes - a.memory.bytes : null;
  return deltaPercent === (comparable ? expectedDelta : null) && memoryDeltaBytes === expectedMemoryDelta;
}

function validatedReport(report: BenchmarkIssueReport) {
  const parsed = reportSchema.safeParse(report);
  if (!parsed.success || !reportIsConsistent(parsed.data)) throw new BenchmarkTransferError(invalidReport);
  return parsed.data;
}

function scrubRun(run: BenchRun, display: BenchmarkComparison["a"]): ReportRun {
  const stats = display;
  const known = <Key extends EvidenceKey>(key: Key) => normalizeBenchEvidenceValue(key, run.evidence[key]) ?? null;
  const attention = known("attention");
  const displayedThroughput: ReportRun["throughput"] = stats.kind === "median" && stats.value !== null && stats.min !== null && stats.max !== null && stats.repeats !== null && stats.repeats > 0
    ? { statistic: "median", tokensPerSecond: stats.value, min: stats.min, max: stats.max, repeats: stats.repeats }
    : stats.kind === "mean" && stats.value !== null && stats.sd !== null
      ? { statistic: "mean", tokensPerSecond: stats.value, sd: stats.sd, repeats: stats.repeats }
      : { statistic: "invalid", repeats: null };
  return {
    workload: { kind: display.workload, promptTokens: display.prompt, generationTokens: display.generation, depth: display.depth },
    throughput: displayedThroughput,
    memory: display.memory ? { metric: display.memory.metric, bytes: display.memory.bytes } : null,
    recipe: {
      backend: known("backend"), protocol: known("protocol"), cacheState: known("cacheState"), powerState: known("powerState"),
      hostMemoryBytes: known("memoryBytes"), gpuOffloadLayers: known("gpuOffload"), threads: known("threads"), batch: known("batch"),
      microBatch: known("microBatch"), cacheKey: known("cacheKey"), cacheValue: known("cacheValue"),
      attention: attention === null ? null : attention ? "on" : "off",
    },
  };
}

export function makeBenchmarkReport(a: BenchRun, b: BenchRun | null, comparison: BenchmarkComparison, options: { source?: "synthetic" } = {}): BenchmarkIssueReport {
  // Resolve the selected runs again so a stale comparison cannot supply a saved delta for a different selection.
  const verified = compareBenchmarks(a, b, comparison.factor);
  return validatedReport({
    format, version: 1, evidence: "aggregate-summary",
    ...(options.source ? { source: options.source } : {}),
    a: scrubRun(a, verified.a), b: b && verified.b ? scrubRun(b, verified.b) : null,
    factor: verified.factor, status: verified.status, deltaPercent: verified.deltaPercent, memoryDeltaBytes: verified.memoryDeltaBytes,
    checks: verified.checks.map(({ key, state }) => ({ key, state })),
  });
}

function base64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function prepareBenchmarkShare(report: BenchmarkIssueReport) {
  const payload = validatedReport(report);
  const fragment = prefix + base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  if (fragment.length > maxFragmentLength) throw new BenchmarkTransferError("Too much to fit in a link. Export JSON instead.");
  return { payload, fragment };
}

export function parseBenchmarkShare(fragment: string): BenchmarkIssueReport {
  try {
    if (!fragment.startsWith(prefix) || fragment.length > maxFragmentLength) throw new Error();
    const encoded = fragment.slice(prefix.length);
    if (!/^[a-zA-Z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
    if (base64Url(bytes) !== encoded) throw new Error();
    return validatedReport(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    throw new BenchmarkTransferError(invalidShare);
  }
}

export function encodeBenchmarkJson(report: BenchmarkIssueReport) {
  return JSON.stringify(validatedReport(report), null, 2);
}

const workloadLabels = { pp: "Prompt processing (PP)", tg: "Text generation (TG)", mixed: "Combined PP and TG", invalid: "Unavailable" } as const;
const statisticLabels = { median: "Sample median", mean: "Reported mean", invalid: "Unavailable" } as const;
const memoryLabels = { "rss-peak": "Peak RSS", "mlx-allocator-peak": "Peak MLX allocator" } as const;
const statusLabels = { single: "Single result", descriptive: "Descriptive only", isolated: "Reported isolated factor", reproducibility: "Reported repeat under matched controls" } as const;
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 });
function pretty(value: number | string | null | undefined) {
  if (typeof value !== "number") return value ?? "—";
  const magnitude = Math.abs(value);
  return magnitude >= 1e12 || (magnitude > 0 && magnitude < 1e-6) ? value.toExponential(6) : number.format(value);
}

function csvCell(value: string | number | boolean | null | undefined) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") return String(value);
  const inert = /^[\p{White_Space}\p{Cf}\p{Cc}]*[=+@-]/u.test(value) || /^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${inert.replaceAll('"', '""')}"`;
}

export function benchmarkCsv(report: BenchmarkIssueReport) {
  const safe = validatedReport(report);
  const heading = [
    "run", "source", "evidence", "comparison_status", "factor", "recorded_delta_percent", "workload", "prompt_tokens", "generation_tokens", "context_depth",
    "statistic", "tokens_per_second", "min_tokens_per_second", "max_tokens_per_second", "reported_sd_tokens_per_second", "repeat_count", "fewer_than_three_repeats",
    "memory_metric", "memory_bytes", "recorded_memory_delta_bytes", "backend", "protocol", "cache_state", "power_state", "host_memory_bytes",
    "gpu_offload_layers", "threads", "batch", "microbatch", "kv_key_type", "kv_value_type", "attention",
  ].join(",");
  const rows = [safe.a, safe.b].flatMap((run, index) => {
    if (!run) return [];
    const { workload, throughput: stats, memory, recipe } = run;
    return [[
      index === 0 ? "A" : "B", safe.source, safe.evidence, safe.status, safe.factor, index === 1 ? safe.deltaPercent : null,
      workload.kind, workload.promptTokens, workload.generationTokens, workload.depth,
      stats.statistic, stats.statistic === "invalid" ? null : stats.tokensPerSecond,
      stats.statistic === "median" ? stats.min : null, stats.statistic === "median" ? stats.max : null,
      stats.statistic === "mean" ? stats.sd : null, stats.repeats, stats.repeats === null ? null : stats.repeats < 3,
      memory?.metric, memory?.bytes, index === 1 ? safe.memoryDeltaBytes : null,
      recipe.backend, recipe.protocol, recipe.cacheState, recipe.powerState, recipe.hostMemoryBytes,
      recipe.gpuOffloadLayers, recipe.threads, recipe.batch, recipe.microBatch, recipe.cacheKey, recipe.cacheValue, recipe.attention,
    ].map(csvCell).join(",")];
  });
  return [heading, ...rows].join("\r\n") + "\r\n";
}

export function benchmarkMarkdown(report: BenchmarkIssueReport) {
  const safe = validatedReport(report);
  const lines = [
    "## llama-bench comparison", "",
    ...(safe.source ? ["**Synthetic demo data.**", ""] : []),
    "Aggregate issue report. Repeat counts and ranges describe the selected results.", "",
    `- Result ${statusLabels[safe.status]}`,
    `- Tested factor ${FACTOR_LABELS[safe.factor]}`,
  ];
  if (safe.deltaPercent !== null) lines.push(`- Recorded throughput change ${safe.deltaPercent > 0 ? "+" : ""}${pretty(safe.deltaPercent)}% (B vs A).`);
  if (safe.memoryDeltaBytes !== null && safe.a.memory) lines.push(`- Recorded ${memoryLabels[safe.a.memory.metric]} change ${pretty(safe.memoryDeltaBytes)} bytes.`);
  lines.push("", "| Run | Workload | Prompt | Generation | Depth | Statistic | tok/s | Sample range | Reported SD | Repeats | Memory |", "| --- | --- | ---: | ---: | ---: | --- | ---: | --- | ---: | --- | --- |");
  [safe.a, safe.b].forEach((run, index) => {
    if (!run) return;
    const { workload, throughput: stats, memory } = run;
    const count = stats.repeats !== null && stats.repeats < 3 ? `${stats.repeats} (fewer than 3)` : pretty(stats.repeats);
    const values = [
      index === 0 ? "A" : "B", workloadLabels[workload.kind], pretty(workload.promptTokens), pretty(workload.generationTokens), pretty(workload.depth),
      statisticLabels[stats.statistic], pretty(stats.statistic === "invalid" ? null : stats.tokensPerSecond),
      stats.statistic === "median" ? `${pretty(stats.min)}–${pretty(stats.max)}` : "—", stats.statistic === "mean" ? pretty(stats.sd) : "—", count,
      memory ? `${memoryLabels[memory.metric]} ${pretty(memory.bytes)} bytes` : "—",
    ];
    lines.push(`| ${values.join(" | ")} |`);
  });
  if (safe.checks.length > 0) {
    lines.push("", "### Recorded control checks", "", "| Check | Status |", "| --- | --- |");
    for (const { key, state } of safe.checks) lines.push(`| ${CHECK_LABELS[key]} | ${state} |`);
  }
  const recipeRows = ([
    ["backend", "Backend"], ["protocol", "Run protocol"], ["cacheState", "Cache state"], ["powerState", "Power state"],
    ["hostMemoryBytes", "Host memory bytes"], ["gpuOffloadLayers", "GPU offload layers"], ["threads", "Threads"], ["batch", "Batch"],
    ["microBatch", "Microbatch"], ["cacheKey", "KV key type"], ["cacheValue", "KV value type"], ["attention", "Attention"],
  ] as const).filter(([key]) => safe.a.recipe[key] !== null || (safe.b && safe.b.recipe[key] !== null));
  if (recipeRows.length > 0) {
    lines.push("", "### Shareable runtime settings", "", "| Setting | A | B |", "| --- | --- | --- |");
    for (const [key, label] of recipeRows) lines.push(`| ${label} | ${pretty(safe.a.recipe[key])} | ${pretty(safe.b?.recipe[key])} |`);
  }
  return lines.join("\n") + "\n";
}
