import type { ReactNode } from "react";
import { MEMORY_CHIPS } from "@/lib/compute/llm-context-memory/transfer";
import { CUSTOM_DENSE_MODEL_ID, type CustomDenseModel, type MemoryInput, type MemoryUnit, type PlannerInput, type RuntimeProfile, type SupportedModel } from "@/lib/compute/llm-context-memory/types";

type Choice = readonly [string, string];
const units = [["GB", "GB (decimal)"], ["GiB", "GiB (binary)"]] as const;

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="memory-field"><span>{label}</span>{children}</label>;
}

export function TextField({ label, value, change, placeholder, numeric, maxLength = 32 }: {
  label: string; value?: string; change: (value: string) => void; placeholder?: string; numeric?: "numeric" | "decimal"; maxLength?: number;
}) {
  return <Field label={label}>
    <input autoComplete="off" spellCheck={false} maxLength={maxLength} value={value ?? ""}
      inputMode={numeric ?? "text"} placeholder={placeholder} onChange={(event) => change(event.target.value)} />
  </Field>;
}

export function NumberField({ label, value, change, placeholder, decimal = false }: {
  label: string; value?: number; change: (value: number | undefined) => void; placeholder?: string; decimal?: boolean;
}) {
  return <TextField label={label} value={Number.isFinite(value) ? String(value) : undefined}
    placeholder={placeholder} numeric={decimal ? "decimal" : "numeric"} change={(text) => change(text.trim() ? Number(text) : undefined)} />;
}

