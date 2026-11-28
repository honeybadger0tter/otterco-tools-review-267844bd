"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { calculatePlan, getSnapshotFreshness, type PlanInput, type PlanOption } from "@/lib/compute/mac-buy-or-rent/engine";
import { APPLE_ULTRA_QUOTE_ID, PUBLIC_QUOTES, PUBLIC_CONFIGURATION_CHOICES, PUBLIC_REGION_CHOICES, getPublicQuoteFreshness, publicQuoteOptions } from "@/lib/compute/mac-buy-or-rent/catalog";
import { PILOT_LAUNCH_TARGET } from "@/lib/compute/early-access/public-terms";
import { PILOT_MACHINE, PILOT_MACHINE_ACCESSES, PLANNER_OFFER_VERSION, pilotHandoff, pilotOptions, plannerOffers } from "@/lib/compute/mac-buy-or-rent/offer";
import { MAC_BUY_OR_RENT_PATH } from "@/lib/compute/mac-buy-or-rent/route";
import { MEMORY_COST_HANDOFF_PREFIX, parseMemoryCostHandoff, type MemoryCostHandoff } from "@/lib/compute/memory-cost-handoff";
import {
  MAX_IMPORT_BYTES, PLANNER_TIME_ZONES, encodePlannerExport, ledgerCsv, parsePlannerImport,
  parseShare, PlannerTransferError, prepareShare, type PlannerState,
} from "@/lib/compute/mac-buy-or-rent/transfer";
import { ACCESS_CHOICES, CURRENCY_CHOICES, DecimalField, Field, FxFields, Pick, QuoteFields, Schedule, TextField, TimeField } from "./PlannerFields";
import PlannerResults from "./PlannerResults";
import { plannerDate, plannerMoney } from "./planner-display";

const SNAPSHOT_IDS = [...PUBLIC_QUOTES.map(({ id }) => id), ...plannerOffers.flatMap(({ id, term }) => term ? [id] : [])];
const KNOWN_SNAPSHOTS = new Set(SNAPSHOT_IDS);
const TIME_ZONES = PLANNER_TIME_ZONES.map((zone) => [zone, zone.replaceAll("_", " ")] as const);
const CHOICES = [
  ["owned", "Mac you already own"], ["new", "New purchase"], ["used", "Used purchase"],
  ["fixed", "Fixed-term rental"], ["reference", "Summary quote only"],
] as const;

type PlannerMode = "blank" | "sample" | "custom";

function blankState(): PlannerState {
  return {
    start: "", end: "", timeZone: "America/New_York", currency: "USD",
    requirements: { access: "flexible", minMemoryGb: 0 }, allocations: [], options: [],
    snapshotIds: [...SNAPSHOT_IDS],
  };
}

function example(): PlannerState {
  const machine = { memoryGb: 96, storageGb: 1000, configuration: "Mac Studio M5 Ultra" };
  const purchaseAccesses = PUBLIC_QUOTES.find(({ id }) => id === APPLE_ULTRA_QUOTE_ID)?.machine.accesses ?? ["local", "ci"] as const;
  return {
    ...blankState(),
    start: "2027-02-01", end: "2027-08-01", requirements: { access: "ci", minMemoryGb: 96 },
    options: [
      { id: "example-purchase", kind: "purchase", label: "Buy a 96 GB Mac Studio", machine: { ...machine, accesses: [...purchaseAccesses] }, currency: "USD", sourceKind: "synthetic",
        purchase: { price: "5499", date: "2027-02-01" }, resale: { amount: "1000", date: "2027-08-01" } },
      { id: "example-fixed", kind: "fixed", label: "Six-month Mac Studio rental", machine: { ...machine, accesses: [...PILOT_MACHINE_ACCESSES] }, currency: "USD", sourceKind: "synthetic",
        fixed: { termMonths: 6, signingDate: "2027-02-01", payments: [
          { amount: "3147", monthsAfterSigning: 0 }, { amount: "2247", monthsAfterSigning: 1 },
        ] } },
    ],
  };
}

