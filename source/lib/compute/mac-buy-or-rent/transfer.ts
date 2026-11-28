import { z } from "zod";
import { currencyMinorDigits, resolveLocalTime, type PlanInput, type PlanResult } from "./engine.ts";

export const PLANNER_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF", "NZD", "SEK"] as const;
export const PLANNER_TIME_ZONES = [
  "UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Phoenix",
  "America/Los_Angeles", "America/Toronto", "Europe/London", "Europe/Paris", "Europe/Berlin",
  "Europe/Amsterdam", "Europe/Warsaw", "Asia/Singapore", "Asia/Tokyo", "Australia/Sydney",
] as const;
export const MAX_IMPORT_BYTES = 96 * 1024;

export type PlannerState = PlanInput & {
  snapshotIds: string[];
  publicAllocationMode?: "released" | "retained";
  offerSigningDate?: string;
  considerPilot?: "none" | "3" | "6" | "any";
};

const sharePrefix = "#plan=";
const maxShareLength = 2_048;
const invalidShare = "This share link is invalid. Ask for a new one or start a new comparison.";
const invalidImport = "Import failed. Choose a version 1 planner JSON file under 96 KiB.";

export class PlannerTransferError extends Error {
  override name = "PlannerTransferError";
}

const fieldNames = new Map([
  ["start", "project start date"], ["end", "project end date"], ["timeZone", "project time zone"],
  ["currency", "currency"], ["access", "access requirement"], ["minMemoryGb", "minimum memory (GB)"],
  ["minStorageGb", "minimum storage (GB)"], ["snapshotIds", "public rate snapshots"], ["requirements", "project requirements"],
  ["options", "options list"], ["label", "name or description"], ["price", "purchase price"], ["kind", "quote type"],
  ["sourceKind", "quote source type"], ["category", "cost category"], ["amount", "cost or payment amount"],
  ["date", "date"], ["from", "exchange-rate source currency"], ["to", "exchange-rate target currency"],
  ["termMonths", "commitment length in months"],
  ["monthsAfterSigning", "payment timing in months"], ["roundingMinutes", "billing increment in minutes"],
  ["minimumHours", "minimum billable hours"], ["memoryGb", "machine memory (GB)"], ["storageGb", "machine storage (GB)"],
  ["signingDate", "signing date"], ["serviceStartDate", "service start date"], ["offerSigningDate", "OtterCo signing date"],
  ["paymentDate", "payment date"],
  ["activeHours", "active hours"], ["tariff", "electricity rate"], ["activeWatts", "active wattage"], ["idleWatts", "idle wattage"],
]);

function fieldName(issue: z.ZodIssue | undefined) {
  if (!issue) return undefined;
  const names = issue.path.filter((part): part is string => typeof part === "string");
  const field = names.at(-1);
  if (names.includes("allocations") && (field === "start" || field === "end")) return `allocation ${field} time`;
  if (field === "rate") return names.includes("fx") ? "exchange rate" : "hourly rate";
  return field ? fieldNames.get(field) : undefined;
}

const currency = z.enum(PLANNER_CURRENCIES);
const timeZone = z.enum(PLANNER_TIME_ZONES);
const access = z.enum(["desktop", "local", "ci", "flexible"]);
const memory = z.number().finite().min(0).max(65_536);
const storage = z.number().finite().min(0).max(1_048_576);
const decimal = z.string().max(25).regex(/^(?:\d{1,12}(?:\.\d{0,12})?|\.\d{1,12})$/);
const text = z.string().max(250);
const draftDecimal = z.union([decimal, z.literal("")]);
const date = z.string().max(16).refine((value) => resolveLocalTime(value, "UTC") !== null);
const draftDate = z.union([date, z.literal("")]);
const snapshotIds = z.array(z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-v\d+$/))
  .max(20).refine((values) => new Set(values).size === values.length);

const shareSchema = z.object({
  version: z.literal(1),
  start: date,
  end: date,
  timeZone,
  currency,
  access,
  minMemoryGb: memory,
  minStorageGb: storage.optional(),
  snapshotIds,
}).strict().superRefine(({ start, end, timeZone }, context) => {
  const startTime = resolveLocalTime(start, timeZone);
  const endTime = resolveLocalTime(end, timeZone);
  if (startTime === null) context.addIssue({ code: "custom", path: ["start"] });
  else if (endTime === null || startTime >= endTime) context.addIssue({ code: "custom", path: ["end"] });
});
export type PlannerSharePayload = z.infer<typeof shareSchema>;

