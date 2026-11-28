import { PILOT_ULTRA_CONFIGURATION } from "../early-access/public-terms.ts";
import { reviewedToolOfferTerms } from "../early-access/tool-offer.ts";

const memoryGb = Number.parseInt(PILOT_ULTRA_CONFIGURATION.unifiedMemory, 10);

export const reviewedTimingTerms = reviewedToolOfferTerms;

export const timingOfferMemory = PILOT_ULTRA_CONFIGURATION.unifiedMemory;

export function timingOfferLink(input: { intent: boolean; minimumMemory: string; termCode: string; requestsReview: boolean }) {
  const knownMemory = /^[1-9][0-9]{0,3}$/.test(input.minimumMemory) ? Number(input.minimumMemory) : null;
  const unknownMemory = input.minimumMemory === "";
  return input.intent && input.requestsReview && (unknownMemory || knownMemory !== null && knownMemory <= memoryGb) &&
    reviewedTimingTerms.some(({ code }) => code === input.termCode) ? "/compute" : null;
}
