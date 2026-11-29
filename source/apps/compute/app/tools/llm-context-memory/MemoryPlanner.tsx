"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { LLM_MEMORY_SNAPSHOT, LLM_MEMORY_SNAPSHOT_HISTORY } from "@/lib/compute/llm-context-memory/catalog";
import { calculateMemoryPlan } from "@/lib/compute/llm-context-memory/engine";
import { LLM_MEMORY_PATH } from "@/lib/compute/llm-context-memory/route";
import { CUSTOM_DENSE_MODEL_ID, type ExperimentManifest, type LogicalContextEstimate, type PlannerInput } from "@/lib/compute/llm-context-memory/types";
import {
  encodeMemoryExperiment, MAX_MEMORY_IMPORT_BYTES, parseMemoryExperiment, parseMemoryShare, prepareMemoryShare,
  recomputeMemoryShare, reproductionMarkdown, sameMemorySnapshot,
} from "@/lib/compute/llm-context-memory/transfer";
import { MAC_MEMORY_BYTES_PER_GB, modeledMemoryLowerBoundGb } from "@/lib/compute/memory-cost-handoff";
import { SampleData } from "../ToolShell";
import MemoryFields, { Check, Field, MemoryAmount } from "./MemoryFields";
import { CostComparison, MemoryInquiry } from "./MemoryHandoffs";
import MemoryResults, { formatTokens } from "./MemoryResults";

const defaultModel = "llama-3-2-1b-instruct-4bit";
const defaultRuntime = "mlx-lm-0-32-2-mlx-0-32-5";
const comparisonCapacity = { value: 96, unit: "GiB" } as const;
const comparisonCapacityBytes = comparisonCapacity.value * MAC_MEMORY_BYTES_PER_GB;
const blank: PlannerInput = {
  modelId: defaultModel, runtimeId: defaultRuntime,
  capacity: { value: 16, unit: "GiB" }, allowance: { value: 4, unit: "GiB" },
  promptTokens: 4_096, newTokens: 512, kvDtype: "fp16", streams: 1,
};
const example: PlannerInput = {
  ...blank,
  modelId: "llama-3-3-70b-instruct-4bit",
  capacity: { value: 64, unit: "GiB" },
  promptTokens: 32_256,
  sweepTotals: [32_768, 65_536, 131_072],
};

function clearFragment() {
  if (location.hash.startsWith("#memory=")) history.replaceState(history.state, "", LLM_MEMORY_PATH);
}

