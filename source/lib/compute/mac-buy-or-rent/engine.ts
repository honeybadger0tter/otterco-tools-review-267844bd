export type Access = "desktop" | "local" | "ci";
export type Availability = "available" | "indicative" | "limited" | "unavailable" | "unknown";

export type Machine = {
  memoryGb?: number;
  storageGb?: number;
  os?: string;
  configuration?: string;
  configurationAliases?: readonly string[];
  region?: string;
  regionAliases?: readonly string[];
  accesses?: Access[];
};

export type CostItem = {
  label: string;
  category?: "tax";
  status: "known" | "unknown" | "excluded";
  amount?: string;
  date?: string;
  economicOnly?: boolean;
  optional?: boolean;
};

export type Allocation = { host: string; start: string; end: string; activeHours?: string };
export type FxRate = { from: string; to: string; date: string; rate: string };
export type Power = { tariff: string; activeWatts: string; idleWatts: string; paymentDate?: string };
export type Resale = { amount: string; date: string };

/** Retained to read version 1 planner exports. Hourly quotes no longer calculate. */
export type HourlyQuote = {
  rate: string;
  minimumHours: string;
  roundingMinutes?: number;
  allocationMode: "released" | "retained";
  timing: "start" | "end" | "unknown";
  paymentDate?: string;
};

export type FixedQuote = {
  termMonths: number;
  signingDate?: string;
  serviceStartDate?: string;
  acceptsFullTerm?: boolean;
  payments: { amount: string; monthsAfterSigning: number }[];
};

type PurchaseQuote = {
  price: string;
  date?: string;
  requirePaymentDate?: true;
  readyByStart?: boolean;
  resaleScenario?: "no-proceeds";
};

export function purchaseNeedsPaymentDate(purchase: PurchaseQuote) {
  // Older exports used the readiness field to mark copied published prices.
  return purchase.requirePaymentDate === true || purchase.readyByStart !== undefined;
}

type OptionDetails = {
  id: string;
  label: string;
  provider?: string;
  source?: string;
  renewal?: string;
  machine: Machine;
  currency: string;
  sourceKind?: "manual" | "public" | "offer" | "synthetic";
  verifiedOn?: string;
  availability?: Availability;
  costs?: CostItem[];
  comparisonBlockers?: string[];
};

type LocalCosts = { power?: Power; resale?: Resale };

export type PlanOption = OptionDetails & (
  | ({ kind: "owned" } & LocalCosts)
  | ({ kind: "purchase"; purchase: PurchaseQuote } & LocalCosts)
  | { kind: "hourly"; hourly: HourlyQuote }
  | { kind: "fixed"; fixed: FixedQuote }
  | { kind: "reference" }
);

export type Requirements = {
  access: Access | "flexible";
  minMemoryGb: number;
  minStorageGb?: number;
  os?: string;
  configuration?: string;
  region?: string;
};

export type PlanInput = {
  start: string;
  end: string;
  timeZone: string;
  requirements: Requirements;
  currency: string;
  fx?: FxRate[];
  allocations: Allocation[];
  options: PlanOption[];
};

export type LedgerEntry = {
  label: string;
  date: string | null;
  currency: string;
  amountMinor: number;
  comparisonMinor: number | null;
  kind: "cash" | "economic" | "resale";
};

type Totals = Record<
  "commitment" | "paidByProjectEnd" | "atSigning" | "remainingLiability" | "netEconomic"
  | "beforeTaxEconomic" | "zeroResale" | "terminalAssetValue" | "cashNetByProjectEnd",
  number | null
>;

export type PlanRow = {
  id: string;
  label: string;
  kind: PlanOption["kind"];
  compatibility: "compatible" | "incompatible" | "unknown";
  compatibilityReasons: string[];
  rankabilityReasons: string[];
  caveats: string[];
  ledger: LedgerEntry[];
  totals: Totals;
  originalTotals: Totals;
  currency: string;
  costs: CostItem[];
  freshness: "manual" | "current" | "stale" | "expired" | "unverified";
  availability?: Availability;
  subtotalOnly: boolean;
};

export type PlanResult = {
  errors: string[];
  rows: PlanRow[];
  winnerIds: string[];
  rankedIds: string[];
  currency: string;
};