function encodeBase64Url(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))
    .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function prepareShare(state: PlannerState, knownSnapshotIds: ReadonlySet<string>) {
  const parsed = shareSchema.safeParse({
    version: 1,
    start: state.start,
    end: state.end,
    timeZone: state.timeZone,
    currency: state.currency,
    access: state.requirements.access,
    minMemoryGb: state.requirements.minMemoryGb,
    minStorageGb: state.requirements.minStorageGb,
    snapshotIds: state.snapshotIds,
  });
  if (!parsed.success) {
    const field = fieldName(parsed.error.issues[0]) ?? "project settings";
    throw new PlannerTransferError(`Check the ${field} before previewing a share link.`);
  }
  if (parsed.data.snapshotIds.some((id) => !knownSnapshotIds.has(id))) {
    throw new PlannerTransferError("Remove unavailable public rate snapshots before previewing a share link.");
  }
  const encoded = encodeBase64Url(new TextEncoder().encode(JSON.stringify(parsed.data)));
  const fragment = sharePrefix + encoded;
  if (fragment.length > maxShareLength) throw new PlannerTransferError("Too much to fit in a link. Export a file instead.");
  return { payload: parsed.data, fragment };
}

export function parseShare(fragment: string, knownSnapshotIds: ReadonlySet<string>) {
  try {
    if (!fragment.startsWith(sharePrefix) || fragment.length > maxShareLength) throw new Error();
    const encoded = fragment.slice(sharePrefix.length);
    if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
    if (encodeBase64Url(bytes) !== encoded) throw new Error();
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const parsed = shareSchema.safeParse(value);
    if (!parsed.success) throw new Error();
    return {
      payload: parsed.data,
      unavailableSnapshotIds: parsed.data.snapshotIds.filter((id) => !knownSnapshotIds.has(id)),
    };
  } catch {
    throw new PlannerTransferError(invalidShare);
  }
}

const cost = z.object({
  label: text,
  status: z.enum(["known", "unknown", "excluded"]),
  amount: draftDecimal.optional(),
  date: draftDate.optional(),
  economicOnly: z.boolean().optional(),
  optional: z.boolean().optional(),
  category: z.literal("tax").optional(),
}).strict();

const machine = z.object({
  memoryGb: memory.optional(),
  storageGb: storage.optional(),
  os: text.optional(),
  configuration: text.optional(),
  configurationAliases: z.array(z.string().min(1).max(120)).max(12).optional(),
  region: text.optional(),
  regionAliases: z.array(z.string().min(1).max(120)).max(12).optional(),
  accesses: z.array(z.enum(["desktop", "ci", "local"])).max(3).optional(),
}).strict();

const localOption = z.object({
  id: z.string().min(1).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
  label: text,
  machine,
  currency,
  sourceKind: z.enum(["manual", "synthetic"]).optional(),
  provider: text.optional(),
  source: text.optional(),
  verifiedOn: draftDate.optional(),
  renewal: text.optional(),
  availability: z.enum(["available", "indicative", "limited", "unavailable", "unknown"]).optional(),
  costs: z.array(cost).max(30).optional(),
  comparisonBlockers: z.array(text).max(12).optional(),
}).strict();

const localPowerAndResale = {
  power: z.object({
    tariff: draftDecimal,
    activeWatts: draftDecimal,
    idleWatts: draftDecimal,
    paymentDate: draftDate.optional(),
  }).strict().optional(),
  resale: z.object({ amount: draftDecimal, date: draftDate }).strict().optional(),
};

const option = z.discriminatedUnion("kind", [
  localOption.extend({ kind: z.literal("owned"), ...localPowerAndResale }),
  localOption.extend({
    kind: z.literal("purchase"),
    purchase: z.object({ price: draftDecimal, date: draftDate.optional(), requirePaymentDate: z.literal(true).optional(), readyByStart: z.boolean().optional(),
      resaleScenario: z.literal("no-proceeds").optional() }).strict(),
    ...localPowerAndResale,
  }),
  localOption.extend({
    kind: z.literal("hourly"),
    hourly: z.object({
      rate: draftDecimal,
      minimumHours: draftDecimal,
      roundingMinutes: z.number().int().min(0).max(10_080).optional(),
      allocationMode: z.enum(["released", "retained"]),
      timing: z.enum(["start", "end", "unknown"]),
      paymentDate: draftDate.optional(),
    }).strict(),
  }),
  localOption.extend({
    kind: z.literal("fixed"),
    fixed: z.object({
      termMonths: z.number().int().min(0).max(120),
      signingDate: draftDate.optional(),
      serviceStartDate: draftDate.optional(),
      acceptsFullTerm: z.boolean().optional(),
      payments: z.array(z.object({ amount: draftDecimal, monthsAfterSigning: z.number().int().min(0).max(120) }).strict()).max(24),
    }).strict(),
  }),
  localOption.extend({ kind: z.literal("reference") }),
]);

