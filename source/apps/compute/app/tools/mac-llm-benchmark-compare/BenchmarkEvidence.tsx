"use client";

import {
  BACKENDS, CACHE_STATES, CACHE_TYPES, MAX_MEMORY_BYTES, MAX_SAMPLES, MAX_TOKENS, normalizeBenchEvidenceValue, POWER_STATES, PROTOCOLS,
  type BenchRun, type EvidenceKey,
} from "@/lib/compute/mac-llm-benchmark-compare/model";

type EvidenceField = { key: EvidenceKey; label: string; placeholder?: string; options?: readonly string[]; numeric?: boolean };
const identity: readonly EvidenceField[] = [
  { key: "artifactDigest", label: "Artifact SHA-256", placeholder: "64 hexadecimal characters" },
  { key: "artifactRevision", label: "Artifact revision", placeholder: "Git revision or numeric release tag" },
  { key: "quantization", label: "Artifact quantization", placeholder: "e.g. Q4_K_M" },
  { key: "runtimeBuild", label: "llama.cpp build revision", placeholder: "Git revision" },
  { key: "backend", label: "Active backend", options: BACKENDS.filter((name) => name !== "other") },
  { key: "chip", label: "Chip family and tier", placeholder: "e.g. Apple M4 Pro" },
  { key: "chipBin", label: "Chip bin", placeholder: "e.g. 14c/20g" },
  { key: "memoryBytes", label: "Unified memory (GiB)", placeholder: "e.g. 48", numeric: true },
  { key: "os", label: "macOS version or build", placeholder: "e.g. 26.2.1 (25C56)" },
];
const execution: readonly EvidenceField[] = [
  { key: "protocol", label: "Run protocol", options: PROTOCOLS },
  { key: "cacheState", label: "Cache state", options: CACHE_STATES },
  { key: "powerState", label: "Power state", options: POWER_STATES },
  { key: "gpuOffload", label: "GPU offload setting", numeric: true },
  { key: "cacheKey", label: "Key cache type", options: CACHE_TYPES },
  { key: "cacheValue", label: "Value cache type", options: CACHE_TYPES },
  { key: "attention", label: "Flash attention", options: ["on", "off"] },
  { key: "threads", label: "Threads", numeric: true },
  { key: "batch", label: "Batch size", numeric: true },
  { key: "microBatch", label: "Microbatch size", numeric: true },
];
const exampleIdentity = identity.filter(({ key }) => key !== "artifactDigest" && key !== "artifactRevision" && key !== "runtimeBuild");
const missingValue = (value: unknown) => value === undefined || value === null || value === "other";
const optionLabels: Record<string, string> = {
  metal: "Metal", cpu: "CPU",
  "fresh-process": "Fresh process · upstream warmup", "steady-state": "Steady state · upstream warmup",
  "fresh-process-no-warmup": "Fresh process · warmup skipped", "steady-state-no-warmup": "Steady state · warmup skipped",
  "plugged-default": "Plugged in · Default", "plugged-low-power": "Plugged in · Low Power",
  "plugged-high-power": "Plugged in · High Power", "battery-default": "Battery · Default",
  "battery-low-power": "Battery · Low Power", "battery-high-power": "Battery · High Power",
  warm: "Warm", cold: "Cold", on: "On", off: "Off",
};
const byteFactors = { MiB: 2 ** 20, GiB: 2 ** 30, MB: 1_000_000, GB: 1_000_000_000 };
type MemoryUnit = keyof typeof byteFactors;
export type BenchRunDraft = {
  values: Partial<Record<EvidenceKey, string>>;
  depth: string;
  repeats: string;
  metric: "" | "rss-peak" | "mlx-allocator-peak";
  amount: string;
  unit: MemoryUnit;
};
export const EMPTY_BENCH_DRAFT: BenchRunDraft = { values: {}, depth: "", repeats: "", metric: "", amount: "", unit: "GiB" };

function unsignedInteger(value: string, minimum: number, maximum: number): number | undefined {
  if (!/^\d{1,9}$/.test(value)) return undefined;
  const number = Number(value);
  return number >= minimum && number <= maximum ? number : undefined;
}

function memoryBytes(value: string, unit: MemoryUnit): number | undefined {
  if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value)) return undefined;
  const bytes = Math.round(Number(value) * byteFactors[unit]);
  return Number.isSafeInteger(bytes) && bytes > 0 && bytes <= MAX_MEMORY_BYTES ? bytes : undefined;
}

function readEvidence(field: EvidenceField, value: string) {
  const { key, numeric } = field;
  const input = key === "memoryBytes" ? memoryBytes(value, "GiB") :
    key === "attention" ? value === "on" ? true : value === "off" ? false : undefined :
    numeric ? /^-?\d{1,9}$/.test(value) ? Number(value) : undefined :
    value;
  return normalizeBenchEvidenceValue(key, input);
}

export function applyBenchDraft(run: BenchRun, draft: BenchRunDraft): BenchRun {
  const evidence = { ...run.evidence };
  for (const field of [...identity, ...execution]) {
    const value = draft.values[field.key];
    if (value === undefined || !missingValue(evidence[field.key])) continue;
    const normalized = readEvidence(field, value);
    if (normalized !== undefined) Object.assign(evidence, { [field.key]: normalized });
  }
  const depth = run.workload.depth ?? unsignedInteger(draft.depth, 0, MAX_TOKENS) ?? null;
  const throughput = run.throughput.kind === "summary"
    ? { ...run.throughput, repeats: run.throughput.repeats ?? unsignedInteger(draft.repeats, 1, MAX_SAMPLES) ?? null }
    : run.throughput;
  const observedBytes = memoryBytes(draft.amount, draft.unit);
  const memory = run.memory ?? (observedBytes !== undefined && draft.metric ? { metric: draft.metric, bytes: observedBytes } : undefined);
  return { ...run, evidence, workload: { ...run.workload, depth }, throughput, ...(memory ? { memory } : {}) };
}

