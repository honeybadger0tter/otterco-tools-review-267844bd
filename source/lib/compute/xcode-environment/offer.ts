import { PILOT_LAUNCH_TARGET, PILOT_ULTRA_CONFIGURATION } from "../early-access/public-terms.ts";
import { reviewedToolOfferTerms } from "../early-access/tool-offer.ts";

export const RESOLVER_OFFER_CHECKED = "2026-11-27";
const memoryGb = Number.parseInt(PILOT_ULTRA_CONFIGURATION.unifiedMemory, 10);

export const resolverOfferTerms = reviewedToolOfferTerms;

export const resolverOfferMachine = {
  name: "Mac Studio M5 Ultra",
  memory: PILOT_ULTRA_CONFIGURATION.unifiedMemory,
  launch: PILOT_LAUNCH_TARGET,
};

export function resolverOfferHandoff(input: {
  simulatorTest: boolean;
  validResult: boolean;
  unmetLocal: boolean;
  needsControlledHost: boolean;
  purpose: string;
  architecture?: string;
  memoryRequired: string;
  termCode: string;
  requestsConfigurationReview: boolean;
}) {
  if (!input.validResult || !input.simulatorTest || !input.requestsConfigurationReview ||
      (!input.unmetLocal && !input.needsControlledHost) || input.purpose !== "development" ||
      input.architecture === "x64" || !/^\d{1,4}$/.test(input.memoryRequired) ||
      Number(input.memoryRequired) > memoryGb) return null;
  return resolverOfferTerms.some(({ code }) => code === input.termCode) ? "/compute" : null;
}
