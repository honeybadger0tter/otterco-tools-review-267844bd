import { MAX_SAMPLES, MAX_TOKENS, isBenchmarkRate, isBoundedInteger, normalizeBenchEvidenceValue, type BenchRun } from "./model.ts";

export const MAX_BENCH_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_BENCH_IMPORT_ROWS = 2_000;

export type BenchImportErrorCode =
  | "empty" | "too-large" | "row-limit" | "invalid-utf8" | "binary"
  | "invalid-json" | "unsupported-format" | "unreadable";

export type BenchRowIssueCode =
  | "invalid-json" | "invalid-row" | "invalid-workload" | "invalid-throughput" | "invalid-native-field"
  | "unsupported-native-settings" | "unverified-native-settings";

export type BenchImportResult =
  | { status: "ok"; format: "json" | "jsonl"; rows: { row: number; run: BenchRun }[]; issues: { row: number; code: BenchRowIssueCode }[] }
  | { status: "error"; code: BenchImportErrorCode };

// Native JSON/JSONL keys as reviewed at 8e23278c7c36f4429fb237467d50e2935a91e655.
// Model description, hardware strings, timing date, and filenames can carry private data.
const consumedNativeKeys = new Set([
  "build_commit", "build_number", "cpu_info", "gpu_info", "backends",
  "model_filename", "model_type", "model_size", "model_n_params",
  "n_batch", "n_ubatch", "n_threads", "type_k", "type_v", "n_gpu_layers", "flash_attn",
  "n_prompt", "n_gen", "n_depth", "test_time", "avg_ns", "stddev_ns",
  "avg_ts", "stddev_ts", "samples_ns", "samples_ts", "use_mmap", "use_direct_io",
]);

const reviewedDefaults = {
  cpu_mask: "0x0",
  cpu_strict: false,
  poll: 50,
  n_cpu_moe: 0,
  split_mode: "layer",
  main_gpu: 0,
  no_kv_offload: false,
  devices: "auto",
  tensor_split: "0.00",
  tensor_buft_overrides: "none",
  load_mode: "auto",
  lazy_mode: "auto",
  embeddings: false,
  no_op_offload: 0,
  no_host: false,
  repack: true,
  fit_target: 0,
  fit_min_ctx: 0,
} as const;

const evidenceFields = [
  ["build_commit", "runtimeBuild"], ["type_k", "cacheKey"], ["type_v", "cacheValue"],
  ["n_threads", "threads"], ["n_batch", "batch"], ["n_ubatch", "microBatch"],
] as const;

type NativeRecord = Record<string, unknown>;
type ParsedRow = { run: BenchRun; limitation?: "unsupported-native-settings" | "unverified-native-settings" } | BenchRowIssueCode;

function isRecord(value: unknown): value is NativeRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function settingsLimitation(record: NativeRecord) {
  const settings = Object.entries(reviewedDefaults);
  if (Object.keys(record).some((key) => !consumedNativeKeys.has(key) && !Object.hasOwn(reviewedDefaults, key))) {
    return "unsupported-native-settings";
  }
  if (settings.some(([key, expected]) => Object.hasOwn(record, key) && record[key] !== expected)) {
    return "unsupported-native-settings";
  }
  // Older native README examples expose these settings before load_mode replaced them.
  if ((Object.hasOwn(record, "use_mmap") && record.use_mmap !== true) ||
      (Object.hasOwn(record, "use_direct_io") && record.use_direct_io !== false)) {
    return "unsupported-native-settings";
  }
  if (Object.hasOwn(record, "backends") &&
      (typeof record.backends !== "string" || /(?:^|,)\s*RPC\b/i.test(record.backends))) {
    return "unsupported-native-settings";
  }
  if (settings.some(([key]) => !Object.hasOwn(record, key))) return "unverified-native-settings";
}

function readThroughput(record: NativeRecord): BenchRun["throughput"] | null {
  // samples_ns records one timed observation per repetition; it cannot supply tokens/s
  // distribution when samples_ts has been removed from a summary export.
  const times = record.samples_ns;
  if (Object.hasOwn(record, "samples_ns") &&
      (!Array.isArray(times) || times.length > MAX_SAMPLES ||
        !times.every((value: unknown) => isBoundedInteger(value, 1, Number.MAX_SAFE_INTEGER)))) return null;
  const repeats = Array.isArray(times) && times.length > 0 ? times.length : null;
  if (Object.hasOwn(record, "samples_ts")) {
    const samples: unknown = record.samples_ts;
    return Array.isArray(samples) && samples.length > 0 && samples.length <= MAX_SAMPLES &&
      samples.every(isBenchmarkRate) && (!Array.isArray(times) || times.length === samples.length)
      ? { kind: "samples", samples }
      : null;
  }
  return isBenchmarkRate(record.avg_ts) && isBenchmarkRate(record.stddev_ts)
    ? { kind: "summary", mean: record.avg_ts, sd: record.stddev_ts, repeats }
    : null;
}

