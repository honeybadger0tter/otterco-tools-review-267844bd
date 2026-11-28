import type { Check, Evidence, Fact, ResolverInput, TriState, VersionInterval, XcodeRelease } from "./types.ts";
import { compareVersions, withinInterval } from "./versions.ts";

export function all(states: readonly TriState[]): TriState {
  if (states.includes("false")) return "false";
  return states.includes("unknown") ? "unknown" : "true";
}

export function check(id: string, axis: Check["axis"], label: string, state: TriState, detail: string, sources: readonly Evidence[] = []): Check {
  return { id, axis, label, state, detail, sources };
}

export function isComplete(sources: readonly Evidence[]) {
  return sources.some(({ completeness }) => completeness === "complete");
}

export function formatInterval({ min, max, maxExclusive }: VersionInterval) {
  if (maxExclusive) return min ? `${min} up to, but excluding, ${maxExclusive}` : `earlier than ${maxExclusive}`;
  if (min && max) return `${min} through ${max}`;
  if (min) return `${min} or later`;
  if (max) return `${max} or earlier`;
  return "undocumented";
}

export function applyRange(version: string | undefined, fact: Fact<readonly VersionInterval[]> | undefined): TriState {
  if (!version || !fact || fact.conflict || !fact.value.length) return "unknown";
  const possible = fact.value.map((interval) => withinInterval(version, interval));
  if (possible.includes("true")) return "true";
  return possible.includes("unknown") || !isComplete(fact.sources) ? "unknown" : "false";
}

export function intervalCheck(id: string, axis: Check["axis"], label: string, version: string | undefined, fact: Fact<VersionInterval> | undefined) {
  const state = applyRange(version, fact && { ...fact, value: [fact.value] });
  const range = fact && formatInterval(fact.value);
  const detail = fact?.conflict ? "Sources disagree about the documented range."
    : state === "true" ? `${version} is in the documented range, ${range}.`
    : state === "false" ? `${version} is outside the documented range, ${range}.`
    : "Confirm the supported version range for this Xcode release.";
  return check(id, axis, label, state, detail, fact?.sources);
}

export function membership(value: string, fact?: Fact<readonly string[]>): TriState {
  if (!fact || fact.conflict) return "unknown";
  if (fact.value.some((candidate) => compareVersions(candidate, value) === 0)) return "true";
  return isComplete(fact.sources) ? "false" : "unknown";
}

export function versionRequest(actual: string | undefined, requested: string | undefined, policy: "exact" | "minimum"): TriState {
  if (!requested) return "true";
  if (!actual) return "unknown";
  const order = compareVersions(actual, requested);
  if (order === null) return "unknown";
  return order === 0 || (policy === "minimum" && order > 0) ? "true" : "false";
}

export function matchesRelease(input: ResolverInput, release: XcodeRelease): TriState {
  if (input.channel === "stable" && release.channel !== "stable" || input.channel === "prerelease" && release.channel === "stable") {
    return "false";
  }
  const version = versionRequest(release.version, input.xcode, input.xcodePolicy);
  if (!input.xcodeBuild) return version;
  const build = release.build ? release.build.toLowerCase() === input.xcodeBuild.toLowerCase() ? "true" : "false" : "unknown";
  return all([version, build]);
}
