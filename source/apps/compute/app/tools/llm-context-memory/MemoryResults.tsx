import type { ReactNode } from "react";
import { LLM_MEMORY_SNAPSHOT } from "@/lib/compute/llm-context-memory/catalog";
import type { ContextEstimate, CustomContextEstimate, LogicalContextEstimate, MemoryPlannerResult, MemoryUnit, ObservationField, ObservationResult } from "@/lib/compute/llm-context-memory/types";

const count = new Intl.NumberFormat("en-US");
const decimals = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const bytesPerUnit = { GB: 1_000_000_000, GiB: 1_073_741_824 };
export const formatTokens = (tokens: number) => count.format(tokens);

function amount(bytes: number | null | undefined, unit: MemoryUnit) {
  return bytes === null || bytes === undefined ? "Unknown"
    : `${decimals.format(bytes / bytesPerUnit[unit])} ${unit}`;
}

function Amount({ bytes, unit, exact = false }: { bytes: number | null | undefined; unit: MemoryUnit; exact?: boolean }) {
  const byteLabel = bytes === null || bytes === undefined ? undefined : `${count.format(bytes)} bytes`;
  return <><span className="tool-number" title={byteLabel}>{amount(bytes, unit)}</span>{exact && byteLabel && <small className="memory-exact tool-number">{byteLabel}</small>}</>;
}

function conditionValue(id: string, value: string | number | undefined, unit: MemoryUnit) {
  if (value === undefined || value === "") return "Not provided";
  if (typeof value === "number") return id === "hostMemoryBytes" ? <Amount bytes={value} unit={unit} /> : formatTokens(value);
  if (id === "artifactId") return LLM_MEMORY_SNAPSHOT.models.find((model) => model.id === value)?.label ?? value;
  if (id === "kvDtype" && value === "fp16") return "FP16";
  if (id === "metric" && value === "mlx-active-peak") return "MLX peak";
  if (id === "scope" && value === "whole-run") return "Whole run";
  if (id === "quantization") return value.replace(/^(\d+)bit$/, "$1-bit");
  return value;
}

function FieldTable({ fields, unit }: { fields: readonly ObservationField[]; unit: MemoryUnit }) {
  return <div className="memory-table-scroll" role="region" aria-label="Run identity comparison" tabIndex={0}>
    <table>
      <thead><tr><th scope="col">Condition</th><th scope="col">This plan</th><th scope="col">Observation</th><th scope="col">Status</th></tr></thead>
      <tbody>{fields.map(({ id, label, state, expected, observed }) => (
        <tr key={id}><th scope="row">{id === "hostMemoryBytes" ? "Unified memory" : label}</th><td>{conditionValue(id, expected, unit)}</td><td>{conditionValue(id, observed, unit)}</td><td>
          {state === "match" ? "Match" : state === "different" ? "Different" : "Needs verification"}
        </td></tr>
      ))}</tbody>
    </table>
  </div>;
}

export function MemoryObservations({ observations, unit }: { observations: ObservationResult; unit: MemoryUnit }) {
  if (observations.manualPeakBytes === undefined && observations.comparisons.length === 0) return null;
  return <section className="memory-observations" aria-labelledby="memory-observation-heading">
    <h3 id="memory-observation-heading">Observed whole-run peak</h3>
    {observations.manualPeakBytes !== undefined && <div className="memory-observed">
      <strong>Manually entered peak</strong><Amount bytes={observations.manualPeakBytes} unit={unit} />
      <span>Run conditions and outcome are unverified.</span>
    </div>}
    {observations.comparisons.map((comparison, index) => {
      const { manifest, state, provenance, fields, calibration, evidence } = comparison;
      return <article className="memory-observed" key={index}>
        <h3>{provenance === "reviewed" ? "Reviewed observation" : "Imported local observation"}</h3>
        <p><Amount bytes={manifest.peakBytes} unit={unit} /> · MLX peak · {manifest.result === "completed" ? "Reported completed" : "Reported failed"}</p>
        <p>{state === "match"
          ? manifest.result === "completed" ? "Reported completed under these matching conditions." : "The matching observation reports a failed run."
          : state === "different" ? "Different run conditions. This peak is not a match for the plan."
          : "Some run conditions are unverified. This peak is not a match for the plan."}</p>
        {calibration && <p>Observed peak minus model and cache subtotal <strong><Amount bytes={calibration.differenceBytes} unit={unit} /></strong>.</p>}
        {evidence.length > 0 && <ul>{evidence.map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.scope}</a></li>)}</ul>}
        <details className="memory-inset tool-disclosure"><summary>Compare run conditions</summary><FieldTable fields={fields} unit={unit} /></details>
      </article>;
    })}
  </section>;
}