export function Pick({ label, value, choices, change }: {
  label: string; value: string; choices: readonly Choice[]; change: (value: string) => void;
}) {
  return <Field label={label}><select value={value} onChange={(event) => change(event.target.value)}>
    {!choices.some(([key]) => key === value) && <option value={value}>{value}</option>}
    {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></Field>;
}

export function Check({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="memory-check">
    <input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} />{label}
  </label>;
}

export function MemoryAmount({ label, unitLabel, amount, update }: {
  label: string; unitLabel: string; amount: MemoryInput; update: (amount: MemoryInput) => void;
}) {
  return <>
    <NumberField label={label} value={amount.value} change={(value) => update({ ...amount, value: value ?? Number.NaN })} decimal />
    <Pick label={unitLabel} value={amount.unit} choices={units} change={(unit) => update({ ...amount, unit: unit as MemoryUnit })} />
  </>;
}

function CustomDenseFields({ model, update }: { model: CustomDenseModel; update: (model: CustomDenseModel) => void }) {
  return <section className="memory-inset" aria-labelledby="memory-custom-heading">
    <h3 id="memory-custom-heading">Custom model settings</h3>
    <p>Use the configuration for your exact artifact. This calculation covers dense, full-attention text models that use the same KV layout in every layer. It needs the KV-head count, which may differ from the attention-head count.</p>
    <div className="memory-grid">
      <NumberField label="Full-attention layers" value={model.layers} change={(layers) => update({ ...model, layers })} />
      <NumberField label="KV heads per layer" value={model.kvHeads} change={(kvHeads) => update({ ...model, kvHeads })} />
      <NumberField label="Key dimension per head" value={model.keyDim} change={(keyDim) => update({ ...model, keyDim })} />
      <NumberField label="Value dimension per head" value={model.valueDim} change={(valueDim) => update({ ...model, valueDim })} />
      <NumberField label="Model context limit (tokens)" value={model.contextLimit} change={(contextLimit) => update({ ...model, contextLimit })} />
      <Pick label="Model size source" value={model.fileBasis ?? ""} choices={[["", "Leave blank"], ["tensor", "Serialized tensor payload"], ["shards", "Total on-disk shard size"]]}
        change={(basis) => update(basis === "tensor" || basis === "shards" ? { ...model, fileBasis: basis } : { ...model, fileBasis: undefined, fileBytes: undefined })} />
      {model.fileBasis && <NumberField label="Model size (bytes)" value={model.fileBytes} change={(fileBytes) => update({ ...model, fileBytes })} />}
    </div>
    <p className="memory-muted">Enter the exact tensor byte count or the sum of the model’s unique shard sizes to estimate model storage plus cache.</p>
  </section>;
}

export default function MemoryFields({ input, models, runtimes, sweepText, update, updateSweep, actions }: {
  input: PlannerInput; models: readonly SupportedModel[]; runtimes: readonly RuntimeProfile[];
  sweepText: string; update: (patch: Partial<PlannerInput>) => void; updateSweep: (value: string) => void;
  actions: ReactNode;
}) {
  const custom = input.modelId === CUSTOM_DENSE_MODEL_ID;
  return <section className="memory-setup" aria-label="Model, context, and memory budget">
      <div className="memory-entry">
        <Pick label="Model preset" value={input.modelId}
          choices={[...models.map(({ id, label }) => [id, label] as const), [CUSTOM_DENSE_MODEL_ID, "Custom dense full-attention model"]]}
          change={(modelId) => update({ modelId })} />
      </div>
      {custom && <CustomDenseFields model={input.customDense ?? {}} update={(customDense) => update({ customDense })} />}
      <div className="memory-grid">
        <NumberField label="Prompt tokens (including template)" value={input.promptTokens}
          change={(promptTokens) => update({ promptTokens: promptTokens ?? Number.NaN })} />
        <NumberField label="Maximum new tokens" value={input.newTokens} change={(newTokens) => update({ newTokens: newTokens ?? Number.NaN })} />
        <NumberField label={`Unified memory (${input.capacity.unit})`} value={input.capacity.value} decimal
          change={(value) => update({ capacity: { ...input.capacity, value: value ?? Number.NaN } })} />
        <NumberField label={`OS and apps allowance (${input.allowance.unit})`} value={input.allowance.value} decimal
          change={(value) => update({ allowance: { ...input.allowance, value: value ?? Number.NaN } })} />
      </div>
      {actions}
      <details className="memory-inset tool-disclosure">
        <summary>Memory units and run settings</summary>
        <div className="memory-settings">
          <p className="memory-muted">Count system instructions, chat history, tools, and special tokens in the prompt. The allowance is the memory you leave for macOS and other apps.</p>
          <div className="memory-grid">
            <Pick label="Host memory unit" value={input.capacity.unit} choices={units}
              change={(unit) => update({ capacity: { ...input.capacity, unit: unit as MemoryUnit } })} />
            <Pick label="Allowance unit" value={input.allowance.unit} choices={units}
              change={(unit) => update({ allowance: { ...input.allowance, unit: unit as MemoryUnit } })} />
            {!custom && <Pick label="MLX runtime" value={input.runtimeId}
              choices={[...runtimes.map(({ id, label }) => [id, label] as const), ["unverified", "Other version or unknown"]]}
              change={(runtimeId) => update({ runtimeId })} />}
          </div>
          <details className="memory-inset tool-disclosure">
            <summary>{custom ? "Cache and context sweep" : "Cache, prefill, and context sweep"}</summary>
            <div className="memory-grid">
              <Pick label="Cache dtype" value={input.kvDtype} choices={[["fp16", "FP16 calculation"], ["unsupported", "Another cache dtype or format"]]}
                change={(kvDtype) => update({ kvDtype: kvDtype as PlannerInput["kvDtype"] })} />
              <NumberField label="Concurrent streams" value={input.streams} change={(streams) => update({ streams: streams ?? Number.NaN })} />
              {!custom && <NumberField label="Prefill step tokens" value={input.prefillStep} placeholder="2,048 in reviewed profile"
                change={(prefillStep) => update({ prefillStep })} />}
              <TextField label="Total tokens to compare" value={sweepText} change={updateSweep} placeholder="2048, 8192, 32768" maxLength={120} />
            </div>
            <p className="memory-muted">The sweep keeps the new-token limit fixed and varies the prompt length.</p>
          </details>
          {!custom && <details className="memory-inset tool-disclosure">
            <summary>Exact Mac details for matching a run</summary>
            <div className="memory-grid">
              <TextField label="macOS version" value={input.osVersion} placeholder="e.g. 26.2.1"
                change={(osVersion) => update({ osVersion: osVersion || undefined })} />
              <Pick label="Chip" value={input.chip ?? ""} choices={[["", "Unspecified"], ...MEMORY_CHIPS.map((chip) => [chip, chip] as const)]}
                change={(chip) => update({ chip: chip || undefined })} />
              <TextField label="Chip bin" value={input.chipBin} placeholder="e.g. 10CPU-16GPU"
                change={(chipBin) => update({ chipBin: chipBin || undefined })} />
            </div>
            <p className="memory-muted">Use the CPU and GPU core counts reported for the chip. These fields help match an observation.</p>
          </details>}
        </div>
      </details>
  </section>;
}
