import { useId, type ReactNode } from "react";
import { purchaseNeedsPaymentDate, type FixedQuote, type PlanInput, type PlanOption } from "@/lib/compute/mac-buy-or-rent/engine";
import { PLANNER_CURRENCIES } from "@/lib/compute/mac-buy-or-rent/transfer";
import { isPublishedPriceSource } from "./planner-display";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="planner-field"><span>{label}</span>{children}</label>;
}

export function TextField({ label, value, change, placeholder, list }: {
  label: string; value?: string; change: (value: string) => void; placeholder?: string; list?: string;
}) {
  return <Field label={label}><input autoComplete="off" maxLength={120} value={value ?? ""} placeholder={placeholder} list={list} onChange={(e) => change(e.target.value)} /></Field>;
}

export function DecimalField({ label, value, change, placeholder, hint }: {
  label: string; value?: string; change: (value: string) => void; placeholder?: string; hint?: string;
}) {
  const id = useId();
  return <div className="planner-field">
    <Field label={label}><input autoComplete="off" inputMode="decimal" maxLength={20} value={value ?? ""} placeholder={placeholder}
      aria-describedby={hint ? id : undefined} onChange={(e) => change(e.target.value)} /></Field>
    {hint && <small id={id}>{hint}</small>}
  </div>;
}

export function TimeField({ label, value, change, type = "date", hint }: {
  label: string; value?: string; change: (value: string) => void; type?: "date" | "datetime-local"; hint?: string;
}) {
  const id = useId();
  const field = <Field label={label}>
    <input autoComplete="off" type={type} min="2000-01-01" max="2100-12-31" value={value ?? ""} aria-describedby={hint ? id : undefined} onChange={(e) => change(e.target.value)} />
  </Field>;
  return hint ? <div className="planner-field">{field}<small id={id}>{hint}</small></div> : field;
}

export function Pick({ label, value, change, choices }: {
  label: string; value: string; change: (value: string) => void; choices: readonly (readonly [string, string])[];
}) {
  return <Field label={label}><select value={value} onChange={(e) => change(e.target.value)}>
    {!choices.some(([key]) => key === value) && <option value={value}>{value}</option>}
    {choices.map(([key, text]) => <option value={key} key={key}>{text}</option>)}
  </select></Field>;
}

const MACHINE_ACCESS_CHOICES = [
  ["desktop", "Full remote desktop"],
  ["local", "Local access or physical peripherals"],
  ["ci", "CI-only workflow is sufficient"],
] as const;
export const ACCESS_CHOICES = [...MACHINE_ACCESS_CHOICES, ["flexible", "Flexible"]] as const;
export const CURRENCY_CHOICES = PLANNER_CURRENCIES.map((currency) => [currency, currency] as const);

export function Schedule({ allocations, update }: { allocations: PlanInput["allocations"]; update: (rows: PlanInput["allocations"]) => void }) {
  return <details className="planner-panel">
    <summary>Usage schedule <small>{allocations.length} {allocations.length === 1 ? "interval" : "intervals"}</small></summary>
    <div className="planner-details">
      <p>Give each physical Mac a different label. Use the schedule to estimate local electricity and identify overlapping sessions that need more than one Mac. Leave active hours blank to count the whole interval as active.</p>
      {allocations.map((item, index) => {
        const change = (patch: Partial<typeof item>) => update(allocations.map((row, i) => i === index ? { ...row, ...patch } : row));
        return <fieldset key={index} className="planner-inline-edit">
          <legend>Interval {index + 1}</legend>
          <div className="planner-grid">
            <TextField label="Host number or label" value={item.host} change={(host) => change({ host })} />
            <TimeField label="Session starts" type="datetime-local" value={item.start} change={(start) => change({ start })} />
            <TimeField label="Session ends" type="datetime-local" value={item.end} change={(end) => change({ end })} />
            <DecimalField label="Active hours (optional)" value={item.activeHours} change={(activeHours) => change({ activeHours: activeHours || undefined })} />
          </div>
          <button type="button" className="planner-button planner-minor" onClick={() => update(allocations.filter((_, i) => i !== index))}>Remove interval {index + 1}</button>
        </fieldset>;
      })}
      <button type="button" className="planner-button" disabled={allocations.length >= 24} onClick={() => update([...allocations, { host: "1", start: "", end: "" }])}>Add interval</button>
    </div>
  </details>;
}

