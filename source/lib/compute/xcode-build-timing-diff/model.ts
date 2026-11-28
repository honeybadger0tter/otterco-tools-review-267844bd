export const OPERATION_IDS = [
  "CompileC", "CompileSwift", "CompileSwiftSources", "SwiftCompile", "SwiftEmitModule", "SwiftDriver",
  "SwiftDriver Compilation", "SwiftDriver Compilation Requirements", "SwiftDriverJobDiscovery",
  "EmitSwiftModule", "Ld", "Libtool", "CodeSign", "PhaseScriptExecution", "CompileAssetCatalog",
  "CompileStoryboard", "CompileXIB", "CompileMetalFile", "MetalLink", "CopySwiftLibs", "Copy",
  "CpHeader", "CpResource", "Ditto", "Touch", "LinkStoryboards", "WriteAuxiliaryFile",
  "ProcessInfoPlistFile", "ProcessProductPackaging", "ProcessPCH", "GenerateDSYMFile",
  "ExtractAppIntentsMetadata", "RegisterExecutionPolicyException", "Validate", "Other",
] as const;

export const MAX_TASKS = 10_000_000;
export const MAX_MICROS = 2_592_000_000_000;
export const ACTIONS = ["unknown", "build", "test", "archive"] as const;
export const MODES = ["unknown", "clean", "incremental"] as const;
export const CONFIGURATIONS = ["unknown", "debug", "release"] as const;
export const DESTINATIONS = ["unknown", "device", "simulator"] as const;
export const RELATIONS = ["unknown", "same", "different"] as const;

export type OperationId = (typeof OPERATION_IDS)[number];
export type TimingRow = { operation: OperationId; tasks: number; micros: number };
export type TimingRows = readonly TimingRow[];
export type RunControls = {
  action: (typeof ACTIONS)[number];
  mode: (typeof MODES)[number];
  configuration: (typeof CONFIGURATIONS)[number];
  destination: (typeof DESTINATIONS)[number];
  xcode: string;
  elapsedMicros: number | null;
};
export type ComparabilityControls = Record<"scheme" | "cache" | "hardware", (typeof RELATIONS)[number]>;
export type ControlDifference = { label: string; baseline: string; candidate: string; status: ComparabilityControls["scheme"] };
export type TimingDifference = {
  operation: OperationId;
  baseline: TimingRow | null;
  candidate: TimingRow | null;
  deltaMicros: number | null;
  deltaTasks: number | null;
  percent: number | null;
  status: "matched" | "added" | "absent" | "single";
};
type Totals = { tasks: number; micros: number };
export type TimingComparison = {
  rows: TimingDifference[];
  totals: { baseline: Totals; candidate: Totals | null };
  controls: ControlDifference[];
  elapsed: { baselineMicros: number | null; candidateMicros: number | null; deltaMicros: number | null };
  hasCandidate: boolean;
};

export const EMPTY_RUN_CONTROLS: Readonly<RunControls> = {
  action: "unknown", mode: "unknown", configuration: "unknown", destination: "unknown", xcode: "", elapsedMicros: null,
};
export const EMPTY_COMPARABILITY: Readonly<ComparabilityControls> = { scheme: "unknown", cache: "unknown", hardware: "unknown" };

const operations = new Set<string>(OPERATION_IDS);
export function isOperationId(value: string): value is OperationId {
  return operations.has(value);
}

export function isXcodeVersion(value: string) {
  return value === "" || /^[1-9][0-9]?(?:\.(?:0|[1-9][0-9]?)){0,2}$/.test(value);
}

export function readElapsedMicros(value: string): number | null {
  if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const micros = Number(whole) * 1_000_000 + Number(fraction.padEnd(6, "0"));
  return micros > 0 && micros <= MAX_MICROS ? micros : null;
}

export function formatSeconds(micros: number) {
  return (micros / 1_000_000).toFixed(6).replace(/(\.\d{3}\d*?)0+$/, "$1");
}

export function compareAverageTaskTime(baseline: TimingRow, candidate: TimingRow) {
  if (!baseline.tasks || !candidate.tasks) return null;
  const a = BigInt(baseline.micros) * BigInt(candidate.tasks);
  const b = BigInt(candidate.micros) * BigInt(baseline.tasks);
  return b > a ? 1 : b < a ? -1 : 0;
}

function total(rows: TimingRows): Totals {
  return rows.reduce((sum, row) => ({ tasks: sum.tasks + row.tasks, micros: sum.micros + row.micros }), { tasks: 0, micros: 0 });
}

const runDimensions = [
  ["action", "Action"], ["mode", "Build mode"], ["configuration", "Configuration"],
  ["destination", "Destination"], ["xcode", "Xcode version"],
] as const;
const pairDimensions = [["scheme", "Scheme"], ["cache", "Cache conditions"], ["hardware", "Hardware conditions"]] as const;
const controlLabel = (value: string) => value === "" || value === "unknown" ? "Unknown" : value[0].toUpperCase() + value.slice(1);

export function compareTimings(
  baseline: TimingRows,
  candidate: TimingRows | null,
  baselineControls: RunControls,
  candidateControls: RunControls,
  comparability: ComparabilityControls,
  eligibleElapsed = true,
): TimingComparison {
  const first = new Map(baseline.map((row) => [row.operation, row]));
  const second = new Map(candidate?.map((row) => [row.operation, row]));
  const rows: TimingDifference[] = OPERATION_IDS.flatMap<TimingDifference>((operation) => {
    const a = first.get(operation) ?? null;
    const b = second.get(operation) ?? null;
    if (!a && !b) return [];
    const deltaMicros = a && b ? b.micros - a.micros : null;
    return [{
      operation, baseline: a, candidate: b, deltaMicros,
      deltaTasks: a && b ? b.tasks - a.tasks : null,
      percent: a && a.micros > 0 && deltaMicros !== null ? (deltaMicros / a.micros) * 100 : null,
      status: !candidate ? "single" : !a ? "added" : !b ? "absent" : "matched",
    }];
  });

  const controls: ControlDifference[] = runDimensions.map(([key, label]) => {
    const a = controlLabel(baselineControls[key]);
    const b = candidate ? controlLabel(candidateControls[key]) : "Unknown";
    return { label, baseline: a, candidate: b, status: a === "Unknown" || b === "Unknown" ? "unknown" : a === b ? "same" : "different" };
  });
  if (candidate) {
    for (const [key, label] of pairDimensions) {
      const status = comparability[key];
      controls.push({ label, baseline: "—", candidate: controlLabel(status), status });
    }
  }
  const baselineMicros = baselineControls.elapsedMicros;
  const candidateMicros = candidate ? candidateControls.elapsedMicros : null;
  const comparableElapsed = candidate && eligibleElapsed && controls.every((control) => control.status === "same");
  return {
    rows, controls, hasCandidate: candidate !== null,
    totals: { baseline: total(baseline), candidate: candidate ? total(candidate) : null },
    elapsed: {
      baselineMicros, candidateMicros,
      deltaMicros: comparableElapsed && baselineMicros !== null && candidateMicros !== null ? candidateMicros - baselineMicros : null,
    },
  };
}
