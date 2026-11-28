"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { compareBenchmarks } from "@/lib/compute/mac-llm-benchmark-compare/comparison";
import { FACTOR_IDS, FACTOR_LABELS, isFactorId, type BenchEvidence, type BenchRun, type FactorId } from "@/lib/compute/mac-llm-benchmark-compare/model";
import { makeBenchmarkReport, parseBenchmarkShare, type BenchmarkIssueReport } from "@/lib/compute/mac-llm-benchmark-compare/transfer";
import { useWorksheetFocus } from "../useWorksheetFocus";
import { applyBenchDraft, BenchmarkEvidence, EMPTY_BENCH_DRAFT } from "./BenchmarkEvidence";
import { BenchmarkInput, type RunRecord } from "./BenchmarkInputs";
import { BenchmarkOffer, BenchmarkReports, SharedBenchmarkReport } from "./BenchmarkReports";
import { BenchmarkResults, displayChange } from "./BenchmarkResults";
import { useBenchImport } from "./useBenchImport";

const demoEvidence: BenchEvidence = {
  artifactDigest: "a".repeat(64), artifactRevision: "a".repeat(40), quantization: "q4_k_m",
  runtime: "llama.cpp", runtimeBuild: "8e23278", backend: "metal", chip: "Apple M4", chipBin: "10c/10g", memoryBytes: 24 * 2 ** 30,
  os: "15.6.1", protocol: "fresh-process", cacheState: "warm", powerState: "plugged-default", gpuOffload: 22, cacheKey: "f16",
  cacheValue: "f16", attention: false, threads: 4, batch: 512, microBatch: 128, extraControls: "reviewed-defaults",
};
const demoWorkload = { prompt: 0, generation: 128, depth: 512 };
const demoA: RunRecord[] = [{ row: 1, run: { workload: demoWorkload, throughput: { kind: "samples", samples: [19, 20, 20, 20, 21] }, evidence: demoEvidence } }];
const demoB: RunRecord[] = [{ row: 1, run: { workload: demoWorkload, throughput: { kind: "samples", samples: [23, 24, 24, 24, 25] }, evidence: { ...demoEvidence, threads: 6 } } }];

function sameWorkload(a: BenchRun, b: BenchRun) {
  return a.workload.depth !== null && a.workload.depth === b.workload.depth && a.workload.prompt === b.workload.prompt &&
    a.workload.generation === b.workload.generation && a.throughput.kind === b.throughput.kind;
}

