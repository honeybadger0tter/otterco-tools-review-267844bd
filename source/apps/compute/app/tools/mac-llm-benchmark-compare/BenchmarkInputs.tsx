"use client";

import type { RefObject } from "react";
import type { BenchImportErrorCode, BenchImportResult, BenchRowIssueCode } from "@/lib/compute/mac-llm-benchmark-compare/parser";
import type { BenchRun } from "@/lib/compute/mac-llm-benchmark-compare/model";
import type { useBenchImport } from "./useBenchImport";

export type RunRecord = Extract<BenchImportResult, { status: "ok" }>["rows"][number];
export const workloadLabels = { pp: "Prompt processing", tg: "Token generation", mixed: "Combined prompt and generation", invalid: "Unsupported workload" };

export function workloadLabel({ workload }: BenchRun) {
  if (workload.prompt && workload.generation) return workloadLabels.mixed;
  return workload.prompt ? workloadLabels.pp : workloadLabels.tg;
}

const importErrors: Record<BenchImportErrorCode, string> = {
  empty: "Paste content or choose a JSON or JSONL file.",
  "too-large": "This input exceeds 2 MiB. Choose a smaller output file.",
  "row-limit": "This input exceeds 2,000 rows. Split it into smaller files.",
  "invalid-utf8": "Save the output as UTF-8 text and try again.",
  binary: "Choose a plain-text JSON or JSONL export.",
  "invalid-json": "The JSON is incomplete or invalid. Check the file and try again.",
  "unsupported-format": "Choose llama-bench JSON or JSONL output.",
  unreadable: "The browser could not read the file. Try pasting the output.",
};
const issueLabels: Record<BenchRowIssueCode, string> = {
  "invalid-json": "Invalid JSON syntax.",
  "invalid-row": "Expected a benchmark record.",
  "invalid-workload": "Invalid prompt, generation, or context values.",
  "invalid-throughput": "Missing or invalid throughput values.",
  "invalid-native-field": "A recognized benchmark field has an invalid value.",
  "unsupported-native-settings": "An unrecognized flag or unsupported setting prevents an isolated comparison.",
  "unverified-native-settings": "The recorded runtime flags are incomplete for an isolated comparison.",
};

export function BenchmarkInput({ side, field, importer, rows, selected, update, editing, onEdit, onCancel, onAccepted, onInput }: {
  side: "A" | "B";
  field: RefObject<HTMLTextAreaElement | null>;
  importer: ReturnType<typeof useBenchImport>;
  rows: RunRecord[];
  selected: number | null;
  update: (row: number) => void;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onAccepted: (origin: Element | null) => void;
  onInput: () => void;
}) {
  const [fieldId, messageId] = ["bench-source-" + side, "bench-message-" + side];
  const { accepted, attempt, cancel, read } = importer;
  const result = attempt.phase === "rejected" ? attempt.result : accepted;
  const hasRows = rows.length > 0;
  const retained = hasRows ? ` Run ${side} is unchanged.` : "";
  function readFrom(input: { text: string } | { file: File }, origin: Element | null) {
    read(input, () => onAccepted(origin));
  }

  return <section className="bench-panel bench-input" aria-labelledby={"bench-run-title-" + side}>
    <div className="bench-input-heading">
      <h2 id={"bench-run-title-" + side}>Run {side}</h2>
      {hasRows && <>
        <p className="bench-input-status">{rows.length} {rows.length === 1 ? "benchmark row" : "benchmark rows"}</p>
        <button type="button" className="bench-button bench-quiet" aria-label={(editing ? "Cancel replacement for run " : "Replace run ") + side}
          onClick={() => {
            if (!editing) {
              onEdit();
              return;
            }
            cancel();
            onCancel();
          }}>{editing ? "Cancel" : "Replace"}</button>
      </>}
    </div>
    {(!hasRows || editing) && <>
    <label htmlFor={fieldId}>Paste benchmark output</label>
    <textarea ref={field} id={fieldId} rows={3} spellCheck={false} autoComplete="off" placeholder="llama-bench JSON or JSONL" aria-describedby={messageId}
      onChange={() => {
        if (attempt.phase === "loading") cancel();
        onInput();
      }} />
    <div className="bench-actions">
      <button type="button" className="bench-button bench-primary" aria-label={"Use this run for Run " + side}
        onClick={(event) => readFrom({ text: field.current?.value ?? "" }, event.currentTarget)}>Use this run</button>
      <label className="bench-button bench-file">
        Choose file
        <input type="file" accept=".json,.jsonl,.txt,application/json,application/x-ndjson,text/plain" aria-label={"Choose run " + side + " benchmark file"} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) readFrom({ file }, event.currentTarget);
        }} />
      </label>
    </div>
    </>}
    <div className="bench-input-status" id={messageId}>
      {result?.status === "error" && <p role="alert" className="bench-error">{importErrors[result.code]}{retained}</p>}
      {attempt.phase === "unavailable" && <p role="alert" className="bench-error">The local parser could not read this input. Try again.{retained}</p>}
      {attempt.phase === "loading" && <p>Reading run {side}…</p>}
      {attempt.phase === "idle" && !hasRows && <p>Up to 2 MiB and 2,000 rows per file</p>}
      {attempt.phase === "rejected" && result?.status === "ok" && <p role="alert" className="bench-error">No usable benchmark rows.{retained}</p>}
      {result?.status === "ok" && result.issues.length > 0 && <details className="bench-issues">
        <summary>{result.issues.length} {result.issues.length === 1 ? "row notice" : "row notices"}</summary>
        <ul>{result.issues.map(({ row, code }, index) => <li key={row + ":" + index}>
          {result.format === "jsonl" ? "Line " : "Entry "}{row} · {issueLabels[code]}
        </li>)}</ul>
      </details>}
    </div>
    {rows.length > 1 && <label className="bench-field">
      <span>Benchmark row for run {side}</span>
      <select value={selected ?? ""} onChange={(event) => {
        const position = Number(event.currentTarget.value);
        if (rows.some((record) => record.row === position)) update(position);
      }}>
        {rows.map(({ row, run }) => <option value={row} key={row}>
          {"#" + row + " · " + workloadLabel(run) + " · " + run.workload.prompt + " PP / " + run.workload.generation + " TG · depth " + (run.workload.depth ?? "unknown")}
        </option>)}
      </select>
    </label>}
  </section>;
}
