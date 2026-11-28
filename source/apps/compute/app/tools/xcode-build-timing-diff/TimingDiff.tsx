"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { compareTimings, EMPTY_COMPARABILITY, EMPTY_RUN_CONTROLS } from "@/lib/compute/xcode-build-timing-diff/model";
import { parseTimingShare, type TimingTransferInput } from "@/lib/compute/xcode-build-timing-diff/transfer";
import { useWorksheetFocus } from "../useWorksheetFocus";
import { readRunControls, TimingControlFields, TimingElapsedField, TimingPairFields, TimingSource, toRunDraft } from "./TimingInputs";
import { TimingOffer, TimingReports } from "./TimingReports";
import TimingResults from "./TimingResults";
import { useTimingRun } from "./useTimingRun";

const DEMO_A = [
  "Build Timing Summary", "CompileC (2 tasks) | 2.000 seconds", "SwiftCompile (4 tasks) | 4.700 seconds",
  "CompileStoryboard (1 task) | 1.200 seconds", "Ld (2 tasks) | 0.860 seconds", "** BUILD SUCCEEDED **",
].join("\n");
const DEMO_B = [
  "Build Timing Summary", "CompileC (3 tasks) | 3.000 seconds", "SwiftCompile (4 tasks) | 3.700 seconds",
  "CompileAssetCatalog (1 task) | 0.820 seconds", "Ld (2 tasks) | 0.860 seconds", "** BUILD SUCCEEDED **",
].join("\n");

