export const MAX_TOKENS = 2_000_000;
export const MAX_RATE = 1_000_000;
export const MAX_SAMPLES = 2000;
export const MAX_MEMORY_BYTES = 1_099_511_627_776;

export const BACKENDS = ["metal", "cpu", "other"] as const;
export const PROTOCOLS = ["fresh-process", "steady-state", "fresh-process-no-warmup", "steady-state-no-warmup"] as const;
export const CACHE_STATES = ["warm", "cold"] as const;
export const POWER_STATES = ["plugged-default", "plugged-low-power", "plugged-high-power", "battery-default", "battery-low-power", "battery-high-power"] as const;
export const CACHE_TYPES = ["f16", "bf16", "f8_e4m3", "q8_0", "q4_0", "q4_1", "iq4_nl", "q5_0", "q5_1"] as const;
export const MEMORY_METRICS = ["rss-peak", "mlx-allocator-peak"] as const;
export const INPUT_LIMITATIONS = ["unsupported-native-settings", "unverified-native-settings"] as const;

export type Workload = { prompt: number; generation: number; depth: number | null };
export type Throughput = { kind: "samples"; samples: readonly number[] } | { kind: "summary"; mean: number; sd: number; repeats: number | null };
export type BenchMemory = { metric: typeof MEMORY_METRICS[number]; bytes: number };
export type InputLimitation = typeof INPUT_LIMITATIONS[number];

type EvidenceValues = {
  artifactDigest: string;
  artifactRevision: string;
  quantization: string;
  runtime: "llama.cpp";
  runtimeBuild: string;
  backend: typeof BACKENDS[number];
  chip: string;
  chipBin: string;
  memoryBytes: number;
  os: string;
  protocol: typeof PROTOCOLS[number];
  cacheState: typeof CACHE_STATES[number];
  powerState: typeof POWER_STATES[number];
  gpuOffload: number;
  cacheKey: typeof CACHE_TYPES[number];
  cacheValue: typeof CACHE_TYPES[number];
  attention: boolean;
  threads: number;
  batch: number;
  microBatch: number;
  extraControls: "reviewed-defaults";
};

export type EvidenceKey = keyof EvidenceValues;
export type BenchEvidence = Partial<EvidenceValues>;
export type BenchRun = {
  workload: Workload;
  throughput: Throughput;
  evidence: BenchEvidence;
  memory?: BenchMemory;
  limitations?: readonly InputLimitation[];
};

export const EVIDENCE_KEYS = [
  "artifactDigest", "artifactRevision", "quantization", "runtime", "runtimeBuild", "backend", "chip", "chipBin", "memoryBytes",
  "os", "protocol", "cacheState", "powerState", "gpuOffload", "cacheKey", "cacheValue", "attention", "threads", "batch", "microBatch", "extraControls",
] as const satisfies readonly EvidenceKey[];

export const FACTOR_IDS = ["build", "hardware", "backend", "gpuOffload", "cacheKey", "cacheValue", "attention", "threads", "batch", "microBatch"] as const;
export type FactorId = typeof FACTOR_IDS[number];
export const FACTOR_EVIDENCE: Readonly<Record<FactorId, readonly EvidenceKey[]>> = {
  build: ["runtimeBuild"], hardware: ["chip", "chipBin", "memoryBytes"], backend: ["backend"], gpuOffload: ["gpuOffload"],
  cacheKey: ["cacheKey"], cacheValue: ["cacheValue"], attention: ["attention"], threads: ["threads"], batch: ["batch"], microBatch: ["microBatch"],
};
export const FACTOR_LABELS: Readonly<Record<FactorId, string>> = {
  build: "llama.cpp build", hardware: "Hardware group", backend: "Execution backend", gpuOffload: "GPU offload setting",
  cacheKey: "K cache type", cacheValue: "V cache type", attention: "Flash attention", threads: "Threads", batch: "Batch size", microBatch: "Microbatch size",
};

export const CHECK_KEYS = [
  ...EVIDENCE_KEYS, "factor", "workload", "prompt", "generation", "depth", "statistic", "throughput", "repeats", "nativeSettings", "memoryMetric",
] as const;
export type ComparisonCheckKey = typeof CHECK_KEYS[number];
export const CHECK_LABELS: Readonly<Record<ComparisonCheckKey, string>> = {
  artifactDigest: "Artifact SHA-256", artifactRevision: "Artifact revision", quantization: "Artifact quantization", runtime: "Runtime",
  runtimeBuild: "llama.cpp build", backend: "Execution backend", chip: "Chip", chipBin: "CPU/GPU bin", memoryBytes: "Host memory capacity",
  os: "macOS version", protocol: "Run and warmup protocol", cacheState: "Warm or cold state", powerState: "Power source and mode",
  gpuOffload: "GPU offload setting", cacheKey: "K cache type", cacheValue: "V cache type", attention: "Flash attention",
  threads: "Threads", batch: "Batch size", microBatch: "Microbatch size", extraControls: "Other native controls",
  factor: "Selected factor", workload: "Workload type", prompt: "Prompt tokens", generation: "Generated tokens", depth: "Context depth",
  statistic: "Throughput statistic", throughput: "Positive finite throughput", repeats: "Timed repetitions", nativeSettings: "Native settings support",
  memoryMetric: "Peak metric",
};