function readRun(value: unknown): ParsedRow {
  if (!isRecord(value)) return "invalid-row";
  const { n_prompt: prompt, n_gen: generation } = value;
  const depth = Object.hasOwn(value, "n_depth") ? value.n_depth : null;
  if (!isBoundedInteger(prompt, 0, MAX_TOKENS) || !isBoundedInteger(generation, 0, MAX_TOKENS) ||
      prompt + generation === 0 || (depth !== null && !isBoundedInteger(depth, 0, MAX_TOKENS)) ||
      (depth === null && Object.hasOwn(value, "n_depth"))) return "invalid-workload";

  const throughput = readThroughput(value);
  if (!throughput) return "invalid-throughput";

  const evidence: BenchRun["evidence"] = { runtime: "llama.cpp" };
  for (const [nativeKey, key] of evidenceFields) {
    if (!Object.hasOwn(value, nativeKey)) continue;
    const original = value[nativeKey];
    if (key === "runtimeBuild" && (original === "" || original === "unknown")) continue;
    if ((key === "threads" || key === "batch" || key === "microBatch") && typeof original !== "number") return "invalid-native-field";
    const normalized = normalizeBenchEvidenceValue(key, original);
    if (normalized === undefined) return "invalid-native-field";
    Object.assign(evidence, { [key]: normalized });
  }
  if (Object.hasOwn(value, "n_gpu_layers")) {
    const offload = value.n_gpu_layers;
    // Automatic/all sentinels do not give an actual offloaded-layer count.
    if (!isBoundedInteger(offload, -2, 65_536)) return "invalid-native-field";
    if (offload >= 0) evidence.gpuOffload = offload;
  }
  if (Object.hasOwn(value, "flash_attn")) {
    const attention = value.flash_attn;
    // The current enum is -1 for auto, 0 for disabled and 1 for enabled.
    if (attention === true || attention === 1) evidence.attention = true;
    else if (attention === false || attention === 0) evidence.attention = false;
    else if (attention !== -1) return "invalid-native-field";
  }
  const limitation = settingsLimitation(value);
  if (limitation) return { run: { workload: { prompt, generation, depth }, throughput, evidence, limitations: [limitation] }, limitation };
  evidence.extraControls = "reviewed-defaults";
  return { run: { workload: { prompt, generation, depth }, throughput, evidence } };
}

function collect(result: Extract<BenchImportResult, { status: "ok" }>, ordinal: number, value: unknown) {
  const parsed = readRun(value);
  if (typeof parsed === "string") {
    result.issues.push({ row: ordinal, code: parsed });
    return;
  }
  result.rows.push({ row: ordinal, run: parsed.run });
  if (parsed.limitation) result.issues.push({ row: ordinal, code: parsed.limitation });
}

function readJsonArray(text: string): BenchImportResult {
  let records: unknown;
  try { records = JSON.parse(text); } catch { return { status: "error", code: "invalid-json" }; }
  if (!Array.isArray(records)) return { status: "error", code: "unsupported-format" };
  if (records.length > MAX_BENCH_IMPORT_ROWS) return { status: "error", code: "row-limit" };
  const result: Extract<BenchImportResult, { status: "ok" }> = { status: "ok", format: "json", rows: [], issues: [] };
  records.forEach((record: unknown, index) => collect(result, index + 1, record));
  return result;
}

function readJsonLines(text: string): BenchImportResult {
  const result: Extract<BenchImportResult, { status: "ok" }> = { status: "ok", format: "jsonl", rows: [], issues: [] };
  const lineBreak = /\r\n|\r|\n/g;
  let line = 0;
  let start = 0;
  let records = 0;
  while (start < text.length) {
    const next = lineBreak.exec(text);
    const contents = text.slice(start, next?.index).trim();
    start = next ? lineBreak.lastIndex : text.length;
    line++;
    if (!contents) continue;
    records++;
    if (records > MAX_BENCH_IMPORT_ROWS) return { status: "error", code: "row-limit" };
    let record: unknown;
    try { record = JSON.parse(contents); } catch {
      result.issues.push({ row: line, code: "invalid-json" });
      continue;
    }
    collect(result, line, record);
  }
  return result;
}

export function parseBenchText(text: string): BenchImportResult {
  if (text.length > MAX_BENCH_IMPORT_BYTES || new TextEncoder().encode(text).byteLength > MAX_BENCH_IMPORT_BYTES) {
    return { status: "error", code: "too-large" };
  }
  if (/[\uD800-\uDFFF]/u.test(text)) return { status: "error", code: "invalid-utf8" };
  // Reject byte controls other than JSON whitespace before parsing.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return { status: "error", code: "binary" };
  const head = text.trimStart();
  if (!head) return { status: "error", code: "empty" };
  if (head.startsWith("[")) return readJsonArray(head);
  if (/^(?:[{"\d-]|true\b|false\b|null\b)/.test(head) || /^[\t ]*\{/m.test(text)) return readJsonLines(text);
  return { status: "error", code: "unsupported-format" };
}