function newQuote(choice: string, currency: string): PlanOption {
  const id = "private-" + crypto.randomUUID();
  const label = CHOICES.find(([key]) => key === choice)?.[1] ?? "My quote";
  const base = { id, label, currency, sourceKind: "manual" as const, machine: {} };
  if (choice === "owned") return { ...base, kind: "owned" };
  if (choice === "reference") return { ...base, kind: "reference" };
  const costs = [{ label: "Applicable taxes", category: "tax" as const, status: "unknown" as const }];
  if (choice === "fixed") return { ...base, costs, kind: "fixed", fixed: { termMonths: 0, payments: [{ amount: "", monthsAfterSigning: 0 }] } };
  return { ...base, costs, kind: "purchase", purchase: { price: "" } };
}

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function PublishedPrices({ ids, copyQuote, quoteLimitReached, signingDate, changeSigningDate, fullTerm, changeFullTerm, requestRental }: {
  ids: string[]; copyQuote: (id: string) => void; quoteLimitReached: boolean;
  signingDate: string; changeSigningDate: (date: string) => void;
  fullTerm: string; changeFullTerm: (value: string) => void;
  requestRental: () => void;
}) {
  const purchases = PUBLIC_QUOTES.filter((quote) => quote.kind === "purchase").filter(({ id }) => ids.includes(id));
  const offers = plannerOffers.flatMap(({ id, term }) => term && ids.includes(id) ? [term] : []);
  const offerFreshness = getSnapshotFreshness(PLANNER_OFFER_VERSION);
  const canPlanRental = offers.length > 0 && (offerFreshness === "current" || offerFreshness === "stale");
  if (!purchases.length && !offers.length) return null;
  return <details className="planner-inset planner-published-prices" id="published-prices" onToggle={(event) => {
    if (event.currentTarget.open && canPlanRental) requestRental();
  }}>
    <summary>Use a published price</summary>
    <p>Prices are in USD before tax. Enter payment dates to compare them. Check availability and setup for either option.</p>
    <div className="planner-price-pair">
      {purchases.length > 0 && <section aria-labelledby="published-purchase-heading">
        <h3 id="published-purchase-heading">Apple U.S. purchase</h3>
        {purchases.map((quote) => {
          const freshness = getPublicQuoteFreshness(quote);
          const memory = `${quote.machine.memoryGb} GB`;
          return <div className="planner-published-option" key={quote.id}>
            <p><strong>{plannerMoney(Number(quote.amount) * 100, "USD")}</strong> · {memory}</p>
            <p className="planner-source-line">Prices checked {plannerDate(quote.verifiedOn)}{freshness !== "current" && ` · ${freshness}`}</p>
            {(freshness === "current" || freshness === "stale") &&
              <button type="button" className="planner-text-button" disabled={quoteLimitReached} onClick={() => copyQuote(quote.id)}>
                {quote.id === APPLE_ULTRA_QUOTE_ID || purchases.length === 1 ? "Use Apple purchase price" : `Use the ${memory} price`}
              </button>}
          </div>;
        })}
      </section>}
      {offers.length > 0 && <section aria-labelledby="published-rental-heading">
        <h3 id="published-rental-heading">OtterCo rental</h3>
        {offers.map((term) => <p key={term.code}><strong>{term.total}</strong> · {term.length}</p>)}
        <p className="planner-source-line">Prices checked {plannerDate(PLANNER_OFFER_VERSION)}{offerFreshness !== "current" && ` · ${offerFreshness}`}</p>
      </section>}
    </div>
    {canPlanRental && <>
      <p className="planner-source-line">OtterCo early access is planned for {PILOT_LAUNCH_TARGET}. The rental supports remote desktop or CI.</p>
      <div className="planner-grid">
        <TimeField label="OtterCo signing date" hint="Starts the rental payment schedule." value={signingDate} change={changeSigningDate} />
        <Pick label="Pay full term for a shorter project" value={fullTerm} change={changeFullTerm} choices={[
          ["none", "Only a term that matches my dates"], ["3", "Entire three-month term"],
          ["6", "Entire six-month term"], ["any", "Either entire term"],
        ]} />
      </div>
    </>}
    <p><a href="#public-rates">Price sources and selections</a></p>
  </details>;
}