export function isFactorId(value: unknown): value is FactorId {
  return typeof value === "string" && FACTOR_IDS.some((id) => id === value);
}

export function isBoundedInteger(value: unknown, low: number, high: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= low && value <= high;
}

export function isBenchmarkRate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_RATE;
}

function integer(value: unknown, low: number, high: number) {
  const parsed = typeof value === "string" && /^\d{1,13}$/.test(value.trim()) ? Number(value) : value;
  return isBoundedInteger(parsed, low, high) ? parsed : undefined;
}

function literal<T extends string>(value: unknown, allowed: readonly T[]) {
  return allowed.find((item) => item === value);
}

function text(value: unknown, permitted: RegExp) {
  if (typeof value !== "string" || value.length > 96) return undefined;
  const trimmed = value.trim();
  return permitted.test(trimmed) ? trimmed : undefined;
}

function chip(value: unknown) {
  const apple = /^(?:Apple )?([MA]\d{1,2})(?: (Pro|Max|Ultra))?$/i;
  const intel = /^Intel Core (i[3579]-[0-9]{4,5}[A-Za-z]{0,3})$/i;
  const appleMatch = text(value, apple)?.match(apple);
  if (appleMatch) {
    const family = appleMatch[1].toUpperCase();
    const ref = appleMatch[2]?.toLowerCase();
    return `Apple ${family}${ref ? ` ${ref[0].toUpperCase()}${ref.slice(1)}` : ""}`;
  }
  const intelMatch = text(value, intel)?.match(intel);
  return intelMatch ? `Intel Core i${intelMatch[1].slice(1).toUpperCase()}` : undefined;
}

function chipBin(value: unknown) {
  const pattern = /^([0-9]{1,3})(?:c| cpu(?: cores?)?)?[ \t]*\/[ \t]*([0-9]{1,3})(?:g| gpu(?: cores?)?)?$/i;
  const match = text(value, pattern)?.match(pattern);
  if (!match) return undefined;
  const cpu = Number(match[1]);
  const gpu = Number(match[2]);
  return cpu > 0 && cpu <= 512 && gpu <= 512 ? `${cpu}c/${gpu}g` : undefined;
}

function macos(value: unknown) {
  const pattern = /^(?:macOS[ \t]+)?([1-9][0-9]?(?:\.(?:0|[1-9]\d?)){1,2})(?:[ \t]+\(([0-9]{2,3}[A-Z][0-9]{1,6}[a-z]?)\))?$/i;
  const match = text(value, pattern)?.match(pattern);
  return match ? `${match[1]}${match[2] ? ` (${match[2].toLowerCase()})` : ""}` : undefined;
}

const validators: { [K in EvidenceKey]: (value: unknown) => EvidenceValues[K] | undefined } = {
  artifactDigest: (value) => text(value, /^(?:sha256:)?[a-f0-9]{64}$/i)?.toLowerCase().replace(/^sha256:/, ""),
  artifactRevision: (value) => text(value, /^(?:[a-f0-9]{7,64}|v?\d{1,4}(?:\.\d{1,4}){0,3})$/i)?.toLowerCase(),
  quantization: (value) => text(value, /^(?:f32|f16|bf16|[it]?q[1-9](?:[_-][a-z0-9]{1,8}){0,3})$/i)?.toLowerCase(),
  runtime: (value) => literal(value, ["llama.cpp"]),
  runtimeBuild: (value) => text(value, /^[a-f0-9]{7,64}$/i)?.toLowerCase(),
  backend: (value) => literal(value, BACKENDS),
  chip,
  chipBin,
  memoryBytes: (value) => integer(value, 1, MAX_MEMORY_BYTES),
  os: macos,
  protocol: (value) => literal(value, PROTOCOLS),
  cacheState: (value) => literal(value, CACHE_STATES),
  powerState: (value) => literal(value, POWER_STATES),
  gpuOffload: (value) => integer(value, 0, 65_536),
  cacheKey: (value) => literal(value, CACHE_TYPES),
  cacheValue: (value) => literal(value, CACHE_TYPES),
  attention: (value) => typeof value === "boolean" ? value : undefined,
  threads: (value) => integer(value, 1, 1024),
  batch: (value) => integer(value, 1, MAX_TOKENS),
  microBatch: (value) => integer(value, 1, MAX_TOKENS),
  extraControls: (value) => literal(value, ["reviewed-defaults"]),
};

export function normalizeBenchEvidenceValue<K extends EvidenceKey>(key: K, value: unknown): EvidenceValues[K] | undefined {
  return Object.hasOwn(validators, key) ? validators[key](value) : undefined;
}
