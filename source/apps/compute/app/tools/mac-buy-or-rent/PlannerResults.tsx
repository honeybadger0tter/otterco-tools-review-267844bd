import type { ReactNode } from "react";
import type { PlanOption, PlanResult, PlanRow } from "@/lib/compute/mac-buy-or-rent/engine";
import { SampleData } from "../ToolShell";
import { isPublishedPriceSource, plannerDate, plannerMoney } from "./planner-display";

const compatibilityLabels = {
  compatible: "Requirements match",
  incompatible: "Does not meet requirements",
  unknown: "Fit unknown",
};

const scheduleLabels = [
  ["cashNetByProjectEnd", "Net cash by project end"],
  ["remainingLiability", "Due after project end"],
  ["terminalAssetValue", "Resale proceeds"],
  ["zeroResale", "Cost if you keep the Mac"],
  ["netEconomic", "Net cost including entered taxes"],
] as const;

function presentationReasons(row: PlanRow, option?: PlanOption) {
  return [...new Set([...row.compatibilityReasons, ...row.rankabilityReasons, ...row.caveats])].flatMap((reason) => {
    if (reason === "Excludes taxes. The amount is unknown." || reason === "The quote excludes taxes.") return [];
    if (row.kind === "reference" && option?.sourceKind === "public" && option.comparisonBlockers?.includes(reason)) return [];
    if (reason === "Availability not entered. This is a price estimate.") return ["Availability not confirmed."];
    if (reason.startsWith("Price last verified ") || /^Add one [A-Z]{3}→[A-Z]{3} FX rate dated on or before /.test(reason)) {
      return [reason.replace(/\b\d{4}-\d{2}-\d{2}\b/g, plannerDate)];
    }
    return [reason];
  });
}


type CostScale = { low: number; high: number };

function CostBar({ row, scale }: { row: PlanRow; scale: CostScale }) {
  const net = row.totals.beforeTaxEconomic;
  if (net === null) return null;
  const gross = net + (row.totals.terminalAssetValue ?? 0);
  const distance = scale.high - scale.low || 1;
  const x = (value: number) => 100 * (value - scale.low) / distance;
  return <div className="planner-cost-bar" aria-hidden="true">
    <span className="planner-cost-zero" style={{ left: x(0) + "%" }} />
    {net !== 0 && <span className="planner-cost-net" style={{
      left: x(Math.min(net, 0)) + "%", width: (x(Math.max(net, 0)) - x(Math.min(net, 0))) + "%",
    }} />}
    {gross > net && <span className="planner-cost-resale" style={{ left: x(net) + "%", width: (x(gross) - x(net)) + "%" }} />}
  </div>;
}

function PaymentTimeline({ rows, currency, mixed, projectEnd }: { rows: PlanRow[]; currency: string; mixed: boolean; projectEnd: string }) {
  const schedule = new Map<string, { label: string; amount: bigint; key: string; inflow: boolean }[]>();
  const midnight = "T00:00";
  const dateKey = (date: string) => date.includes("T") ? date : date + midnight;
  for (const row of rows) {
    const due = new Map<string, { cash: bigint; resale: bigint }>();
    for (const line of row.ledger) {
      if (line.kind === "economic" || !line.date || !line.comparisonMinor) continue;
      const date = dateKey(line.date);
      const amounts = due.get(date) ?? { cash: 0n, resale: 0n };
      amounts[line.kind] += BigInt(line.comparisonMinor);
      due.set(date, amounts);
    }
    for (const [date, { cash, resale }] of due) {
      const items = schedule.get(date) ?? [];
      if (cash !== 0n) items.push({ label: row.label, amount: cash, key: row.id + "-cash", inflow: false });
      if (resale !== 0n) items.push({ label: row.label, amount: resale, key: row.id + "-resale", inflow: true });
      schedule.set(date, items);
    }
  }
  if (!schedule.size) return null;
  const end = dateKey(projectEnd);
  if (!schedule.has(end)) schedule.set(end, []);
  return <section className="planner-timeline" aria-labelledby="planner-payment-title">
    <h3 id="planner-payment-title">Payment timeline</h3>
    <ol>{Array.from(schedule).sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => {
      const displayDate = date.endsWith(midnight) ? date.slice(0, 10) : date;
      return <li key={date} className={date === end ? "planner-timeline-end" : undefined}>
        <time dateTime={displayDate}>{plannerDate(displayDate)}</time>
        {date === end && <span className="planner-milestone">Project ends</span>}
        {items.length > 0 && <dl>{items.map(({ label, amount, key, inflow }) => <div key={key}>
          <dt>{label}{inflow && " · Resale proceeds"}</dt>
          <dd className={inflow ? "planner-inflow" : undefined}>{plannerMoney(amount, currency, { mixed, inflow })}</dd>
        </div>)}</dl>}
      </li>;
    })}</ol>
  </section>;
}