const exportSchema = z.object({
  format: z.literal("otterco-mac-buy-or-rent"),
  version: z.literal(1),
  state: z.object({
    start: draftDate,
    end: draftDate,
    timeZone,
    currency,
    requirements: z.object({
      access,
      minMemoryGb: memory,
      minStorageGb: storage.optional(),
      os: text.optional(),
      configuration: text.optional(),
      region: text.optional(),
    }).strict(),
    allocations: z.array(z.object({
      host: text,
      start: draftDate,
      end: draftDate,
      activeHours: draftDecimal.optional(),
    }).strict()).max(100),
    fx: z.array(z.object({
      from: currency,
      to: currency,
      date: draftDate,
      rate: draftDecimal,
    }).strict()).max(100).optional(),
    options: z.array(option).max(30).refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length),
    snapshotIds,
    publicAllocationMode: z.enum(["released", "retained"]).optional(),
    offerSigningDate: draftDate.optional(),
    considerPilot: z.enum(["none", "3", "6", "any"]).optional(),
  }).strict(),
}).strict();

function fitsImportLimit(value: string) {
  return value.length <= MAX_IMPORT_BYTES && new TextEncoder().encode(value).length <= MAX_IMPORT_BYTES;
}

export function encodePlannerExport(state: PlannerState) {
  const parsed = exportSchema.safeParse({ format: "otterco-mac-buy-or-rent", version: 1, state });
  if (!parsed.success) {
    const field = fieldName(parsed.error.issues[0]);
    throw new PlannerTransferError(field ? `Export failed. Check the ${field}.` : "Export failed. Check the planner settings and quote details.");
  }
  const json = JSON.stringify(parsed.data, null, 2);
  if (!fitsImportLimit(json)) throw new PlannerTransferError("Export failed. Remove unused options or entries to fit within 96 KiB.");
  return json;
}

export function parsePlannerImport(json: string): PlannerState {
  if (!fitsImportLimit(json)) throw new PlannerTransferError(invalidImport);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new PlannerTransferError(invalidImport);
  }
  const parsed = exportSchema.safeParse(value);
  if (!parsed.success) {
    const field = fieldName(parsed.error.issues[0]);
    throw new PlannerTransferError(field ? `Import failed. Check the ${field} in the planner JSON file.` : invalidImport);
  }
  const state = parsed.data.state;
  return {
    ...state,
    options: state.options.map((option) => option.costs ? {
      ...option,
      costs: option.costs.map((cost) => cost.category === undefined && cost.label === "Applicable taxes"
        ? { ...cost, category: "tax" as const }
        : cost),
    } : option),
  };
}

function csvText(value: string) {
  // Spreadsheet applications may trim leading whitespace or format controls before evaluating a formula.
  const unsafe = /^[\p{White_Space}\p{Cf}\p{Cc}]*[=+@-]/u.test(value) || /^[\t\r\n]/.test(value);
  const content = unsafe ? `'${value}` : value;
  return `"${content.replaceAll('"', '""')}"`;
}

function csvMinor(value: number | null) {
  return Number.isSafeInteger(value) ? String(value) : "";
}

function csvAmount(value: number | null, isoCurrency: string) {
  if (value === null || !Number.isSafeInteger(value) || !/^[A-Z]{3}$/.test(isoCurrency)) return "";
  const digits = currencyMinorDigits(isoCurrency);
  if (digits === 0) return String(value);
  const absolute = String(Math.abs(value)).padStart(digits + 1, "0");
  return `${value < 0 ? "-" : ""}${absolute.slice(0, -digits)}.${absolute.slice(-digits)}`;
}

export function ledgerCsv(rows: ReadonlyArray<PlanResult["rows"][number]>, comparisonCurrency: string) {
  const lines = ["option_id,option,entry,kind,date,currency,amount_minor,amount,comparison_currency,comparison_amount_minor,comparison_amount"];
  for (const row of rows) {
    for (const entry of row.ledger) {
      lines.push([
        csvText(row.id), csvText(row.label), csvText(entry.label), csvText(entry.kind), csvText(entry.date ?? ""),
        csvText(entry.currency), csvMinor(entry.amountMinor), csvAmount(entry.amountMinor, entry.currency),
        csvText(comparisonCurrency), csvMinor(entry.comparisonMinor), csvAmount(entry.comparisonMinor, comparisonCurrency),
      ].join(","));
    }
  }
  return lines.join("\r\n") + "\r\n";
}
