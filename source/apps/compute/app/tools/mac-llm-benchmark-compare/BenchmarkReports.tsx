"use client";

import { useRef, useState, type ReactNode, type RefObject } from "react";
import { FACTOR_LABELS } from "@/lib/compute/mac-llm-benchmark-compare/model";
import { benchmarkOfferLink, benchmarkOfferMemory, benchmarkTerms } from "@/lib/compute/mac-llm-benchmark-compare/offer";
import {
  benchmarkCsv, benchmarkMarkdown, encodeBenchmarkJson, prepareBenchmarkShare, type BenchmarkIssueReport,
} from "@/lib/compute/mac-llm-benchmark-compare/transfer";
import { SampleData } from "../ToolShell";
import { workloadLabels } from "./BenchmarkInputs";
import { displayChange, displayRate } from "./BenchmarkResults";

function download(contents: string, mimeType: string, extension: string) {
  const blob = URL.createObjectURL(new Blob([contents], { type: mimeType }));
  const link = document.createElement("a");
  link.href = blob;
  link.download = "mac-llm-benchmark-comparison." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(blob), 0);
}

export function BenchmarkReports({ report }: { report: BenchmarkIssueReport }) {
  const [preview, setPreview] = useState(false);
  const [message, setMessage] = useState("");
  const [manualCopy, setManualCopy] = useState<"markdown" | "link" | null>(null);
  const manualField = useRef<HTMLTextAreaElement>(null);
  let share: ReturnType<typeof prepareBenchmarkShare> | null = null;
  if (preview) {
    try { share = prepareBenchmarkShare(report); } catch { /* The local report is still available. */ }
  }
  const shareUrl = share ? window.location.origin + window.location.pathname + share.fragment : "";

  async function copy(kind: "markdown" | "link") {
    try {
      await navigator.clipboard.writeText(kind === "markdown" ? benchmarkMarkdown(report) : shareUrl);
      setManualCopy(null);
      setMessage(kind === "markdown" ? "Comparison copied as Markdown." : "Share link copied.");
    } catch {
      setManualCopy(kind);
      setMessage("Use your device’s Copy command on the selected text below.");
      requestAnimationFrame(() => { manualField.current?.focus(); manualField.current?.select(); });
    }
  }

  function save(format: "json" | "markdown" | "csv") {
    try {
      if (format === "json") download(encodeBenchmarkJson(report), "application/json", "json");
      if (format === "markdown") download(benchmarkMarkdown(report), "text/markdown; charset=utf-8", "md");
      if (format === "csv") download(benchmarkCsv(report), "text/csv; charset=utf-8", "csv");
      setMessage("Download started.");
    } catch {
      setMessage("Export failed. Try a new comparison.");
    }
  }

  return <section className="bench-report" aria-labelledby="bench-report-title">
    <h3 className="bench-sr-only" id="bench-report-title">Save or share</h3>
    <div className="bench-actions bench-report-actions">
      <button type="button" className="bench-button bench-primary" onClick={() => void copy("markdown")}>Copy comparison for an issue</button>
      <details className="bench-downloads tool-export">
        <summary>Export</summary>
        <div className="bench-export-options">
          <p className="bench-muted">Reports include aggregate statistics, selected settings, and condition checks.</p>
          <div className="bench-actions">
            <button type="button" className="bench-button" onClick={() => save("json")}>Download JSON</button>
            <button type="button" className="bench-button" onClick={() => save("markdown")}>Download Markdown</button>
            <button type="button" className="bench-button" onClick={() => save("csv")}>Download CSV</button>
            <button type="button" className="bench-button" aria-expanded={preview} aria-controls="bench-share-preview"
              onClick={() => { setPreview(!preview); setManualCopy(null); setMessage(""); }}>{preview ? "Close share preview" : "Preview share link"}</button>
          </div>
          {preview && <div className="bench-share-preview" id="bench-share-preview">
            {share ? <>
              <h3>What the link includes</h3>
              <p className="bench-muted">Anyone with the link can read the fields shown below.</p>
              <label className="bench-field"><span>Share data preview</span><textarea rows={7} value={JSON.stringify(share.payload, null, 2)} readOnly /></label>
              <button type="button" className="bench-button bench-primary" onClick={() => void copy("link")}>Copy share link</button>
            </> : <p>This report is too large for a link. Download the JSON report instead.</p>}
          </div>}
        </div>
      </details>
    </div>
    <p role="status">{message}</p>
    {(manualCopy === "markdown" || manualCopy === "link" && shareUrl) && <label className="bench-field bench-copy-fallback">
      <span>{manualCopy === "markdown" ? "Markdown to copy" : "Share link to copy"}</span>
      <textarea ref={manualField} readOnly rows={4} value={manualCopy === "markdown" ? benchmarkMarkdown(report) : shareUrl} />
    </label>}
  </section>;
}

