"use client";

import { useRef, useState } from "react";
import { reviewedTimingTerms, timingOfferLink, timingOfferMemory } from "@/lib/compute/xcode-build-timing-diff/offer";
import { encodeTimingJson, prepareTimingShare, timingCsv, timingMarkdown, type TimingTransferInput } from "@/lib/compute/xcode-build-timing-diff/transfer";

function download(contents: string, mimeType: string, extension: string) {
  const blob = URL.createObjectURL(new Blob([contents], { type: mimeType }));
  const link = document.createElement("a");
  link.href = blob;
  link.download = "xcode-build-timing." + extension;
  link.click();
  setTimeout(() => URL.revokeObjectURL(blob), 0);
}

export function TimingReports({ input }: { input: TimingTransferInput }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [manualCopy, setManualCopy] = useState<"markdown" | "share" | null>(null);
  const manualField = useRef<HTMLTextAreaElement>(null);
  let share: ReturnType<typeof prepareTimingShare> | null = null;
  if (previewOpen) {
    try { share = prepareTimingShare(input); } catch { /* A report can still be exported. */ }
  }
  const shareUrl = share ? window.location.origin + window.location.pathname + share.fragment : "";

  async function copy(kind: "markdown" | "share") {
    try {
      await navigator.clipboard.writeText(kind === "markdown" ? timingMarkdown(input) : shareUrl);
      setManualCopy(null);
      setMessage(kind === "markdown" ? "Markdown copied." : "Share link copied.");
    } catch {
      setManualCopy(kind);
      setMessage("Select the text below, then use your device’s Copy command.");
      requestAnimationFrame(() => { manualField.current?.focus(); manualField.current?.select(); });
    }
  }

  function save(format: "json" | "markdown" | "csv") {
    try {
      if (format === "json") download(encodeTimingJson(input), "application/json", "json");
      if (format === "markdown") download(timingMarkdown(input), "text/markdown; charset=utf-8", "md");
      if (format === "csv") download(timingCsv(input), "text/csv; charset=utf-8", "csv");
      setMessage("Download started.");
    } catch {
      setMessage("Export failed. Try a new comparison.");
    }
  }

  return <section className="timing-report" aria-labelledby="timing-report-title">
    <h3 className="timing-sr-only" id="timing-report-title">Save or share</h3>
    <div className="timing-actions timing-report-actions">
      <button type="button" onClick={() => void copy("markdown")} className="timing-button timing-strong">Copy Markdown for PR</button>
      <details className="timing-downloads tool-export">
        <summary>Export</summary>
        <div className="timing-export-options">
          <p>Reports include operation names, durations, task counts, and entered conditions. Custom operations appear as Other.</p>
          <div className="timing-actions">
            <button type="button" onClick={() => save("json")} className="timing-button">Download JSON</button>
            <button type="button" onClick={() => save("markdown")} className="timing-button">Download Markdown</button>
            <button type="button" onClick={() => save("csv")} className="timing-button">Download CSV</button>
            <button type="button" onClick={() => { setPreviewOpen(!previewOpen); setManualCopy(null); setMessage(""); }}
              className="timing-button" aria-expanded={previewOpen} aria-controls="timing-share-preview">{previewOpen ? "Close share preview" : "Preview share link"}</button>
          </div>
          {previewOpen && <div className="timing-share" id="timing-share-preview">
            {share ? <>
              <h3>What the link includes</h3>
              <p>Anyone with the link can read the aggregate data shown below.</p>
              <label className="timing-field">
                <span>Share data preview</span>
                <textarea rows={7} readOnly value={JSON.stringify(share.payload, null, 2)} />
              </label>
              <button type="button" className="timing-button timing-strong" onClick={() => void copy("share")}>Copy share link</button>
            </> : <p>The comparison is too large for a share link. Download a report instead.</p>}
          </div>}
        </div>
      </details>
    </div>
    <p role="status">{message}</p>
    {(manualCopy === "markdown" || manualCopy === "share" && shareUrl) && <label className="timing-field timing-copy-fallback">
      <span>{manualCopy === "markdown" ? "Markdown to copy" : "Share link to copy"}</span>
      <textarea ref={manualField} readOnly rows={4} value={manualCopy === "markdown" ? timingMarkdown(input) : shareUrl} />
    </label>}
  </section>;
}

export function TimingOffer() {
  const [intent, setIntent] = useState(false);
  const [review, setReview] = useState(false);
  const [minimumMemory, setMinimumMemory] = useState("");
  const [termCode, setTermCode] = useState("");
  const link = timingOfferLink({ intent, minimumMemory, termCode, requestsReview: review });
  return <details className="timing-offer">
    <summary>Choose where to run your follow-up</summary>
    <p>Repeat the experiment on your current Mac, use a second Mac you already have access to, or compare with a Mac build host your team can configure to the same settings.</p>
    {reviewedTimingTerms.length > 0 && <label className="timing-check">
      <input type="checkbox" checked={intent} onChange={(event) => setIntent(event.currentTarget.checked)} />
      I plan to run a matched Xcode development or test build on another Mac.
    </label>}
    {intent && <div className="timing-offer-fields">
      <p>OtterCo’s early-access configuration is a dedicated Mac Studio M5 Ultra with {timingOfferMemory} unified memory. Xcode and macOS compatibility, capacity, and start date need review.</p>
      <label className="timing-field">
        <span>Minimum unified memory in GB, if known</span>
        <input type="text" inputMode="numeric" autoComplete="off" maxLength={4} value={minimumMemory} onChange={(event) => setMinimumMemory(event.currentTarget.value)} />
      </label>
      <label className="timing-field">
        <span>Full commitment you would consider</span>
        <select value={termCode} onChange={(event) => setTermCode(event.currentTarget.value)}>
          <option value="">Select a term</option>
          {reviewedTimingTerms.map((term) => <option value={term.code} key={term.code}>{term.length} · {term.total} total before tax</option>)}
        </select>
      </label>
      {reviewedTimingTerms.filter((term) => term.code === termCode).map((term) => <p key={term.code}>{term.paymentTiming}</p>)}
      <label className="timing-check">
        <input type="checkbox" checked={review} onChange={(event) => setReview(event.currentTarget.checked)} />
        I want OtterCo to review whether this configuration supports my test.
      </label>
      {link && <p>Compare this build on a dedicated Mac. <a href={link} rel="noreferrer">Explore Xcode development and testing early access.</a></p>}
    </div>}
  </details>;
}
