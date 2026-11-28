"use client";

import type { ReactNode, RefObject } from "react";
import { FACTOR_EVIDENCE, FACTOR_IDS, FACTOR_LABELS, normalizeBenchEvidenceValue, type BenchRun, type FactorId } from "@/lib/compute/mac-llm-benchmark-compare/model";
import { compareBenchmarks, type BenchmarkComparison } from "@/lib/compute/mac-llm-benchmark-compare/comparison";
import { SampleData } from "../ToolShell";
import { workloadLabel, workloadLabels } from "./BenchmarkInputs";

const stateLabels = { match: "Matches", different: "Different", unknown: "Unverified", varied: "Tested variation", incompatible: "Incompatible" };
const formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2, signDisplay: "exceptZero" });
const rateNumber = (value: number) => value > 0 && value < .001 ? value.toExponential(2) : formatter.format(value);
export const displayRate = (value: number) => rateNumber(value) + " tok/s";
export const displayChange = (value: number) => (Math.abs(value) >= 1e7 ? (value > 0 ? "+" : "") + value.toExponential(2) : percent.format(value)) + "%";
const displayGiB = (value: number) => formatter.format(value / 2 ** 30) + " GiB";
type Stats = BenchmarkComparison["a"];

function workloadDetails(run: BenchRun) {
  const { prompt, generation, depth } = run.workload;
  const tokens = prompt && generation
    ? `${formatter.format(prompt)} prompt + ${formatter.format(generation)} generation tokens`
    : `${formatter.format(prompt || generation)} tokens`;
  return `${workloadLabel(run)} · ${tokens} · ${depth === null ? "depth unreported" : "depth " + formatter.format(depth)}`;
}

function Statistic({ stats }: { stats: Stats }) {
  if (stats.value === null) return <span className="bench-muted">Unavailable</span>;
  return <><strong>{displayRate(stats.value)}</strong><span className="bench-cell-detail">{stats.kind === "median" ? "Median" : "Upstream mean"}</span></>;
}

function Dispersion({ stats }: { stats: Stats }) {
  if (stats.kind === "median" && stats.min !== null && stats.max !== null) {
    return <>{formatter.format(stats.min)}–{displayRate(stats.max)}<span className="bench-cell-detail">Observed min–max</span></>;
  }
  if (stats.kind === "mean" && stats.sd !== null) return <>{displayRate(stats.sd)}<span className="bench-cell-detail">Upstream SD</span></>;
  return <span className="bench-muted">Unavailable</span>;
}

function RateSummary({ comparison, a, b, plot }: {
  comparison: BenchmarkComparison;
  a: BenchRun;
  b: BenchRun | null;
  plot: boolean;
}) {
  const series = [
    { label: "A", stats: comparison.a, run: a },
    ...(b && comparison.b ? [{ label: "B", stats: comparison.b, run: b }] : []),
  ];
  const available = series.flatMap(({ stats }) => [stats.min, stats.max, stats.value].filter((value) => value !== null));
  const first = Math.min(...available);
  const last = Math.max(...available);
  const minimum = plot && first < last ? first : 0;
  const maximum = plot && last > 0 ? last : 1;
  const position = (value: number) => (value - minimum) / (maximum - minimum) * 100 + "%";
  const remaining = (value: number) => (maximum - value) / (maximum - minimum) * 100 + "%";
  const showsDots = plot && series.some(({ run }) => run.throughput.kind === "samples" && run.throughput.samples.length <= 16);
  const midpoint = minimum + (maximum - minimum) / 2;
  const ticks = [minimum, midpoint, maximum].filter((value, index, values) =>
    index !== 1 || rateNumber(value) !== rateNumber(values[0]) && rateNumber(value) !== rateNumber(values[2]));
  return <figure className="bench-rate-figure">
    {plot && <figcaption className="bench-rate-scale">
      {comparison.a.kind === "median" ? "Observed throughput" : "Reported mean throughput"}
      {showsDots && <span>Dots show recorded repeats</span>}
    </figcaption>}
    <dl className="bench-rate-summary" data-plot={plot}>
      {series.map(({ label, stats, run }) => {
        const points = run.throughput.kind === "samples" && run.throughput.samples.length <= 16 ? run.throughput.samples : [];
        const lanes: number[] = [];
        const repeats = [...points].sort((left, right) => left - right).map((rate) => {
          const nextLane = lanes.findIndex((prior) => rate - prior > (maximum - minimum) * .025);
          const lane = nextLane < 0 ? lanes.length : nextLane;
          lanes[lane] = rate;
          return { rate, lane };
        });
        return <div className="bench-rate-run" data-run={label} key={label}>
          <dt>Run {label} · {stats.kind === "median" ? "Median" : stats.kind === "mean" ? "Upstream mean" : workloadLabels[stats.workload]}</dt>
          <dd className="bench-rate-value">{stats.value === null ? "Unavailable" : displayRate(stats.value)}</dd>
          <dd>{stats.repeats === null ? "Repeats unknown" : formatter.format(stats.repeats) + (stats.repeats === 1 ? " repeat" : " repeats")}</dd>
          {stats.kind === "median" && stats.min !== null && stats.max !== null && <dd className="bench-spread">Range {rateNumber(stats.min)}–{displayRate(stats.max)}</dd>}
          {stats.kind === "mean" && stats.sd !== null && <dd className="bench-spread">Upstream SD {displayRate(stats.sd)}</dd>}
          {stats.lowRepeats && <dd className="bench-caution">Fewer than 3 repeats</dd>}
          {plot && stats.value !== null && <dd className="bench-rate-plot">
            {points.length > 0 && <span className="bench-sr-only">Individual repeat rates {points.map(displayRate).join(", ")}</span>}
            <span className="bench-track" aria-hidden="true" style={{ blockSize: `${Math.max(1.15, .85 + lanes.length * .31)}rem` }}>
              {stats.min !== null && stats.max !== null && <span className="bench-range" style={{ insetInlineStart: position(stats.min), insetInlineEnd: remaining(stats.max) }} />}
              <span className="bench-stat-marker" style={{ insetInlineStart: position(stats.value) }} />
              {repeats.map(({ rate, lane }) => <span className="bench-repeat" key={rate + ":" + lane} title={displayRate(rate)} style={{
                insetInlineStart: position(rate),
                insetBlockStart: `${.85 + lane * .31}rem`,
              }} />)}
            </span>
          </dd>}
        </div>;
      })}
    </dl>
    {plot && <div className="bench-axis" role="group" aria-label="Throughput scale in tokens per second">
      {ticks.map((value) => <span key={value}>{rateNumber(value)}</span>)}
      <span className="bench-axis-unit">tok/s</span>
    </div>}
  </figure>;
}

