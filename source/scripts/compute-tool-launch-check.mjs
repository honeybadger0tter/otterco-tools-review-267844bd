import path from "node:path";
import { fileURLToPath } from "node:url";
import { TOOL_OFFER_CHECKED_ON, toolOfferSnapshots } from "../lib/compute/early-access/tool-offer.ts";
import { PUBLIC_CATALOG_REVIEW_BY, PUBLIC_QUOTES } from "../lib/compute/mac-buy-or-rent/catalog.ts";
import { PRICE_SNAPSHOT_MAX_AGE_DAYS } from "../lib/compute/mac-buy-or-rent/engine.ts";
import { XCODE_SNAPSHOT } from "../lib/compute/xcode-environment/catalog.ts";
import { CURRENT_IMAGE_MAX_AGE_DAYS, latestCurrentImages } from "../lib/compute/xcode-environment/resolver.ts";

const DAY = 86_400_000;
export const PRICE_REVIEW_LEAD_DAYS = 14;

function utcDay(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Number.NaN;
  const millis = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === date ? millis : Number.NaN;
}

function expiryDate(millis) {
  return new Date(millis).toISOString().slice(0, 10);
}

export function assessToolLaunchSources(asOf, sources) {
  const today = utcDay(asOf);
  if (!Number.isFinite(today)) throw new Error("Use a valid UTC date in YYYY-MM-DD format.");
  const checks = sources.map(({ name, kind, checkedOn, maxAge }) => {
    const checked = utcDay(checkedOn);
    if (!Number.isFinite(checked) || checked > today) return { name, kind, checkedOn, status: "invalid-date" };
    const expires = checked + (maxAge + 1) * DAY;
    const daysLeft = (expires - today) / DAY;
    const status = daysLeft <= 0 ? "expired" : kind === "price" && daysLeft <= PRICE_REVIEW_LEAD_DAYS ? "review-due" : "ready";
    return { name, kind, checkedOn, expiresOn: expiryDate(expires), daysLeft, status };
  });
  return checks;
}

export function readToolLaunchSources(asOf = new Date().toISOString().slice(0, 10)) {
  const prices = PUBLIC_QUOTES.filter(({ priceVerified }) => priceVerified);
  const currentImages = [...latestCurrentImages(XCODE_SNAPSHOT.images, asOf).values()];
  const sources = [
    { name: "OtterCo early-access terms", kind: "price", checkedOn: TOOL_OFFER_CHECKED_ON, maxAge: PRICE_SNAPSHOT_MAX_AGE_DAYS },
    ...prices.map(({ label, verifiedOn }) => ({
      name: label, kind: "price", checkedOn: verifiedOn, maxAge: PRICE_SNAPSHOT_MAX_AGE_DAYS,
    })),
    ...currentImages.map(({ runsOn, architecture, inventory }) => ({
      name: `${runsOn} · ${architecture} runner inventory`, kind: "runner", checkedOn: inventory.checkedOn,
      maxAge: CURRENT_IMAGE_MAX_AGE_DAYS,
    })),
  ];
  return {
    sources, priceReviewBy: PUBLIC_CATALOG_REVIEW_BY,
    heldOfferIds: toolOfferSnapshots.filter(({ term }) => !term).map(({ id }) => id),
    readyToCheck: prices.length > 0 && currentImages.length > 0,
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--as-of")) {
    throw new Error("Usage: node scripts/compute-tool-launch-check.mjs [--as-of YYYY-MM-DD]");
  }
  const asOf = args[1] ?? new Date().toISOString().slice(0, 10);
  const { sources, priceReviewBy, heldOfferIds, readyToCheck } = readToolLaunchSources(asOf);
  const checks = assessToolLaunchSources(asOf, sources);
  for (const { name, checkedOn, expiresOn, status } of checks) {
    console.log(`${status} | ${name} | checked ${checkedOn ?? "unknown"} | expires ${expiresOn ?? "unknown"}`);
  }
  console.log(`Review public prices and OtterCo terms by ${priceReviewBy}.`);
  if (asOf >= priceReviewBy) console.log("The price and offer review is due.");
  if (heldOfferIds.length) console.error("Storefront terms differ from reviewed snapshots: " + heldOfferIds.join(", "));
  if (!readyToCheck) console.error("Source inventories have no verified public prices or current Xcode images to check.");
  if (heldOfferIds.length || !readyToCheck || checks.some(({ status }) => status !== "ready")) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
