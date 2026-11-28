import { isOperationId, MAX_MICROS, MAX_TASKS, OPERATION_IDS } from "./model.ts";
import type { OperationId, TimingRow, TimingRows } from "./model.ts";

export const MAX_TIMING_BYTES = 2 * 1024 * 1024;
export const MAX_TIMING_ROWS = 2000;
const MAX_BLOCKS = 32;
const MAX_ROW_LENGTH = 4096;

export type TimingErrorCode = "empty" | "too-large" | "binary" | "invalid-utf8" | "unreadable" | "no-summary"
  | "too-many-blocks" | "row-limit" | "invalid-selection" | "no-recognized-rows" | "unsupported-locale";
export type TimingWarningCode = "malformed-row" | "unsupported-locale" | "out-of-range" | "duplicate-operation" | "truncated"
  | "custom-operation" | "failed-action";

export type TimingError = { status: "error"; code: TimingErrorCode };
export type TimingBlock = { id: number; candidateRows: number };
export type TimingWarning = { code: TimingWarningCode; count: number };
export type ScanResult = { status: "ok"; blocks: TimingBlock[] } | TimingError;
export type ParseResult = { status: "ok"; rows: TimingRows; completeness: "complete" | "partial"; warnings: TimingWarning[] } | TimingError;

type Candidate = { id: number; rows: (string | null)[]; truncated: boolean; failedAction: boolean };
type RowParts = { label: string; tasks: number; micros: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const summaryHeader = /^Build Timing Summary:?$/i;
const omittedRows = /^(?:\.{3,}|…|\[(?:output|log|summary) (?:omitted|truncated)\])$/i;
const actionFooter = /^\*\*[ \t]+(?:BUILD|TEST|ARCHIVE)[ \t]+(SUCCEEDED|FAILED|CANCELLED|CANCELED|INTERRUPTED)[ \t]+\*\*$/i;
const taskCount = /^([0-9]+)[ \t]+tasks?$/i;
const localeSeparator = /\d[,\u00a0\u202f]\d/;
const measurement = /([0-9]+)(?:\.([0-9]+))?[ \t]*([a-zµμ]+)[ \t]*/iy;
const precision = 10n ** 12n;
const microDenominator = 1_000n * precision;

const units = new Map<string, bigint>();
for (const [aliases, nanos] of [
  [["h", "hr", "hrs", "hour", "hours"], 3_600_000_000_000n],
  [["m", "min", "mins", "minute", "minutes"], 60_000_000_000n],
  [["s", "sec", "secs", "second", "seconds"], 1_000_000_000n],
  [["ms", "msec", "msecs", "millisecond", "milliseconds"], 1_000_000n],
  [["µs", "μs", "us", "usec", "usecs", "microsecond", "microseconds"], 1_000n],
  [["ns", "nsec", "nsecs", "nanosecond", "nanoseconds"], 1n],
] as const) {
  for (const alias of aliases) units.set(alias, nanos);
}

function fail(code: TimingErrorCode): TimingError {
  return { status: "error", code };
}

function normalizeText(input: string): string | TimingError {
  if (input.length > MAX_TIMING_BYTES || encoder.encode(input).byteLength > MAX_TIMING_BYTES) return fail("too-large");
  if (/\p{Surrogate}/u.test(input)) return fail("invalid-utf8");
  const normalized = input.replace(/^\ufeff/, "")
    // Remove terminal OSC data (including hyperlink targets) and CSI styling before testing controls.
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n");
  if (/[^\P{Cc}\t\n]/u.test(normalized)) return fail("binary");
  return normalized.trim() ? normalized : fail("empty");
}

function candidateRow(line: string) {
  const separator = line.lastIndexOf("|");
  const left = separator < 0 ? line : line.slice(0, separator);
  const parenthesis = left.lastIndexOf("(");
  if (parenthesis >= 0) {
    const label = left.slice(0, parenthesis).trim();
    return separator >= 0 || isOperationId(label) || /^[ \t]*[0-9]+[ \t]+tasks?/i.test(left.slice(parenthesis + 1));
  }
  const firstWord = line.split(/[ \t]/, 1)[0];
  return isOperationId(firstWord) && (separator >= 0 || firstWord === line);
}

function extract(input: string): Candidate[] | TimingError {
  const normalized = normalizeText(input);
  if (typeof normalized !== "string") return normalized;
  const candidates: Candidate[] = [];
  let active: Candidate | undefined;
  let awaitingFooter: Candidate | undefined;
  let priorFailedAction = false;
  let rows = 0;
  let start = 0;
  while (start < normalized.length) {
    const newline = normalized.indexOf("\n", start);
    const end = newline === -1 ? normalized.length : newline;
    const line = normalized.slice(start, end).trim();
    start = end + 1;
    if (summaryHeader.test(line)) {
      if (candidates.length === MAX_BLOCKS) return fail("too-many-blocks");
      active = { id: candidates.length + 1, rows: [], truncated: false, failedAction: priorFailedAction };
      candidates.push(active);
      awaitingFooter = active;
      priorFailedAction = false;
      continue;
    }
    if (!line) continue;
    const footer = actionFooter.exec(line);
    if (footer) {
      const failed = footer[1].toUpperCase() !== "SUCCEEDED";
      if (awaitingFooter) awaitingFooter.failedAction ||= failed;
      else priorFailedAction = failed;
      awaitingFooter = undefined;
      active = undefined;
      continue;
    }
    priorFailedAction = false;
    if (!active) continue;
    if (omittedRows.test(line)) active.truncated = true;
    else if (candidateRow(line)) {
      if (++rows > MAX_TIMING_ROWS) return fail("row-limit");
      // Materialize candidate rows so a substring cannot keep the surrounding stdout alive.
      active.rows.push(line.length <= MAX_ROW_LENGTH ? decoder.decode(encoder.encode(line)) : null);
      continue;
    }
    // Timing rows form one contiguous block, with optional blank separator lines.
    active = undefined;
  }
  return candidates.length ? candidates : fail("no-summary");
}

function durationMicros(input: string): number | TimingWarningCode {
  if (localeSeparator.test(input)) return "unsupported-locale";
  if (!input) return "malformed-row";
  let sum = 0n;
  let offset = 0;
  let lastFactor: bigint | undefined;
  while (offset < input.length) {
    measurement.lastIndex = offset;
    const match = measurement.exec(input);
    if (!match) return "malformed-row";
    const [, whole, fraction = "", unit] = match;
    const factor = units.get(unit.toLowerCase());
    if (!factor) return "unsupported-locale";
    if (lastFactor !== undefined && factor >= lastFactor) return "malformed-row";
    if (whole.length > 12 || fraction.length > 12) return "out-of-range";
    sum += BigInt(whole + fraction) * factor * 10n ** BigInt(12 - fraction.length);
    if (sum > BigInt(MAX_MICROS) * microDenominator) return "out-of-range";
    lastFactor = factor;
    offset = measurement.lastIndex;
  }
  return Number((sum + microDenominator / 2n) / microDenominator);
}

function parseRow(line: string | null): RowParts | TimingWarningCode {
  if (!line) return "malformed-row";
  const separator = line.lastIndexOf("|");
  if (separator < 0) return "malformed-row";
  const left = line.slice(0, separator).trimEnd();
  const parenthesis = left.lastIndexOf("(");
  if (parenthesis < 1 || !left.endsWith(")")) return "malformed-row";
  const label = left.slice(0, parenthesis).trim();
  const count = left.slice(parenthesis + 1, -1).trim();
  const match = taskCount.exec(count);
  if (!match) {
    if (localeSeparator.test(count) || /^[0-9]+[ \t]+\p{L}+/u.test(count)) return "unsupported-locale";
    return "malformed-row";
  }
  if (!label) return "malformed-row";
  const tasks = Number(match[1]);
  if (!Number.isSafeInteger(tasks) || tasks > MAX_TASKS) return "out-of-range";
  const micros = durationMicros(line.slice(separator + 1).trim());
  return typeof micros === "number" ? { label, tasks, micros } : micros;
}

function normalizeBlock(block: Candidate): ParseResult {
  const result = new Map<OperationId, TimingRow>();
  const custom = new Set<string>();
  const warnings = new Map<TimingWarningCode, number>();
  const warn = (code: TimingWarningCode) => warnings.set(code, (warnings.get(code) ?? 0) + 1);
  if (block.truncated) warn("truncated");
  if (block.failedAction) warn("failed-action");

  for (const line of block.rows) {
    const row = parseRow(line);
    if (typeof row === "string") {
      warn(row);
      continue;
    }
    const operation = isOperationId(row.label) ? row.label : "Other";
    const current = result.get(operation);
    const customKey = operation === "Other" ? row.label.normalize("NFKC").replace(/[ \t]+/g, " ").toLowerCase() : undefined;
    if (customKey === undefined ? current : custom.has(customKey)) {
      warn("duplicate-operation");
      continue;
    }
    const tasks = (current?.tasks ?? 0) + row.tasks;
    const micros = (current?.micros ?? 0) + row.micros;
    if (tasks > MAX_TASKS || micros > MAX_MICROS) {
      warn("out-of-range");
      continue;
    }
    if (customKey !== undefined) {
      custom.add(customKey);
      if (row.label !== "Other") warn("custom-operation");
    }
    result.set(operation, { operation, tasks, micros });
  }

  if (!result.size) return fail(warnings.has("unsupported-locale") ? "unsupported-locale" : "no-recognized-rows");
  const rows = OPERATION_IDS.flatMap((id) => result.get(id) ?? []);
  const completeness = [...warnings.keys()].every((code) => code === "custom-operation") ? "complete" : "partial";
  return { status: "ok", rows, completeness, warnings: [...warnings].map(([code, count]) => ({ code, count })) };
}

export function prepareTimingInput(input: string): { scan: ScanResult; select: (id: number) => ParseResult } {
  const extracted = extract(input);
  if (!Array.isArray(extracted)) return { scan: extracted, select: () => extracted };
  return {
    scan: { status: "ok", blocks: extracted.map(({ id, rows }) => ({ id, candidateRows: rows.length })) },
    select: (id) => {
      const block = extracted.find((candidate) => candidate.id === id);
      return block ? normalizeBlock(block) : fail("invalid-selection");
    },
  };
}

export function scanTimingBlocks(input: string): ScanResult {
  return prepareTimingInput(input).scan;
}

export function parseTimingBlock(input: string, id: number): ParseResult {
  return prepareTimingInput(input).select(id);
}
