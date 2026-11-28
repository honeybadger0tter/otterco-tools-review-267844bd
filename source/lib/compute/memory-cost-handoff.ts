export const MEMORY_COST_HANDOFF_PREFIX = "#memory-target=";
export const MAX_MEMORY_COST_TARGET_GB = 65_536;
// A Mac's advertised unified-memory GB correspond to GiB of installed memory.
export const MAC_MEMORY_BYTES_PER_GB = 2 ** 30;

export type MemoryCostHandoff = {
  version: 1;
  minimumMemoryGb: number;
  basis: "modeled-lower-bound";
};

function validMemoryTarget(gb: number) {
  return Number.isInteger(gb) && gb >= 1 && gb <= MAX_MEMORY_COST_TARGET_GB;
}

export function modeledMemoryLowerBoundGb(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return null;
  const gb = Math.ceil(bytes / MAC_MEMORY_BYTES_PER_GB);
  return validMemoryTarget(gb) ? gb : null;
}

export function prepareMemoryCostHandoff(lowerBoundGb: number, minimumMemoryGb: number) {
  if (!validMemoryTarget(lowerBoundGb) || !validMemoryTarget(minimumMemoryGb) || minimumMemoryGb < lowerBoundGb) return null;
  const payload: MemoryCostHandoff = { version: 1, minimumMemoryGb, basis: "modeled-lower-bound" };
  return {
    payload,
    fragment: `${MEMORY_COST_HANDOFF_PREFIX}v1:${minimumMemoryGb}:${payload.basis}`,
    text: JSON.stringify(payload, null, 2),
  };
}

export function parseMemoryCostHandoff(fragment: string): MemoryCostHandoff | null {
  if (!fragment.startsWith(MEMORY_COST_HANDOFF_PREFIX)) return null;
  const value = fragment.slice(MEMORY_COST_HANDOFF_PREFIX.length);
  const match = /^v1:([1-9][0-9]{0,4}):modeled-lower-bound$/.exec(value);
  if (!match || match[0] !== value) return null;
  const minimumMemoryGb = Number(match[1]);
  return validMemoryTarget(minimumMemoryGb) ? { version: 1, minimumMemoryGb, basis: "modeled-lower-bound" } : null;
}
