import type { ReactNode } from "react";
import type { Check, EnvironmentAlternative, EnvironmentRow, ResolverInput, ResolverResult, TriState } from "@/lib/compute/xcode-environment/types";

const verdictText = {
  true: "Requirements match",
  false: "Incompatible",
  unknown: "Needs verification",
};
const statusMark = { true: "✓", false: "×", unknown: "?" };

const dates = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
export function formatReleaseDate(date: string) {
  return dates.format(new Date(date));
}

export function rowName(row: EnvironmentRow) {
  const xcode = row.release ? `Xcode ${row.release.version}${row.release.build ? ` (${row.release.build})` : ""}` : "";
  const host = row.image ? `${row.image.runsOn} · ${formatReleaseDate(row.image.publishedOn)}` : row.location === "local" ? "Local Mac" : "GitHub Actions";
  return xcode ? `${host} · ${xcode}` : host;
}

function readableRange(detail: string) {
  return detail.replace(/\b(\d+(?:\.\d+)*) up to, but excluding, (\d+(?:\.\d+)*)\b/g, (range, minimum: string, maximum: string) => {
    const [major, minor, patch] = maximum.split(".").map(Number);
    const first = minimum.includes(".") ? minimum : `${minimum}.0`;
    if (patch !== undefined) return range;
    if (minor > 0) return `${first}–${major}.${minor - 1}.x`;
    return major > 1 ? `${first}–${major - 1}.x` : range;
  });
}

function Status({ value }: { value: TriState }) {
  return <span className={`resolver-status resolver-status-${value}`}><span aria-hidden="true">{statusMark[value]}</span>{verdictText[value]}</span>;
}

function Checks({ checks, row }: { checks: readonly Check[]; row: EnvironmentRow }) {
  return <ul className="resolver-check-list">{checks.map((check) =>
    <li key={check.id}>
      <div><strong>{check.label}</strong><Status value={check.state} /></div>
      <p>{check.id === "installed-xcode" && row.bundle && check.state === "true" ? "The released image includes this Xcode installation." : readableRange(check.detail)}</p>
    </li>
  )}</ul>;
}

function RowDetails({ row, intent }: { row: EnvironmentRow; intent: ResolverInput["intent"] }) {
  const checks = row.checks.filter((check) => intent === "test" || check.axis === "build");
  const failed = checks.filter(({ state }) => state === "false");
  const unknown = checks.filter(({ state }) => state === "unknown");
  const passed = checks.filter(({ state }) => state === "true");
  return <details className="resolver-result">
    <summary>
      <span className="resolver-row-heading">{rowName(row)}</span>
      <span className="resolver-row-status"><small>Build</small><Status value={row.build} /></span>
      {intent === "test" && <span className="resolver-row-status"><small>Simulator test</small><Status value={row.test} /></span>}
    </summary>
    <div className="resolver-detail">
      {(failed.length > 0 || unknown.length > 0) && <Checks checks={[...failed, ...unknown]} row={row} />}
      {passed.length > 0 && <details className="resolver-inset tool-disclosure">
        <summary>Passing checks ({passed.length})</summary>
        <Checks checks={passed} row={row} />
      </details>}
      {(row.image || checks.some(({ sources }) => sources.length > 0)) && <details className="resolver-inset tool-disclosure">
        <summary>Sources and version details</summary>
        {row.image && <p>Image <code>{row.image.imageVersion}</code> · {row.image.architecture === "arm64" ? "Apple silicon (arm64)" : "Intel (x64)"}</p>}
        {row.bundle && <p>Bundle <code>{row.bundle.path}</code></p>}
        {checks.filter(({ sources }) => sources.length > 0).map(({ id, label, sources }) => <div key={id}>
          <strong>{label}</strong>
          <ul className="resolver-sources">{sources.map((source, sourceIndex) => <li key={sourceIndex}>
            <a href={source.url} target="_blank" rel="noreferrer">{source.scope}</a>
            <span> · Checked {formatReleaseDate(source.checkedOn)} · {source.completeness === "complete" ? "Complete for this check" : "Partial evidence"}</span>
          </li>)}</ul>
        </div>)}
      </details>}
    </div>
  </details>;
}

