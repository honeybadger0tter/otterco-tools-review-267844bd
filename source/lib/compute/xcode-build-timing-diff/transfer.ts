import { z } from "zod";
import {
  ACTIONS, CONFIGURATIONS, DESTINATIONS, MAX_MICROS, MAX_TASKS, MODES, OPERATION_IDS, RELATIONS,
  EMPTY_RUN_CONTROLS, compareAverageTaskTime, compareTimings, formatSeconds, isXcodeVersion,
  type ComparabilityControls, type RunControls, type TimingComparison, type TimingRow, type TimingRows,
} from "./model.ts";

export type TimingTransferRun = { rows: TimingRows; controls: RunControls };
export type TimingTransferInput = {
  baseline: TimingTransferRun;
  candidate: TimingTransferRun | null;
  comparability: ComparabilityControls;
  source?: "synthetic";
};

export class TimingTransferError extends Error {
  override name = "TimingTransferError";
}

const format = "otterco-xcode-build-timing-diff";
const prefix = "#timing=";
const maxFragmentLength = 8_000;
const invalidShare = "This timing share link is invalid. Request a fresh link or start a new comparison.";
const invalidInput = "Check the normalized timing rows and comparison controls before exporting or sharing.";

const operation = z.enum(OPERATION_IDS);
const tasks = z.number().int().min(0).max(MAX_TASKS);
const micros = z.number().int().min(0).max(MAX_MICROS);
const agreement = z.enum(RELATIONS);
const controls = z.object({
  action: z.enum(ACTIONS),
  mode: z.enum(MODES),
  configuration: z.enum(CONFIGURATIONS),
  destination: z.enum(DESTINATIONS),
  xcode: z.string().max(8).refine(isXcodeVersion),
  elapsedMicros: micros.refine((value) => value > 0).nullable(),
}).strict();
const comparability = z.object({ scheme: agreement, cache: agreement, hardware: agreement }).strict();

function uniqueOperations(rows: readonly { operation: string }[]) {
  return new Set(rows.map((row) => row.operation)).size === rows.length;
}

const modelRows = z.array(z.object({ operation, tasks, micros }).strict()).min(1).max(OPERATION_IDS.length).refine(uniqueOperations);
const wireRows = z.array(z.object({ operation, tasks, aggregateTaskMicros: micros }).strict()).min(1).max(OPERATION_IDS.length).refine(uniqueOperations);
const modelRun = z.object({ rows: modelRows, controls }).strict();
const wireRun = z.object({ operations: wireRows, controls }).strict();
const source = z.literal("synthetic").optional();
const inputSchema = z.object({ baseline: modelRun, candidate: modelRun.nullable(), comparability, source }).strict();
const payloadSchema = z.object({
  format: z.literal(format), version: z.literal(1), baseline: wireRun, candidate: wireRun.nullable(), comparability, source,
}).strict();
export type TimingSharePayload = z.infer<typeof payloadSchema>;

function exportRun(run: TimingTransferRun) {
  const byOperation = new Map(run.rows.map((row) => [row.operation, row]));
  return {
    controls: run.controls,
    operations: OPERATION_IDS.flatMap((operation) => {
      const row = byOperation.get(operation);
      return row ? [{ operation, tasks: row.tasks, aggregateTaskMicros: row.micros }] : [];
    }),
  };
}

function importRun(run: TimingSharePayload["baseline"]): TimingTransferRun {
  return {
    controls: run.controls,
    rows: run.operations.map(({ operation, tasks, aggregateTaskMicros }) => ({ operation, tasks, micros: aggregateTaskMicros })),
  };
}

function validatedInput(input: TimingTransferInput): TimingTransferInput {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new TimingTransferError(invalidInput);
  return parsed.data;
}

function makePayload(input: TimingTransferInput): TimingSharePayload {
  const validated = validatedInput(input);
  const payload = payloadSchema.safeParse({
    format, version: 1,
    ...(validated.source ? { source: validated.source } : {}),
    baseline: exportRun(validated.baseline),
    candidate: validated.candidate ? exportRun(validated.candidate) : null,
    comparability: validated.comparability,
  });
  if (!payload.success) throw new TimingTransferError(invalidInput);
  return payload.data;
}

