"use client";

import { useRef, type RefObject } from "react";
import {
  ACTIONS, CONFIGURATIONS, DESTINATIONS, MODES, RELATIONS, formatSeconds, isXcodeVersion, readElapsedMicros,
  type ComparabilityControls, type RunControls,
} from "@/lib/compute/xcode-build-timing-diff/model";
import type { TimingRunAttempt, useTimingRun } from "./useTimingRun";

const errors: Record<Extract<TimingRunAttempt, { phase: "error" }>["code"], string> = {
  "empty": "Paste or choose a summary first.",
  "too-large": "This input exceeds 2 MiB. Copy the summary block into a smaller text file.",
  "binary": "Choose a plain-text summary file.",
  "invalid-utf8": "Save the summary as UTF-8 plain text and try again.",
  "unreadable": "The browser could not read this file. Try pasting the summary.",
  "no-summary": "The Build Timing Summary heading is missing. Copy the heading and the timing rows.",
  "too-many-blocks": "This input has too many summary blocks. Copy an individual block.",
  "row-limit": "This input exceeds 2,000 timing rows. Copy a smaller block.",
  "invalid-selection": "Choose one of the listed blocks.",
  "no-recognized-rows": "This block has no readable timing rows. Copy the heading and the full rows.",
  "unsupported-locale": "This block uses an unsupported number or unit format. Capture the summary in English with decimal points.",
  "worker-failed": "The local parser could not start. Reload the page and try again.",
};
const warnings: Record<NonNullable<ReturnType<typeof useTimingRun>["summary"]>["warnings"][number]["code"], string> = {
  "malformed-row": "Unreadable timing rows skipped",
  "unsupported-locale": "Rows with unsupported number or unit formats skipped",
  "out-of-range": "Rows with timing values outside the supported range skipped",
  "duplicate-operation": "Repeated operations skipped",
  "truncated": "The summary may be incomplete",
  "failed-action": "The build action failed or was cancelled",
  "custom-operation": "Custom rows grouped under Other",
};

export function TimingSource({ label, field, run, editing, onEdit, onCancel, onAccepted, onInput }: {
  label: "A" | "B";
  field: RefObject<HTMLTextAreaElement | null>;
  run: ReturnType<typeof useTimingRun>;
  editing: boolean;
  onEdit: () => void;
  onCancel: () => void;
  onAccepted: (origin: Element | null) => void;
  onInput: () => void;
}) {
  const { summary, attempt, ingest, select, cancel } = run;
  const fieldId = "timing-source-" + label;
  const messageId = fieldId + "-message";
  const title = label === "A" ? "Baseline A" : "Comparison B";
  const action = useRef<Element | null>(null);

  function ingestFrom(input: { text: string } | { file: File }, origin: Element) {
    action.current = origin;
    ingest(input, () => {
      if (field.current) field.current.value = "";
      onAccepted(action.current);
    });
  }

  return <section className="timing-panel timing-source" aria-labelledby={fieldId + "-title"}>
    <div className="timing-source-heading">
      <h2 id={fieldId + "-title"}>{title}</h2>
      {summary && <>
        <p className="timing-source-message">
          {summary.rows.length} {summary.rows.length === 1 ? "operation" : "operations"}{summary.completeness === "partial" ? " · Partial summary" : ""}
        </p>
        <button type="button" className="timing-button timing-quiet" aria-label={(editing ? "Cancel replacement for " : "Replace ") + title}
          onClick={() => {
            if (editing) {
              cancel();
              onCancel();
            } else {
              onEdit();
            }
          }}>{editing ? "Cancel" : "Replace"}</button>
      </>}
    </div>
    {(!summary || editing) && <>
    <label htmlFor={fieldId}>Paste summary text</label>
    <textarea id={fieldId} ref={field} rows={3} spellCheck={false} autoComplete="off"
      placeholder="Build Timing Summary" aria-describedby={messageId} onChange={() => {
        if (attempt.phase !== "idle") cancel();
        onInput();
      }} />
    <div className="timing-actions">
      <button type="button" className="timing-button timing-strong" aria-label={"Use this summary for " + title}
        onClick={(event) => ingestFrom({ text: field.current?.value ?? "" }, event.currentTarget)}>Use this summary</button>
      <label className="timing-button timing-file">
        <span>Choose text file</span>
        <input type="file" accept=".txt,.log,text/plain" aria-label={"Choose build " + label + " text file"} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) ingestFrom({ file }, event.currentTarget);
        }} />
      </label>
    </div>
    </>}
    <div className="timing-source-message" id={messageId}>
      {attempt.phase === "idle" && (!summary || editing) && <p>UTF-8 text · Up to 2 MiB</p>}
      {attempt.phase === "reading" && <p>Reading build {label}…</p>}
      {attempt.phase === "error" && <p className="timing-error" role="alert">{errors[attempt.code]}{summary && ` Build ${label} is unchanged.`}</p>}
      {attempt.phase === "choose" && <fieldset className="timing-choices">
        <legend>Choose one summary block</legend>
        {attempt.blocks.map(({ id, candidateRows }, index) => <button type="button" className="timing-button" key={id} onClick={(event) => {
          action.current = event.currentTarget;
          select(id);
        }}>
          Block {index + 1} · {candidateRows} {candidateRows === 1 ? "row" : "rows"}
        </button>)}
      </fieldset>}
      {summary && summary.warnings.length > 0 && <details>
        <summary>{summary.warnings.length} {summary.warnings.length === 1 ? "summary notice" : "summary notices"}</summary>
        <ul className="timing-warning">
          {summary.warnings.map(({ code, count }) => <li key={code}>{warnings[code]}{code !== "truncated" && code !== "failed-action" && " (" + count + ")"}</li>)}
        </ul>
      </details>}
    </div>
  </section>;
}