export function SharedBenchmarkReport({ report, actions, onClearSample, resultHeading }: {
  report: BenchmarkIssueReport;
  actions: ReactNode;
  onClearSample?: () => void;
  resultHeading: RefObject<HTMLHeadingElement | null>;
}) {
  const rows = report.b ? [report.a, report.b] : [report.a];
  return <section className="bench-panel tool-result-card" aria-labelledby="bench-shared-title">
    <div className="bench-result-title">
      <h2 id="bench-shared-title" ref={resultHeading} tabIndex={-1}>Shared aggregate report</h2>
      {onClearSample && <SampleData onClear={onClearSample} />}
    </div>
    {report.source !== "synthetic" && <p className="bench-muted">The sender shared a summary of selected measurements and controls. Evaluating those controls again requires the original captures.</p>}
    {report.b && <p>Recorded factor <strong>{FACTOR_LABELS[report.factor]}</strong></p>}
    <dl className="bench-shared-rates">{rows.map(({ workload, throughput }, index) => <div key={index}>
      <dt>Run {index === 0 ? "A" : "B"} · {workloadLabels[workload.kind]}</dt>
      <dd>{throughput.statistic === "invalid" ? "Unavailable" : displayRate(throughput.tokensPerSecond) + (throughput.statistic === "median" ? " median" : " upstream mean")}</dd>
    </div>)}</dl>
    {report.deltaPercent !== null && <p><strong>{displayChange(report.deltaPercent)}</strong> reported throughput change</p>}
    {actions}
    <details className="bench-condition-details"><summary>Read the issue report</summary><pre>{benchmarkMarkdown(report)}</pre></details>
  </section>;
}

export function BenchmarkOffer() {
  const [developmentTest, setDevelopmentTest] = useState(false);
  const [asksForReview, setAsksForReview] = useState(false);
  const [minimumMemoryGb, setMinimumMemoryGb] = useState("");
  const [termCode, setTermCode] = useState("");
  const link = benchmarkOfferLink({ developmentTest, minimumMemoryGb, termCode, asksForReview });
  return <details className="bench-offer">
    <summary>Choose where to repeat the test</summary>
    <p className="bench-muted">Use your current Mac for a build or settings change. For a hardware test, use a second Mac you can borrow or a Mac host you can configure to match the recorded conditions.</p>
    {benchmarkTerms.length > 0 && <label className="bench-check">
      <input type="checkbox" checked={developmentTest} onChange={(event) => setDevelopmentTest(event.currentTarget.checked)} />I need a second Mac for a development test.
    </label>}
    {developmentTest && <div className="bench-offer-fields">
      <p>OtterCo’s early-access configuration is a dedicated Mac Studio M5 Ultra with {benchmarkOfferMemory} of unified memory. Workload fit, compatibility, capacity, and start date need review.</p>
      <label className="bench-field"><span>Known minimum unified memory (GB)</span>
        <input inputMode="numeric" autoComplete="off" maxLength={4} value={minimumMemoryGb} onChange={(event) => setMinimumMemoryGb(event.currentTarget.value)} />
      </label>
      <label className="bench-field"><span>Full commitment you would consider</span>
        <select value={termCode} onChange={(event) => setTermCode(event.currentTarget.value)}>
          <option value="">Select a term</option>
          {benchmarkTerms.map((term) => <option key={term.code} value={term.code}>{term.length} · {term.total} total before tax</option>)}
        </select>
      </label>
      {benchmarkTerms.filter((term) => term.code === termCode).map((term) => <p key={term.code}>{term.paymentTiming}</p>)}
      <label className="bench-check"><input type="checkbox" checked={asksForReview} onChange={(event) => setAsksForReview(event.currentTarget.checked)} />
        I want OtterCo to review whether this configuration supports my development test.
      </label>
      {link && <p><a href={link} rel="noreferrer">Explore dedicated Mac Studio early access for a repeatable development test</a></p>}
    </div>}
  </details>;
}
