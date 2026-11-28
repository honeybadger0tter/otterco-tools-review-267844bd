import { currencyMinorDigits } from "@/lib/compute/mac-buy-or-rent/engine";

const day = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
});

export function plannerDate(value: string) {
  const [date, time] = value.split("T");
  const localDay = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(localDay.getTime())) return value;
  return day.format(localDay) + (time ? " at " + time : "");
}

export function plannerMoney(amount: number | bigint | null, currency: string, { mixed = false, inflow = false } = {}) {
  if (amount === null) return "Not available";
  const digits = currencyMinorDigits(currency);
  const scale = 10n ** BigInt(digits);
  const minor = inflow ? -BigInt(amount) : BigInt(amount);
  const whole = minor / scale;
  const fraction = (minor < 0n ? -minor % scale : minor % scale).toString().padStart(digits, "0");
  const displayDigits = minor % scale !== 0n ? digits : 0;
  const formatted = new Intl.NumberFormat("en-US", {
    style: "currency", currency, currencyDisplay: mixed ? "code" : "symbol",
    minimumFractionDigits: displayDigits, maximumFractionDigits: displayDigits,
  }).formatToParts(whole === 0n && minor < 0n ? -0 : whole)
    .map((part) => part.type === "fraction" ? fraction : part.value).join("");
  return inflow && minor > 0n ? "+" + formatted : formatted;
}

export function isPublishedPriceSource(source?: string) {
  return source?.startsWith("Public snapshot ") ?? false;
}