type PlotPoint = { tokens: number; bytes: number };

function plottedBudgetSummary(points: readonly PlotPoint[], budgetBytes: number, cacheOnly: boolean) {
  const above = points.filter(({ bytes }) => bytes > budgetBytes);
  if (!above.length) {
    if (cacheOnly) return null;
    const n = points.length === 3 ? "three" : formatTokens(points.length);
    return `All ${n} estimates fit your budget.`;
  }
  if (above.length === points.length) {
    return cacheOnly ? "The cache alone exceeds your budget at each context shown." : "Every estimate exceeds your budget.";
  }
  const boundaries = points.filter(({ bytes }, index) => index > 0 && (bytes > budgetBytes) !== (points[index - 1].bytes > budgetBytes));
  if (boundaries.length !== 1) return "The estimates cross the budget more than once.";
  const first = points[points.indexOf(boundaries[0]) - 1];
  return `The estimates cross the budget between ${formatTokens(first.tokens)} and ${formatTokens(boundaries[0].tokens)} tokens.`;
}

function ContextChart({ points, currentTokens, unit, budgetBytes, label }: {
  points: readonly PlotPoint[]; currentTokens: number; unit: MemoryUnit; budgetBytes?: number; label: string;
}) {
  const first = points[0].tokens;
  const last = points[points.length - 1].tokens;
  const scale = Math.max(...points.map(({ bytes }) => bytes), budgetBytes ?? 0, 1);
  const x = (tokens: number) => 7 + 586 * (tokens - first) / (last - first);
  const y = (bytes: number) => 133 - 126 * bytes / scale;
  const budgetY = budgetBytes === undefined ? undefined : y(budgetBytes);
  return <figure className="memory-context-chart" aria-hidden="true">
    <figcaption><strong>{label}</strong>
      {budgetBytes !== undefined && <span><i />Budget {amount(budgetBytes, unit)}</span>}</figcaption>
    <div className="memory-chart-axis"><span className="tool-number">{amount(scale, unit)}</span><span>0</span></div>
    <svg viewBox="0 0 600 140" preserveAspectRatio="none" focusable="false">
      <line className="memory-chart-grid" x1="7" x2="593" y1="7" y2="7" />
      <line className="memory-chart-grid" x1="7" x2="593" y1="133" y2="133" />
      {budgetY !== undefined && <line className="memory-chart-budget" x1="7" x2="593" y1={budgetY} y2={budgetY} />}
      <polyline points={points.map(({ tokens, bytes }) => `${x(tokens)},${y(bytes)}`).join(" ")} />
      {points.map(({ tokens, bytes }) => <circle key={tokens} cx={x(tokens)} cy={y(bytes)} r={tokens === currentTokens ? 6 : 4}
        className={tokens === currentTokens ? "memory-chart-current" : undefined} />)}
    </svg>
    <div className="memory-chart-context"><span>{formatTokens(first)} tokens</span><span>{formatTokens(last)} tokens</span></div>
  </figure>;
}

