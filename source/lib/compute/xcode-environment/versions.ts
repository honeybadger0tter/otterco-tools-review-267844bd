import type { TriState, VersionInterval } from "./types.ts";

export function parseVersion(value: string): number[] | null {
  const version = value.trim();
  if (!/^(?:0|[1-9]\d{0,3})(?:\.(?:0|[1-9]\d{0,3})){0,3}$/.test(version)) return null;
  return version.split(".").map(Number);
}

export function compareVersions(left: string, right: string): number | null {
  const a = parseVersion(left);
  const b = parseVersion(right);
  if (!a || !b) return null;
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export function withinInterval(version: string, { min, max, maxExclusive }: VersionInterval): TriState {
  if (!parseVersion(version) || (!min && !max && !maxExclusive) || (max && maxExclusive)) return "unknown";
  const upperBound = max ?? maxExclusive;
  if (min && upperBound) {
    const boundaryOrder = compareVersions(min, upperBound);
    if (boundaryOrder === null || boundaryOrder > 0 || (boundaryOrder === 0 && maxExclusive)) return "unknown";
  }
  const lower = min ? compareVersions(version, min) : 0;
  const upper = max ? compareVersions(version, max) : 0;
  const exclusive = maxExclusive ? compareVersions(version, maxExclusive) : -1;
  if (lower === null || upper === null || exclusive === null) return "unknown";
  return lower >= 0 && upper <= 0 && exclusive < 0 ? "true" : "false";
}