type LocalFields = { year: number; month: number; day: number; hour: number; minute: number };
type Instant = { date: string; time: number };
type Interval = { start: number; end: number };
type Session = Interval & { host: string; active: Fraction };
type Fraction = { numerator: bigint; denominator: bigint };
type TimedEntry = LedgerEntry & { time: number | null; category?: CostItem["category"] };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const PRICE_SNAPSHOT_MAX_AGE_DAYS = 60;
const ZERO: Fraction = { numerator: 0n, denominator: 1n };
const UNAVAILABLE_TOTALS: Totals = {
  commitment: null, paidByProjectEnd: null, atSigning: null, remainingLiability: null,
  netEconomic: null, beforeTaxEconomic: null, zeroResale: null, terminalAssetValue: null, cashNetByProjectEnd: null,
};

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const currencyDigits = new Map<string, number>();

function formatter(timeZone: string) {
  if (!/^[a-z]/i.test(timeZone)) return null;
  let format = timeFormatters.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat("en-US-u-ca-iso8601-nu-latn", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
        minute: "2-digit", second: "2-digit", hourCycle: "h23",
      });
      timeFormatters.set(timeZone, format);
    } catch {
      return null;
    }
  }
  return format;
}

function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseLocal(value: string): LocalFields | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? 0);
  const minute = Number(match[5] ?? 0);
  if (year < 1900 || year > 2199 || month < 1 || month > 12 || day < 1
    || day > daysInMonth(year, month) || hour > 23 || minute > 59) return null;
  return { year, month, day, hour, minute };
}