function base64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function prepareTimingShare(input: TimingTransferInput) {
  const payload = makePayload(input);
  const fragment = prefix + base64Url(new TextEncoder().encode(JSON.stringify(payload)));
  if (fragment.length > maxFragmentLength) throw new TimingTransferError("Too much to fit in a link. Export a file instead.");
  return { payload, fragment };
}

export function parseTimingShare(fragment: string): { payload: TimingSharePayload; input: TimingTransferInput } {
  try {
    if (!fragment.startsWith(prefix) || fragment.length > maxFragmentLength) throw new Error();
    const encoded = fragment.slice(prefix.length);
    if (!/^[a-zA-Z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
    if (base64Url(bytes) !== encoded) throw new Error();
    const parsed = payloadSchema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (!parsed.success) throw new Error();
    const payload = parsed.data;
    return {
      payload,
      input: {
        ...(payload.source ? { source: payload.source } : {}),
        baseline: importRun(payload.baseline),
        candidate: payload.candidate ? importRun(payload.candidate) : null,
        comparability: payload.comparability,
      },
    };
  } catch {
    throw new TimingTransferError(invalidShare);
  }
}

export function encodeTimingJson(input: TimingTransferInput) {
  return JSON.stringify(makePayload(input), null, 2);
}

function reportFor(input: TimingTransferInput) {
  const { baseline, candidate, comparability, source } = validatedInput(input);
  return {
    source,
    report: compareTimings(baseline.rows, candidate?.rows ?? null, baseline.controls, candidate?.controls ?? EMPTY_RUN_CONTROLS, comparability),
  };
}

function perTask(row: TimingRow | null) {
  return row && row.tasks > 0 ? row.micros / row.tasks : null;
}

function csvCell(value: string | number | null) {
  return value === null ? "" : typeof value === "number" ? String(value) : `"${value.replaceAll('"', '""')}"`;
}

export function timingCsv(input: TimingTransferInput) {
  const { source, report } = reportFor(input);
  const heading = [
    "operation", "presence", "baseline_tasks", "candidate_tasks", "delta_tasks",
    "baseline_aggregate_task_micros", "candidate_aggregate_task_micros", "delta_aggregate_task_micros", "baseline_percent_change",
    "baseline_task_micros_per_task", "candidate_task_micros_per_task",
    ...(source ? ["source"] : []),
  ].join(",");
  const rows = report.rows.map((row) => [
    row.operation, row.status, row.baseline?.tasks ?? null, row.candidate?.tasks ?? null, row.deltaTasks,
    row.baseline?.micros ?? null, row.candidate?.micros ?? null, row.deltaMicros, row.percent,
    perTask(row.baseline), perTask(row.candidate),
    ...(source ? [source] : []),
  ].map(csvCell).join(","));
  return [heading, ...rows].join("\r\n") + "\r\n";
}

function shown(value: number | null | undefined, formatValue: (value: number) => string = String) {
  return value === undefined || value === null ? "—" : formatValue(value);
}

function signed(value: number, formatValue: (value: number) => string = String) {
  return (value > 0 ? "+" : "") + formatValue(value);
}

function timingFinding({ rows, hasCandidate }: TimingComparison) {
  if (!hasCandidate) return undefined;
  const matched = rows.flatMap(({ operation, baseline, candidate, deltaMicros, deltaTasks }) =>
    baseline && candidate && deltaMicros !== null && deltaTasks !== null
      ? [{ operation, baseline, candidate, deltaMicros, deltaTasks }] : []);
  const changed = matched.filter(({ deltaMicros, deltaTasks }) => deltaMicros !== 0 || deltaTasks !== 0);
  changed.sort((a, b) => Math.abs(b.deltaMicros) - Math.abs(a.deltaMicros) || Math.abs(b.deltaTasks) - Math.abs(a.deltaTasks));
  const first = changed[0];
  if (!first) return matched.length ? "Matched operations show no change in aggregate task time or task count."
    : "The summaries have no matching operation rows.";

  const { operation, baseline, candidate, deltaMicros, deltaTasks } = first;
  const change = Math.abs(deltaMicros);
  const duration = `${formatSeconds(change)} aggregate task-second${change === 1_000_000 ? "" : "s"}`;
  const aggregate = deltaMicros > 0 ? `${operation} added ${duration}.` : deltaMicros < 0 ? `${operation} recorded ${duration} less.`
    : `${operation} recorded the same aggregate task time.`;
  const taskDelta = Math.abs(deltaTasks);
  const volume = deltaTasks ? `${taskDelta === 1 ? "One" : taskDelta} ${deltaTasks > 0 ? "more" : "fewer"} task${taskDelta === 1 ? "" : "s"} ran.`
    : `Task count stayed at ${candidate.tasks}.`;
  const averageChange = compareAverageTaskTime(baseline, candidate);
  const average = averageChange === null ? "" : averageChange === 0 ? " Average time per task stayed flat."
    : ` Average time per task ${averageChange > 0 ? "increased" : "decreased"}.`;
  return `${aggregate} ${volume}${average}`;
}

export function timingMarkdown(input: TimingTransferInput) {
  const { source, report } = reportFor(input);
  const finding = timingFinding(report);
  const lines = [
    "## Xcode Build Timing Summary", "",
    ...(source ? ["**Sample data.**", ""] : []),
    ...(finding ? [`**Finding.** ${finding}`, ""] : []),
    "A is the baseline. B is the candidate when present. Aggregate task durations can overlap.", "",
    `- A aggregate task time ${formatSeconds(report.totals.baseline.micros)} s across ${report.totals.baseline.tasks} tasks.`,
  ];
  if (report.totals.candidate) lines.push(`- B aggregate task time ${formatSeconds(report.totals.candidate.micros)} s across ${report.totals.candidate.tasks} tasks.`);
  lines.push(report.elapsed.baselineMicros === null ? "- A elapsed time unknown."
    : `- A independently entered elapsed time ${formatSeconds(report.elapsed.baselineMicros)} s.`);
  if (report.hasCandidate) lines.push(report.elapsed.candidateMicros === null ? "- B elapsed time unknown."
    : `- B independently entered elapsed time ${formatSeconds(report.elapsed.candidateMicros)} s.`);
  if (report.elapsed.deltaMicros !== null) lines.push(`- Comparable elapsed change ${signed(report.elapsed.deltaMicros, formatSeconds)} s.`);
  if (report.hasCandidate && report.controls.some(({ status }) => status !== "same")) lines.push("- Some build controls differ or remain unverified.");
  lines.push("", "### Operation details", "",
    "| Operation | Presence | A tasks | B tasks | Δ tasks | A aggregate s | B aggregate s | Δ aggregate s | Δ vs A | A s/task | B s/task |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  );
  for (const row of report.rows) {
    const cells = [
      row.operation, row.status, shown(row.baseline?.tasks), shown(row.candidate?.tasks), shown(row.deltaTasks, signed),
      shown(row.baseline?.micros, formatSeconds), shown(row.candidate?.micros, formatSeconds),
      shown(row.deltaMicros, (value) => signed(value, formatSeconds)),
      shown(row.percent, (value) => `${signed(value, (percent) => Number(percent.toFixed(2)).toString())}%`),
      shown(perTask(row.baseline), formatSeconds), shown(perTask(row.candidate), formatSeconds),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  lines.push("", "### Comparison controls", "", "| Control | A | B | Relationship |", "| --- | --- | --- | --- |");
  for (const control of report.controls) {
    lines.push(`| ${control.label} | ${control.baseline} | ${report.hasCandidate ? control.candidate : "—"} | ${report.hasCandidate ? control.status : "—"} |`);
  }
  return lines.join("\n") + "\n";
}
