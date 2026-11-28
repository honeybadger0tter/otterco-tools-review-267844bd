import {
  CHECK_LABELS, EVIDENCE_KEYS, FACTOR_EVIDENCE, isBenchmarkRate, isBoundedInteger, isFactorId,
  MAX_MEMORY_BYTES, MAX_SAMPLES, MAX_TOKENS, MEMORY_METRICS, normalizeBenchEvidenceValue,
} from "./model.ts";
import type { BenchMemory, BenchRun, ComparisonCheckKey, FactorId } from "./model.ts";

export type WorkloadKind = "pp" | "tg" | "mixed" | "invalid";
export type StatisticKind = "median" | "mean" | "invalid";
export type ComparisonStatus = "single" | "descriptive" | "isolated" | "reproducibility";
export type ComparisonCheckState = "match" | "different" | "unknown" | "varied" | "incompatible";
export type ComparisonCheck = { key: ComparisonCheckKey; label: string; state: ComparisonCheckState };

export type BenchRunDisplay = {
  workload: WorkloadKind;
  prompt: number | null;
  generation: number | null;
  depth: number | null;
  kind: StatisticKind;
  value: number | null;
  min: number | null;
  max: number | null;
  sd: number | null;
  repeats: number | null;
  lowRepeats: boolean;
  memory: BenchMemory | null;
};

export type BenchmarkComparison = {
  a: BenchRunDisplay;
  b: BenchRunDisplay | null;
  factor: FactorId;
  status: ComparisonStatus;
  deltaPercent: number | null;
  checks: ComparisonCheck[];
  memoryDeltaBytes: number | null;
};

type DisplayStats = Pick<BenchRunDisplay, "kind" | "value" | "min" | "max" | "sd" | "repeats" | "lowRepeats">;
const invalidStats: DisplayStats = { kind: "invalid", value: null, min: null, max: null, sd: null, repeats: null, lowRepeats: false };

function describeStats(throughput: BenchRun["throughput"]): DisplayStats {
  if (throughput.kind === "samples") {
    const { samples } = throughput;
    if (!Array.isArray(samples) || !isBoundedInteger(samples.length, 1, MAX_SAMPLES)) return invalidStats;
    const sorted = [...samples];
    if (!sorted.every(isBenchmarkRate)) return invalidStats;
    sorted.sort((a, b) => a - b);
    const repeats = sorted.length;
    const middle = Math.floor(repeats / 2);
    const value = repeats % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    return { kind: "median", value, min: sorted[0], max: sorted[repeats - 1], sd: null, repeats, lowRepeats: repeats < 3 };
  }
  if (throughput.kind === "summary" && isBenchmarkRate(throughput.mean) && isBenchmarkRate(throughput.sd)) {
    const repeats = isBoundedInteger(throughput.repeats, 1, MAX_SAMPLES) ? throughput.repeats : null;
    return { kind: "mean", value: throughput.mean, min: null, max: null, sd: throughput.sd, repeats, lowRepeats: repeats !== null && repeats < 3 };
  }
  return invalidStats;
}

function classifyWorkload(prompt: number | null, generation: number | null): WorkloadKind {
  if (prompt === null || generation === null || (prompt === 0 && generation === 0)) return "invalid";
  if (!generation) return "pp";
  return prompt ? "mixed" : "tg";
}

export function describeBenchmark(run: BenchRun): BenchRunDisplay {
  const { workload, throughput, memory } = run;
  const prompt = isBoundedInteger(workload.prompt, 0, MAX_TOKENS) ? workload.prompt : null;
  const generation = isBoundedInteger(workload.generation, 0, MAX_TOKENS) ? workload.generation : null;
  const depth = isBoundedInteger(workload.depth, 0, MAX_TOKENS) ? workload.depth : null;
  const observedMemory = memory && MEMORY_METRICS.includes(memory.metric) && isBoundedInteger(memory.bytes, 1, MAX_MEMORY_BYTES)
    ? { metric: memory.metric, bytes: memory.bytes } : null;
  return { workload: classifyWorkload(prompt, generation), prompt, generation, depth, ...describeStats(throughput), memory: observedMemory };
}

function check(key: ComparisonCheckKey, state: ComparisonCheckState): ComparisonCheck {
  return { key, label: CHECK_LABELS[key], state };
}

function compareKnown(a: unknown, b: unknown, varied = false): ComparisonCheckState {
  if (a === undefined || a === null || b === undefined || b === null) return "unknown";
  if (a === b) return "match";
  return varied ? "varied" : "different";
}

function evidenceChecks(a: BenchRun, b: BenchRun, factor: FactorId) {
  return EVIDENCE_KEYS.map((key) => {
    const left = normalizeBenchEvidenceValue(key, a.evidence[key]);
    const right = normalizeBenchEvidenceValue(key, b.evidence[key]);
    // A generic backend category cannot establish which backend either run used.
    const state = key === "backend" && (left === "other" || right === "other")
      ? "unknown" : compareKnown(left, right, FACTOR_EVIDENCE[factor].includes(key));
    return check(key, state);
  });
}

function percent(a: number | null, b: number | null) {
  if (a === null || b === null || a <= 0 || b <= 0) return null;
  const result = 100 * (b / a - 1);
  return Number.isFinite(result) ? result : null;
}

export function compareBenchmarks(a: BenchRun, b: BenchRun | null, requestedFactor: FactorId): BenchmarkComparison {
  const factorKnown = isFactorId(requestedFactor);
  const factor = factorKnown ? requestedFactor : "build";
  const left = describeBenchmark(a);
  if (!b) return { a: left, b: null, factor, status: "single", deltaPercent: null, checks: [], memoryDeltaBytes: null };
  const right = describeBenchmark(b);
  const percentChange = percent(left.value, right.value);
  const limitations = [...(a.limitations ?? []), ...(b.limitations ?? [])];
  const support = limitations.includes("unsupported-native-settings") ? "incompatible" : limitations.length ? "unknown" : "match";
  const checks: ComparisonCheck[] = [
    check("factor", factorKnown ? "match" : "unknown"),
    check("workload", left.workload === "invalid" || left.workload !== right.workload ? "incompatible" : "match"),
    check("prompt", compareKnown(left.prompt, right.prompt)),
    check("generation", compareKnown(left.generation, right.generation)),
    check("depth", compareKnown(left.depth, right.depth)),
    check("statistic", left.kind === "invalid" || left.kind !== right.kind ? "incompatible" : "match"),
    check("throughput", percentChange === null ? "incompatible" : "match"),
    check("repeats", compareKnown(left.repeats, right.repeats)),
    check("nativeSettings", support),
    ...evidenceChecks(a, b, factor),
  ];
  const controlsComparable = checks.every(({ state }) => state === "match" || state === "varied");
  const varied = controlsComparable && checks.some(({ state }) => state === "varied");
  const status = controlsComparable ? varied ? "isolated" : "reproducibility" : "descriptive";
  const memoryState = compareKnown(left.memory?.metric, right.memory?.metric);
  checks.push(check("memoryMetric", memoryState === "different" ? "incompatible" : memoryState));
  return {
    a: left, b: right, factor, status, checks,
    deltaPercent: controlsComparable ? percentChange : null,
    memoryDeltaBytes: controlsComparable && memoryState === "match" && left.memory && right.memory ? right.memory.bytes - left.memory.bytes : null,
  };
}