export default function TimingDiff() {
  const runA = useTimingRun();
  const runB = useTimingRun();
  const fieldA = useRef<HTMLTextAreaElement>(null);
  const fieldB = useRef<HTMLTextAreaElement>(null);
  const conditions = useRef<HTMLDetailsElement>(null);
  const sampleActive = useRef(false);
  const [draftA, setDraftA] = useState(() => toRunDraft(EMPTY_RUN_CONTROLS));
  const [draftB, setDraftB] = useState(() => toRunDraft(EMPTY_RUN_CONTROLS));
  const [controls, setControls] = useState(EMPTY_COMPARABILITY);
  const [isDemo, setDemo] = useState(false);
  const [incoming, setIncoming] = useState<TimingTransferInput | "invalid" | null>(null);
  const [shared, setShared] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [editing, setEditing] = useState({ A: false, B: false });
  const [showComparison, setShowComparison] = useState(false);
  const [editedInput, setEditedInput] = useState(false);
  const baseline = runA.summary;
  const candidate = runB.summary;
  const worksheetFocus = useWorksheetFocus(fieldA, fieldB, Boolean(baseline && candidate));
  const clearA = runA.clear;
  const clearB = runB.clear;
  const terminateA = runA.terminate;
  const terminateB = runB.terminate;

  const clearInputs = useCallback(() => {
    if (fieldA.current) fieldA.current.value = "";
    if (fieldB.current) fieldB.current.value = "";
  }, []);

  const resetWorksheet = useCallback(() => {
    sampleActive.current = false;
    clearInputs();
    clearA();
    clearB();
    setDraftA(toRunDraft(EMPTY_RUN_CONTROLS));
    setDraftB(toRunDraft(EMPTY_RUN_CONTROLS));
    setControls(EMPTY_COMPARABILITY);
    setDemo(false);
    setShared(false);
    setIncoming(null);
    setEditing({ A: false, B: false });
    setShowComparison(false);
    setEditedInput(false);
  }, [clearA, clearB, clearInputs]);

  useEffect(() => {
    let active = true;
    function readShare() {
      if (!active || !location.hash.startsWith("#timing=")) return;
      try { setIncoming(parseTimingShare(location.hash).input); }
      catch { setIncoming("invalid"); }
    }
    const leaving = () => {
      // Clear raw entry and pending worker data immediately, including before a bfcache snapshot.
      clearInputs();
      terminateA();
      terminateB();
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) {
        resetWorksheet();
        setAnnouncement("Worksheet cleared when you left the page.");
      }
    };
    queueMicrotask(readShare);
    window.addEventListener("hashchange", readShare);
    window.addEventListener("pagehide", leaving);
    window.addEventListener("pageshow", restored);
    return () => {
      active = false;
      window.removeEventListener("hashchange", readShare);
      window.removeEventListener("pagehide", leaving);
      window.removeEventListener("pageshow", restored);
    };
  }, [clearInputs, resetWorksheet, terminateA, terminateB]);

  function removeShareFragment() {
    if (location.hash.startsWith("#timing=")) history.replaceState(history.state, "", location.pathname);
    setIncoming(null);
  }

  function clearWorksheet() {
    resetWorksheet();
    removeShareFragment();
    setAnnouncement("Worksheet cleared.");
    worksheetFocus.focusInput("A");
  }

  function acceptRun(side: "A" | "B", origin: Element | null) {
    if (sampleActive.current) {
      sampleActive.current = false;
      const otherRun = side === "A" ? runB : runA;
      const setOtherDraft = side === "A" ? setDraftB : setDraftA;
      otherRun.discardSummary();
      setOtherDraft(toRunDraft(EMPTY_RUN_CONTROLS));
      setShowComparison(false);
    }
    removeShareFragment();
    setShared(false);
    setDemo(false);
    setAnnouncement("");
    setEditing((current) => ({ ...current, [side]: false }));
    setControls(EMPTY_COMPARABILITY);
    (side === "A" ? setDraftA : setDraftB)(toRunDraft(EMPTY_RUN_CONTROLS));
    worksheetFocus.showResult(origin);
  }

  function editRun(side: "A" | "B") {
    setEditing((current) => ({ ...current, [side]: true }));
    worksheetFocus.focusInput(side);
  }

  function addComparison() {
    setShowComparison(true);
    worksheetFocus.focusInput("B");
  }

  function openElapsed(side: "A" | "B") {
    const details = conditions.current;
    if (!details) return;
    details.open = true;
    details.querySelector<HTMLInputElement>("#timing-elapsed-input-" + side)?.focus();
  }

  function loadDemo() {
    resetWorksheet();
    removeShareFragment();
    setAnnouncement("");
    sampleActive.current = true;
    setDemo(true);
    runA.ingest({ text: DEMO_A });
    runB.ingest({ text: DEMO_B });
    worksheetFocus.showResult(document.activeElement, true);
  }

  function loadShare() {
    if (!incoming || incoming === "invalid") return;
    resetWorksheet();
    removeShareFragment();
    setAnnouncement("");
    setShared(true);
    sampleActive.current = incoming.source === "synthetic";
    setDemo(incoming.source === "synthetic");
    runA.loadRows(incoming.baseline.rows);
    setDraftA(toRunDraft(incoming.baseline.controls));
    if (incoming.candidate) {
      runB.loadRows(incoming.candidate.rows);
      setDraftB(toRunDraft(incoming.candidate.controls));
    }
    setControls(incoming.comparability);
    worksheetFocus.showResult();
  }

  const baselineControls = readRunControls(draftA);
  const candidateControls = readRunControls(draftB);
  const comparison = baseline && compareTimings(baseline.rows, candidate?.rows ?? null, baselineControls, candidateControls, controls,
    baseline.completeness === "complete" && candidate?.completeness === "complete");
  const comparisonVisible = showComparison || editing.B || candidate !== null || runB.attempt.phase !== "idle";
  const hasEntry = editedInput || Boolean(baseline || candidate) || runA.attempt.phase !== "idle" || runB.attempt.phase !== "idle";
  const canTryExample = !isDemo && !hasEntry && (incoming === null || incoming === "invalid");
  const canReset = !isDemo && hasEntry;
  const report: TimingTransferInput | null = baseline && {
    baseline: { rows: baseline.rows, controls: baseline.completeness === "complete" ? baselineControls : { ...baselineControls, elapsedMicros: null } },
    candidate: candidate && { rows: candidate.rows, controls: candidate.completeness === "complete" ? candidateControls : { ...candidateControls, elapsedMicros: null } },
    comparability: controls,
    ...(isDemo ? { source: "synthetic" as const } : {}),
  };

  let status = announcement;
  if (runA.attempt.phase === "reading" || runB.attempt.phase === "reading") status = "Reading timing summary.";
  else if (runA.attempt.phase === "choose" || runB.attempt.phase === "choose") status = "Choose a timing summary block.";
  else if (comparison && comparison.hasCandidate) status = "Timing comparison ready. " + comparison.rows.length + " operations.";
  else if (comparison) status = "Build A timing summary ready. " + comparison.rows.length + " operations.";
  else if (candidate) status = "Build B summary ready. Load Build A for comparison.";

  return <div className="timing-workspace">
    <p className="timing-sr-only" id="timing-status" role="status" aria-live="polite" aria-atomic="true">{status}</p>
    {incoming === "invalid" && <p className="timing-error" role="alert">This share link is invalid or uses an unsupported version.</p>}
    {incoming && incoming !== "invalid" && <div className="timing-panel timing-shared">
      <p>This link contains {incoming.source === "synthetic" ? "example data" : incoming.candidate ? "two aggregate summaries" : "one aggregate summary"}.</p>
      <button type="button" className="timing-button timing-strong" onClick={loadShare}>Open shared comparison</button>
    </div>}
    <div className="timing-source-grid">
      <TimingSource label="A" field={fieldA} run={runA} editing={editing.A} onEdit={() => editRun("A")}
        onCancel={() => setEditing((current) => ({ ...current, A: false }))} onAccepted={(origin) => acceptRun("A", origin)} onInput={() => setEditedInput(true)} />
      {comparisonVisible && <TimingSource label="B" field={fieldB} run={runB} editing={editing.B} onEdit={() => editRun("B")}
        onCancel={() => setEditing((current) => ({ ...current, B: false }))} onAccepted={(origin) => acceptRun("B", origin)} onInput={() => setEditedInput(true)} />}
    </div>
    <div className="timing-workspace-toolbar">
      <div className="timing-actions">
        {!comparisonVisible && <button type="button" className="timing-button timing-quiet" onClick={addComparison}>Add comparison</button>}
        {canTryExample && <button type="button" className="timing-button tool-example-button" onClick={loadDemo}>Try an example</button>}
        {canReset && <button type="button" className="timing-button tool-reset-button" onClick={clearWorksheet}>Reset</button>}
      </div>
      <p className="tool-local-note">Processed in your browser</p>
    </div>
    {shared && !isDemo && <p className="timing-origin">Shared aggregates · Source summaries are unavailable</p>}
    {!baseline && candidate && <p>Build B is ready. Add a baseline in Build A to compare the runs.</p>}
    {comparison && report && <>
      <TimingResults comparison={comparison} reports={<TimingReports key={JSON.stringify(report)} input={report} />} resultHeading={worksheetFocus.result} onClearSample={isDemo ? clearWorksheet : undefined}
        openElapsed={openElapsed} conditions={<details ref={conditions} className="timing-context" key={candidate ? "pair" : "single"}>
          <summary>Build conditions and elapsed time</summary>
          <p>Enter elapsed time only if you measured it independently from start to finish.</p>
          <fieldset className="timing-control-grid timing-elapsed-grid">
            <legend>Measured elapsed time</legend>
            <TimingElapsedField label="A" elapsed={draftA.elapsed} update={(elapsed) => setDraftA((draft) => ({ ...draft, elapsed }))} />
            {candidate && <TimingElapsedField label="B" elapsed={draftB.elapsed} update={(elapsed) => setDraftB((draft) => ({ ...draft, elapsed }))} />}
          </fieldset>
          <div className="timing-source-grid">
            <TimingControlFields label="A" draft={draftA} update={setDraftA} />
            {candidate && <TimingControlFields label="B" draft={draftB} update={setDraftB} />}
          </div>
          {candidate && <TimingPairFields value={controls} update={setControls} />}
          {(baseline.completeness === "partial" || candidate?.completeness === "partial") &&
            <p>The worksheet labels partial summaries. Their elapsed readings stay out of reports.</p>}
        </details>} />
      {!isDemo && candidate && <TimingOffer />}
    </>}
  </div>;
}
