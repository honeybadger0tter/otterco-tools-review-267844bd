import { PILOT_LAUNCH_TARGET, PILOT_TERMS, PILOT_ULTRA_CONFIGURATION } from "./public-terms.ts";

export const TOOL_OFFER_CHECKED_ON = "2026-11-26";

// A new commercial review records a new comparison signature here. Change the
// snapshot ID when its payments or hardware change so existing links stay pinned.
const reviewedSnapshots = [
  { code: "ultra_3m_999", months: 3, id: "otterco-ultra-3m-999-1qeh61c-v1", due: [0], signature: "1w8fmda" },
  { code: "ultra_6m_899_1mo", months: 6, id: "otterco-ultra-6m-899-1mo-1lvr928-v1", due: [0, 1], signature: "u42rg" },
] as const;

type Term = (typeof PILOT_TERMS)[number];

export function reviewToolOfferSnapshots(
  terms: readonly Term[],
  configuration = PILOT_ULTRA_CONFIGURATION,
  launchTarget = PILOT_LAUNCH_TARGET,
) {
  return reviewedSnapshots.map(({ id, code, months, due, signature }) => {
    const term = terms.find((item) => item.code === code);
    if (!term || configuration.unifiedMemory !== "96 GB" || term.months !== months || term.payments.length !== due.length ||
        !term.payments.every(({ amountUsd, monthsAfterSigning }, i) =>
          Number.isSafeInteger(amountUsd) && amountUsd > 0 && monthsAfterSigning === due[i]) ||
        term.payments.reduce((sum, item) => sum + item.amountUsd, 0) !== term.monthlyPrice * term.months) {
      return { id, months, term: null } as const;
    }
    const payload = JSON.stringify([configuration, launchTarget, term.code, term.months, term.monthlyPrice, term.paymentTiming, term.payments]);
    const fingerprint = [...payload].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261).toString(36);
    return { id, months, term: fingerprint === signature ? term : null } as const;
  });
}

export const toolOfferSnapshots = reviewToolOfferSnapshots(PILOT_TERMS);
export const reviewedToolOfferTerms = toolOfferSnapshots.flatMap(({ term }) => term ? [term] : []);