export default function BenchmarkComparator() {
  const importerA = useBenchImport();
  const importerB = useBenchImport();
  const fieldA = useRef<HTMLTextAreaElement>(null);
  const fieldB = useRef<HTMLTextAreaElement>(null);
  const [selectedA, setSelectedA] = useState<number | null>(null);
  const [selectedB, setSelectedB] = useState<number | null>(null);
  const [draftA, setDraftA] = useState(EMPTY_BENCH_DRAFT);
  const [draftB, setDraftB] = useState(EMPTY_BENCH_DRAFT);
  const [factor, setFactor] = useState<FactorId>("build");
  const [demo, setDemo] = useState(false);
  const [incoming, setIncoming] = useState<BenchmarkIssueReport | "invalid" | null>(null);
  const [shared, setShared] = useState<BenchmarkIssueReport | null>(null);
  const hasExampleOrSharedReport = useRef(false);
  const [announcement, setAnnouncement] = useState("");
  const [editing, setEditing] = useState({ A: false, B: false });
  const [showComparison, setShowComparison] = useState(false);
  const [editedInput, setEditedInput] = useState(false);
  const worksheetFocus = useWorksheetFocus(fieldA, fieldB);
  const clearA = importerA.clear;
  const clearB = importerB.clear;
  const endA = importerA.terminate;
  const endB = importerB.terminate;

  const clearText = useCallback((side?: "A" | "B") => {
    if (side !== "B" && fieldA.current) fieldA.current.value = "";
    if (side !== "A" && fieldB.current) fieldB.current.value = "";
  }, []);

  const reset = useCallback(() => {
    hasExampleOrSharedReport.current = false;
    clearText();
    clearA();
    clearB();
    setSelectedA(null);
    setSelectedB(null);
    setDraftA(EMPTY_BENCH_DRAFT);
    setDraftB(EMPTY_BENCH_DRAFT);
    setFactor("build");
    setDemo(false);
    setShared(null);
    setIncoming(null);
    setEditing({ A: false, B: false });
    setShowComparison(false);
    setEditedInput(false);
  }, [clearA, clearB, clearText]);

  useEffect(() => {
    let active = true;
    function inspectFragment() {
      if (!active || !location.hash.startsWith("#bench=")) return;
      try { setIncoming(parseBenchmarkShare(location.hash)); }
      catch { setIncoming("invalid"); }
    }
    function leaving() {
      clearText();
      endA();
      endB();
    }
    function returned(event: PageTransitionEvent) {
      if (event.persisted) {
        reset();
        setAnnouncement("Worksheet cleared when you left the page.");
      }
    }
    queueMicrotask(inspectFragment);
    window.addEventListener("hashchange", inspectFragment);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("pageshow", returned);
    return () => {
      active = false;
      window.removeEventListener("hashchange", inspectFragment);
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("pageshow", returned);
    };
  }, [clearText, endA, endB, reset]);

  function clearFragment() {
    if (location.hash.startsWith("#bench=")) history.replaceState(history.state, "", location.pathname);
    setIncoming(null);
  }

  function clearWorksheet() {
    reset();
    clearFragment();
    setAnnouncement("Worksheet cleared.");
    worksheetFocus.focusInput("A");
  }

  function chooseRow(side: "A" | "B", row: number | null) {
    if (side === "A") {
      setSelectedA(row);
      setDraftA(EMPTY_BENCH_DRAFT);
    } else {
      setSelectedB(row);
      setDraftB(EMPTY_BENCH_DRAFT);
    }
  }

  function acceptRun(side: "A" | "B", origin: Element | null) {
    if (hasExampleOrSharedReport.current) {
      // A real import starts a real worksheet. Keep the example or shared report through failed attempts.
      hasExampleOrSharedReport.current = false;
      setDemo(false);
      setShared(null);
      setFactor("build");
    }
    clearText(side);
    setEditing((current) => ({ ...current, [side]: false }));
    chooseRow(side, null);
    clearFragment();
    setAnnouncement("");
    if (side === "A" || rowA && !demo) worksheetFocus.showResult(origin);
  }

  function editRun(side: "A" | "B") {
    setEditing((current) => ({ ...current, [side]: true }));
    worksheetFocus.focusInput(side);
  }

  function cancelRun(side: "A" | "B") {
    clearText(side);
    setEditing((current) => ({ ...current, [side]: false }));
  }

  function addComparison() {
    setShowComparison(true);
    worksheetFocus.focusInput("B");
  }

  function loadDemo() {
    reset();
    clearFragment();
    hasExampleOrSharedReport.current = true;
    setFactor("threads");
    setAnnouncement("");
    setDemo(true);
    worksheetFocus.showResult();
  }

  function openShare() {
    if (!incoming || incoming === "invalid") return;
    reset();
    hasExampleOrSharedReport.current = true;
    clearFragment();
    setShared(incoming);
    setAnnouncement("Shared aggregate report ready.");
    worksheetFocus.showResult();
  }

  const rowsA = demo ? demoA : importerA.accepted?.rows ?? [];
  const rowsB = demo ? demoB : importerB.accepted?.rows ?? [];
  const rowA = rowsA.find(({ row }) => row === selectedA) ?? rowsA[0];
  const rowB = rowsB.find(({ row }) => row === selectedB) ?? rowsB[0];
  const a = rowA ? applyBenchDraft(rowA.run, draftA) : null;
  const b = rowB ? applyBenchDraft(rowB.run, draftB) : null;
  const compared = a ? compareBenchmarks(a, b, factor) : null;
  const comparisonVisible = showComparison || editing.B || Boolean(b) || importerB.attempt.phase !== "idle";
  const sampleReport = demo || shared?.source === "synthetic";
  const hasEntry = editedInput || Boolean(a || b || shared) || importerA.attempt.phase !== "idle" || importerB.attempt.phase !== "idle";
  const canTryExample = !sampleReport && !hasEntry && (incoming === null || incoming === "invalid");
  const canReset = !sampleReport && hasEntry;
  const aligned = a && b && !sameWorkload(a, b) ? rowsB.filter(({ run }) => sameWorkload(a, run)) : [];
  let report = shared;
  if (a && compared) {
    try { report = makeBenchmarkReport(a, b, compared, demo ? { source: "synthetic" } : {}); }
    catch { report = null; }
  }
  let status = announcement;
  if (importerA.attempt.phase === "loading" || importerB.attempt.phase === "loading") status = "Reading benchmark output.";
  else if (b && compared) status = "Benchmark comparison ready. " + (compared.deltaPercent === null ? "Review the run conditions." : "Throughput change " + displayChange(compared.deltaPercent) + ".");
  else if (a) status = "Run A benchmark summary ready.";
  else if (b) status = "Run B is ready. Add a baseline in Run A.";
  const reportActions = report && <BenchmarkReports key={JSON.stringify(report)} report={report} />;

  return <div className="bench-workspace">
    <p className="bench-sr-only" id="bench-status" role="status" aria-live="polite" aria-atomic="true">{status}</p>
    {incoming === "invalid" && <p className="bench-error" role="alert">This share link is invalid or uses an unsupported report version.</p>}
    {incoming && incoming !== "invalid" && <section className="bench-panel">
      <h2>Open a shared comparison</h2>
      <p>This link contains {incoming.source === "synthetic" ? "example data" : "aggregate statistics and selected controls"}.</p>
      <div><button type="button" className="bench-button bench-primary" onClick={openShare}>Open shared report</button></div>
    </section>}
    {(!shared || comparisonVisible) && <div className="bench-grid">
      <BenchmarkInput side="A" field={fieldA} importer={importerA} rows={rowsA} selected={rowA?.row ?? null} update={(row) => chooseRow("A", row)}
        editing={editing.A} onEdit={() => editRun("A")} onCancel={() => cancelRun("A")} onAccepted={(origin) => acceptRun("A", origin)} onInput={() => setEditedInput(true)} />
      {comparisonVisible && <BenchmarkInput side="B" field={fieldB} importer={importerB} rows={rowsB} selected={rowB?.row ?? null} update={(row) => chooseRow("B", row)}
        editing={editing.B} onEdit={() => editRun("B")} onCancel={() => cancelRun("B")} onAccepted={(origin) => acceptRun("B", origin)} onInput={() => setEditedInput(true)} />}
    </div>}
    <div className="bench-workspace-header">
      <div className="bench-actions">
        {!comparisonVisible && <button type="button" className="bench-button bench-quiet" onClick={addComparison}>Add comparison</button>}
        {canTryExample && <button type="button" className="bench-button tool-example-button" onClick={loadDemo}>Try an example</button>}
        {canReset && <button type="button" className="bench-button tool-reset-button" onClick={clearWorksheet}>Reset</button>}
      </div>
      <p className="tool-local-note">Processed in your browser</p>
    </div>
    {shared && <SharedBenchmarkReport report={shared} actions={reportActions} resultHeading={worksheetFocus.result} onClearSample={sampleReport ? clearWorksheet : undefined} />}
    {!a && b && <p className="bench-notice">Run B is ready. Add a baseline in Run A to compare the rows.</p>}
    {a && compared && <>
      <BenchmarkResults a={a} b={b} comparison={compared} resultHeading={worksheetFocus.result} onClearSample={demo ? clearWorksheet : undefined} onFactorChange={setFactor} actions={reportActions} controls={b && <div className="bench-factor">
        <label className="bench-field"><span>Factor you intended to test</span>
          <select value={factor} onChange={(event) => {
            const next = event.currentTarget.value;
            if (isFactorId(next)) setFactor(next);
          }}>
            {FACTOR_IDS.map((factor) => <option value={factor} key={factor}>{FACTOR_LABELS[factor]}</option>)}
          </select>
        </label>
        {aligned.length === 1 && <div><button type="button" className="bench-button" onClick={() => chooseRow("B", aligned[0].row)}>Align Run B to the baseline workload</button></div>}
      </div>} />
      {!demo && <p className="bench-muted">Use your capture notes to fill in missing details. Choose a run protocol if you used default scheduling priority and zero benchmark delay.</p>}
      <div className="bench-grid">
        <BenchmarkEvidence side="A" run={rowA.run} draft={draftA} update={setDraftA} example={demo} />
        {rowB && <BenchmarkEvidence side="B" run={rowB.run} draft={draftB} update={setDraftB} example={demo} />}
      </div>
      {!report && <p className="bench-error" role="status">This comparison could not be formatted for export. Check the selected rows.</p>}
    </>}
    {a && !demo && <BenchmarkOffer />}
  </div>;
}