function PublicSources({ ids, update, copyQuote, quoteLimitReached }: {
  ids: string[]; update: (ids: string[]) => void;
  copyQuote: (id: string) => void; quoteLimitReached: boolean;
}) {
  function include(id: string, selected: boolean) {
    update(selected ? [...ids, id] : ids.filter((item) => item !== id));
  }
  const missing = ids.filter((id) => !KNOWN_SNAPSHOTS.has(id));
  const offerFreshness = getSnapshotFreshness(PLANNER_OFFER_VERSION);
  return <details className="planner-panel" id="public-rates">
    <summary>Public prices and sources <small>{ids.filter((id) => KNOWN_SNAPSHOTS.has(id)).length} selected</small></summary>
    <div className="planner-details">
      <p>OtterCo prices cover the full rental term. Ask for a quote for project-specific setup.</p>
      {(offerFreshness === "stale" || offerFreshness === "expired") &&
        <p>OtterCo rates are {offerFreshness}. Prices checked {plannerDate(PLANNER_OFFER_VERSION)}.</p>}
      <div className="planner-source-grid">
        {PUBLIC_QUOTES.map((quote) => {
          const freshness = getPublicQuoteFreshness(quote);
          return <article className="planner-source-card" key={quote.id}>
            <h3><label><input type="checkbox" checked={ids.includes(quote.id)} onChange={(e) => include(quote.id, e.target.checked)} />{quote.label}</label></h3>
            <p><strong>{quote.tariffLabel.replace(/^USD /, "$")}</strong></p>
            {quote.kind === "purchase" ? <><p>{quote.billing}</p><p>{quote.paymentSchedule}</p></> : <>
              <p>MacStadium lists payment at purchase and on the first of each calendar month.</p>
              <p>Check inventory, data center, first-month proration, tax, renewal, and cancellation in your account quote.</p>
            </>}
            {(freshness === "stale" || freshness === "expired") &&
              <p>Price {freshness}. Checked {plannerDate(quote.verifiedOn)}.</p>}
            <details className="planner-inset planner-source-notes">
              <summary>Sources</summary>
              <p>{quote.machine.configuration}</p>
              {quote.kind === "purchase" && <p>{quote.availabilityNote}{quote.machine.storageGb === 1000 && " Apple lists 1 TB as 1,000 GB before formatting."}</p>}
              <p>Prices checked {plannerDate(quote.verifiedOn)}</p>
              <ul>{quote.sources.map(({ label, url }) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
            </details>
            {quote.kind !== "reference" && (freshness === "current" || freshness === "stale") &&
              <button className="planner-button" type="button" disabled={quoteLimitReached} onClick={() => copyQuote(quote.id)}>Start an editable quote</button>}
          </article>;
        })}
        {plannerOffers.map(({ id, term, months }) => <article className="planner-source-card" key={id}>
          <h3><label><input type="checkbox" disabled={!term} checked={ids.includes(id)} onChange={(e) => include(id, e.target.checked)} />OtterCo Compute · {months} months</label></h3>
          {term ? <>
            <p><strong>{term.total} before tax</strong> · {term.paymentTiming}</p>
            <details className="planner-inset planner-source-notes">
              <summary>Sources</summary>
              <p>{PILOT_MACHINE}</p>
              <p>Prices checked {plannerDate(PLANNER_OFFER_VERSION)}</p>
              <ul><li><a href="/compute" target="_blank" rel="noreferrer">OtterCo Compute public rental terms</a></li></ul>
            </details>
          </> : <p>Current terms are unavailable in the planner.</p>}
        </article>)}
      </div>
      {missing.length > 0 && <div className="planner-alert">
        <p>{missing.length} price {missing.length === 1 ? "snapshot is" : "snapshots are"} unavailable.</p>
        <button type="button" className="planner-button" onClick={() => update(ids.filter((id) => KNOWN_SNAPSHOTS.has(id)))}>Remove unavailable snapshots</button>
      </div>}
    </div>
  </details>;
}

function showField(id: string, fieldName?: string) {
  const editor = document.getElementById(id);
  if (!editor) return;
  const field = fieldName && [...editor.querySelectorAll("label")].find((label) =>
    (label.querySelector(":scope > span")?.textContent ?? label.textContent)?.trim() === fieldName)?.control;
  for (let ancestor: HTMLElement | null = field || editor; ancestor; ancestor = ancestor.parentElement) {
    if (ancestor instanceof HTMLDetailsElement) ancestor.open = true;
  }
  (field || editor.querySelector("summary"))?.focus();
}

function removeFragment() {
  if (location.hash.startsWith("#plan=") || location.hash.startsWith(MEMORY_COST_HANDOFF_PREFIX)) {
    history.replaceState(history.state, "", MAC_BUY_OR_RENT_PATH);
  }
}

export default function MacPlanner({ children }: { children: ReactNode }) {
  const [state, setState] = useState<PlannerState>(blankState);
  const [compared, setCompared] = useState(false);
  const [mode, setMode] = useState<PlannerMode>("blank");
  const [purpose, setPurpose] = useState("");
  const [rentalRequested, setRentalRequested] = useState(false);
  const [newKind, setNewKind] = useState("owned");
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [preview, setPreview] = useState<ReturnType<typeof prepareShare> | null>(null);
  const [incomingMemoryTarget, setIncomingMemoryTarget] = useState<MemoryCostHandoff | null>(null);
  const [modeledMemoryTarget, setModeledMemoryTarget] = useState<boolean>(false);
  const editRevision = useRef(0);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const exampleButton = useRef<HTMLButtonElement>(null);

  function update(patch: Partial<PlannerState>) {
    editRevision.current++;
    setMode("custom");
    setState((previous) => ({ ...previous, ...patch }));
    setPreview(null);
    setNotice("");
    setIssue("");
  }
  function replace(next: PlannerState, nextMode: PlannerMode = "custom") {
    editRevision.current++;
    setMode(nextMode);
    setState(next);
    setPurpose("");
    setRentalRequested(Boolean(next.offerSigningDate || (next.considerPilot && next.considerPilot !== "none")));
    setNewKind("owned");
    setCompared(false);
    setPreview(null);
    setNotice("");
    setIssue("");
    setIncomingMemoryTarget(null);
    setModeledMemoryTarget(false);
  }
  function reset() {
    replace(blankState(), "blank");
    removeFragment();
    setNotice(mode === "sample" ? "Sample cleared." : "Planner reset.");
    requestAnimationFrame(() => exampleButton.current?.focus());
  }
  useEffect(() => {
    function readFragment() {
      if (location.hash.startsWith(MEMORY_COST_HANDOFF_PREFIX)) {
        const target = parseMemoryCostHandoff(location.hash);
        if (!target) {
          setIncomingMemoryTarget(null);
          setIssue("This Memory Planner target link is invalid.");
          return;
        }
        setIssue("");
        if (editRevision.current === 0) {
          editRevision.current++;
          setState((previous) => ({
            ...previous, requirements: { ...previous.requirements, minMemoryGb: target.minimumMemoryGb },
          }));
          setMode("custom");
          setModeledMemoryTarget(true);
          removeFragment();
        } else setIncomingMemoryTarget(target);
        return;
      }
      setIncomingMemoryTarget(null);
      if (!location.hash.startsWith("#plan=")) return;
      editRevision.current++;
      try {
        const { payload, unavailableSnapshotIds } = parseShare(location.hash, KNOWN_SNAPSHOTS);
        setState({
          ...blankState(), start: payload.start, end: payload.end, timeZone: payload.timeZone, currency: payload.currency,
          requirements: { access: payload.access, minMemoryGb: payload.minMemoryGb, minStorageGb: payload.minStorageGb },
          snapshotIds: payload.snapshotIds,
        });
        setCompared(true);
        setMode("custom");
        setPurpose("");
        setRentalRequested(false);
        setPreview(null);
        setModeledMemoryTarget(false);
        setNotice("Shared settings loaded. Add your own usage schedule and quotes to complete the comparison.");
        setIssue(unavailableSnapshotIds.length ? "Some snapshots in this link are unavailable. See Public prices and sources in the guide." : "");
      } catch (error) {
        setIssue(error instanceof PlannerTransferError ? error.message : "This share link is invalid. Ask for a new one or start a new comparison.");
      }
    }
    const initial = setTimeout(readFragment, 0);
    window.addEventListener("hashchange", readFragment);
    return () => { clearTimeout(initial); window.removeEventListener("hashchange", readFragment); };
  }, []);
  useEffect(() => {
    let opened: HTMLDetailsElement[] = [];
    function preparePrint() {
      opened = Array.from(document.querySelectorAll<HTMLDetailsElement>("#comparison :is(.planner-ledger, .planner-option-details):not([open])"));
      opened.forEach((details) => { details.open = true; });
    }
    function finishPrint() {
      opened.forEach((details) => { details.open = false; });
      opened = [];
    }
    window.addEventListener("beforeprint", preparePrint);
    window.addEventListener("afterprint", finishPrint);
    return () => {
      window.removeEventListener("beforeprint", preparePrint);
      window.removeEventListener("afterprint", finishPrint);
    };
  }, []);

  const { considerPilot = "none", offerSigningDate = "" } = state;
  const input = useMemo<PlanInput>(() => ({
    ...state,
    options: [
      ...state.options.filter(({ id }) => !KNOWN_SNAPSHOTS.has(id)),
      ...publicQuoteOptions(state.snapshotIds),
      ...pilotOptions(state.snapshotIds, considerPilot, offerSigningDate),
    ],
  }), [state, considerPilot, offerSigningDate]);
  const result = useMemo(() => compared ? calculatePlan(input, { asOf: new Date().toISOString().slice(0, 10) }) : null, [compared, input]);
  const canRemoveSampleOptions = mode === "custom" && state.options.some(({ sourceKind }) => sourceKind === "synthetic");
  const rentalRowId = result && pilotHandoff(input, result, "xcode")
    ? result.rankedIds.find((id) => input.options.some((option) => option.id === id && option.sourceKind === "offer")) : undefined;
  const handoff = result && rentalRowId && pilotHandoff(input, result, purpose);
  const requirement = <K extends keyof PlanInput["requirements"]>(key: K, value: PlanInput["requirements"][K]) => {
    if (key === "minMemoryGb") setModeledMemoryTarget(false);
    update({ requirements: { ...state.requirements, [key]: value } });
  };
  const timeFieldType = (value: string) => value.includes("T") ? "datetime-local" : "date";
  const focusMemoryTarget = () => showField("planner-more-requirements", "Minimum memory (GB)");

  function dismissMemoryTarget() {
    setIncomingMemoryTarget(null);
    if (location.hash.startsWith(MEMORY_COST_HANDOFF_PREFIX)) removeFragment();
  }

  function applyMemoryTarget(target: MemoryCostHandoff) {
    requirement("minMemoryGb", target.minimumMemoryGb);
    setModeledMemoryTarget(true);
    dismissMemoryTarget();
    requestAnimationFrame(focusMemoryTarget);
  }

  function compare() {
    setCompared(true);
    requestAnimationFrame(() => {
      const heading = resultHeading.current;
      if (!heading) return;
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: window.matchMedia("(max-width: 960px)").matches ? "start" : "nearest" });
    });
  }

  function addOption(quote: PlanOption, fieldName?: string) {
    update({ options: [...state.options, quote] });
    requestAnimationFrame(() => showField(quote.id, fieldName));
  }

  function removeSampleOptions() {
    update({ options: state.options.filter(({ sourceKind }) => sourceKind !== "synthetic") });
    setNotice("Sample options removed.");
    requestAnimationFrame(() => {
      if (result && !result.errors.length) resultHeading.current?.focus({ preventScroll: true });
      else showField("planner-add", "Option type");
    });
  }

  function copyPublicQuote(snapshotId: string) {
    const source = PUBLIC_QUOTES.find(({ id }) => id === snapshotId);
    if (!source || !["current", "stale"].includes(getPublicQuoteFreshness(source))) return;
    const [snapshot] = publicQuoteOptions([snapshotId]);
    if (!snapshot || snapshot.kind === "reference" || state.options.length >= 24) return;
    const id = "private-" + crypto.randomUUID();
    const draft: PlanOption = {
      ...snapshot, id, label: `${snapshot.label} estimate`, sourceKind: "manual",
      source: `Public snapshot ${snapshotId}`,
    };
    addOption(draft, draft.kind === "purchase" ? "Purchase payment date" : undefined);
  }

  async function importFile(file?: File) {
    if (!file) return;
    const revision = ++editRevision.current;
    if (file.size > MAX_IMPORT_BYTES) {
      setIssue("Import failed. Choose a version 1 planner JSON file under 96 KiB.");
      return;
    }
    try {
      const imported = parsePlannerImport(await file.text());
      if (revision !== editRevision.current) return;
      replace(imported);
      removeFragment();
      setNotice("Planner JSON imported. Review the fields and compare options.");
    } catch (error) {
      if (revision === editRevision.current) setIssue(error instanceof PlannerTransferError ? error.message : "Import failed. Choose a version 1 planner JSON file under 96 KiB.");
    }
  }

  return <>
    <div className="planner-interactive">
      <datalist id="planner-machine-models">{PUBLIC_CONFIGURATION_CHOICES.map((model) => <option key={model} value={model} />)}</datalist>
      <datalist id="planner-machine-regions">{PUBLIC_REGION_CHOICES.map((region) => <option key={region} value={region} />)}</datalist>
      <div className="planner-entry">
        <section className="planner-start" aria-labelledby="project-heading">
          <h2 id="project-heading">Project requirements</h2>
          <div className="planner-project-fields">
            <TimeField label="Project starts" type={timeFieldType(state.start)} value={state.start} change={(start) => update({ start })} />
            <TimeField label="Project ends" hint="First day you no longer need the Mac." type={timeFieldType(state.end)} value={state.end} change={(end) => update({ end })} />
            <Pick label="Access" value={state.requirements.access} choices={ACCESS_CHOICES} change={(v) => requirement("access", v as PlanInput["requirements"]["access"])} />
          </div>
          {incomingMemoryTarget && <section className="planner-inset" aria-labelledby="planner-memory-target-heading">
            <h3 id="planner-memory-target-heading">Memory Planner target</h3>
            <p>{incomingMemoryTarget.minimumMemoryGb} GB minimum, based on a modeled lower bound.</p>
            <div className="planner-action-bar">
              <button className="planner-button" type="button" onClick={() => applyMemoryTarget(incomingMemoryTarget)}>Apply memory target</button>
              <button className="planner-text-button" type="button" onClick={dismissMemoryTarget}>Dismiss memory target</button>
            </div>
          </section>}
          {modeledMemoryTarget && <p className="planner-source-line">
            <strong>{state.requirements.minMemoryGb} GB minimum</strong> from Memory Planner, based on a modeled lower bound. A whole-run measurement may require more memory.
            {" "}<button className="planner-text-button" type="button" onClick={focusMemoryTarget}>Edit memory target</button>
          </p>}
          <div className="planner-start-actions">
            <div className="planner-add" id="planner-add">
              <Pick label="Option type" value={newKind} choices={CHOICES} change={(kind) => { setNewKind(kind); setMode("custom"); }} />
              <button type="button" className="planner-button" disabled={state.options.length >= 24} onClick={() => {
                const quote = newQuote(newKind, state.currency);
                addOption(quote, quote.kind === "purchase" ? "Purchase price" : quote.kind === "fixed" ? "Commitment (calendar months)" : undefined);
              }}>Add option</button>
            </div>
            <div className="planner-action-bar">
              <button className="planner-button planner-primary" type="button" onClick={compare}>Compare options</button>
              {mode === "blank" && <button className="planner-button tool-example-button" type="button" ref={exampleButton} onClick={() => {
                replace(example(), "sample");
                removeFragment();
                compare();
              }}>Try an example</button>}
              {mode === "custom" && <button className="planner-button tool-reset-button" type="button" onClick={reset}>Reset</button>}
            </div>
          </div>
          <p className="tool-local-note">Processed in your browser</p>
          <div className="planner-project-controls">
            <details className="planner-inset" id="planner-more-requirements">
              <summary>More requirements</summary>
              <div className="planner-grid">
                <DecimalField label="Minimum memory (GB)" hint="Zero leaves memory flexible." value={String(state.requirements.minMemoryGb)} change={(v) => requirement("minMemoryGb", Number(v))} />
                <Pick label="Project time zone" value={state.timeZone} choices={TIME_ZONES} change={(timeZone) => update({ timeZone })} />
                <Pick label="Comparison currency" value={state.currency} choices={CURRENCY_CHOICES} change={(currency) => update({ currency })} />
                <TextField label="Exact macOS version (optional)" value={state.requirements.os} change={(os) => requirement("os", os)} />
                <TextField label="Model or exact configuration (optional)" list="planner-machine-models" value={state.requirements.configuration} change={(configuration) => requirement("configuration", configuration)} />
                <TextField label="Required machine region (optional)" list="planner-machine-regions" value={state.requirements.region} change={(region) => requirement("region", region)} />
                <DecimalField label="Minimum storage (GB, optional)" hint="Use the advertised decimal capacity. 1 TB equals 1,000 GB." value={state.requirements.minStorageGb?.toString()} change={(v) => requirement("minStorageGb", v ? Number(v) : undefined)} />
              </div>
              <Schedule allocations={state.allocations} update={(allocations) => update({ allocations })} />
              <FxFields fx={state.fx ?? []} update={(fx) => update({ fx })} />
            </details>
            <PublishedPrices ids={state.snapshotIds} copyQuote={copyPublicQuote} quoteLimitReached={state.options.length >= 24}
              requestRental={() => setRentalRequested(true)} signingDate={offerSigningDate} changeSigningDate={(date) => {
                setRentalRequested(true);
                update({ offerSigningDate: date });
              }} fullTerm={considerPilot} changeFullTerm={(value) => {
                setRentalRequested(true);
                update({ considerPilot: value as typeof considerPilot });
              }} />
          </div>
        </section>
        {state.options.length > 0 && <section className="planner-options" aria-labelledby="quotes-heading">
          <h2 id="quotes-heading">Your Macs and quotes</h2>
          {canRemoveSampleOptions && (!result || result.errors.length > 0) &&
            <button className="planner-text-button" type="button" onClick={removeSampleOptions}>Remove sample options</button>}
          {state.options.map((quote) => <QuoteFields key={quote.id} quote={quote}
            change={(item) => update({ options: state.options.map((row) => row.id === item.id ? item : row) })}
            remove={() => update({ options: state.options.filter((row) => row.id !== quote.id) })}
          />)}
        </section>}
        <details className="planner-panel planner-import">
          <summary>Import a planner file</summary>
          <div className="planner-details">
            <Field label="Import planner JSON"><input type="file" accept="application/json,.json" onChange={(e) => {
              const file = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              void importFile(file);
            }} /></Field>
          </div>
        </details>
        {notice && <p role="status" className="planner-notice">{notice}</p>}
        {issue && <p role="alert" className="planner-alert">{issue}</p>}
      </div>
      <div className="planner-output">
        {result && <section id="comparison" className="planner-comparison" aria-labelledby="comparison-heading">
          <h2 id="comparison-heading" ref={resultHeading} tabIndex={-1}>Comparison</h2>
          <PlannerResults result={result} options={input.options} sample={mode === "sample"} projectStart={state.start} projectEnd={state.end}
            clearSample={reset}
            removeSampleOptions={canRemoveSampleOptions ? removeSampleOptions : undefined}
            includeRental={rentalRequested}
            editOption={showField} rentalRowId={rentalRowId}
            rentalHandoff={<div className="planner-handoff">
              <Pick label="Primary purpose" value={purpose} change={setPurpose} choices={[
                ["", "Choose if relevant"], ["xcode", "Develop or test an Xcode / Apple-platform project"],
                ["ai", "Develop or test AI software"], ["other", "Another purpose, including hosting, production inference, or standalone training"],
              ]} />
              {handoff && <a href={handoff} rel="noreferrer">Review dedicated Mac terms</a>}
            </div>}
          />
          {!result.errors.length && <p className="planner-source-line">
            {plannerDate(state.start)} to {plannerDate(state.end)} · {state.timeZone.replaceAll("_", " ")} · {state.requirements.minMemoryGb ? `${state.requirements.minMemoryGb} GB minimum` : "No minimum memory"} · {ACCESS_CHOICES.find(([key]) => key === state.requirements.access)?.[1]}
            {modeledMemoryTarget && " · Memory Planner target based on a modeled lower bound"}
          </p>}
        </section>}
        {!result && <section className="tool-result-card planner-placeholder" aria-label="Comparison">
          <p>Cost and cash schedule</p>
          <h2>What will the project cost?</h2>
          <p>Set project dates, add a Mac or use a published price, then compare what is due upfront and by the project end.</p>
        </section>}
        {result && !result.errors.length && <details className="planner-panel planner-files tool-export" id="planner-files">
          <summary>Export</summary>
          <div className="planner-details">
            <p>Downloads and printouts can include private quotes. Anyone with your share link can read the project settings and public price selections shown in its preview.</p>
            <div className="planner-action-bar">
              {result.rows.length > 0 && <>
                <button type="button" className="planner-button" onClick={() => download("mac-buy-or-rent.csv", ledgerCsv(result.rows, state.currency), "text/csv;charset=utf-8")}>Download CSV</button>
                <button type="button" className="planner-button" onClick={() => window.print()}>Print report</button>
              </>}
              <button type="button" className="planner-button" onClick={() => {
                try { download("mac-buy-or-rent.json", encodePlannerExport(state), "application/json"); }
                catch (error) { setIssue(error instanceof PlannerTransferError ? error.message : "Export failed. Check your planner inputs."); }
              }}>Download JSON</button>
              <button type="button" className="planner-button" onClick={() => {
                try { setPreview(prepareShare(state, KNOWN_SNAPSHOTS)); setIssue(""); setNotice(""); }
                catch (error) { setPreview(null); setIssue(error instanceof PlannerTransferError ? error.message : "Share preview failed. Check your dates and selected snapshots."); }
              }}>Preview share link</button>
            </div>
            {preview && <div className="planner-inset">
              <h3>Share preview</h3>
              <dl className="planner-share-fields">
                <div><dt>Project dates</dt><dd>{plannerDate(preview.payload.start)} to {plannerDate(preview.payload.end)}</dd></div>
                <div><dt>Time zone and currency</dt><dd>{preview.payload.timeZone} · {preview.payload.currency}</dd></div>
                <div><dt>Access and memory</dt><dd>{ACCESS_CHOICES.find(([key]) => key === preview.payload.access)?.[1]} · {preview.payload.minMemoryGb} GB minimum</dd></div>
                {preview.payload.minStorageGb !== undefined && <div><dt>Minimum storage</dt><dd>{preview.payload.minStorageGb} GB</dd></div>}
                <div><dt>Public price selections</dt><dd>{preview.payload.snapshotIds.map((id) =>
                  PUBLIC_QUOTES.find((quote) => quote.id === id)?.label ??
                  plannerOffers.find((offer) => offer.id === id)?.term?.length.replace(/^/, "OtterCo · ") ??
                  "Unavailable price").join(", ") || "None"}</dd></div>
              </dl>
              <button type="button" className="planner-button" onClick={async () => {
                try {
                  await navigator.clipboard.writeText(location.origin + MAC_BUY_OR_RENT_PATH + preview.fragment);
                  setNotice("Share link copied.");
                } catch {
                  setIssue("Clipboard access was blocked. You can copy the link from the field below.");
                }
              }}>Copy share link</button>
              <Field label="Share link"><input readOnly value={typeof window === "undefined" ? preview.fragment : location.origin + MAC_BUY_OR_RENT_PATH + preview.fragment} /></Field>
            </div>}
          </div>
        </details>}
      </div>
    </div>
    <section id="tool-guide" className="planner-method" aria-labelledby="method-heading">
      <h2 id="method-heading">How it works</h2>
      {children}
      <PublicSources ids={state.snapshotIds} update={(snapshotIds) => update({ snapshotIds })}
        copyQuote={copyPublicQuote} quoteLimitReached={state.options.length >= 24} />
    </section>
  </>;
}
