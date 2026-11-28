import { useState } from "react";
import { memoryOfferHandoff, memoryOfferMachine, memoryOfferTerms, MEMORY_OFFER_CHECKED } from "@/lib/compute/llm-context-memory/offer";
import { prepareCostComparison, type CostUsage } from "@/lib/compute/llm-context-memory/transfer";
import { MAC_BUY_OR_RENT_PATH } from "@/lib/compute/mac-buy-or-rent/route";
import { Check, Pick, TextField } from "./MemoryFields";

const costUsages = [
  ["", "Choose a use"], ["development-testing", "Software development or testing"],
  ["personal-evaluation", "Personal evaluation"], ["other", "Other"],
] as const;

export function CostComparison({ minimumBytes, custom, copy }: {
  minimumBytes: number; custom: boolean; copy: (label: string, content: string) => Promise<void>;
}) {
  const [usage, setUsage] = useState<CostUsage | "">("");
  const [preview, setPreview] = useState<ReturnType<typeof prepareCostComparison> | null>(null);
  return <details className="memory-panel">
    <summary>Prepare a cost comparison</summary>
    <div className="memory-detail">
      <p>Copy a capacity band and use category for a separate cost comparison. The band uses {custom
        ? "your entered model storage, logical cache at the selected context, and OS and app allowance"
        : "persistent memory and your OS allowance"}. A whole-run measurement can show a larger requirement.</p>
      {custom && <p><a href={MAC_BUY_OR_RENT_PATH}>Open the Mac Buy-or-Rent Planner</a></p>}
      <Pick label="Use category for cost comparison" value={usage} choices={costUsages} change={(value) => { setUsage(value as CostUsage | ""); setPreview(null); }} />
      <button type="button" className="memory-button" disabled={!usage} onClick={() => {
        if (usage) setPreview(prepareCostComparison(minimumBytes, usage));
      }}>Preview cost comparison settings</button>
      {preview && <div className="memory-inset">
        <h3>Cost comparison preview</h3>
        <pre className="memory-code">{JSON.stringify(preview.payload, null, 2)}</pre>
        <button type="button" className="memory-button" onClick={() => void copy("Cost comparison settings", preview.text)}>Copy cost comparison settings</button>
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