function EntrySelect<T extends string>({ label, options, value, update }: { label: string; options: readonly T[]; value: T; update: (value: T) => void }) {
  return <label className="timing-field">
    <span>{label}</span>
    <select value={value} onChange={(event) => {
      const selected = options.find((option) => option === event.currentTarget.value);
      if (selected !== undefined) update(selected);
    }}>
      {options.map((option) => <option value={option} key={option}>{option === "unknown" ? "Not set" : option[0].toUpperCase() + option.slice(1)}</option>)}
    </select>
  </label>;
}

export type RunDraft = Omit<RunControls, "elapsedMicros"> & { elapsed: string };

export function toRunDraft(controls: RunControls): RunDraft {
  return { action: controls.action, mode: controls.mode, configuration: controls.configuration, destination: controls.destination,
    xcode: controls.xcode, elapsed: controls.elapsedMicros === null ? "" : formatSeconds(controls.elapsedMicros) };
}

export function readRunControls(draft: RunDraft): RunControls {
  return {
    action: draft.action, mode: draft.mode, configuration: draft.configuration, destination: draft.destination,
    xcode: isXcodeVersion(draft.xcode) ? draft.xcode : "",
    elapsedMicros: readElapsedMicros(draft.elapsed),
  };
}

export function TimingControlFields({ label, draft, update }: { label: "A" | "B"; draft: RunDraft; update: (next: RunDraft) => void }) {
  const xcodeError = !isXcodeVersion(draft.xcode);
  const versionHelp = "timing-version-help-" + label;
  return <fieldset className="timing-control-grid">
    <legend>Build {label}</legend>
    <EntrySelect label="Action" options={ACTIONS} value={draft.action} update={(action) => update({ ...draft, action })} />
    <EntrySelect label="Build mode" options={MODES} value={draft.mode} update={(mode) => update({ ...draft, mode })} />
    <EntrySelect label="Configuration" options={CONFIGURATIONS} value={draft.configuration} update={(configuration) => update({ ...draft, configuration })} />
    <EntrySelect label="Destination" options={DESTINATIONS} value={draft.destination} update={(destination) => update({ ...draft, destination })} />
    <label className="timing-field">
      <span>Xcode version</span>
      <input type="text" autoComplete="off" spellCheck={false} inputMode="decimal" maxLength={8} value={draft.xcode}
        onChange={(event) => update({ ...draft, xcode: event.currentTarget.value })} aria-invalid={xcodeError} aria-describedby={xcodeError ? versionHelp : undefined} />
      {xcodeError && <span className="timing-error" id={versionHelp}>Enter a numeric version like 26.2.</span>}
    </label>
  </fieldset>;
}

export function TimingElapsedField({ label, elapsed, update }: { label: "A" | "B"; elapsed: string; update: (value: string) => void }) {
  const invalid = elapsed !== "" && readElapsedMicros(elapsed) === null;
  const helpId = "timing-elapsed-help-" + label;
  return <label className="timing-field">
    <span>{label === "A" ? "Baseline A" : "Comparison B"} seconds</span>
    <input type="text" id={"timing-elapsed-input-" + label} autoComplete="off" inputMode="decimal" maxLength={14} value={elapsed}
      onChange={(event) => update(event.currentTarget.value)} aria-invalid={invalid} aria-describedby={invalid ? helpId : undefined} />
    {invalid && <span className="timing-error" id={helpId}>Enter elapsed seconds greater than zero and up to 30 days. Use a decimal point.</span>}
  </label>;
}

export function TimingPairFields({ value, update }: { value: ComparabilityControls; update: (next: ComparabilityControls) => void }) {
  return <fieldset className="timing-control-grid timing-pair">
    <legend>Between builds</legend>
    <EntrySelect label="Scheme" options={RELATIONS} value={value.scheme} update={(scheme) => update({ ...value, scheme })} />
    <EntrySelect label="Cache conditions" options={RELATIONS} value={value.cache} update={(cache) => update({ ...value, cache })} />
    <EntrySelect label="Hardware conditions" options={RELATIONS} value={value.hardware} update={(hardware) => update({ ...value, hardware })} />
  </fieldset>;
}
