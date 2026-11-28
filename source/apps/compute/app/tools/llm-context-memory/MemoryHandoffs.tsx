import { useState } from "react";
import { memoryOfferHandoff, memoryOfferMachine, memoryOfferTerms, MEMORY_OFFER_CHECKED } from "@/lib/compute/llm-context-memory/offer";
import { MAC_BUY_OR_RENT_PATH } from "@/lib/compute/mac-buy-or-rent/route";
import { MAC_MEMORY_BYTES_PER_GB, MAX_MEMORY_COST_TARGET_GB, prepareMemoryCostHandoff } from "@/lib/compute/memory-cost-handoff";
import { Check, Pick, TextField } from "./MemoryFields";

const capacityNumber = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export function CostComparison({ lowerBoundGb, breakdown, copy }: {
  lowerBoundGb: number;
  breakdown: {
    model: { basis: "tensor" | "shards"; bytes: number };
    cacheBytes: number;
    cacheAllocated: boolean;
    reserveBytes: number;
    totalBytes: number;
  };
  copy: (label: string, content: string) => Promise<void>;
}) {
  const [targetText, setTargetText] = useState(String(lowerBoundGb));
  const [showPreview, setShowPreview] = useState(false);
  const targetGb = /^[0-9]{1,5}$/.test(targetText) ? Number(targetText) : Number.NaN;
  const prepared = prepareMemoryCostHandoff(lowerBoundGb, targetGb);
  const gib = (bytes: number) => capacityNumber.format(bytes / MAC_MEMORY_BYTES_PER_GB) + " GiB";
  const { model, cacheBytes, cacheAllocated, reserveBytes, totalBytes } = breakdown;
  return <details className="memory-panel">
    <summary>Prepare a cost comparison</summary>
    <div className="memory-detail">
      <p>The modeled lower bound for this context is <strong>{lowerBoundGb} GB</strong>. A whole-run measurement can show a larger requirement.</p>
      <details className="memory-inset">
        <summary>Why {lowerBoundGb} GB?</summary>
        <dl className="memory-components">
          <div><dt>{model.basis === "tensor" ? "Model tensors" : "On-disk model files"}</dt><dd>{gib(model.bytes)}</dd></div>
          <div><dt>{cacheAllocated ? "Modeled FP16 KV cache allocation" : "Logical FP16 KV cache"}</dt><dd>{gib(cacheBytes)}</dd></div>
          <div><dt>OS and app reserve</dt><dd>{gib(reserveBytes)}</dd></div>
          <div><dt>Modeled total</dt><dd>{gib(totalBytes)} <small className="memory-exact">{capacityNumber.format(totalBytes)} bytes</small></dd></div>
        </dl>
        <p>For Mac comparisons, each advertised GB represents 1 GiB of installed memory. The Memory Planner rounds the exact byte total up to a whole GB for Buy-or-Rent.</p>
      </details>
      <TextField label="Minimum memory to compare (GB)" value={targetText} numeric="numeric" maxLength={5} change={(value) => {
        setTargetText(value);
        setShowPreview(false);
      }} />
      {!prepared && <p className="memory-muted">Enter a whole number between {lowerBoundGb} and {MAX_MEMORY_COST_TARGET_GB} GB.</p>}
      <button type="button" className="memory-button" disabled={!prepared} onClick={() => setShowPreview(true)}>Preview cost comparison settings</button>
      {showPreview && prepared && <div className="memory-inset">
        <h3>Cost comparison preview</h3>
        <p><strong>{prepared.payload.minimumMemoryGb} GB minimum</strong> · Based on a modeled lower bound</p>
        <p>Buy-or-Rent uses this as an editable minimum. Choose your project dates and quotes there.</p>
        <div className="memory-actions">
          <a className="memory-button memory-secondary" href={MAC_BUY_OR_RENT_PATH + prepared.fragment}>Open the Mac Buy-or-Rent Planner</a>
          <button type="button" className="memory-button" onClick={() => void copy("Cost comparison settings", prepared.text)}>Copy cost comparison settings</button>
        </div>
      </div>}
    </div>
  </details>;
}

export function MemoryInquiry({ hostBytes, minimumBytes, observedPeakBytes }: {
  hostBytes: number; minimumBytes: number; observedPeakBytes?: number;
}) {
  const [evaluatingLargerMac, setEvaluatingLargerMac] = useState(false);
  const [purpose, setPurpose] = useState("");
  const [knownMinimumGb, setKnownMinimumGb] = useState("");
  const [termCode, setTermCode] = useState("");
  const [request, setRequest] = useState(false);
  const term = memoryOfferTerms.find(({ code }) => code === termCode);
  const handoff = memoryOfferHandoff({
    purpose, hostBytes, modeledMinimumBytes: minimumBytes, observedPeakBytes, knownMinimumGb, termCode,
    evaluatingLargerMac, requestsConfigurationReview: request,
  });
  if (!memoryOfferTerms.length) return null;
  return <details className="memory-panel">
    <summary>Consider a larger Mac</summary>
    <div className="memory-detail">
      <Check label="I'm evaluating a larger Mac for development testing" checked={evaluatingLargerMac} change={setEvaluatingLargerMac} />
      {evaluatingLargerMac && <>
        <p>Early access is planned for {memoryOfferMachine.launch} on a {memoryOfferMachine.name} with {memoryOfferMachine.memory} of unified memory.</p>
        <div className="memory-grid">
          <Pick label="Primary purpose" value={purpose} change={setPurpose} choices={[
            ["", "Choose if relevant"], ["development-testing", "Develop or test software"],
            ["other", "Another use, including hosting, production inference, or standalone training"],
          ]} />
          <TextField label="Known minimum unified memory (GB, optional)" value={knownMinimumGb} change={setKnownMinimumGb} numeric="numeric" />
          <Pick label="Full commitment I would pay for" value={termCode} change={setTermCode} choices={[
            ["", "Choose a term"], ...memoryOfferTerms.map(({ code, length, total }) => [code, `${length} · ${total} before tax`] as const),
          ]} />
        </div>
        {term && <>
          <p className="memory-muted">{term.paymentTiming} Optional setup is quoted separately.</p>
          <details className="memory-inset"><summary>Offer date</summary><p>Terms checked {new Date(MEMORY_OFFER_CHECKED).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}.</p></details>
        </>}
        <Check label="I want OtterCo to review the memory and runtime needed for my test" checked={request} change={setRequest} />
        {handoff && <div className="memory-actions">
          <p className="memory-muted">OtterCo reviews peak memory, your runtime configuration, and availability for your start date.</p>
          <a className="memory-button memory-primary" href={handoff} rel="noreferrer">Explore dedicated Mac Studio early access for this test</a>
        </div>}
      </>}
    </div>
  </details>;
}
