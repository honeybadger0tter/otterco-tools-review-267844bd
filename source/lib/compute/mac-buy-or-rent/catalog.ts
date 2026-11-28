import { getSnapshotFreshness, type PlanOption } from './engine.ts';

type Source = Readonly<{ label: string; url: string }>;

type PublicQuoteBase = Readonly<{
  id: string;
  provider: string;
  label: string;
  sources: readonly Source[];
  verifiedOn: string;
  effectiveOn?: string;
  priceVerified: boolean;
  machine: Readonly<{
    memoryGb: number;
    storageGb?: number;
    os: string;
    configuration: string;
    configurationAliases: readonly string[];
    region?: string;
    accesses: readonly ('desktop' | 'local' | 'ci')[];
  }>;
  regionLabel: string;
  availability: 'indicative' | 'unknown';
  availabilityNote: string;
  currency: 'USD';
  tariffLabel: string;
  billing: string;
  term: string;
  paymentSchedule: string;
}>;

export type PublicQuote = PublicQuoteBase & (
  | Readonly<{ kind: 'purchase'; amount: string }>
  | Readonly<{ kind: 'reference'; comparisonReason: string }>
);

export type PublicQuoteFreshness = ReturnType<typeof getSnapshotFreshness>;

export const PUBLIC_CATALOG_VERSION = '2026-11-27-v3';
export const PUBLIC_CATALOG_REVIEW_BY = '2026-12-21';
export const APPLE_ULTRA_QUOTE_ID = 'apple-m5-ultra-96gb-us-v2';
const verifiedOn = '2026-11-27';

const appleSources = [
  { label: 'Apple launch pricing and effective date', url: 'https://www.apple.com/newsroom/2026/09/the-new-mac-mini-and-mac-studio-are-available-today/' },
  { label: 'Apple payment timing and tax', url: 'https://www.apple.com/shop/help/payments' },
  { label: 'Apple U.S. standard delivery policy', url: 'https://www.apple.com/shop/help/shipping_delivery' },
] as const;

const applePurchase = {
  kind: 'purchase',
  provider: 'Apple',
  verifiedOn,
  effectiveOn: '2026-09-22',
  priceVerified: true,
  regionLabel: 'United States (purchase market)',
  availability: 'indicative',
  availabilityNote: 'Shipping and pickup times vary by address.',
  currency: 'USD',
  billing: 'Standard U.S. online delivery is free. Paid delivery upgrades and sales tax are separate.',
  term: 'One-time purchase.',
  paymentSchedule: 'For card payments, Apple charges after shipment. Enter the expected payment date.',
} as const;