function download(filename: string, content: string, type = "application/json") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export default function MemoryPlanner() {
  const [input, setInput] = useState<PlannerInput>(blank);
  const [sweepText, setSweepText] = useState("");
  const [observation, setObservation] = useState<ExperimentManifest | undefined>();
  const [planned, setPlanned] = useState(false);
  const [source, setSource] = useState<"blank" | "sample" | "own">("blank");
  const [includeObservation, setIncludeObservation] = useState(false);
  const [includeCustom, setIncludeCustom] = useState(false);
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [share, setShare] = useState<ReturnType<typeof prepareMemoryShare> | null>(null);
  const [incoming, setIncoming] = useState<ReturnType<typeof parseMemoryShare> | null>(null);
  const [manualCopy, setManualCopy] = useState<{ label: string; content: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exampleButton = useRef<HTMLButtonElement>(null);
  const resultFrame = useRef<number | undefined>(undefined);
  const measurement = useRef<HTMLDetailsElement>(null);
  const measurementHeading = useRef<HTMLHeadingElement>(null);
  const revision = useRef(0);

  const custom = input.modelId === CUSTOM_DENSE_MODEL_ID;
  const plan = useMemo(() => planned ? calculateMemoryPlan(input, LLM_MEMORY_SNAPSHOT, observation) : null, [input, observation, planned]);
  const current = plan?.current;
  const reserveBytes = plan?.allowanceBytes;
  const minimumBytes = current && reserveBytes !== undefined ? current.persistentBytes + reserveBytes : undefined;
  const customSubtotal = plan?.custom?.current.artifactAndCache?.bytes;
  const customMinimumBytes = customSubtotal !== undefined && reserveBytes !== undefined ? customSubtotal + reserveBytes : undefined;
  const costMinimumBytes = minimumBytes ?? customMinimumBytes;
  const costLowerBoundGb = costMinimumBytes === undefined ? null : modeledMemoryLowerBoundGb(costMinimumBytes);
  const costModel = plan?.artifact ?? plan?.custom?.file;
  const allocatedCacheBytes = current?.allocatedKvBytes ?? undefined;
  const costCacheBytes = allocatedCacheBytes ?? current?.logicalKvBytes ?? plan?.custom?.current.logicalKvBytes;
  const currentBudgetBytes = plan?.budgetBytes;
  const comparisonBudgetBytes = plan?.hostBytes !== undefined && plan.hostBytes < comparisonCapacityBytes && reserveBytes !== undefined
    ? comparisonCapacityBytes - reserveBytes : 0;
  const comparisonRows = plan?.current
    ? plan.sweep.map((row) => ({ row, bytes: row.persistentBytes }))
    : plan?.custom?.sweep.map((row) => ({ row, bytes: row.artifactAndCache?.bytes }));
  const comparison = currentBudgetBytes !== undefined && comparisonBudgetBytes > currentBudgetBytes
    ? comparisonRows?.filter(({ bytes }) => bytes !== undefined && bytes > currentBudgetBytes && bytes <= comparisonBudgetBytes).at(-1)
    : undefined;
  const peakBytes = plan && Math.max(plan.observations.manualPeakBytes ?? 0, ...plan.observations.comparisons
    .filter(({ state }) => state === "match").map(({ manifest }) => manifest.peakBytes));
  const smallerModel = input.modelId === "llama-3-2-1b-instruct-8bit"
    ? LLM_MEMORY_SNAPSHOT.models.find(({ id }) => id === defaultModel) : undefined;
  const resultHeadroom = current?.headroomBytes ?? plan?.custom?.current.artifactAndCache?.budgetDifferenceBytes;
  const tightBudget = plan?.budgetBytes !== undefined && (resultHeadroom !== undefined
    ? resultHeadroom <= plan.budgetBytes * .1
    : (plan.custom?.current.logicalKvBytes ?? 0) >= plan.budgetBytes);

  function clearFeedback() {
    setNotice("");
    setIssue("");
    setShare(null);
    setManualCopy(null);
  }

  function update(patch: Partial<PlannerInput>, useSuggestedContext = false) {
    revision.current++;
    if (!useSuggestedContext || source === "blank") setSource("own");
    if (patch.modelId !== undefined && patch.modelId !== input.modelId) setIncludeCustom(false);
    setInput((previous) => ({ ...previous, ...patch }));
    clearFeedback();
  }

  function replace(next: PlannerInput, nextSource: typeof source, nextObservation?: ExperimentManifest) {
    if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    revision.current++;
    setInput(next);
    setSweepText(next.sweepTotals?.join(", ") ?? "");
    setObservation(nextObservation);
    setPlanned(false);
    setSource(nextSource);
    setIncludeObservation(false);
    setIncludeCustom(false);
    setIncoming(null);
    clearFeedback();
    clearFragment();
  }

  useEffect(() => {
    function readFragment() {
      if (!location.hash.startsWith("#memory=")) return;
      revision.current++;
      try {
        setIncoming(parseMemoryShare(location.hash, LLM_MEMORY_SNAPSHOT, LLM_MEMORY_SNAPSHOT_HISTORY));
        setIssue("");
      } catch {
        setIncoming(null);
        setIssue("This memory planner link is invalid. Ask for a new link or start a new plan.");
      }
    }
    const initial = setTimeout(readFragment, 0);
    window.addEventListener("hashchange", readFragment);
    return () => { clearTimeout(initial); window.removeEventListener("hashchange", readFragment); };
  }, []);

  function calculate() {
    setPlanned(true);
    if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    resultFrame.current = requestAnimationFrame(() => {
      resultFrame.current = undefined;
      const target = heading.current;
      if (!target) return;
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        block: "start",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    });
  }

  function openMeasurement() {
    if (!measurement.current) return;
    if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    measurement.current.open = true;
    measurementHeading.current?.focus();
  }

  function reset() {
    replace(blank, "blank");
    if (measurement.current) measurement.current.open = false;
    requestAnimationFrame(() => exampleButton.current?.focus());
  }

  function tryExample() {
    replace(example, "sample");
    calculate();
  }

  function applyContext(row: LogicalContextEstimate) {
    update({ promptTokens: row.promptTokens, newTokens: row.newTokens }, true);
    setNotice(`Context set to ${formatTokens(row.totalTokens)} total tokens.`);
    calculate();
  }

  async function importFile(file?: File) {
    if (!file) return;
    const requested = ++revision.current;
    try {
      if (file.size > MAX_MEMORY_IMPORT_BYTES) throw new Error();
      const imported = parseMemoryExperiment(await file.text());
      if (requested !== revision.current) return;
      if (imported.input && imported.snapshot) {
        replace(imported.input, "own", imported.observation);
        setNotice(sameMemorySnapshot(imported.snapshot, LLM_MEMORY_SNAPSHOT)
          ? "Planner settings imported. Select Plan memory to check them."
          : "Planner settings imported from a different catalog. Select Plan memory to evaluate them against the current snapshot.");
      } else if (imported.observation) {
        if (custom) {
          setIssue("Choose a reviewed model preset to compare an experiment observation.");
          return;
        }
        setObservation(imported.observation);
        setSource("own");
        setIncludeObservation(false);
        clearFeedback();
        setNotice("Local observation imported. Compare its conditions with your plan.");
      }
    } catch {
      if (requested === revision.current) setIssue("Import failed. Choose a supported structured memory planner or MLX observation JSON file within the size limit.");
    }
  }

  async function copy(label: string, content: string) {
    setIssue("");
    try {
      await navigator.clipboard.writeText(content);
      setManualCopy(null);
      setNotice(`${label} copied.`);
    } catch {
      setManualCopy({ label, content });
      setNotice("Clipboard access was blocked. Select the text below to copy it.");
    }
  }

  const reportActions = (current || plan?.custom) && <details className="memory-files tool-export" aria-labelledby="memory-files-heading">
    <summary id="memory-files-heading">Export</summary>
    <div className="memory-export-content">
      <p>{custom ? "Download your custom settings locally. Share links are available for reviewed presets." : "Share links carry only the settings in their preview."}</p>
      {custom ? <Check label="Include custom model settings in local downloads" checked={includeCustom} change={setIncludeCustom} />
        : <Check label="Include exact Mac details and observations in local exports" checked={includeObservation} change={setIncludeObservation} />}
      <div className="memory-actions">
        <button type="button" className="memory-button" disabled={custom && (!includeCustom || !plan?.custom)} onClick={() => {
          try { download("llm-memory-plan.json", encodeMemoryExperiment(input, LLM_MEMORY_SNAPSHOT, { includeObservation, observation, includeCustom })); }
          catch { setIssue("Export failed. Check the planner values before exporting."); }
        }}>Download JSON</button>
        <button type="button" className="memory-button" disabled={custom ? !includeCustom || !plan?.custom : !current} onClick={() => {
          try { download("llm-memory-plan.md", reproductionMarkdown(input, LLM_MEMORY_SNAPSHOT, plan ?? undefined, { includeObservation, observation, includeCustom }), "text/markdown;charset=utf-8"); }
          catch { setIssue("Reproduction export failed. Check the planner values."); }
        }}>Download Markdown</button>
        <button type="button" className="memory-button" disabled={custom} onClick={() => {
          try { setShare(prepareMemoryShare(input, LLM_MEMORY_SNAPSHOT)); setIssue(""); }
          catch { setShare(null); setIssue("Share preview failed. Choose reviewed presets and valid numeric settings."); }
        }}>Preview share link</button>
      </div>
      {share && <div className="memory-inset">
        <h3>Share preview</h3>
        <pre className="memory-code">{JSON.stringify(share.payload, null, 2)}</pre>
        <button type="button" className="memory-button" onClick={() => void copy("Share link", location.origin + LLM_MEMORY_PATH + share.fragment)}>Copy share link</button>
        <Field label="Share link"><input readOnly value={typeof window === "undefined" ? share.fragment : location.origin + LLM_MEMORY_PATH + share.fragment} /></Field>
      </div>}
    </div>
  </details>;

  const feedback = (manualCopy || notice || issue) && <div className="memory-feedback">
    {manualCopy && <Field label={manualCopy.label}><textarea readOnly value={manualCopy.content} /></Field>}
    {notice && <p role="status">{notice}</p>}
    {issue && <p role="alert" className="memory-alert">{issue}</p>}
  </div>;
  const costAction = costLowerBoundGb !== null && costMinimumBytes !== undefined && costModel &&
    costCacheBytes !== undefined && reserveBytes !== undefined && !plan?.errors.length &&
    <CostComparison lowerBoundGb={costLowerBoundGb} copy={copy}
      breakdown={{ model: costModel, cacheBytes: costCacheBytes, cacheAllocated: allocatedCacheBytes !== undefined,
        reserveBytes, totalBytes: costMinimumBytes }} />;

  return <div className="memory-interactive">
    {incoming && <section className="memory-verdict" aria-label="Shared settings">
      <h2>Shared settings</h2>
      <p>{incoming.status === "current" ? "Review the shared settings before applying them."
        : incoming.canRecompute ? "This link uses a different catalog. You can check its settings against the current snapshot."
        : "This link refers to a snapshot or setting the current catalog cannot resolve."}</p>
      {incoming.payload && <pre className="memory-code">{JSON.stringify(incoming.payload, null, 2)}</pre>}
      <div className="memory-actions">
        {incoming.canRecompute && incoming.payload && <button type="button" className="memory-button" onClick={() => {
          if (!incoming.payload) return;
          try {
            replace(recomputeMemoryShare(incoming.payload, LLM_MEMORY_SNAPSHOT), "own");
            setNotice("Shared settings applied. Exact hardware details and measurements stayed out of the link.");
            calculate();
          } catch { setIssue("The current catalog cannot apply these shared settings."); }
        }}>{incoming.status === "current" ? "Apply shared settings" : "Recompute with current catalog"}</button>}
        <button type="button" className="memory-button memory-secondary" onClick={() => { setIncoming(null); clearFragment(); }}>Dismiss shared settings</button>
      </div>
    </section>}
    <div className={`memory-workspace${plan ? " memory-workspace-planned" : ""}`}>
      <div className="memory-inputs">
        <MemoryFields input={input} models={LLM_MEMORY_SNAPSHOT.models} runtimes={LLM_MEMORY_SNAPSHOT.runtimes}
          sweepText={sweepText} update={update} updateSweep={(value) => {
            setSweepText(value);
            update({ sweepTotals: value.trim() ? value.split(",").map((item) => item.trim() ? Number(item) : Number.NaN) : undefined });
          }}
          actions={<div>
            <div className="memory-actions">
              <button type="button" className="memory-button memory-primary" onClick={calculate}>Plan memory</button>
              {source === "blank" && !incoming && <button type="button" ref={exampleButton} className="memory-button tool-example-button" onClick={tryExample}>Try an example</button>}
              {source === "own" && <button type="button" className="memory-button tool-reset-button" onClick={reset}>Reset</button>}
            </div>
            <p className="tool-local-note">Processed in your browser</p>
          </div>} />
        <details ref={measurement} className="memory-panel tool-disclosure">
          <summary>Import a saved estimate</summary>
          <section className="memory-detail" aria-labelledby="memory-observation-input-heading">
            <h2 id="memory-observation-input-heading" ref={measurementHeading} tabIndex={-1}>{custom ? "Saved memory estimate" : "Whole-run measurement"}</h2>
            {!custom && <p>A whole-run measurement covers model load, prefill, and generation. Import an experiment to compare its settings with your plan.</p>}
            <Field label={custom ? "Saved estimate JSON" : "Saved estimate or observation JSON"}><input type="file" accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              void importFile(file);
            }} /></Field>
            {!custom && <Check label="Enter a whole-run peak manually" checked={Boolean(input.manualPeak)}
              change={(checked) => update({ manualPeak: checked ? { value: Number.NaN, unit: input.capacity.unit } : undefined })} />}
            {!custom && input.manualPeak && <div className="memory-grid"><MemoryAmount label="Observed whole-run peak" unitLabel="Observed peak unit"
              amount={input.manualPeak} update={(manualPeak) => update({ manualPeak })} /></div>}
            {!custom && observation && <div className="memory-actions">
              <span className="memory-muted">Observation loaded.</span>
              <button type="button" className="memory-button" onClick={() => {
                revision.current++;
                setObservation(undefined);
                setIncludeObservation(false);
                clearFeedback();
                setNotice("Observation removed.");
              }}>Remove observation</button>
            </div>}
            {current && <a href="#memory-results-heading">Return to memory estimate</a>}
          </section>
        </details>
        {!plan && feedback}
      </div>
      {plan && <div className="memory-output">
        <section className="memory-comparison" aria-labelledby="memory-results-heading">
          <div className="memory-result-title">
            <h2 id="memory-results-heading" ref={heading} tabIndex={-1}>Memory estimate</h2>
            {source === "sample" && <SampleData onClear={reset} />}
          </div>
          <MemoryResults result={plan} unit={input.capacity.unit} apply={applyContext} openMeasurement={openMeasurement}
            costAction={costAction}
            capacityComparison={comparison?.bytes !== undefined ? {
              advertisedMemoryGb: comparisonCapacity.value,
              totalTokens: comparison.row.totalTokens,
              headroomBytes: comparisonBudgetBytes - comparison.bytes,
              apply: () => {
                const { promptTokens, newTokens, totalTokens } = comparison.row;
                update({ capacity: comparisonCapacity, promptTokens, newTokens }, true);
                setNotice(`Capacity set to ${comparisonCapacity.value} ${comparisonCapacity.unit} at ${formatTokens(totalTokens)} tokens.`);
                calculate();
              },
            } : undefined}
            reportActions={reportActions} nextSteps={tightBudget && <details className="memory-inset memory-next-steps tool-disclosure">
              <summary>Try it on your Mac first</summary>
              <ul>
                <li>Shorten chat history or retrieve fewer passages to reduce cache memory.</li>
                {!custom && <li>Try a smaller prefill step and measure again. Prefill affects temporary allocations even when logical cache size stays the same.</li>}
                <li>Close memory-heavy apps and measure the run on your Mac.</li>
              </ul>
              {smallerModel && <div className="memory-actions">
                <button type="button" className="memory-button memory-secondary" onClick={() => update({ modelId: smallerModel.id })}>Try the 4-bit model</button>
              </div>}
            </details>} />
        </section>
        {feedback}
        {minimumBytes !== undefined && plan?.hostBytes !== undefined && <MemoryInquiry
          hostBytes={plan.hostBytes} minimumBytes={minimumBytes} observedPeakBytes={peakBytes ?? undefined} />}
      </div>}
    </div>
  </div>;
}