export function FxFields({ fx, update }: { fx: NonNullable<PlanInput["fx"]>; update: (rates: NonNullable<PlanInput["fx"]>) => void }) {
  return <details className="planner-panel">
    <summary>Currency conversion <small>{fx.length} {fx.length === 1 ? "rate" : "rates"}</small></summary>
    <div className="planner-details">
      <p>Enter dated exchange rates as target currency per 1 unit of the source currency. The latest matching rate dated on or before each payment is used.</p>
      {fx.map((item, index) => {
        const change = (patch: Partial<typeof item>) => update(fx.map((row, i) => i === index ? { ...row, ...patch } : row));
        return <fieldset key={index} className="planner-inline-edit">
          <legend>Exchange rate {index + 1}</legend>
          <div className="planner-grid">
            <Pick label="From currency" choices={CURRENCY_CHOICES} value={item.from} change={(from) => change({ from })} />
            <Pick label="To currency" choices={CURRENCY_CHOICES} value={item.to} change={(to) => change({ to })} />
            <TimeField label="Rate effective date" value={item.date} change={(date) => change({ date })} />
            <DecimalField label="Rate" value={item.rate} change={(rate) => change({ rate })} />
          </div>
          <button type="button" className="planner-button planner-minor" onClick={() => update(fx.filter((_, i) => i !== index))}>Remove rate {index + 1}</button>
        </fieldset>;
      })}
      <button type="button" className="planner-button" disabled={fx.length >= 12} onClick={() => update([...fx, { from: "EUR", to: "USD", date: "", rate: "" }])}>Add exchange rate</button>
    </div>
  </details>;
}

const COST_STATES = [["known", "Included amount"], ["unknown", "Unknown, needs a quote"], ["excluded", "Outside this comparison"]] as const;

