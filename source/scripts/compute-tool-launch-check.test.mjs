import assert from "node:assert/strict";
import test from "node:test";
import { PILOT_TERMS, PILOT_ULTRA_CONFIGURATION } from "../lib/compute/early-access/public-terms.ts";
import { reviewToolOfferSnapshots, reviewedToolOfferTerms } from "../lib/compute/early-access/tool-offer.ts";
import { plannerOffers } from "../lib/compute/mac-buy-or-rent/offer.ts";
import { resolverOfferTerms } from "../lib/compute/xcode-environment/offer.ts";
import { memoryOfferTerms } from "../lib/compute/llm-context-memory/offer.ts";
import { reviewedTimingTerms } from "../lib/compute/xcode-build-timing-diff/offer.ts";
import { benchmarkTerms } from "../lib/compute/mac-llm-benchmark-compare/offer.ts";
import { assessToolLaunchSources, readToolLaunchSources } from "./compute-tool-launch-check.mjs";

test("all five tools use the same reviewed storefront schedules", () => {
  assert.equal(PILOT_TERMS.length, 2);
  for (const terms of [resolverOfferTerms, memoryOfferTerms, reviewedTimingTerms, benchmarkTerms]) {
    assert.equal(terms, reviewedToolOfferTerms);
    assert.deepEqual(terms, PILOT_TERMS);
  }
  assert.deepEqual(plannerOffers.map(({ term }) => term), PILOT_TERMS);
  assert.deepEqual(reviewedToolOfferTerms.map(({ payments }) => payments), [
    [{ amountUsd: 2997, monthsAfterSigning: 0 }],
    [{ amountUsd: 3147, monthsAfterSigning: 0 }, { amountUsd: 2247, monthsAfterSigning: 1 }],
  ]);
});

test("a changed cost, payment schedule, or storefront promise holds its snapshot", () => {
  const [three, six] = PILOT_TERMS;
  const mutations = [
    { ...six, monthlyPrice: six.monthlyPrice + 1 },
    { ...six, payments: [{ ...six.payments[0] }, { ...six.payments[1], monthsAfterSigning: 2 }] },
    { ...six, paymentTiming: "$3,147 due at signing. $2,247 due two weeks after signing." },
  ];
  for (const changed of mutations) {
    const reviewed = reviewToolOfferSnapshots([three, changed]);
    assert.equal(reviewed[0].term, three);
    assert.equal(reviewed[1].term, null);
  }
  assert.ok(reviewToolOfferSnapshots(PILOT_TERMS, { ...PILOT_ULTRA_CONFIGURATION, unifiedMemory: "64 GB" })
    .every(({ term }) => term === null));
});

test("the launch check includes both pricing scopes and flags 14 days before the reviewed expiry", () => {
  const inputs = readToolLaunchSources();
  const prices = inputs.sources.filter(({ kind }) => kind === "price");
  assert.equal(inputs.readyToCheck, true);
  assert.deepEqual(inputs.heldOfferIds, []);
  assert.match(inputs.priceReviewBy, /^\d{4}-\d{2}-\d{2}$/);
  const otterco = prices.filter(({ name }) => name === "OtterCo early-access terms");
  assert.equal(otterco.length, 1);
  assert.ok(prices.some(({ name }) => /Apple|Mac Studio/.test(name) && name !== otterco[0].name));
  const original = [{ ...otterco[0], checkedOn: "2026-11-26" }];
  assert.equal(assessToolLaunchSources("2027-01-11", original)[0].status, "ready");
  const [soon] = assessToolLaunchSources("2027-01-12", original);
  assert.equal(soon.status, "review-due");
  assert.equal(soon.daysLeft, 14);
  assert.equal(soon.expiresOn, "2027-01-26");
  assert.equal(assessToolLaunchSources("2027-01-26", original)[0].status, "expired");
});

test("current Xcode image evidence keeps its own seven-day window", () => {
  const { sources } = readToolLaunchSources("2026-11-28");
  const runners = sources.filter(({ kind }) => kind === "runner");
  assert.equal(runners.length, 3);
  assert.ok(runners.every(({ checkedOn }) => checkedOn === "2026-11-28"));
  assert.ok(assessToolLaunchSources("2026-12-05", runners).every(({ status }) => status === "ready"));
  assert.ok(assessToolLaunchSources("2026-12-06", runners).every(({ status }) => status === "expired"));
  assert.throws(() => assessToolLaunchSources("2026-11-31", runners), /valid UTC date/);
});