function Stack({ current, modelBytes, budgetBytes, unit }: { current: ContextEstimate; modelBytes: number; budgetBytes: number; unit: MemoryUnit }) {
  const scale = Math.max(budgetBytes, current.persistentBytes, 1);
  const extra = Math.max(0, (current.allocatedKvBytes ?? current.logicalKvBytes) - current.logicalKvBytes);
  return <figure className="memory-stack-figure" aria-hidden="true">
    <div className="memory-stack">
      <span className="memory-model-segment" style={{ width: `${100 * modelBytes / scale}%` }} />
      <span className="memory-kv-segment" style={{ width: `${100 * current.logicalKvBytes / scale}%` }} />
      {extra > 0 && <span className="memory-allocation-segment" style={{ width: `${100 * extra / scale}%` }} />}
      <span className="memory-budget-mark" style={{ insetInlineStart: `min(100% - 2px, ${100 * budgetBytes / scale}%)` }} />
    </div>
    <div className="memory-stack-scale">
      <span>0</span><span>{scale === budgetBytes ? "Budget " : ""}{amount(scale, unit)}</span>
    </div>
    <figcaption className="memory-stack-key">
      {modelBytes > 0 && <span><i className="memory-model-segment" />Model bytes</span>}
      {current.logicalKvBytes > 0 && <span><i className="memory-kv-segment" />FP16 KV cache</span>}
      {extra > 0 && <span><i className="memory-allocation-segment" />Extra retained capacity</span>}
      {budgetBytes !== scale && <span><i className="memory-budget-key" />Budget {amount(budgetBytes, unit)}</span>}
    </figcaption>
  </figure>;
}

function BudgetDifference({ difference, unit }: { difference: number; unit: MemoryUnit }) {
  if (difference === 0) return <>At budget</>;
  const magnitude = Math.abs(difference);
  return <>{magnitude < bytesPerUnit[unit] * .01
    ? <span className="tool-number" title={`${formatTokens(magnitude)} bytes`}>{"<0.01 "}{unit}</span>
    : <Amount bytes={magnitude} unit={unit} />} {difference > 0 ? "below budget" : "above budget"}</>;
}

function ContextChoices({ rows, currentTokens, unit, apply }: {
  rows: readonly (CustomContextEstimate | ContextEstimate)[];
  currentTokens: number;
  unit: MemoryUnit;
  apply: (row: LogicalContextEstimate) => void;
}) {
  return <ul className="memory-sweep-list">
    {rows.map((row) => {
      const current = row.totalTokens === currentTokens;
      const tokens = formatTokens(row.totalTokens);
      const headroom = "headroomBytes" in row ? row.headroomBytes : undefined;
      const subtotal = "artifactAndCache" in row ? row.artifactAndCache : undefined;
      const exactBytes = "persistentBytes" in row ? row.persistentBytes : subtotal?.bytes ?? row.logicalKvBytes;
      return <li className={current ? "memory-sweep-current" : undefined} key={row.totalTokens}>
        <strong>{tokens} tokens</strong>
        <span className="memory-context-amount">
          <Amount bytes={exactBytes} unit={unit} />
          <span className="memory-visually-hidden"> ({formatTokens(exactBytes)} bytes)</span>
          {subtotal
            ? <small className="memory-sweep-budget"><BudgetDifference difference={subtotal.budgetDifferenceBytes} unit={unit} /></small>
            : headroom !== undefined && <small className="memory-sweep-budget">
              <Amount bytes={Math.abs(headroom)} unit={unit} /> {headroom < 0 ? "over budget" : "headroom"}
            </small>}
        </span>
        {current ? <span className="memory-muted">Current context</span>
          : <button type="button" className="memory-button memory-secondary" aria-label={`Use this context at ${tokens} tokens`}
            onClick={() => apply(row)}>Use this context</button>}
      </li>;
    })}
  </ul>;
}

