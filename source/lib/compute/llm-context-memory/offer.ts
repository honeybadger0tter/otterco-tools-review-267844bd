import { PILOT_LAUNCH_TARGET, PILOT_ULTRA_CONFIGURATION } from "../early-access/public-terms.ts";
import { reviewedToolOfferTerms } from "../early-access/tool-offer.ts";
import { MAC_MEMORY_BYTES_PER_GB } from "../memory-cost-handoff.ts";

export const MEMORY_OFFER_CHECKED = "2026-11-27";
const offerMemoryGb = Number.parseInt(PILOT_ULTRA_CONFIGURATION.unifiedMemory, 10);
const offerMemoryBytes = offerMemoryGb * MAC_MEMORY_BYTES_PER_GB;

export const memoryOfferTerms = reviewedToolOfferTerms;

export const memoryOfferMachine = {
  name: "Mac Studio M5 Ultra", memory: PILOT_ULTRA_CONFIGURATION.unifiedMemory, launch: PILOT_LAUNCH_TARGET,
};

export function memoryOfferHandoff(input: {
  purpose: string;
  hostBytes: number;
  modeledMinimumBytes: number;
  observedPeakBytes?: number;
  knownMinimumGb: string;
  termCode: string;
  evaluatingLargerMac: boolean;
  requestsConfigurationReview: boolean;
}) {
  if (input.purpose !== "development-testing" || !input.evaluatingLargerMac || !input.requestsConfigurationReview ||
      !Number.isSafeInteger(input.hostBytes) || input.hostBytes <= 0 || input.hostBytes >= offerMemoryBytes ||
      !Number.isSafeInteger(input.modeledMinimumBytes) || input.modeledMinimumBytes <= 0 ||
      input.modeledMinimumBytes > offerMemoryBytes || (input.observedPeakBytes ?? 0) > offerMemoryBytes ||
      (input.knownMinimumGb !== "" && (!/^\d{1,4}$/.test(input.knownMinimumGb) || Number(input.knownMinimumGb) > offerMemoryGb))) return null;
  return memoryOfferTerms.some(({ code }) => code === input.termCode) ? "/compute/ai" : null;
}