function formatRecordedValue(key: EvidenceKey, value: unknown) {
  if (key === "memoryBytes" && typeof value === "number") return (value / 2 ** 30).toLocaleString("en-US", { maximumFractionDigits: 3 }) + " GiB";
  if (typeof value === "boolean") return value ? "On" : "Off";
  return optionLabels[String(value)] ?? String(value);
}

export function BenchmarkEvidence({ side, run, draft, update, example }: { side: "A" | "B"; run: BenchRun; draft: BenchRunDraft; update: (draft: BenchRunDraft) => void; example: boolean }) {
  function fieldEntry(field: EvidenceField) {
    const { key, label, options, placeholder, numeric } = field;
    const recorded = run.evidence[key];
    const value = draft.values[key] ?? "";
    const invalid = value !== "" && readEvidence(field, value) === undefined;
    const errorId = "bench-evidence-error-" + side + "-" + key;
    const change = (value: string) => update({ ...draft, values: { ...draft.values, [key]: value } });
    if (!missingValue(recorded)) return <div className="bench-recorded" key={key}>
      <span>{label}</span><strong>{formatRecordedValue(key, recorded)}</strong>
    </div>;
    return <label key={key} className="bench-field">
      <span>{label}</span>
      {options ? <select value={value} onChange={(event) => change(event.currentTarget.value)}>
        <option value="">Not set</option>
        {options.map((option) => <option key={option} value={option}>{optionLabels[option] ?? option}</option>)}
      </select> : <input inputMode={numeric ? "decimal" : "text"} autoComplete="off" spellCheck={false}
        maxLength={key === "artifactDigest" || key === "artifactRevision" || key === "runtimeBuild" ? 64 : 40}
        placeholder={placeholder} value={value} onChange={(event) => change(event.currentTarget.value)} aria-invalid={invalid} aria-describedby={invalid ? errorId : undefined} />}
      {invalid && <span className="bench-error" id={errorId}>Use the exact recorded value in the format shown.</span>}
    </label>;
  }

  const invalidDepth = draft.depth !== "" && unsignedInteger(draft.depth, 0, MAX_TOKENS) === undefined;
  const invalidRepeats = draft.repeats !== "" && unsignedInteger(draft.repeats, 1, MAX_SAMPLES) === undefined;
  const invalidMemory = draft.amount !== "" && memoryBytes(draft.amount, draft.unit) === undefined;
  return <details className="bench-panel bench-evidence">
    <summary>Run {side} capture details</summary>
    <fieldset className="bench-entry-grid"><legend>Artifact and environment</legend>{(example ? exampleIdentity : identity).map(fieldEntry)}</fieldset>
    <fieldset className="bench-entry-grid"><legend>Execution conditions</legend>
      {execution.map(fieldEntry)}
      {run.workload.depth === null && <label className="bench-field">
        <span>Prefilled context depth (tokens)</span>
        <input inputMode="numeric" autoComplete="off" value={draft.depth} maxLength={8} onChange={(event) => update({ ...draft, depth: event.currentTarget.value })} aria-invalid={invalidDepth} />
        {invalidDepth && <span className="bench-error">Enter a whole token count between 0 and {MAX_TOKENS.toLocaleString("en-US")}.</span>}
      </label>}
      {run.throughput.kind === "summary" && run.throughput.repeats === null && <label className="bench-field">
        <span>Timed repeats in this summary</span>
        <input inputMode="numeric" autoComplete="off" value={draft.repeats} maxLength={4} onChange={(event) => update({ ...draft, repeats: event.currentTarget.value })} aria-invalid={invalidRepeats} />
        {invalidRepeats && <span className="bench-error">Enter a count between 1 and {MAX_SAMPLES.toLocaleString("en-US")}.</span>}
      </label>}
    </fieldset>
    {!run.memory && <fieldset className="bench-entry-grid bench-memory-entry"><legend>Optional measured peak</legend>
      <label className="bench-field"><span>Memory metric</span>
        <select value={draft.metric} onChange={(event) => {
          const metric = event.currentTarget.value;
          if (metric === "" || metric === "rss-peak" || metric === "mlx-allocator-peak") update({ ...draft, metric });
        }}>
          <option value="">None</option><option value="rss-peak">Peak process RSS</option><option value="mlx-allocator-peak">Peak MLX allocator memory</option>
        </select>
      </label>
      {draft.metric && <>
        <label className="bench-field"><span>Measured peak amount</span>
          <input inputMode="decimal" value={draft.amount} maxLength={14} autoComplete="off" onChange={(event) => update({ ...draft, amount: event.currentTarget.value })} aria-invalid={invalidMemory} />
          {invalidMemory && <span className="bench-error">Enter a positive measurement up to 1 TiB. Use a decimal point.</span>}
        </label>
        <label className="bench-field"><span>Memory unit</span>
          <select value={draft.unit} onChange={(event) => {
            const unit = event.currentTarget.value;
            if (unit === "MiB" || unit === "GiB" || unit === "MB" || unit === "GB") update({ ...draft, unit });
          }}>
            {Object.keys(byteFactors).map((unit) => <option key={unit}>{unit}</option>)}
          </select>
        </label>
      </>}
    </fieldset>}
  </details>;
}