export function QuoteFields({ quote, change, remove }: {
  quote: PlanOption; change: (item: PlanOption) => void; remove: () => void;
}) {
  if (quote.kind === "hourly") return <details className="planner-quote" id={quote.id}>
    <summary>{quote.label || "Unnamed option"} <small>Archived</small></summary>
    <div className="planner-details">
      <p>This saved quote is archived. Add a fixed-term quote to compare rental costs.</p>
      <button type="button" className="planner-button planner-minor" onClick={remove}>Remove option</button>
    </div>
  </details>;
  const changeBase = (patch: Partial<PlanOption>) => change({ ...quote, ...patch } as PlanOption);
  const machine = quote.machine;
  const editFixed = (patch: Partial<FixedQuote>) => {
    if (quote.kind === "fixed") change({ ...quote, fixed: { ...quote.fixed, ...patch } });
  };
  const costs = quote.costs ?? [];
  const ownership = quote.kind === "owned" || quote.kind === "purchase";
  return <details className="planner-quote" id={quote.id}>
    <summary>{quote.label || "Unnamed option"} <small>{quote.currency}</small></summary>
    <div className="planner-details">
      {quote.kind === "purchase" && <div className="planner-grid">
        <DecimalField label="Purchase price" value={quote.purchase.price} change={(price) => change({ ...quote, purchase: { ...quote.purchase, price } })} />
        <TimeField label="Purchase payment date" hint={purchaseNeedsPaymentDate(quote.purchase) ? "Enter when you expect to pay." : "Uses the project start if left blank."}
          value={quote.purchase.date} type={quote.purchase.date?.includes("T") ? "datetime-local" : "date"}
          change={(date) => change({ ...quote, purchase: { ...quote.purchase, date: date || undefined } })} />
        <Pick label="Resale scenario" value={quote.resale ? "sale" : "no-proceeds"} choices={[
          ["no-proceeds", "Keep the Mac without counting resale proceeds"], ["sale", "Enter expected net sale proceeds"],
        ]} change={(scenario) => change({
          ...quote,
          purchase: { ...quote.purchase, resaleScenario: scenario === "no-proceeds" ? scenario : undefined },
          resale: scenario === "sale" ? quote.resale ?? { amount: "", date: "" } : undefined,
        })} />
      </div>}
      {quote.kind === "fixed" && <>
        <div className="planner-grid">
          <DecimalField label="Commitment (calendar months)" value={quote.fixed.termMonths ? String(quote.fixed.termMonths) : ""} change={(v) => editFixed({ termMonths: Number(v) })} />
          <TimeField label="Signing date" hint="Uses the project start if left blank." value={quote.fixed.signingDate} change={(signingDate) => editFixed({ signingDate: signingDate || undefined })} />
          <TimeField label="Service start date" value={quote.fixed.serviceStartDate} change={(serviceStartDate) => editFixed({ serviceStartDate: serviceStartDate || undefined })} />
        </div>
        <label className="planner-check"><input type="checkbox" checked={quote.fixed.acceptsFullTerm ?? false} onChange={(event) => editFixed({ acceptsFullTerm: event.target.checked })} />Pay full term for a shorter project</label>
        {quote.fixed.payments.map((pay, index) => <fieldset className="planner-inline-edit" key={index}>
          <legend>Installment {index + 1}</legend>
          <div className="planner-grid">
            <DecimalField label="Installment amount" value={pay.amount} change={(amount) => editFixed({ payments: quote.fixed.payments.map((p, i) => i === index ? { ...p, amount } : p) })} />
            <DecimalField label="Months after signing (0 = signing)" value={String(pay.monthsAfterSigning)} change={(v) => editFixed({ payments: quote.fixed.payments.map((p, i) => i === index ? { ...p, monthsAfterSigning: Number(v) } : p) })} />
          </div>
          {quote.fixed.payments.length > 1 && <button type="button" className="planner-button planner-minor" onClick={() => editFixed({ payments: quote.fixed.payments.filter((_, i) => i !== index) })}>Remove installment {index + 1}</button>}
        </fieldset>)}
        <button type="button" className="planner-button" disabled={quote.fixed.payments.length >= 12} onClick={() => editFixed({ payments: [...quote.fixed.payments, { amount: "", monthsAfterSigning: 1 }] })}>Add installment</button>
      </>}
      {ownership && <>
        {quote.kind === "owned" && <label className="planner-check"><input type="checkbox" checked={Boolean(quote.resale)} onChange={(e) => change({ ...quote, resale: e.target.checked ? { amount: "", date: "" } : undefined })} />Include sale proceeds</label>}
        {quote.resale && <div className="planner-grid">
          <DecimalField label="Expected net sale proceeds" hint="Enter your estimate after seller fees and other selling costs." value={quote.resale.amount} change={(amount) => change({ ...quote, resale: { ...quote.resale!, amount } })} />
          <TimeField label="Resale payment date" hint="Use the project end or a later date." type={quote.resale.date.includes("T") ? "datetime-local" : "date"} value={quote.resale.date} change={(date) => change({ ...quote, resale: { ...quote.resale!, date } })} />
        </div>}
      </>}
      <details className="planner-quote-meta">
        <summary>Machine and quote details</summary>
        <div className="planner-detail-fields">
          <div className="planner-grid">
            <TextField label="Quote name" value={quote.label} change={(label) => changeBase({ label })} />
            <Pick label="Quote currency" choices={CURRENCY_CHOICES} value={quote.currency} change={(currency) => changeBase({ currency })} />
            <TextField label="Provider or seller (optional)" value={quote.provider} change={(provider) => changeBase({ provider })} />
            <TextField label="Source reference (optional)" value={isPublishedPriceSource(quote.source) ? undefined : quote.source} change={(source) => changeBase({ source })} />
            <TimeField label="Quote checked or effective date" value={quote.verifiedOn} change={(verifiedOn) => changeBase({ verifiedOn: verifiedOn || undefined })} />
            <Pick label="Availability (optional)" choices={[
              ["unknown", "Not entered"], ["available", "Confirmed for planning"], ["indicative", "Estimate only"],
              ["limited", "Limited"], ["unavailable", "Unavailable"],
            ]} value={quote.availability ?? (quote.kind === "owned" ? "available" : quote.sourceKind === "synthetic" ? "indicative" : "unknown")} change={(availability) => changeBase({ availability: availability as PlanOption["availability"] })} />
            <TextField label="Model or exact configuration" value={machine.configuration} list="planner-machine-models" change={(configuration) => changeBase({ machine: { ...machine, configuration, configurationAliases: undefined } })} />
            <DecimalField label="Machine memory (GB)" value={machine.memoryGb?.toString()} change={(v) => changeBase({ machine: { ...machine, memoryGb: v ? Number(v) : undefined, configurationAliases: undefined } })} />
            <DecimalField label="Machine storage (GB)" value={machine.storageGb?.toString()} change={(v) => changeBase({ machine: { ...machine, storageGb: v ? Number(v) : undefined, configurationAliases: undefined } })} />
            <TextField label="Confirmed macOS version" value={machine.os} change={(os) => changeBase({ machine: { ...machine, os } })} />
            <TextField label="Machine region" value={machine.region} list="planner-machine-regions" change={(region) => changeBase({ machine: { ...machine, region, regionAliases: undefined } })} />
          </div>
          <fieldset className="planner-checks"><legend>Confirmed access</legend>
            {MACHINE_ACCESS_CHOICES.map(([access, label]) => <label key={access}>
              <input type="checkbox" checked={machine.accesses?.includes(access) ?? false} onChange={(event) => {
                const accesses = (machine.accesses ?? []).filter((item) => item !== access);
                if (event.target.checked) accesses.push(access);
                changeBase({ machine: { ...machine, accesses } });
              }} />{label}
            </label>)}
          </fieldset>
          {quote.kind === "fixed" && <TextField label="Renewal terms (optional)" value={quote.renewal}
            change={(renewal) => changeBase({ renewal })} />}
        </div>
      </details>
      <details className="planner-quote-meta">
        <summary>{ownership ? "Electricity and itemized costs" : "Itemized costs"}</summary>
        <div className="planner-detail-fields">
          {ownership && <>
            <label className="planner-check"><input type="checkbox" checked={Boolean(quote.power)} onChange={(e) => change({ ...quote, power: e.target.checked ? { tariff: "", activeWatts: "", idleWatts: "" } : undefined })} />Include measured electricity</label>
            {quote.power && <div className="planner-grid">
              <DecimalField label="Electricity tariff per kWh" value={quote.power.tariff} change={(tariff) => change({ ...quote, power: { ...quote.power!, tariff } })} />
              <DecimalField label="Active watts" value={quote.power.activeWatts} change={(activeWatts) => change({ ...quote, power: { ...quote.power!, activeWatts } })} />
              <DecimalField label="Idle watts" value={quote.power.idleWatts} change={(idleWatts) => change({ ...quote, power: { ...quote.power!, idleWatts } })} />
              <TimeField label="Electricity payment date" value={quote.power.paymentDate} change={(paymentDate) => change({ ...quote, power: { ...quote.power!, paymentDate: paymentDate || undefined } })} />
            </div>}
          </>}
          <div className="planner-costs">
            <h4>Itemized extras</h4>
            {costs.map((item, index) => {
              const update = (patch: Partial<typeof item>) => changeBase({ costs: costs.map((row, i) => i === index ? { ...row, ...patch } : row) });
              return <fieldset key={index} className="planner-inline-edit">
                <legend>{item.label || `Extra ${index + 1}`}</legend>
                <div className="planner-grid">
                  <TextField label="Cost label" value={item.label} change={(label) => update({ label })} />
                  <Pick label="Cost type" choices={[["other", "Non-tax cost"], ["tax", "Tax"]]} value={item.category ?? "other"}
                    change={(category) => update(category === "tax" ? { category, economicOnly: false } : { category: undefined })} />
                  <Pick label="Cost treatment" choices={COST_STATES} value={item.status} change={(status) => update({ status: status as typeof item.status })} />
                  {item.status === "known" && <>
                    <DecimalField label="Cost amount" value={item.amount} change={(amount) => update({ amount })} />
                    <TimeField label="Cost date (defaults to initial payment)" value={item.date} change={(date) => update({ date: date || undefined })} />
                  </>}
                </div>
                {item.status === "known" && item.category !== "tax" && <label className="planner-check"><input type="checkbox" checked={item.economicOnly ?? false} onChange={(e) => update({ economicOnly: e.target.checked })} />Economic cost only, such as your own labor</label>}
                {item.status === "excluded" && item.category !== "tax" && <label className="planner-check"><input type="checkbox" checked={item.optional ?? false} onChange={(e) => update({ optional: e.target.checked })} />Optional and unnecessary for this project</label>}
                <button type="button" className="planner-button planner-minor" onClick={() => changeBase({ costs: costs.filter((_, i) => i !== index) })}>Remove cost item {index + 1}</button>
              </fieldset>;
            })}
            <button type="button" className="planner-button" disabled={costs.length >= 16} onClick={() => changeBase({ costs: [...costs, { label: "Other expense", status: "unknown" }] })}>Add cost item</button>
          </div>
        </div>
      </details>
      <button type="button" className="planner-button planner-minor" onClick={remove}>Remove option</button>
    </div>
  </details>;
}