function conclusion(row: EnvironmentRow, intent: ResolverInput["intent"]) {
  const checks = row.checks.filter(({ axis }) => intent === "test" || axis === "build");
  const blocker = checks.find(({ state }) => state === "false") ?? checks.find(({ state }) => state === "unknown");
  const nextCheck = blocker && readableRange(blocker.detail);
  if (row.build === "false") return { title: "Build incompatible", detail: nextCheck };
  if (row.build === "unknown") {
    return { title: intent === "test" && row.test === "false" ? "Build needs verification. Simulator test incompatible." : "Build needs verification", detail: nextCheck };
  }
  if (intent === "build") return { title: "Build requirements match", detail: "Run your project on this environment to verify the build." };
  if (row.test === "true") return { title: "Build and simulator requirements match", detail: "Run your project’s tests on this environment to verify the destination." };
  if (row.test === "false") return { title: "Build requirements match", detail: nextCheck };
  if (row.workflow?.iosRuntime && checks.some(({ id, state }) => id === "simulator-image" && state === "true")) {
    return { title: "Build requirements match", detail: `The runner inventory lists iOS ${row.workflow.iosRuntime}. Run the workflow to verify that Xcode ${row.workflow.xcodeVersion} can use it.` };
  }
  return { title: "Build requirements match", detail: nextCheck };
}

export default function ResolverResults({ result, intent, applyAlternative, verification, utilities }: {
  result: ResolverResult;
  intent: ResolverInput["intent"];
  applyAlternative: (alternative: EnvironmentAlternative) => void;
  verification?: ReactNode;
  utilities: ReactNode;
}) {
  if (result.errors.length) return <>
    <div className="resolver-alert" role="alert">
      <strong>Check the resolver inputs</strong>
      <ul>{result.errors.map((error) => <li key={error}>{error}</li>)}</ul>
    </div>
    {utilities}
  </>;
  if (!result.rows.length) return <><p role="status">No environments match these settings.</p>{utilities}</>;
  const outcome = result.selected && conclusion(result.selected, intent);
  const image = result.selected?.image;
  const alternative = result.alternatives[0];
  return <>
    <div className="resolver-verdict tool-result-card">
      <div role="status">
        <h3>{outcome?.title ?? "Compare the documented environments"}</h3>
        {outcome?.detail && <p>{outcome.detail}</p>}
        {image && <p id="resolver-verdict-runner" className="resolver-muted">
          <code>{image.runsOn}</code> · Released <time dateTime={image.publishedOn}>{formatReleaseDate(image.publishedOn)}</time>
          {" · "}<a href={image.inventory.url} target="_blank" rel="noreferrer">
            Inventory checked <time dateTime={image.inventory.checkedOn}>{formatReleaseDate(image.inventory.checkedOn)}</time>
          </a>
        </p>}
      </div>
      {result.selected && intent === "test" && <dl className="resolver-verdict-statuses">
        <div><dt>Build</dt><dd><Status value={result.selected.build} /></dd></div>
        <div><dt>Simulator</dt><dd><Status value={result.selected.test} /></dd></div>
      </dl>}
      {verification}
    </div>
    {utilities}
    {alternative && result.selected?.verdict !== "true" && <section className="resolver-alternative" aria-labelledby="resolver-next-match">
      <div>
        <h3 id="resolver-next-match">Closest documented alternative</h3>
        <p><strong>{rowName(alternative.row)}</strong></p>
        <p>{alternative.why}</p>
      </div>
      <button type="button" className="resolver-button" onClick={() => applyAlternative(alternative)}>Use this alternative</button>
    </section>}
    <section className="resolver-result-list" aria-labelledby="resolver-evidence-heading">
      <h3 id="resolver-evidence-heading">Mac and runner results</h3>
      {result.rows.map((row) => <RowDetails key={row.id} row={row} intent={intent} />)}
    </section>
    {alternative && result.selected?.verdict === "true" && <details className="resolver-quiet">
      <summary>Other documented option</summary>
      <div className="resolver-detail">
        <p><strong>{rowName(alternative.row)}</strong></p>
        <p>{alternative.why}</p>
        <div className="resolver-actions"><button type="button" className="resolver-button" onClick={() => applyAlternative(alternative)}>Use this alternative</button></div>
      </div>
    </details>}
  </>;
}