function OptionResult({ row, option, currency, mixed, scale, projectStart, ranked, position, showSampleOrigin, editOption, children }: {
  row: PlanRow; option?: PlanOption; currency: string; mixed: boolean; scale?: CostScale; projectStart: string; ranked: boolean; position?: number;
  showSampleOrigin: boolean; editOption: (id: string, field?: string) => void; children?: ReactNode;
}) {
  const useComparisonCurrency = ranked || row.currency === currency;
  const totals = useComparisonCurrency ? row.totals : row.originalTotals;
  const displayCurrency = useComparisonCurrency ? currency : row.currency;
  const money = (amount: number | null) => plannerMoney(amount, displayCurrency, { mixed });
  const published = option?.sourceKind === "offer" || option?.sourceKind === "public" || isPublishedPriceSource(option?.source);
  const origin = option?.sourceKind === "synthetic" ? (showSampleOrigin ? "Sample" : null) : published ? "Published estimate" : "Your input";
  const rankAndOrigin = [position ? "#" + position : null, origin].filter(Boolean).join(" · ");
  const machine = option?.machine.configuration;
  const purchase = option?.kind === "purchase" ? option.purchase : null;
  const keepsMac = option?.kind === "purchase" && !option.resale;
  const reasons = presentationReasons(row, option);
  const hasCash = row.ledger.length > 0 || totals.netEconomic !== null;
  const excluded = row.costs.filter(({ status, optional, category }) => status === "excluded" && optional && category !== "tax");
  const source = option && option.sourceKind !== "public" && option.sourceKind !== "offer"
    ? [option.provider, !published && option.source, option.verifiedOn && `Checked ${plannerDate(option.verifiedOn)}`, option.renewal].filter(Boolean).join(" · ")
    : "";
  const extraTotals = scheduleLabels.filter(([key]) => totals[key] !== null &&
    (key !== "zeroResale" || totals.terminalAssetValue !== null) &&
    (key !== "netEconomic" || totals.netEconomic !== totals.beforeTaxEconomic));
  const isOffer = option?.sourceKind === "offer";
  const canEdit = !ranked && option?.sourceKind !== "public" && (!isOffer || row.freshness === "current" || row.freshness === "stale");
  const dateRequired = purchase || option?.kind === "fixed";
  const repairs = canEdit ? [
    { when: (reason: string) => reason.includes("Select “Pay full term”"), label: "Review full-term choice", field: "Pay full term for a shorter project" },
    { when: (reason: string) => Boolean(dateRequired) && reason === "Payment date missing.",
      label: purchase ? "Add purchase payment date" : "Add signing date", field: isOffer ? "OtterCo signing date" : purchase ? "Purchase payment date" : "Signing date" },
    { when: (reason: string) => reason === "Choose whether to include resale proceeds.", label: "Resolve conflicting resale entries", field: "Resale scenario" },
    { when: (reason: string) => reason.startsWith("Purchase needs a valid amount"), label: "Add purchase price", field: "Purchase price" },
    { when: (reason: string) => reason === "Model not specified.", label: "Add machine configuration", field: "Model or exact configuration" },
  ].flatMap(({ when, label, field }) => {
    const reason = reasons.find(when);
    return reason ? [{ reason, label, field }] : [];
  }) : [];
  const primaryReasons = !ranked && reasons.length ? [...new Set([reasons[0], ...repairs.map(({ reason }) => reason)])] : [];
  const rest = reasons.filter((reason) => !primaryReasons.includes(reason));
  const editorId = isOffer ? "published-prices" : row.id;
  const financials = hasCash && <dl className="planner-totals">
    <div><dt>{row.subtotalOnly ? "Known due upfront" : "Due upfront"}</dt><dd>{money(totals.atSigning)}</dd></div>
    <div><dt>{row.subtotalOnly ? "Known due by project end" : "Due by project end"}</dt><dd>{money(totals.paidByProjectEnd)}</dd></div>
    <div><dt>{row.subtotalOnly ? "Known commitment" : "Full commitment"}</dt><dd>{money(totals.commitment)}</dd></div>
    <div><dt>{!ranked && row.subtotalOnly ? "Before-tax subtotal" : "Net cost before tax"}</dt>
      <dd>{money(totals.beforeTaxEconomic)}</dd>
      {purchase && (keepsMac || totals.terminalAssetValue !== null) &&
        <small>{keepsMac ? "Assumes no resale" : "Includes " + money(totals.terminalAssetValue) + " resale"}</small>}
    </div>
  </dl>;
  return <article className={`planner-result ${ranked ? "planner-ranked-row" : "planner-unranked-row"}`} aria-label={row.label || "Unnamed option"}>
    <header className="planner-result-head">
      <div>
        <h3>{row.label || "Unnamed option"}</h3>
        {rankAndOrigin && <p className="planner-origin">{rankAndOrigin}</p>}
      </div>
      <span className={`planner-fit planner-fit-${row.compatibility}`}>{row.kind === "hourly" ? "Archived quote" : compatibilityLabels[row.compatibility]}</span>
    </header>
    {ranked && financials}
    {ranked && scale && <CostBar row={row} scale={scale} />}
    {ranked && published && <p className="planner-readiness">
      {purchase ? "Confirm delivery and setup" : "Confirm availability and setup"} by {plannerDate(projectStart)}.
    </p>}
    {primaryReasons.map((reason) => <p key={reason} className="planner-source-line planner-blocker">{reason}</p>)}
    {canEdit && <div className="planner-repair-actions">
      {repairs.length ? repairs.map(({ label, field }) => <button key={field} className="planner-text-button" type="button"
        onClick={() => editOption(editorId, field)}>{label}</button>)
        : <button className="planner-text-button" type="button" onClick={() => editOption(editorId)}>
          {isOffer ? "Review published price" : "Edit option"}
        </button>}
    </div>}
    {children}
    {(hasCash || rest.length > 0 || machine || source) && <details className={hasCash ? "planner-option-details planner-ledger" : "planner-option-details"}>
      <summary>{hasCash ? "Cash schedule and details" : "Option details"}</summary>
      <div className="planner-option-evidence">
        {!ranked && financials}
        {machine && <p className="planner-source-line">{machine}</p>}
        {row.freshness === "stale" && option?.verifiedOn && <p className="planner-source-line">Stale price · checked {plannerDate(option.verifiedOn)}</p>}
        {row.availability === "limited" && <p className="planner-source-line">Limited availability.</p>}
        {rest.length > 0 && <ul className="planner-reasons">{rest.map((reason) => <li key={reason}>{reason}</li>)}</ul>}
        {extraTotals.length > 0 && <dl className="planner-totals planner-schedule-totals">
          {extraTotals.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{money(totals[key])}</dd></div>)}
        </dl>}
        {excluded.length > 0 && <p className="planner-source-line">Excluded from this estimate · {excluded.map(({ label }) => label).join(", ")}</p>}
        {row.ledger.length > 0 && <div className="planner-table-scroll" role="region" aria-label={`Dated ledger for ${row.label || "unnamed option"}`} tabIndex={0}>
          <table>
            <caption>{row.label || "Option"} cash schedule, ordered by due date</caption>
            <thead><tr><th scope="col">Due date</th><th scope="col">Item</th><th scope="col">Type</th><th scope="col">Quote amount</th>{row.currency !== currency && <th scope="col">In {currency}</th>}</tr></thead>
            <tbody>{row.ledger.map((line, index) => <tr key={index}>
              <td>{line.date ? plannerDate(line.date) : "Not set"}</td><th scope="row">{line.label}</th><td>{line.kind === "economic" ? "Economic only" : line.kind === "resale" ? "Cash inflow" : "Cash outflow"}</td>
              <td>{plannerMoney(line.amountMinor, line.currency, { mixed: mixed || row.currency !== currency, inflow: line.kind === "resale" })}</td>
              {row.currency !== currency && <td>{plannerMoney(line.comparisonMinor, currency, { mixed: true, inflow: line.kind === "resale" })}</td>}
            </tr>)}</tbody>
          </table>
        </div>}
        {source && <p className="planner-source-line">{source}</p>}
      </div>
    </details>}
  </article>;
}

