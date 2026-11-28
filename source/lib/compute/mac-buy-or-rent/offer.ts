import { PILOT_LAUNCH_TARGET, PILOT_ULTRA_CONFIGURATION } from "../early-access/public-terms.ts";
import { TOOL_OFFER_CHECKED_ON, toolOfferSnapshots } from "../early-access/tool-offer.ts";
import type { PlanInput, PlanOption, PlanResult } from "./engine";

export const PLANNER_OFFER_VERSION = TOOL_OFFER_CHECKED_ON;
export const plannerOffers = toolOfferSnapshots;

export const PILOT_LAUNCH_MONTH = "2027-01";
export const PILOT_MACHINE = `Mac Studio M5 Ultra · ${PILOT_ULTRA_CONFIGURATION.cpuCores}-core CPU · ${PILOT_ULTRA_CONFIGURATION.gpuCores}-core GPU · ${PILOT_ULTRA_CONFIGURATION.unifiedMemory} · ${PILOT_ULTRA_CONFIGURATION.ssdStorage} SSD`;
export const PILOT_MACHINE_ACCESSES = ["desktop", "ci"] as const;

export function pilotOptions(ids: string[], willingness: string, signingDate: string): PlanOption[] {
  return plannerOffers.flatMap(({ id, term }) => !term || !ids.includes(id) ? [] : [{
    id,
    label: `OtterCo Compute · ${term.length}`,
    kind: "fixed",
    sourceKind: "offer",
    verifiedOn: PLANNER_OFFER_VERSION,
    currency: "USD",
    availability: "indicative",
    machine: { memoryGb: Number.parseInt(term.unifiedMemory, 10), storageGb: 1000, configuration: "Mac Studio M5 Ultra", accesses: [...PILOT_MACHINE_ACCESSES] },
    costs: [{ label: "Applicable taxes", category: "tax", status: "unknown" }, { label: "Optional project-specific setup", status: "excluded", optional: true }],
    fixed: {
      termMonths: term.months,
      acceptsFullTerm: willingness === "any" || willingness === String(term.months),
      signingDate: signingDate || undefined,
      payments: term.payments.map(({ amountUsd, monthsAfterSigning }) => ({ amount: String(amountUsd), monthsAfterSigning })),
    },
  }]);
}

export function pilotHandoff(input: PlanInput, result: PlanResult, purpose: string) {
  if (purpose !== "ai" && purpose !== "xcode" || result.errors.length ||
      input.start.slice(0, 7) < PILOT_LAUNCH_MONTH || PILOT_LAUNCH_TARGET !== "January 2027") return null;
  if (!result.rows.some((row, index) => {
    const option = input.options[index];
    return option?.sourceKind === "offer" && option.kind === "fixed" && option.id === row.id &&
      row.compatibility === "compatible" && (row.freshness === "current" || row.freshness === "stale") &&
      plannerOffers.some(({ id, term }) => term && id === row.id);
  })) return null;
  return purpose === "ai" ? "/compute/ai" : "/compute";
}
