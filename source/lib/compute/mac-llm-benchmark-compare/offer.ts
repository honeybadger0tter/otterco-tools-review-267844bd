import { PILOT_ULTRA_CONFIGURATION } from "../early-access/public-terms.ts";
import { reviewedToolOfferTerms } from "../early-access/tool-offer.ts";

export const benchmarkOfferMemory = PILOT_ULTRA_CONFIGURATION.unifiedMemory;
const memoryGb = Number.parseInt(benchmarkOfferMemory, 10);

export const benchmarkTerms = reviewedToolOfferTerms;

export function benchmarkOfferLink(input: { developmentTest: boolean; minimumMemoryGb: string; termCode: string; asksForReview: boolean }) {
  const acceptableMemory = input.minimumMemoryGb === "" ||
    /^[1-9]\d{0,3}$/.test(input.minimumMemoryGb) && Number(input.minimumMemoryGb) <= memoryGb;
  const reviewedTerm = benchmarkTerms.some((term) => term.code === input.termCode);
  return input.developmentTest && input.asksForReview && acceptableMemory && reviewedTerm ? "/compute/ai" : null;
}