function Memory({ run }: { run: BenchRun }) {
  if (!run.memory) return <span className="bench-muted">Unreported</span>;
  return <>{displayGiB(run.memory.bytes)}<span className="bench-cell-detail">{run.memory.metric === "rss-peak" ? "Peak process RSS" : "Peak MLX allocator memory"}</span></>;
}

function BenchmarkTable({ a, b, comparison }: { a: BenchRun; b: BenchRun | null; comparison: BenchmarkComparison }) {
  const runs = b && comparison.b ? [{ run: a, stats: comparison.a, label: "A" }, { run: b, stats: comparison.b, label: "B" }] : [{ run: a, stats: comparison.a, label: "A" }];
  return <div className="bench-table-scroll" role="region" aria-label="Scrollable throughput table" tabIndex={0}>
    <table className="bench-table">
      <caption className="bench-sr-only">Throughput, individual repeats, and reported memory</caption>
      <thead><tr><th scope="col">Run</th><th scope="col">Workload</th><th scope="col">Throughput</th><th scope="col">Repeats</th><th scope="col">Spread</th><th scope="col">Reported memory</th></tr></thead>
      <tbody>{runs.map(({ run, stats, label }) => <tr key={label}>
        <th scope="row">Run {label}</th>
        <td><strong>{workloadLabels[stats.workload]}</strong>
          <span className="bench-cell-detail">{run.workload.prompt} PP / {run.workload.generation} TG · Depth {run.workload.depth ?? "unknown"}</span>
        </td>
        <td><Statistic stats={stats} /></td>
        <td>{stats.repeats ?? "Unknown"}{stats.lowRepeats && <span className="bench-cell-detail bench-caution">Fewer than 3 repeats</span>}</td>
        <td><Dispersion stats={stats} /></td>
        <td><Memory run={run} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function BenchmarkResults({ a, b, comparison, onClearSample, actions, controls, resultHeading, onFactorChange }: {
  a: BenchRun;
  b: BenchRun | null;
  comparison: BenchmarkComparison;
  onClearSample?: () => void;
  actions: ReactNode;
  controls: ReactNode;
  resultHeading: RefObject<HTMLHeadingElement | null>;
  onFactorChange: (factor: FactorId) => void;
}) {
  const alignment = !b || comparison.b !== null && comparison.a.kind === comparison.b.kind &&
    a.workload.depth !== null && a.workload.depth === b.workload.depth &&
    a.workload.prompt === b.workload.prompt && a.workload.generation === b.workload.generation;
  const canPlot = alignment && comparison.a.value !== null && (!comparison.b || comparison.b.value !== null);
  const blocksThroughput = ({ key, state }: BenchmarkComparison["checks"][number]) =>
    key !== "memoryMetric" && (state === "different" || state === "unknown" || state === "incompatible");
  const blocking = comparison.checks.filter(blocksThroughput);
  const prioritized = [...blocking.filter(({ state }) => state !== "unknown"), ...blocking.filter(({ state }) => state === "unknown")];
  const ordered = [...prioritized, ...comparison.checks.filter((check) => !blocksThroughput(check))];
  const threadsA = normalizeBenchEvidenceValue("threads", a.evidence.threads);
  const threadsB = normalizeBenchEvidenceValue("threads", b?.evidence.threads);
  const threadChange = typeof threadsA === "number" && typeof threadsB === "number" && threadsA !== threadsB
    ? `${threadsA} → ${threadsB} threads` : null;
  const onlyDifference = prioritized.length === 1 && prioritized[0].state === "different" ? prioritized[0] : undefined;
  const alternateFactor = onlyDifference && b && FACTOR_IDS.find((factor) =>
    factor !== comparison.factor && FACTOR_EVIDENCE[factor].some((key) => key === onlyDifference.key) &&
    compareBenchmarks(a, b, factor).status === "isolated");
  const leftRate = comparison.a.value;
  const rightRate = comparison.b?.value ?? null;
  const differentWorkload = b && (a.workload.depth !== b.workload.depth || a.workload.prompt !== b.workload.prompt ||
    a.workload.generation !== b.workload.generation);

  return <section className="bench-results" aria-labelledby="bench-results-title">
    <header className="bench-panel bench-results-heading tool-result-card">
      <div className="bench-result-title">
        <h2 id="bench-results-title" ref={resultHeading} tabIndex={-1}>{b ? "Benchmark comparison" : "Benchmark summary"}</h2>
        {onClearSample && <SampleData onClear={onClearSample} />}
      </div>
      {comparison.deltaPercent !== null && leftRate !== null && rightRate !== null && <p className="bench-change">
        <strong>{rateNumber(leftRate)} → {displayRate(rightRate)}</strong> <span>{displayChange(comparison.deltaPercent)}</span>
      </p>}
      {!b && leftRate !== null && <p className="bench-change"><strong>{displayRate(leftRate)}</strong></p>}
      {b && differentWorkload ? <div className="bench-workload-line">
        <p><strong>Run A</strong> · {workloadDetails(a)}</p>
        <p><strong>Run B</strong> · {workloadDetails(b)}</p>
      </div> : <p className="bench-workload-line">{workloadDetails(a)}</p>}
      {comparison.status === "isolated" && <p className="bench-factor-line">
        {comparison.factor === "threads" && threadChange && typeof threadsA === "number" && typeof threadsB === "number"
          ? <>Thread count was the only recorded change ({threadsA} → {threadsB})</>
          : <>{FACTOR_LABELS[comparison.factor]} was the only recorded change</>}
      </p>}
      {comparison.status === "reproducibility" && <p className="bench-muted">Recorded conditions match</p>}
      {b && comparison.deltaPercent === null && <div className="bench-blockers">
        <p><strong>Percentage withheld.</strong>{onlyDifference && <>
          {" "}{onlyDifference.label} changed{onlyDifference.key === "threads" && threadChange ? ` (${threadChange})` : ""}. The selected factor is {FACTOR_LABELS[comparison.factor]}.
        </>}</p>
        {!onlyDifference && prioritized.length > 0 && <ul>
          {prioritized.slice(0, 3).map(({ key, label, state }) => <li key={key}>
            {label} · {key === "threads" && state === "different" && threadChange ? threadChange : stateLabels[state]}
          </li>)}
          {prioritized.length > 3 && <li>{prioritized.length - 3} more in Run settings and checks</li>}
        </ul>}
        {alternateFactor && <button type="button" className="bench-button bench-quiet" onClick={() => {
          resultHeading.current?.focus({ preventScroll: true });
          onFactorChange(alternateFactor);
        }}>Use {FACTOR_LABELS[alternateFactor]} as the factor</button>}
      </div>}
      <RateSummary comparison={comparison} a={a} b={b} plot={canPlot} />
      {actions}
    </header>
    {controls}
    <details className="bench-condition-details bench-throughput-details">
      <summary>Throughput and memory details</summary>
      <div className="bench-throughput-content">
        <BenchmarkTable a={a} b={b} comparison={comparison} />
        {comparison.memoryDeltaBytes !== null && <p className="bench-muted">Change in the same reported memory metric <strong>{comparison.memoryDeltaBytes > 0 ? "+" : ""}{displayGiB(comparison.memoryDeltaBytes)}</strong></p>}
      </div>
    </details>
    {b && <>
      <details className="bench-condition-details">
        <summary>Run settings and checks <span>{blocking.length ? blocking.length + (blocking.length === 1 ? " condition to review" : " conditions to review") : "Recorded conditions align"}</span></summary>
        <ul>{ordered.map(({ key, label, state }) => <li key={key}><span>{label}</span><strong data-state={state}>{stateLabels[state]}</strong></li>)}</ul>
      </details>
      {blocking.length > 0 && <p className="bench-muted">For a rerun, record the unverified values and keep the different conditions fixed. Vary only {FACTOR_LABELS[comparison.factor].toLowerCase()}.</p>}
    </>}
  </section>;
}
