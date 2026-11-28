"use client";

import { useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { formatSeconds, type TimingComparison, type TimingDifference, type TimingRow } from "@/lib/compute/xcode-build-timing-diff/model";
import { SampleData } from "../ToolShell";
import "./timing-results.css";

const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const oneDecimal = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

const orders = {
  delta: { label: "Largest absolute duration change", score: (row: TimingDifference) => row.deltaMicros === null ? undefined : Math.abs(row.deltaMicros) },
  "candidate-time": { label: "Longest comparison duration", score: (row: TimingDifference) => row.candidate?.micros },
  "baseline-time": { label: "Longest baseline duration", score: (row: TimingDifference) => row.baseline?.micros },
  "candidate-count": { label: "Most comparison tasks", score: (row: TimingDifference) => row.candidate?.tasks },
  "baseline-count": { label: "Most baseline tasks", score: (row: TimingDifference) => row.baseline?.tasks },
};

type Sort = keyof typeof orders;
const comparisonSorts: Sort[] = ["delta", "candidate-time", "baseline-time", "candidate-count", "baseline-count"];
const singleSorts: Sort[] = ["baseline-time", "baseline-count"];
const compactOperations = "(max-width: 42rem)";

function subscribeToCompactOperations(listener: () => void) {
  const query = window.matchMedia(compactOperations);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

const compactOperationsMatch = () => window.matchMedia(compactOperations).matches;
const defaultDesktopOperations = () => false;

function seconds(micros: number) {
  return `${formatSeconds(micros)} s`;
}

function compactSeconds(micros: number) {
  return micros > 0 && micros < 50_000 ? "<0.1 s" : `${oneDecimal.format(micros / 1_000_000)} s`;
}

function tasks(value: number) {
  return `${count.format(value)} ${value === 1 ? "task" : "tasks"}`;
}

function signed(value: number, render: (number: number) => string) {
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${render(Math.abs(value))}`;
}

function unavailable() {
  return <><span aria-hidden="true">—</span><span className="timing-results-sr-only">Unavailable</span></>;
}

function secondsPerTask(row: TimingRow) {
  const micros = row.micros / row.tasks;
  return `${micros > 0 && micros < 1 ? "<0.000001" : formatSeconds(Math.round(micros))} s/task`;
}

function OperationValue({ row }: { row: TimingRow | null }) {
  if (!row) return <span className="timing-results-muted">No summary row</span>;
  return <>
    <strong>{seconds(row.micros)}</strong>
    <span className="timing-results-under">{tasks(row.tasks)}</span>
    {row.tasks > 0 && <span className="timing-results-under">{secondsPerTask(row)}</span>}
  </>;
}

function Totals({ comparison }: { comparison: TimingComparison }) {
  const { baseline, candidate } = comparison.totals;
  return <dl className="timing-results-totals" aria-label="Aggregate task time">
    <div><dt>Baseline A</dt><dd>{seconds(baseline.micros)}</dd><dd>{tasks(baseline.tasks)}</dd></div>
    {candidate && <div><dt>Comparison B</dt><dd>{seconds(candidate.micros)}</dd><dd>{tasks(candidate.tasks)}</dd></div>}
  </dl>;
}

function Elapsed({ comparison, openElapsed }: { comparison: TimingComparison; openElapsed: (side: "A" | "B") => void }) {
  const { baselineMicros, candidateMicros, deltaMicros } = comparison.elapsed;
  const hasMeasurements = baselineMicros !== null || candidateMicros !== null;
  const needsElapsed = baselineMicros === null || comparison.hasCandidate && candidateMicros === null;
  return <div className="timing-elapsed">
    {hasMeasurements ? <div>
      {deltaMicros !== null && <p><strong>Elapsed difference {signed(deltaMicros, seconds)}</strong></p>}
      <p><strong>Measured elapsed time</strong>
        {baselineMicros !== null && <span>A {seconds(baselineMicros)}</span>}
        {candidateMicros !== null && <span>B {seconds(candidateMicros)}</span>}
      </p>
      {!needsElapsed && comparison.hasCandidate && deltaMicros === null && <p>Comparing elapsed times requires complete summaries and matching conditions.</p>}
    </div> : <p>No elapsed times entered</p>}
    {needsElapsed && <button type="button" className="timing-button timing-quiet" onClick={() => openElapsed(baselineMicros === null ? "A" : "B")}>Add elapsed times</button>}
  </div>;
}

function TaskChange({ row }: { row: TimingDifference }) {
  const { baseline, candidate, deltaTasks } = row;
  if (!baseline?.tasks || !candidate?.tasks || deltaTasks === null) return null;
  const sameRate = BigInt(baseline.micros) * BigInt(candidate.tasks) === BigInt(candidate.micros) * BigInt(baseline.tasks);
  const volume = deltaTasks ? `${count.format(Math.abs(deltaTasks))} ${deltaTasks > 0 ? "more" : "fewer"} ${Math.abs(deltaTasks) === 1 ? "task" : "tasks"}. `
    : sameRate ? "" : `Task count stayed at ${tasks(candidate.tasks)}. `;
  const before = compactSeconds(baseline.micros / baseline.tasks) + "/task";
  const after = compactSeconds(candidate.micros / candidate.tasks) + "/task";
  return <span>{volume}{sameRate ? `Time per task stayed at ${after}.`
    : before === after ? "Time per task shifted slightly." : `Average ${before} → ${after}.`}</span>;
}

type ComparedOperation = TimingDifference & { deltaMicros: number };

function DeltaBars({ rows, maxDelta }: { rows: ComparedOperation[]; maxDelta: number }) {
  return <ul className="timing-delta-bars">
    {rows.map((row) => {
      const width = maxDelta ? Math.abs(row.deltaMicros) / maxDelta * 50 : 0;
      return <li key={row.operation} data-delta={row.deltaMicros > 0 ? "more" : row.deltaMicros < 0 ? "less" : "same"}>
        <strong className="timing-operation-name">{row.operation}</strong>
        <span className="timing-delta-value">{signed(row.deltaMicros, compactSeconds)}</span>
        <span className="timing-delta-track" aria-hidden="true">
          <span style={{ inlineSize: width + "%", insetInlineStart: (row.deltaMicros < 0 ? 50 - width : 50) + "%" }} />
        </span>
        <small><TaskChange row={row} /></small>
      </li>;
    })}
  </ul>;
}

function OperationHighlights({ comparison }: { comparison: TimingComparison }) {
  if (!comparison.hasCandidate) {
    const { baseline } = comparison.totals;
    return <p><strong className="timing-summary-value">{compactSeconds(baseline.micros)}</strong> across {tasks(baseline.tasks)}</p>;
  }
  const matched = comparison.rows.filter((row): row is ComparedOperation => row.deltaMicros !== null);
  const changed = matched.filter(({ deltaMicros, deltaTasks }) => deltaMicros !== 0 || deltaTasks !== 0);
  changed.sort((a, b) => Math.abs(b.deltaMicros) - Math.abs(a.deltaMicros) || a.operation.localeCompare(b.operation, "en-US"));
  const maxDelta = Math.abs(changed[0]?.deltaMicros ?? 0);
  const added = comparison.rows.filter(({ status }) => status === "added").length;
  const absent = comparison.rows.filter(({ status }) => status === "absent").length;
  return <>
    {changed.length > 0 ? <div className="timing-delta-chart" role="group" aria-label="Operation changes from baseline A to comparison B">
      {maxDelta > 0 && <div className="timing-delta-scale" aria-hidden="true">
        <span>{signed(-maxDelta, compactSeconds)}</span><span>0</span><span>{signed(maxDelta, compactSeconds)}</span>
      </div>}
      <DeltaBars rows={changed.slice(0, 5)} maxDelta={maxDelta} />
      {changed.length > 5 && <details className="timing-results-details">
        <summary>{count.format(changed.length - 5)} more changed operations</summary>
        <DeltaBars rows={changed.slice(5)} maxDelta={maxDelta} />
      </details>}
    </div> : <p>{matched.length > 0 ? "Matching operations took the same task time." : "The summaries have no matching operation rows."}</p>}
    {(added > 0 || absent > 0) && <p className="timing-results-muted">
      {added > 0 && `${added} ${added === 1 ? "operation" : "operations"} added in B`}
      {added > 0 && absent > 0 && " · "}
      {absent > 0 && `${absent} ${absent === 1 ? "operation" : "operations"} absent in B`}
    </p>}
  </>;
}

function RunControls({ controls }: { controls: TimingComparison["controls"] }) {
  if (!controls.length) return null;
  const recorded = controls.filter(({ baseline, candidate }) => candidate !== "Unknown" || baseline !== "—" && baseline !== "Unknown");
  const different = controls.filter((control) => control.status === "different").length;
  const hasUnset = controls.some(({ status }) => status === "unknown");
  return <>
    {hasUnset && <p className="timing-results-muted">Add build conditions to check that the runs are comparable.</p>}
    {recorded.length > 0 && <details className="timing-results-controls">
      <summary>Recorded build conditions{different > 0 ? <span>{different} different</span> : !hasUnset && <span>All conditions match</span>}</summary>
      <dl>
        {recorded.map(({ label, baseline, candidate, status }) => <div className="timing-results-control-row" key={label}>
          <dt>{label}</dt>
          {baseline !== "—" && <dd className="timing-results-control-values">
            {baseline !== "Unknown" && <span>A {baseline}</span>}
            {candidate !== "Unknown" && <span>B {candidate}</span>}
          </dd>}
          {status !== "unknown" && <dd className="timing-results-control-status" data-status={status}>{status === "same" ? "Matches" : "Different"}</dd>}
        </div>)}
      </dl>
    </details>}
  </>;
}

function ResultsTable({ rows, hasCandidate, sort }: { rows: TimingDifference[]; hasCandidate: boolean; sort: Sort }) {
  return <div className="timing-results-table-scroll" role="region" aria-label="Scrollable operation timing table" tabIndex={0}>
    <table className="timing-results-table" data-comparison={hasCandidate ? "yes" : "no"}>
      <caption className="timing-results-sr-only">Operation durations, task counts, and timing differences in seconds</caption>
      <thead><tr>
        <th scope="col">Operation</th>
        <th scope="col" aria-sort={sort.startsWith("baseline-") ? "descending" : undefined}>Baseline A</th>
        {hasCandidate && <>
          <th scope="col" aria-sort={sort.startsWith("candidate-") ? "descending" : undefined}>Comparison B</th>
          <th scope="col" aria-sort={sort === "delta" ? "other" : undefined}>Difference B − A</th>
          <th scope="col">Change from A</th>
        </>}
      </tr></thead>
      <tbody>{rows.map((row) => <tr key={row.operation}>
        <th scope="row">
          {row.operation}
          {row.status === "added" && <span className="timing-results-under">Added in B</span>}
          {row.status === "absent" && <span className="timing-results-under">Absent in B</span>}
        </th>
        <td><OperationValue row={row.baseline} /></td>
        {hasCandidate && <>
          <td><OperationValue row={row.candidate} /></td>
          <td>
            {row.deltaMicros !== null ? <strong>{signed(row.deltaMicros, seconds)}</strong> : unavailable()}
            {row.deltaTasks !== null && <span className="timing-results-under">{signed(row.deltaTasks, tasks)}</span>}
          </td>
          <td>
            {row.percent !== null ? `${signed(row.percent, percent.format)}%` : unavailable()}
            {row.percent === null && row.baseline?.micros === 0 && <span className="timing-results-under">Zero baseline</span>}
          </td>
        </>}
      </tr>)}</tbody>
    </table>
  </div>;
}

function DurationBars({ rows, hasCandidate }: { rows: TimingDifference[]; hasCandidate: boolean }) {
  const maxMicros = rows.reduce((max, row) => Math.max(max, row.baseline?.micros ?? 0, row.candidate?.micros ?? 0), 0);
  return <section className="timing-results-chart" aria-label="Operation duration bars">
    <p>{maxMicros ? `Shared scale from 0 to ${seconds(maxMicros)}` : "All measured durations are zero."}</p>
    <ol>{rows.map((row) => <li key={row.operation}>
      <h4>{row.operation}{row.status === "added" ? " · Added in B" : row.status === "absent" ? " · Absent in B" : ""}</h4>
      {([["Baseline A", row.baseline], ["Comparison B", row.candidate]] as const).slice(0, hasCandidate ? 2 : 1).map(([label, item], index) =>
        <div className="timing-results-bar-row" data-series={index === 0 ? "baseline" : "candidate"} key={label}>
          <span className="timing-results-bar-label">{label}</span>
          <span className="timing-results-bar-track" aria-hidden="true">
            {item && <span style={{ inlineSize: `${maxMicros ? item.micros / maxMicros * 100 : 0}%` }} />}
          </span>
          <span className="timing-results-bar-value">{item ? `${seconds(item.micros)} · ${tasks(item.tasks)}${item.tasks > 0 ? ` · ${secondsPerTask(item)}` : ""}` : "No summary row"}</span>
        </div>)}
      {hasCandidate && row.deltaMicros !== null && <p className="timing-results-chart-delta">
        Difference {signed(row.deltaMicros, seconds)}{row.deltaTasks === null ? "" : ` · ${signed(row.deltaTasks, tasks)}`}{row.percent === null ? "" : ` · ${signed(row.percent, percent.format)}%`}
      </p>}
    </li>)}</ol>
  </section>;
}

export default function TimingResults({ comparison, reports, conditions, openElapsed, onClearSample, resultHeading }: {
  comparison: TimingComparison;
  reports: ReactNode;
  conditions: ReactNode;
  openElapsed: (side: "A" | "B") => void;
  onClearSample?: () => void;
  resultHeading: RefObject<HTMLHeadingElement | null>;
}) {
  const [sort, setSort] = useState<Sort>("delta");
  const [preferredView, setView] = useState<"table" | "bars" | null>(null);
  const compact = useSyncExternalStore(subscribeToCompactOperations, compactOperationsMatch, defaultDesktopOperations);
  const view = preferredView ?? (compact ? "bars" : "table");
  const { hasCandidate, controls } = comparison;
  const sorts = hasCandidate ? comparisonSorts : singleSorts;
  const currentSort = sorts.includes(sort) ? sort : sorts[0];
  const { score } = orders[currentSort];
  const rows = [...comparison.rows].sort((a, b) => {
    const left = score(a) ?? -1;
    const right = score(b) ?? -1;
    return right - left || a.operation.localeCompare(b.operation, "en-US");
  });
  return <section className="timing-results" aria-labelledby="timing-results-heading">
    <header className="timing-verdict tool-result-card">
      <div className="timing-result-title">
        <h2 id="timing-results-heading" ref={resultHeading} tabIndex={-1}>{hasCandidate ? "Task-time changes" : "Task time"}</h2>
        {onClearSample && <SampleData onClear={onClearSample} />}
      </div>
      <OperationHighlights comparison={comparison} />
      <p className="timing-results-muted">Tasks can overlap. Measure elapsed time from build start to finish.</p>
      <Elapsed comparison={comparison} openElapsed={openElapsed} />
      {reports}
    </header>
    {conditions}
    {hasCandidate && <RunControls controls={controls} />}
    {rows.length > 0 && <details className="timing-results-details">
      <summary>Operation details</summary>
      <section className="timing-results-operations" aria-labelledby="timing-results-operation-heading">
        <Totals comparison={comparison} />
        <header className="timing-results-toolbar">
          <h3 id="timing-results-operation-heading">Operations</h3>
          <label className="timing-results-sort">Sort operations<select value={currentSort} onChange={(event) => setSort(event.target.value as Sort)}>
            {sorts.map((key) => <option value={key} key={key}>{orders[key].label}</option>)}
          </select></label>
          <div className="timing-results-views" role="group" aria-label="Operation result view">
            <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
            <button type="button" aria-pressed={view === "bars"} onClick={() => setView("bars")}>Duration bars</button>
          </div>
        </header>
        {view === "table" ? <ResultsTable rows={rows} hasCandidate={hasCandidate} sort={currentSort} /> : <DurationBars rows={rows} hasCandidate={hasCandidate} />}
      </section>
    </details>}
  </section>;
}