function fieldsAt(time: number, format: Intl.DateTimeFormat): LocalFields & { second: number } {
  const parts = Object.fromEntries(format.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

function asUtc({ year, month, day, hour, minute, second = 0 }: LocalFields & { second?: number }) {
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/** Resolves a wall-clock minute in the named zone. A skipped minute is invalid. A repeated minute uses its earlier occurrence. */
export function resolveLocalTime(value: string, timeZone: string): number | null {
  const fields = parseLocal(value);
  const format = formatter(timeZone);
  if (!fields || !format) return null;
  const target = asUtc(fields);
  const offsets = new Set([-DAY, 0, DAY].map((delta) => asUtc(fieldsAt(target + delta, format)) - target - delta));
  const matches = [...offsets].map((offset) => target - offset)
    .filter((time) => asUtc(fieldsAt(time, format)) === target);
  return matches.length ? Math.min(...matches) : null;
}

function localDate({ year, month, day }: Pick<LocalFields, "year" | "month" | "day">) {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Adds calendar months directly to the original wall date, clamping to the target month's last day. */
export function addCalendarMonths(value: string, months: number): string | null {
  const date = parseLocal(value);
  if (!date || !Number.isInteger(months) || Math.abs(months) > 120) return null;
  const target = new Date(Date.UTC(date.year, date.month - 1 + months, 1));
  const year = target.getUTCFullYear();
  const month = target.getUTCMonth() + 1;
  if (year < 1900 || year > 2199) return null;
  const day = Math.min(date.day, daysInMonth(year, month));
  return localDate({ year, month, day }) + value.slice(10);
}

export function currencyMinorDigits(currency: string) {
  const previous = currencyDigits.get(currency);
  if (previous !== undefined) return previous;
  const digits = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  currencyDigits.set(currency, digits);
  return digits;
}

function decimal(value: string | undefined): Fraction | null {
  if (typeof value !== "string" || !/^(?:\d{1,12}(?:\.\d{0,12})?|\.\d{1,12})$/.test(value)) return null;
  const [whole, fractional = ""] = value.split(".");
  return { numerator: BigInt((whole || "0") + fractional), denominator: 10n ** BigInt(fractional.length) };
}

function multiply(a: Fraction, b: Fraction): Fraction {
  return { numerator: a.numerator * b.numerator, denominator: a.denominator * b.denominator };
}

function add(a: Fraction, b: Fraction): Fraction {
  if (a.denominator === b.denominator) return { numerator: a.numerator + b.numerator, denominator: a.denominator };
  const denominator = a.denominator * b.denominator;
  const numerator = a.numerator * b.denominator + b.numerator * a.denominator;
  let left = numerator < 0n ? -numerator : numerator;
  let right = denominator;
  while (right !== 0n) [left, right] = [right, left % right];
  return { numerator: numerator / left, denominator: denominator / left };
}

function compare(a: Fraction, b: Fraction) {
  return a.numerator * b.denominator - b.numerator * a.denominator;
}

function negate(value: Fraction): Fraction {
  return { numerator: -value.numerator, denominator: value.denominator };
}

function roundMinor(value: Fraction, currency: string): number | null {
  const sign = value.numerator < 0n ? -1n : 1n;
  const amount = value.numerator * sign * 10n ** BigInt(currencyMinorDigits(currency));
  const rounded = sign * ((amount * 2n + value.denominator) / (value.denominator * 2n));
  const minor = Number(rounded);
  return Number.isSafeInteger(minor) ? minor : null;
}

function currencyCode(value: string) {
  return /^[A-Z]{3}$/.test(value);
}

function instant(value: string, zone: string): Instant | null {
  const time = resolveLocalTime(value, zone);
  return time === null ? null : { date: value, time };
}

export function getSnapshotFreshness(verifiedOn?: string, asOf = new Date().toISOString().slice(0, 10)): Exclude<PlanRow["freshness"], "manual"> {
  const verified = verifiedOn && parseLocal(verifiedOn);
  const today = parseLocal(asOf);
  if (!verified || !today || verifiedOn?.length !== 10 || asOf.length !== 10) return "unverified";
  const age = (asUtc(today) - asUtc(verified)) / DAY;
  if (age < 0) return "unverified";
  if (age > PRICE_SNAPSHOT_MAX_AGE_DAYS) return "expired";
  return age > 30 ? "stale" : "current";
}

const shortDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const shortDayWithYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

function datePair(first: Instant, second: Instant) {
  const format = first.date.slice(0, 4) === second.date.slice(0, 4) ? shortDay : shortDayWithYear;
  const showTime = first.date.includes("T") || second.date.includes("T");
  return [first, second].map(({ date }) => {
    const day = format.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
    return showTime ? `${day} at ${date.slice(11) || "00:00"}` : day;
  });
}

function normalizeText(value: string | undefined) {
  return value?.normalize("NFKC").replace(/[\u2010-\u2015]/g, "-").trim().replace(/\s+/g, " ").toLowerCase() ?? "";
}

const regionNames: Readonly<Record<string, string>> = {
  "u.s.": "us",
  "u.s.a.": "us",
  usa: "us",
  "united states": "us",
  "united states of america": "us",
  france: "fr",
  "paris, france": "paris",
  "paris, fr": "paris",
  "par-1": "fr-par-1",
  par1: "fr-par-1",
  "paris 1": "fr-par-1",
};

function normalizeRegion(value: string | undefined) {
  const region = normalizeText(value);
  return Object.hasOwn(regionNames, region) ? regionNames[region] : region;
}

function checkMachine(requirements: Requirements, machine: Machine) {
  const failures: string[] = [];
  const unknown: string[] = [];
  const quantities = [
    [requirements.minMemoryGb, machine.memoryGb, "memory", "Memory not listed."],
    [requirements.minStorageGb, machine.storageGb, "storage", "Storage not listed."],
  ] as const;
  for (const [minimum, actual, label, missing] of quantities) {
    if (!minimum) continue;
    if (!Number.isFinite(actual) || !actual || actual < 0) unknown.push(missing);
    else if (actual < minimum) failures.push(`${actual} GB ${label}, ${minimum} GB required.`);
  }
  if (requirements.access !== "flexible") {
    if (!machine.accesses?.length) unknown.push("Confirm the required access type.");
    else if (!machine.accesses.includes(requirements.access)) failures.push("This option does not include the required access type.");
  }
  const checks = [
    { key: "os", label: "operating system", normalize: normalizeText, aliases: undefined, missing: "Operating system not listed." },
    { key: "configuration", label: "configuration", normalize: normalizeText, aliases: machine.configurationAliases, missing: "Model not specified." },
    { key: "region", label: "region", normalize: normalizeRegion, aliases: machine.regionAliases, missing: "Region not listed." },
  ] as const;
  for (const { key, label, normalize, aliases, missing } of checks) {
    const expected = normalize(requirements[key]);
    if (!expected) continue;
    const actual = normalize(machine[key]);
    if (!actual) unknown.push(missing);
    else if (actual !== expected && !aliases?.some((alias) => normalize(alias) === expected)) {
      failures.push(`The ${label} does not match the stated requirement.`);
    }
  }
  return { failures, unknown };
}

function prepareSessions(input: PlanInput, start: Instant, end: Instant) {
  const sessions: Session[] = [];
  const errors: string[] = [];
  input.allocations.forEach((allocation, index) => {
    const number = index + 1;
    const begin = resolveLocalTime(allocation.start, input.timeZone);
    const finish = resolveLocalTime(allocation.end, input.timeZone);
    const host = allocation.host.trim();
    if (!host || begin === null || finish === null || begin >= finish) {
      errors.push(`Session ${number} needs a host and valid start and end times.`);
      return;
    }
    if (begin < start.time || finish > end.time) {
      errors.push(`Session ${number} must fall within the project dates.`);
      return;
    }
    const duration = { numerator: BigInt(finish - begin), denominator: BigInt(HOUR) };
    const active = allocation.activeHours ? decimal(allocation.activeHours) : duration;
    if (!active || compare(active, duration) > 0n) {
      errors.push(`Session ${number} active hours must be between zero and its elapsed hours.`);
      return;
    }
    sessions.push({ host, start: begin, end: finish, active });
  });
  return { sessions, errors };
}

function groupSessions(sessions: Session[]) {
  const groups = new Map<string, Session[]>();
  for (const session of sessions) {
    const group = groups.get(session.host) ?? [];
    group.push(session);
    groups.set(session.host, group);
  }
  return [...groups.values()].map((group) => group.sort((a, b) => a.start - b.start));
}

function usageWindows(group: Session[]) {
  const windows: Interval[] = [];
  for (const { start, end } of group) {
    const previous = windows.at(-1);
    if (previous && previous.end > start) previous.end = Math.max(previous.end, end);
    else windows.push({ start, end });
  }
  return windows;
}

function planPower(power: Power, sessions: Session[]) {
  const tariff = decimal(power.tariff);
  const measuredActive = decimal(power.activeWatts);
  const measuredIdle = decimal(power.idleWatts);
  if (!tariff || !measuredActive || !measuredIdle) return { error: "Enter the power tariff and both measured wattages." };
  if (!sessions.length) return { error: "Add sessions to estimate electricity for the local Mac." };
  const windows = usageWindows(sessions);
  const hours = (interval: Interval) => ({ numerator: BigInt(interval.end - interval.start), denominator: BigInt(HOUR) });
  const elapsed = windows.map(hours).reduce(add, ZERO);
  const reported = sessions.map(hours).reduce(add, ZERO);
  let active = sessions.map((session) => session.active).reduce(add, ZERO);
  if (compare(elapsed, reported) !== 0n) {
    const allActive = sessions.every((session) => compare(session.active, hours(session)) === 0n);
    const allIdle = sessions.every(({ active }) => active.numerator === 0n);
    if (!allActive && !allIdle) return { error: "Combine overlapping sessions before estimating their active and idle power." };
    if (allActive) active = elapsed;
  }
  const idle = add(elapsed, negate(active));
  const wattHours = add(multiply(active, measuredActive), multiply(idle, measuredIdle));
  return { amount: multiply(multiply(wattHours, { numerator: 1n, denominator: 1_000n }), tariff) };
}

function convertMinor(amount: number, source: string, target: string, date: string | null, rates: FxRate[]) {
  if (source === target || amount === 0) return amount;
  if (!date) return null;
  const quoteDate = date.slice(0, 10);
  const candidates = rates.filter((rate) => rate.from === source && rate.to === target && rate.date <= quoteDate);
  const latestDate = candidates.map((rate) => rate.date).sort().at(-1);
  const latestRates = candidates.filter((rate) => rate.date === latestDate);
  if (latestRates.length !== 1) return null;
  const rate = decimal(latestRates[0].rate);
  if (!rate) return null;
  return roundMinor(multiply({ numerator: BigInt(amount), denominator: 10n ** BigInt(currencyMinorDigits(source)) }, rate), target);
}

function totalEntries(entries: TimedEntry[], end: Instant, signing: Instant | null, amountKey: "amountMinor" | "comparisonMinor"): Totals {
  const sum = (lines: TimedEntry[]) => {
    if (lines.some((entry) => entry[amountKey] === null)) return null;
    const total = lines.reduce((sum, entry) => sum + BigInt(entry[amountKey] ?? 0), 0n);
    const amount = Number(total);
    return Number.isSafeInteger(amount) ? amount : null;
  };
  const cash = entries.filter(({ kind }) => kind === "cash");
  const resale = entries.filter(({ kind }) => kind === "resale");
  const resaleTotal = resale.length ? sum(resale) : null;
  const datedCash = cash.every(({ time }) => time !== null);
  const byEnd = ({ time }: TimedEntry) => time !== null && time <= end.time;
  return {
    commitment: sum(cash),
    paidByProjectEnd: datedCash ? sum(cash.filter(byEnd)) : null,
    atSigning: datedCash && signing ? sum(cash.filter(({ time }) => time === signing.time)) : null,
    remainingLiability: datedCash ? sum(cash.filter((entry) => !byEnd(entry))) : null,
    cashNetByProjectEnd: datedCash ? sum([...cash, ...resale].filter(byEnd)) : null,
    netEconomic: sum(entries),
    beforeTaxEconomic: sum(entries.filter(({ category }) => category !== "tax")),
    zeroResale: sum(entries.filter(({ kind }) => kind !== "resale")),
    terminalAssetValue: resaleTotal ? -resaleTotal : resaleTotal,
  };
}

function calculateRow(option: PlanOption, input: PlanInput, start: Instant, end: Instant, groups: Session[][], asOf: string): PlanRow {
  if (option.kind === "hourly") {
    return {
      id: option.id, label: option.label, kind: option.kind, currency: option.currency,
      compatibility: "unknown", compatibilityReasons: [], freshness: "manual", costs: [], caveats: [],
      rankabilityReasons: ["Hourly quote retired from this planner."], subtotalOnly: false, ledger: [],
      totals: { ...UNAVAILABLE_TOTALS }, originalTotals: { ...UNAVAILABLE_TOTALS },
    };
  }

  const { failures, unknown } = checkMachine(input.requirements, option.machine);
  const reasons = [...(option.comparisonBlockers ?? [])];
  const partial: string[] = [];
  const taxPartial: string[] = [];
  const caveats: string[] = [];
  const entries: TimedEntry[] = [];
  const sourced = option.sourceKind === "public" || option.sourceKind === "offer";
  const freshness = sourced ? getSnapshotFreshness(option.verifiedOn, asOf) : "manual";
  const availability = option.availability ?? (option.kind === "owned" ? "available" : option.sourceKind === "synthetic" ? "indicative" : "unknown");
  let signing: Instant | null = start;
  let baseKnown = true;

  if (option.kind !== "owned" && !normalizeText(option.machine.configuration) && !normalizeText(input.requirements.configuration)) {
    unknown.push("Model not specified.");
  }
  if (availability === "unavailable") reasons.push("Unavailable.");
  if (availability === "unknown") {
    if (sourced) reasons.push("Availability not published.");
    else caveats.push("Availability not entered. This is a price estimate.");
  }
  if (freshness === "unverified") reasons.push("No verified price date.");
  if (freshness === "expired") reasons.push(`Price last verified ${option.verifiedOn}. Enter a current quote to compare it.`);

  function record(label: string, amount: Fraction | null, due: Instant | null, kind: LedgerEntry["kind"] = "cash", category?: CostItem["category"]) {
    const incomplete = category === "tax" ? taxPartial : partial;
    const diagnostics = category === "tax" ? caveats : reasons;
    if (!amount || !currencyCode(option.currency)) {
      incomplete.push(`${label} needs a valid amount and currency.`);
      return false;
    }
    const minor = roundMinor(amount, option.currency);
    if (minor === null) {
      incomplete.push(`${label} exceeds the supported currency range.`);
      return false;
    }
    const comparisonMinor = convertMinor(minor, option.currency, input.currency, due?.date ?? null, input.fx ?? []);
    if (!due && (kind !== "economic" || comparisonMinor === null)) {
      diagnostics.push(category === "tax" ? "Tax payment date missing." : "Payment date missing.");
    }
    if (due && comparisonMinor === null) {
      diagnostics.push(`Add one ${option.currency}→${input.currency} FX rate dated on or before ${due.date.slice(0, 10)}.`);
    }
    entries.push({ label, date: due?.date ?? null, time: due?.time ?? null, kind, currency: option.currency, amountMinor: minor, comparisonMinor, category });
    return true;
  }

  if (option.kind === "purchase") {
    const { date, resaleScenario } = option.purchase;
    const requiresDate = sourced || purchaseNeedsPaymentDate(option.purchase);
    signing = date ? instant(date, input.timeZone) : requiresDate ? null : start;
    if (!requiresDate && signing && signing.time > start.time) failures.push("The purchase date falls after the project starts.");
    if (option.resale && resaleScenario === "no-proceeds") {
      reasons.push("Choose whether to include resale proceeds.");
    }
    baseKnown = record("Purchase", decimal(option.purchase.price), signing);
  }

  if (option.kind === "fixed") {
    const { termMonths, signingDate, serviceStartDate, acceptsFullTerm, payments } = option.fixed;
    const signed = signingDate ? instant(signingDate, input.timeZone) : sourced ? null : start;
    const serviceStart = serviceStartDate ? instant(serviceStartDate, input.timeZone) : start;
    signing = signed;
    const serviceEndDate = serviceStart && termMonths > 0 && addCalendarMonths(serviceStart.date, termMonths);
    const serviceEnd = serviceEndDate ? instant(serviceEndDate, input.timeZone) : null;
    if (!serviceStart || !serviceEnd) unknown.push("Confirm the service start and term length.");
    if (serviceStart && serviceEnd) {
      if (signed && signed.time > serviceStart.time) failures.push("Signing date is after the service start.");
      if (serviceStart.time > start.time) {
        const [first, second] = datePair(serviceStart, start);
        failures.push(`Service starts ${first}, and your project starts ${second}.`);
      }
      if (serviceEnd.time < end.time) {
        const [first, second] = datePair(serviceEnd, end);
        failures.push(`The term ends ${first}, and your project runs to ${second}.`);
      }
      const comparableEndDate = addCalendarMonths(start.date, termMonths);
      const comparableEnd = comparableEndDate && instant(comparableEndDate, input.timeZone);
      if (comparableEnd && end.time < comparableEnd.time && !acceptsFullTerm) {
        failures.push(`Your project is shorter than this ${termMonths}-month term. Select “Pay full term” to compare it.`);
      }
    }
    if (!payments.length) partial.push("Confirm all fixed-term installments and amounts.");
    baseKnown = payments.length > 0;
    payments.forEach((payment, index) => {
      const date = signed && payment.monthsAfterSigning >= 0 && addCalendarMonths(signed.date, payment.monthsAfterSigning);
      const label = payment.monthsAfterSigning === 0 ? "Fixed term at signing" : `Fixed term installment ${index + 1}`;
      baseKnown = record(label, decimal(payment.amount), date ? instant(date, input.timeZone) : null) && baseKnown;
    });
  }

  if (option.kind === "reference") {
    partial.push("List price only. Enter your quote to compare.");
    baseKnown = false;
  }

  if (option.kind === "owned" || option.kind === "purchase" || option.kind === "fixed") {
    const singleMacSessions = groups.flat().sort((a, b) => a.start - b.start);
    if (usageWindows(singleMacSessions).length < groups.reduce((count, group) => count + usageWindows(group).length, 0)) {
      failures.push("Overlapping sessions on different hosts require more than one Mac.");
    }
    if (option.kind !== "fixed" && option.power) {
      const energy = planPower(option.power, singleMacSessions);
      if (energy.amount) record("Electricity", energy.amount, option.power.paymentDate ? instant(option.power.paymentDate, input.timeZone) : end);
      else partial.push(energy.error);
    }
  }

  if (option.kind === "owned" || option.kind === "purchase") {
    if (option.resale) {
      const sale = instant(option.resale.date, input.timeZone);
      const amount = decimal(option.resale.amount);
      if (!sale || sale.time < end.time || !amount) partial.push("Enter a resale amount and a sale date at or after project end.");
      else record("Resale proceeds", negate(amount), sale, "resale");
    }
  }

  for (const cost of option.costs ?? []) {
    const incomplete = cost.category === "tax" ? taxPartial : partial;
    if (cost.status === "known") {
      record(cost.label, decimal(cost.amount), cost.date ? instant(cost.date, input.timeZone) : signing, cost.economicOnly ? "economic" : "cash", cost.category);
    } else if (cost.status === "unknown") incomplete.push(cost.category === "tax" ? "Excludes taxes. The amount is unknown." : `Missing amount for ${cost.label}.`);
    else if (!cost.optional) incomplete.push(cost.category === "tax" ? "The quote excludes taxes." : `The quote excludes ${cost.label}.`);
  }

  if (option.kind !== "reference" && !currencyCode(option.currency)) partial.push("Enter a valid currency for this choice.");
  const ledger = entries.sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
  const totals = baseKnown ? totalEntries(ledger, end, signing, "comparisonMinor") : { ...UNAVAILABLE_TOTALS };
  const originalTotals = baseKnown ? totalEntries(ledger, end, signing, "amountMinor") : { ...UNAVAILABLE_TOTALS };
  if (baseKnown && totals.beforeTaxEconomic === null && !reasons.length) partial.push("The combined amounts exceed the supported currency range.");
  if (baseKnown && totals.beforeTaxEconomic !== null && totals.netEconomic === null && !caveats.length) {
    taxPartial.push("The combined amounts with tax exceed the supported currency range.");
  }
  return {
    id: option.id, label: option.label, kind: option.kind, costs: option.costs ?? [], freshness, currency: option.currency,
    availability,
    compatibility: failures.length ? "incompatible" : unknown.length ? "unknown" : "compatible",
    compatibilityReasons: [...failures, ...unknown],
    rankabilityReasons: [...new Set([...reasons, ...partial])],
    caveats: [...new Set([...caveats, ...taxPartial])],
    subtotalOnly: partial.length > 0 || taxPartial.length > 0,
    ledger: ledger.map(({ label, date, currency, amountMinor, comparisonMinor, kind }) => ({ label, date, currency, amountMinor, comparisonMinor, kind })),
    totals, originalTotals,
  };
}

export function calculatePlan(input: PlanInput, { asOf }: { asOf?: string } = {}): PlanResult {
  const output: PlanResult = { errors: [], rows: [], rankedIds: [], winnerIds: [], currency: input.currency };
  if (!formatter(input.timeZone)) output.errors.push("Select a valid named time zone.");
  if (!currencyCode(input.currency)) output.errors.push("Select a valid comparison currency.");
  const minimums = [input.requirements.minMemoryGb, input.requirements.minStorageGb ?? 0];
  if (minimums.some((minimum) => !Number.isFinite(minimum) || minimum < 0)) output.errors.push("Enter non-negative memory and storage requirements.");
  if ((input.fx ?? []).some(({ from, to, date, rate }) => !currencyCode(from) || !currencyCode(to)
    || from === to || date.length !== 10 || !parseLocal(date) || !decimal(rate)?.numerator)) {
    output.errors.push("Each FX rate needs a valid date, positive rate, and two different currencies.");
  }
  const start = instant(input.start, input.timeZone);
  const end = instant(input.end, input.timeZone);
  if (!start || !end || start.time >= end.time) output.errors.push("Enter valid project dates with the end after the start.");
  if (output.errors.length || !start || !end) return output;

  const { sessions, errors } = prepareSessions(input, start, end);
  if (errors.length) return { ...output, errors };
  const groups = groupSessions(sessions);
  const day = asOf ?? new Date().toISOString().slice(0, 10);
  output.rows = input.options.map((option) => calculateRow(option, input, start, end, groups, day));
  const ranked = output.rows.flatMap((row) => row.compatibility === "compatible" && row.totals.beforeTaxEconomic !== null && !row.rankabilityReasons.length
    ? [{ id: row.id, cost: row.totals.beforeTaxEconomic }]
    : []).sort((a, b) => a.cost - b.cost);
  output.rankedIds = ranked.map(({ id }) => id);
  output.winnerIds = ranked.filter(({ cost }) => cost === ranked[0].cost).map(({ id }) => id);
  return output;
}