const records = [
  {
    ...applePurchase,
    id: 'apple-m5-max-36gb-us-v2',
    label: 'Mac Studio M5 Max · 36 GB',
    sources: [
      { label: 'Apple Store U.S. price and configuration (MHL64LL/A)', url: 'https://www.apple.com/shop/buy-mac/mac-studio/m5-max-chip-18-core-cpu-32-core-gpu-36gb-memory-512gb-storage' },
      ...appleSources,
    ],
    machine: {
      memoryGb: 36,
      storageGb: 512,
      os: 'macOS',
      configuration: 'Mac Studio M5 Max, 18-core CPU, 32-core GPU, 36 GB, 512 GB SSD',
      configurationAliases: ['Mac Studio M5 Max', 'MHL64LL/A'],
      region: 'US',
      accesses: ['local', 'ci'],
    },
    amount: '2499',
    tariffLabel: 'USD 2,499 U.S. purchase price before tax',
  },
  {
    ...applePurchase,
    id: APPLE_ULTRA_QUOTE_ID,
    label: 'Mac Studio M5 Ultra · 96 GB',
    sources: [
      { label: 'Apple Store U.S. price and configuration (MHL74LL/A)', url: 'https://www.apple.com/shop/buy-mac/mac-studio/m5-ultra-chip-30-core-cpu-64-core-gpu-96gb-memory-1tb-storage' },
      { label: 'Apple storage specifications', url: 'https://support.apple.com/en-us/128107' },
      ...appleSources,
    ],
    machine: {
      memoryGb: 96,
      storageGb: 1000,
      os: 'macOS',
      configuration: 'Mac Studio M5 Ultra, 30-core CPU, 64-core GPU, 96 GB, 1 TB SSD',
      configurationAliases: ['Mac Studio M5 Ultra', 'MHL74LL/A'],
      region: 'US',
      accesses: ['local', 'ci'],
    },
    amount: '5499',
    tariffLabel: 'USD 5,499 U.S. purchase price before tax',
  },
  {
    id: 'macstadium-s2-l-v1',
    kind: 'reference',
    provider: 'MacStadium',
    label: 'Mac Studio S2.L · 128 GB',
    sources: [{ label: 'MacStadium bare metal list prices and billing', url: 'https://macstadium.com/pricing' }],
    verifiedOn,
    priceVerified: true,
    machine: {
      memoryGb: 128,
      storageGb: 2000,
      os: 'macOS',
      configuration: 'Mac Studio S2.L, M2 Ultra, 24-core CPU, 128 GB, 2 TB SSD',
      configurationAliases: ['Mac Studio S2.L', 'S2.L'],
      accesses: ['desktop', 'ci'],
    },
    regionLabel: 'Confirm data center in the portal',
    availability: 'unknown',
    availabilityNote: 'Check inventory, data center and terms in your account quote.',
    currency: 'USD',
    tariffLabel: 'USD 449 per calendar month public list price',
    billing: 'Calendar-month subscription. Check whether MacStadium prorates your first month and what tax applies.',
    term: 'Monthly subscription. Check the cancellation cutoff and renewal terms in your account quote.',
    paymentSchedule: 'MacStadium lists payment at purchase and on the first day of each calendar month. Confirm your first charge in the account quote.',
    comparisonReason: 'Add your account quote with the exact data center, first charge, cancellation and renewal terms.',
  },
] as const satisfies readonly PublicQuote[];

// Preserve snapshot IDs when publishing a refreshed price. Retired quote IDs stay unavailable.
export const PUBLIC_QUOTES: readonly PublicQuote[] = Object.freeze(records.map((record) => Object.freeze({
  ...record,
  machine: Object.freeze({
    ...record.machine,
    accesses: Object.freeze([...record.machine.accesses]),
    configurationAliases: Object.freeze([...record.machine.configurationAliases]),
  }),
  sources: Object.freeze(record.sources.map((source) => Object.freeze({ ...source }))),
})));

export const PUBLIC_CONFIGURATION_CHOICES: readonly string[] = Object.freeze(
  [...new Set(PUBLIC_QUOTES.map(({ machine }) => machine.configurationAliases[0]))],
);

export const PUBLIC_REGION_CHOICES: readonly string[] = Object.freeze(['United States']);

export function getPublicQuoteFreshness(
  quote: Pick<PublicQuote, 'verifiedOn' | 'priceVerified'>,
  today?: string,
): PublicQuoteFreshness {
  return getSnapshotFreshness(quote.priceVerified ? quote.verifiedOn : undefined, today);
}

export function publicQuoteOptions(ids: readonly string[]): PlanOption[] {
  return PUBLIC_QUOTES.filter(({ id }) => ids.includes(id)).map((quote): PlanOption => {
    const base = {
      id: quote.id,
      label: `${quote.provider} · ${quote.label}`,
      machine: { ...quote.machine, accesses: [...quote.machine.accesses] },
      sourceKind: 'public' as const,
      verifiedOn: quote.priceVerified ? quote.verifiedOn : undefined,
      availability: quote.availability,
      currency: quote.currency,
    };

    if (quote.kind === 'purchase') {
      return {
        ...base,
        kind: 'purchase',
        purchase: { price: quote.amount, requirePaymentDate: true },
        costs: [
          { label: 'Sales tax', category: 'tax', status: 'unknown' },
          { label: 'Standard U.S. online delivery', status: 'known', amount: '0' },
        ],
      };
    }

    return { ...base, kind: 'reference', comparisonBlockers: [quote.comparisonReason] };
  });
}
