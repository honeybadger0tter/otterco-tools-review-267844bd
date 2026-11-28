export const PILOT_ULTRA_CONFIGURATION = {
  cpuCores: 30,
  gpuCores: 64,
  neuralEngineCores: 32,
  unifiedMemory: "96 GB",
  memoryBandwidth: "1.2 TB/s",
  ssdStorage: "1 TB",
} as const;

export const PILOT_LAUNCH_TARGET = "January 2027";

const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

export const ultraTerm = <Code extends string>(code: Code, months: number, monthlyPrice: number) => {
  const monthlyAmount = dollars.format(monthlyPrice);
  return {
    code,
    months,
    monthlyPrice,
    ...PILOT_ULTRA_CONFIGURATION,
    length: `${months} months`,
    monthlyAmount,
    monthlyRate: `${monthlyAmount}/month equivalent`,
    total: dollars.format(months * monthlyPrice),
  };
};

const threeMonthTerm = ultraTerm("ultra_3m_999", 3, 999);
export const PILOT_THREE_MONTH_TERM = {
  ...threeMonthTerm,
  payments: [{ amountUsd: threeMonthTerm.months * threeMonthTerm.monthlyPrice, monthsAfterSigning: 0 }],
  paymentTiming: `${threeMonthTerm.total} due at signing.`,
};
const sixMonthTerm = ultraTerm("ultra_6m_899_1mo", 6, 899);
const sixMonthSigningAmount = 3147;
const sixMonthBalance = sixMonthTerm.months * sixMonthTerm.monthlyPrice - sixMonthSigningAmount;
export const PILOT_SIX_MONTH_TERM = {
  ...sixMonthTerm,
  payments: [
    { amountUsd: sixMonthSigningAmount, monthsAfterSigning: 0 },
    { amountUsd: sixMonthBalance, monthsAfterSigning: 1 },
  ],
  paymentTiming: `${dollars.format(sixMonthSigningAmount)} due at signing. ${dollars.format(sixMonthBalance)} due one month after signing.`,
};
export const PILOT_TERMS = [PILOT_THREE_MONTH_TERM, PILOT_SIX_MONTH_TERM] as const;