export default function PlannerResults({ result, options, sample, clearSample, removeSampleOptions, projectStart, projectEnd, includeRental, editOption, rentalRowId, rentalHandoff }: {
  result: PlanResult; options: PlanOption[]; sample: boolean; clearSample: () => void; removeSampleOptions?: () => void;
  projectStart: string; projectEnd: string; includeRental: boolean;
  editOption: (id: string, field?: string) => void; rentalRowId?: string; rentalHandoff: ReactNode;
}) {
  if (result.errors.length) return <div className="planner-alert" role="alert"><strong>Check the planner inputs</strong>
    <ul>{result.errors.map((error) => <li key={error}>{error}</li>)}</ul>
  </div>;
  const rows = new Map(result.rows.map((row) => [row.id, row]));
  const quotes = new Map(options.map((option) => [option.id, option]));
  const ordered = result.rankedIds.flatMap((id) => {
    const row = rows.get(id);
    return row ? [row] : [];
  });
  const isSample = (id: string) => quotes.get(id)?.sourceKind === "synthetic";
  const winners = result.winnerIds.map((id) => ({ id, label: rows.get(id)?.label || "Unnamed option", sample: isSample(id) }));
  const sampleWinners = winners.filter((row) => row.sample).length;
  const winningProvenance = sampleWinners === 0 ? "" : sampleWinners === winners.length
    ? winners.length === 1 ? "Sample option" : "Sample options"
    : "Includes sample option";
  const ranks = new Map<number | null, number>();
  const scale = { low: 0, high: 0 };
  ordered.forEach((row, index) => {
    const net = row.totals.beforeTaxEconomic;
    if (!ranks.has(net)) ranks.set(net, index + 1);
    if (net !== null) {
      scale.low = Math.min(scale.low, net);
      scale.high = Math.max(scale.high, net + (row.totals.terminalAssetValue ?? 0));
    }
  });
  const ranked = new Set(result.rankedIds);
  const unresolved = result.rows.filter(({ id }) => {
    const source = quotes.get(id)?.sourceKind;
    return !ranked.has(id) && source !== "public" && (source !== "offer" || includeRental);
  });
  const displayed = [...ordered, ...unresolved];
  const showSampleOrigin = !sample || displayed.some(({ id }) => quotes.get(id)?.sourceKind !== "synthetic");
  const mixed = displayed.some(({ currency, ledger }) => ledger.length > 0 && currency !== result.currency);
  const money = (amount: number | bigint) => plannerMoney(amount, result.currency, { mixed });
  const [winner, alternative] = ordered;
  const winningCost = winner?.totals.beforeTaxEconomic;
  const alternativeCost = alternative?.totals.beforeTaxEconomic;
  const winningUpfront = winner?.totals.atSigning;
  const alternativeUpfront = alternative?.totals.atSigning;
  const costGap = winners.length === 1 && winningCost != null && alternativeCost != null
    ? BigInt(alternativeCost) - BigInt(winningCost) : null;
  const upfrontGap = winningUpfront != null && alternativeUpfront != null && winningUpfront > alternativeUpfront
    ? BigInt(winningUpfront) - BigInt(alternativeUpfront) : null;
  const buyingWins = costGap !== null && winner?.kind === "purchase" && alternative?.kind === "fixed";
  const sampleTradeoff = !sample && winner && alternative && (isSample(winner.id) || isSample(alternative.id));
  const winningResale = winner?.totals.terminalAssetValue ?? 0;
  const comparablePurchase = ordered.length === 2 ? ordered.find(({ kind }) => kind === "purchase") : undefined;
  const comparableRental = ordered.length === 2 ? ordered.find(({ kind }) => kind === "fixed") : undefined;
  const purchaseNet = comparablePurchase?.totals.beforeTaxEconomic;
  const rentalNet = comparableRental?.totals.beforeTaxEconomic;
  const resaleToTie = purchaseNet != null && rentalNet != null
    ? BigInt(purchaseNet) + BigInt(comparablePurchase?.totals.terminalAssetValue ?? 0) - BigInt(rentalNet)
    : null;
  const sampleBreakEven = !sample && comparablePurchase && comparableRental &&
    (isSample(comparablePurchase.id) || isSample(comparableRental.id));
  return <>
    <div className="planner-verdict tool-result-card">
      <div className="planner-verdict-head">
        <strong>{winners.length ? winners.length > 1 ? "Lowest estimated cost · tie" :
          ranked.size === 1 ? "One comparable estimate" : "Lowest estimated cost" : "No comparable estimate"}</strong>
        {sample && <SampleData onClear={clearSample} />}
        {removeSampleOptions &&
          <button className="planner-text-button" type="button" onClick={removeSampleOptions}>Remove sample options</button>}
      </div>
      <div role="status">
        {winningCost != null ? <>
          <p>{winners.map(({ id, label, sample: sampleOption }, index) =>
            <span key={id}>{index > 0 && " and "}{label}
              {sampleOption && sampleWinners < winners.length && " (sample)"}</span>)}</p>
          <p className="planner-verdict-amount">{money(winningCost)} <span>before tax</span>
            {!sample && winningProvenance && <> <span className="planner-winner-provenance">{winningProvenance}</span></>}</p>
        </> : <p>Check the requirements and payment details below.</p>}
        {buyingWins
          ? <p>{sampleTradeoff && "Sample comparison. "}Buying costs {money(costGap)} less{winningResale > 0 ? ` after an assumed ${money(winningResale)} resale` : ""}.
            {upfrontGap !== null && ` Renting requires ${money(upfrontGap)} less upfront.`}</p>
          : costGap !== null && upfrontGap !== null && <p>
            {sampleTradeoff && "Sample comparison. "}The lowest estimate costs {money(costGap)} less overall. {alternative?.label} requires {money(upfrontGap)} less upfront.
          </p>}
      </div>
      {!ranked.size && !unresolved.length && <button className="planner-text-button" type="button" onClick={() => editOption("planner-add", "Option type")}>Choose an option to compare</button>}
    </div>
    {ranked.size > 0 && <section className="planner-result-group" aria-labelledby="ranked-heading">
      <h3 id="ranked-heading">Compare costs</h3>
      {ordered.some(({ totals }) => (totals.terminalAssetValue ?? 0) > 0) &&
        <p className="planner-bar-key"><span /> Resale credit</p>}
      {resaleToTie !== null && resaleToTie > 0n && <p className="planner-breakeven">
        {sampleBreakEven && "Sample break-even. "}Buying costs less before tax if you net more than <strong>{money(resaleToTie)}</strong> from resale.
      </p>}
      {ordered.map((row) => <OptionResult key={row.id} row={row} option={quotes.get(row.id)} currency={result.currency} mixed={mixed}
        scale={scale} projectStart={projectStart} ranked showSampleOrigin={showSampleOrigin} editOption={editOption}
        position={ranked.size > 1 ? ranks.get(row.totals.beforeTaxEconomic) : undefined}>
        {row.id === rentalRowId && rentalHandoff}
      </OptionResult>)}
    </section>}
    <PaymentTimeline rows={ordered} currency={result.currency} mixed={mixed} projectEnd={projectEnd} />
    {unresolved.length > 0 && <section className="planner-result-group" aria-labelledby="unranked-heading">
      <h3 id="unranked-heading">Options that need a decision</h3>
      {unresolved.map((row) => <OptionResult key={row.id} row={row} option={quotes.get(row.id)} currency={result.currency}
        mixed={mixed} projectStart={projectStart} ranked={false} showSampleOrigin={showSampleOrigin} editOption={editOption} />)}
    </section>}
  </>;
}