function ContextComparison({ rows, currentTokens, unit, budgetBytes, kind, notes, apply, boundary, children }: {
  rows: readonly (CustomContextEstimate | ContextEstimate)[];
  currentTokens: number;
  unit: MemoryUnit;
  budgetBytes?: number;
  kind: "preset" | "custom-with-storage" | "cache-only";
  notes: readonly string[];
  apply: (row: LogicalContextEstimate) => void;
  boundary?: ReactNode;
  children?: ReactNode;
}) {
  if (rows.length < 2 && notes.length === 0 && !boundary) return null;
  const points = rows.map((row) => ({
    tokens: row.totalTokens,
    bytes: "persistentBytes" in row ? row.persistentBytes : row.artifactAndCache?.bytes ?? row.logicalKvBytes,
  }));
  const summary = budgetBytes === undefined || rows.length < 2 ? null : plottedBudgetSummary(points, budgetBytes, kind === "cache-only");
  return <section className="memory-sweep" aria-labelledby={kind === "preset" ? "memory-sweep-heading" : "memory-custom-sweep-heading"}>
    <h3 id={kind === "preset" ? "memory-sweep-heading" : "memory-custom-sweep-heading"}>Compare context lengths</h3>
    {summary && <p>{summary}</p>}
    {notes.length > 0 && <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
    {rows.length > 1 && <>
      <ContextChart points={points} currentTokens={currentTokens} unit={unit} budgetBytes={budgetBytes}
        label={kind === "preset" ? "Model and cache" : kind === "custom-with-storage" ? "Model storage and logical cache" : "Logical cache only"} />
      {kind !== "preset" && <p className="memory-muted">{kind === "custom-with-storage" ? "Each estimate combines the entered model storage and logical cache." : "Each estimate shows logical cache only."}</p>}
    </>}
    {boundary}
    {rows.length > 1 && <ContextChoices rows={rows} currentTokens={currentTokens} unit={unit} apply={apply} />}
    {rows.length > 1 && children}
  </section>;
}

function CustomContextLimit({ result, apply }: { result: MemoryPlannerResult; apply: (row: LogicalContextEstimate) => void }) {
  const { custom, budgetBytes, contextCap, kvBytesPerToken } = result;
  if (!custom?.file || budgetBytes === undefined || !contextCap || !kvBytesPerToken) return null;
  const { newTokens, totalTokens } = custom.current;
  const remainingBytes = budgetBytes - custom.file.bytes;
  const limit = remainingBytes > 0 ? Number(BigInt(remainingBytes) / BigInt(kvBytesPerToken)) : 0;
  const maxTokens = Math.min(limit, contextCap);
  if (maxTokens <= newTokens) return <p className="memory-limit">The model files and reserved new tokens leave no room for a prompt in this budget.</p>;
  return <div className="memory-limit">
    <p><strong className="tool-number">{formatTokens(maxTokens)} tokens</strong> {contextCap <= limit
      ? "is the model limit and fits the model storage and cache budget."
      : "is the largest context that fits this model storage and cache budget."}</p>
    {maxTokens !== totalTokens && <button type="button" className="memory-button memory-secondary" onClick={() => apply({
      totalTokens: maxTokens, promptTokens: maxTokens - newTokens, newTokens, logicalKvBytes: maxTokens * kvBytesPerToken,
    })}>Use this limit</button>}
  </div>;
}

export default function MemoryResults({ result, unit, apply, openMeasurement, capacityComparison, costAction, nextSteps, reportActions }: {
  result: MemoryPlannerResult; unit: MemoryUnit; apply: (row: LogicalContextEstimate) => void;
  openMeasurement: () => void; costAction?: ReactNode; nextSteps?: ReactNode; reportActions?: ReactNode;
  capacityComparison?: { advertisedMemoryGb: number; totalTokens: number; headroomBytes: number; apply: () => void };
}) {
  if (result.errors.length) return <div className="memory-alert" role="alert">
    <strong>Check the planner inputs</strong>
    <ul>{result.errors.map((error) => <li key={error}>{error}</li>)}</ul>
  </div>;
  const largerMacOption = capacityComparison && <section className="memory-inset memory-capacity-option" aria-labelledby="memory-capacity-option-heading">
    <h3 id="memory-capacity-option-heading">Try more unified memory</h3>
    <p>On a <strong>{capacityComparison.advertisedMemoryGb} GB Mac</strong>, the model and cache estimate at
      {" "}<strong>{formatTokens(capacityComparison.totalTokens)} tokens</strong>
      {capacityComparison.headroomBytes === 0 ? " reaches the planning budget" : <>
        {" is "}<strong><BudgetDifference difference={capacityComparison.headroomBytes} unit={unit} /></strong>
      </>} with the same OS and app allowance.</p>
    <button type="button" className="memory-button memory-secondary" onClick={capacityComparison.apply}>
      Try {capacityComparison.advertisedMemoryGb} GB
    </button>
  </section>;
  if (result.custom) {
    const { current, sweep, file } = result.custom;
    const subtotal = current.artifactAndCache;
    const fileLabel = file?.basis === "tensor" ? "serialized tensors" : "on-disk model files";
    return <>
      <div className="memory-verdict tool-result-card">
        <p className="memory-answer" role="status">{subtotal
          ? <><strong><Amount bytes={subtotal.bytes} unit={unit} /></strong> for {fileLabel} and logical FP16 KV cache at <strong>{formatTokens(current.totalTokens)} tokens</strong>.</>
          : <><strong><Amount bytes={current.logicalKvBytes} unit={unit} /></strong> of logical FP16 KV cache for your custom model at <strong>{formatTokens(current.totalTokens)} tokens</strong>.</>}</p>
        {subtotal && file && <p><Amount bytes={file.bytes} unit={unit} /> {fileLabel} + <Amount bytes={current.logicalKvBytes} unit={unit} /> logical cache.</p>}
        <p>Planning budget <strong><Amount bytes={result.budgetBytes} unit={unit} /></strong>
          {subtotal && <> · <BudgetDifference difference={subtotal.budgetDifferenceBytes} unit={unit} /></>}</p>
        {result.budgetBytes !== undefined && current.logicalKvBytes > result.budgetBytes && <p>The cache alone exceeds your planning budget.</p>}
        <div className="memory-peak memory-custom-actions">
          <p>Whole-run peak unmeasured.</p>
          <a href="#memory-measurement-method">How to measure a peak</a>
          {reportActions}
        </div>
        {costAction}
      </div>
      {largerMacOption}
      {nextSteps}
      <ContextComparison rows={sweep} currentTokens={current.totalTokens} unit={unit} budgetBytes={result.budgetBytes}
        kind={subtotal ? "custom-with-storage" : "cache-only"} notes={result.sweepNotes} apply={apply}
        boundary={subtotal && <CustomContextLimit result={result} apply={apply} />} />
      <details className="memory-panel tool-disclosure" id="memory-custom-results-heading">
        <summary>Calculation and exact bytes</summary>
        <div className="memory-detail">
          <dl className="memory-components">
            <div><dt>FP16 KV cache</dt><dd><Amount bytes={current.logicalKvBytes} unit={unit} exact /></dd></div>
            <div><dt>Planning budget</dt><dd><Amount bytes={result.budgetBytes} unit={unit} exact /></dd></div>
            {file && <div><dt>{file.basis === "tensor" ? "Entered tensor payload" : "Entered on-disk shard size"}</dt><dd><Amount bytes={file.bytes} unit={unit} exact /></dd></div>}
            {subtotal && <>
              <div><dt>Model storage and logical cache subtotal</dt><dd><Amount bytes={subtotal.bytes} unit={unit} exact /></dd></div>
              <div><dt>Budget minus subtotal</dt><dd><Amount bytes={subtotal.budgetDifferenceBytes} unit={unit} exact /></dd></div>
            </>}
          </dl>
          <p className="memory-muted">{formatTokens(current.totalTokens)} total tokens × {formatTokens(result.kvBytesPerToken ?? 0)} cache bytes per token = {formatTokens(current.logicalKvBytes)} bytes.</p>
        </div>
      </details>
    </>;
  }
  const { current, artifact, budgetBytes, allowanceBytes, hostBytes } = result;
  if (!current || !artifact || budgetBytes === undefined) return null;
  const { comparisons, manualPeakBytes } = result.observations;
  const matchedPeak = comparisons.find(({ state }) => state === "match")?.manifest;
  return <>
    <div className={`memory-verdict tool-result-card ${current.withinBudget ? "memory-within" : "memory-over"}`}>
      <p className="memory-answer" role="status"><strong><Amount bytes={current.persistentBytes} unit={unit} /></strong> estimated
        {" "}{current.withinBudget ? "within" : "against"} a <strong><Amount bytes={budgetBytes} unit={unit} /></strong> planning budget at
        {" "}<strong>{formatTokens(current.totalTokens)} tokens</strong>.</p>
      {result.model && <p className="memory-muted">{result.model.label} · FP16 cache · one stream</p>}
      {!current.withinBudget && <p>The model and cache estimate exceeds your budget.</p>}
      <Stack current={current} modelBytes={artifact.bytes} budgetBytes={budgetBytes} unit={unit} />
      <div className="memory-peak">
        {matchedPeak
          ? <p>Whole-run peak <strong><Amount bytes={matchedPeak.peakBytes} unit={unit} /></strong>. The matching observation reports a {matchedPeak.result === "completed" ? "completed" : "failed"} run.</p>
          : manualPeakBytes !== undefined
            ? <p>Manually entered peak <strong><Amount bytes={manualPeakBytes} unit={unit} /></strong>. Run conditions and outcome are unverified.</p>
            : <p>Whole-run peak unmeasured.{comparisons.length > 0 && <> The available observations do not match every run condition.</>}</p>}
        <div className="memory-actions">
          <button type="button" className="memory-button memory-secondary" onClick={openMeasurement}>{matchedPeak || manualPeakBytes !== undefined ? "Edit measurement" : "Add a measured peak"}</button>
          {reportActions}
        </div>
      </div>
      {costAction}
    </div>
    {largerMacOption}
    {nextSteps}
    <ContextComparison rows={result.sweep} currentTokens={current.totalTokens} unit={unit} budgetBytes={budgetBytes}
      kind="preset" notes={result.sweepNotes} apply={apply}>
      <details className="memory-inset tool-disclosure">
        <summary>Context estimates and headroom</summary>
        <div className="memory-table-scroll" role="region" aria-label="Detailed memory estimates across contexts" tabIndex={0}>
          <table>
            <caption>Each row keeps the same maximum new-token reservation.</caption>
            <thead><tr><th scope="col">Total tokens</th><th scope="col">FP16 KV cache</th>{current.allocatedKvBytes !== null && <th scope="col">Cache allocation</th>}<th scope="col">Model and cache subtotal</th><th scope="col">Headroom</th></tr></thead>
            <tbody>{result.sweep.map((row) => <tr key={row.totalTokens} data-selected={row.totalTokens === current.totalTokens}>
              <th scope="row">{formatTokens(row.totalTokens)}</th>
              <td><Amount bytes={row.logicalKvBytes} unit={unit} /></td>
              {current.allocatedKvBytes !== null && <td><Amount bytes={row.allocatedKvBytes} unit={unit} /></td>}
              <td><Amount bytes={row.persistentBytes} unit={unit} /></td>
              <td><Amount bytes={row.headroomBytes} unit={unit} /></td>
            </tr>)}</tbody>
          </table>
        </div>
      </details>
    </ContextComparison>
    <details className="memory-panel tool-disclosure" id="memory-components-heading">
      <summary>Memory breakdown and exact bytes</summary>
      <div className="memory-detail">
        <dl className="memory-components">
          <div><dt>{artifact.basis === "tensor" ? "Model tensors" : "Model files (on-disk estimate)"}</dt><dd><Amount bytes={artifact.bytes} unit={unit} exact /></dd></div>
          <div><dt>FP16 KV cache</dt><dd><Amount bytes={current.logicalKvBytes} unit={unit} exact /></dd></div>
          {current.allocatedKvBytes !== null && <div><dt>Cache allocation</dt><dd><Amount bytes={current.allocatedKvBytes} unit={unit} exact /></dd></div>}
          <div><dt>Context limit</dt><dd>{formatTokens(result.contextCap ?? current.totalTokens)} tokens</dd></div>
          <div><dt>Cache per token</dt><dd>{formatTokens(result.kvBytesPerToken ?? 0)} bytes</dd></div>
          <div><dt>Model and cache subtotal</dt><dd><Amount bytes={current.persistentBytes} unit={unit} exact /></dd></div>
          <div><dt>Host capacity</dt><dd><Amount bytes={hostBytes} unit={unit} exact /></dd></div>
          <div><dt>OS and other apps allowance</dt><dd><Amount bytes={allowanceBytes} unit={unit} exact /></dd></div>
          <div><dt>Planning budget</dt><dd><Amount bytes={budgetBytes} unit={unit} exact /></dd></div>
          <div><dt>Modeled headroom</dt><dd><Amount bytes={current.headroomBytes} unit={unit} exact /></dd></div>
        </dl>
        <p className="memory-muted">{current.allocatedKvBytes === null ? "This estimate uses the FP16 cache size before runtime allocation." : "Cache allocation assumes FP16 and the full token count."}</p>
        {artifact.tensorBytes !== undefined && artifact.shardBytes !== undefined && <p className="memory-muted">
          On-disk model size <Amount bytes={artifact.shardBytes} unit={unit} />. The subtotal uses model tensor bytes.
        </p>}
      </div>
    </details>
    <MemoryObservations observations={result.observations} unit={unit} />
  </>;
}
