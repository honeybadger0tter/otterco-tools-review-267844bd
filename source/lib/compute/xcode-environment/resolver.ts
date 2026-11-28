import type {
  Check, EnvironmentAlternative, EnvironmentRow, ResolverCatalog, ResolverInput, ResolverResult,
  RunnerBundle, RunnerImage, TriState, WorkflowEvidence, XcodeRelease,
} from "./types.ts";
import { all, applyRange, check, formatInterval, intervalCheck, isComplete, matchesRelease, membership, versionRequest } from "./checks.ts";
import { compareVersions, parseVersion, withinInterval } from "./versions.ts";

type Candidate = {
  id: string;
  location: EnvironmentRow["location"];
  release?: XcodeRelease;
  image?: RunnerImage;
  bundle?: RunnerBundle;
  unresolvedBundles?: boolean;
  multipleLocalBuilds?: boolean;
};

const DAY = 86_400_000;
export const CURRENT_IMAGE_MAX_AGE_DAYS = 7;
const VERSION_FIELDS = [
  ["hostMacOS", "Local macOS"], ["xcode", "Xcode"], ["iosSdk", "iOS SDK"],
  ["deploymentTarget", "Deployment target"], ["simulatorRuntime", "Simulator runtime"],
] as const;
const BUILD_CODE = /^[0-9]{2,3}[A-Z][0-9]{1,6}[a-z]?$/i;
const LABEL = /^(?:macos-(?:latest|[0-9]{2})(?:-(?:arm64|intel|large|xlarge))?|xcode-27)$/;
const BUNDLE_PATH = /^\/Applications\/Xcode(?:[_.-][0-9A-Za-z]+)*\.app$/;
const ORDER: Readonly<Record<TriState, number>> = { "true": 0, unknown: 1, "false": 2 };

function validate(input: ResolverInput, catalog: ResolverCatalog) {
  const errors: string[] = [];
  for (const [key, label] of VERSION_FIELDS) {
    const value = input[key];
    if (value && !parseVersion(value)) errors.push(`${label} must be a numeric version such as 18.5 or 18.5.1.`);
  }
  if (input.xcodeBuild && !BUILD_CODE.test(input.xcodeBuild)) errors.push("Enter an Xcode build identifier such as 16F6.");
  if (!input.xcode && !input.xcodeBuild) errors.push("Enter an Xcode version or an exact build identifier.");
  if (input.imageId && !catalog.images.some(({ id }) => id === input.imageId)) errors.push("This runner snapshot is unavailable. Select a reviewed image to compare.");
  return errors;
}

function sortedReleases(releases: readonly XcodeRelease[]) {
  return [...releases].sort((a, b) => (compareVersions(a.version, b.version) ?? 0)
    || Number(b.channel === "stable") - Number(a.channel === "stable") || a.id.localeCompare(b.id));
}

export function latestCurrentImages(images: readonly RunnerImage[], asOf: string) {
  const latest = new Map<string, RunnerImage>();
  for (const image of images) {
    if (image.currentAlias === false || image.publishedOn > asOf) continue;
    const previous = latest.get(image.runsOn);
    if (!previous || previous.publishedOn < image.publishedOn
      || (previous.publishedOn === image.publishedOn && previous.imageVersion < image.imageVersion)) latest.set(image.runsOn, image);
  }
  return latest;
}

function ageInDays(checkedOn: string, asOf: string) {
  return (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${checkedOn}T00:00:00Z`)) / DAY;
}

function inventoryState(image: RunnerImage | undefined, input: ResolverInput, latest: ReadonlyMap<string, RunnerImage>, asOf: string) {
  if (!image) return "No reviewed runner inventory is available.";
  if (asOf < image.publishedOn) return "This snapshot had not been released on the evaluation date.";
  if (input.imageMode === "historical") return undefined;
  const current = latest.get(image.runsOn);
  if (!current) return "This is a dated runner release. Verify the currently installed components.";
  if (current.id !== image.id) return "This runs-on label has a newer reviewed snapshot. Verify the currently installed components.";
  const age = ageInDays(image.inventory.checkedOn, asOf);
  if (!Number.isFinite(age) || age < 0) return "The review date needs confirmation. Verify the currently installed components.";
  if (age > CURRENT_IMAGE_MAX_AGE_DAYS) return "Runner inventory was verified over seven days ago. Verify the currently installed components.";
  return undefined;
}

function candidateBundles(images: readonly RunnerImage[], releases: readonly XcodeRelease[], matching: readonly XcodeRelease[]) {
  return images.flatMap((image): Candidate[] => {
    const matches = image.bundles.flatMap((bundle, index) => {
      const release = matching.find(({ id }) => id === bundle.releaseId);
      return release ? [{ id: `runner-${image.id}-${index + 1}`, location: "hosted" as const, release, image, bundle }] : [];
    });
    return matches.length ? matches : [{
      id: `runner-${image.id}`, location: "hosted", release: matching[0], image,
      unresolvedBundles: image.bundles.some(({ releaseId }) => !releases.some(({ id }) => id === releaseId)),
    }];
  });
}

function releaseCheck(candidate: Candidate, input: ResolverInput) {
  const { release } = candidate;
  const state = release ? matchesRelease(input, release) : "unknown";
  const description = release ? `${release.version}${release.build ? ` (${release.build})` : ""}, ${release.channel === "rc" ? "release candidate" : release.channel}` : "";
  return check("xcode", "build", "Requested Xcode release", state,
    state === "true" ? `${description} matches your selection.` : "Verify the Xcode version, build identifier, and release channel.", release?.identifiers);
}

function hostCheck(candidate: Candidate, input: ResolverInput, unavailable: string | undefined) {
  const fact = candidate.release?.host;
  const runnerHost = candidate.image?.hostMacOS;
  const sources = [...(fact?.sources ?? []), ...(runnerHost?.sources ?? [])];
  if (candidate.location === "hosted" && unavailable) return check("host", "build", "Supported macOS host", "unknown", unavailable, sources);
  if (runnerHost?.conflict || fact?.conflict) return check("host", "build", "Supported macOS host", "unknown", "Sources disagree about the installed macOS version or Xcode host range.", sources);
  const actual = candidate.location === "hosted" ? runnerHost?.value : input.hostMacOS;
  const state = applyRange(actual, fact);
  const range = fact?.value.map(formatInterval).join(" or ");
  let detail = "Confirm the host version and Apple’s supported host range.";
  if (state === "true") detail = `macOS ${actual} is within Apple’s documented range, ${range}.`;
  if (state === "false") detail = `macOS ${actual} is outside Apple’s documented range, ${range}.`;
  return check("host", "build", "Supported macOS host", state, detail, sources);
}

function architectureCheck(candidate: Candidate, input: ResolverInput, unavailable: string | undefined): Check[] {
  const fact = candidate.release?.architectures;
  if (!fact && !input.architecture) return [];
  const image = candidate.image;
  const actual = image?.architecture ?? input.architecture;
  const sources = [...(image ? [image.labelSource ?? image.inventory] : []), ...(fact?.sources ?? [])];
  if (candidate.location === "hosted" && unavailable) return [check("architecture", "build", "Architecture", "unknown", unavailable, sources)];
  if (image && input.architecture && image.architecture !== input.architecture) {
    return [check("architecture", "build", "Architecture", "false", `The runner reports ${image.architecture}, and you require ${input.architecture}.`, sources)];
  }
  if (fact?.conflict) return [check("architecture", "build", "Architecture", "unknown", "Sources disagree about the supported architecture.", sources)];
  if (!actual) return [check("architecture", "build", "Architecture", "unknown", "Confirm which architecture the Mac uses.", sources)];
  if (fact && !fact.value.includes(actual)) {
    const state = isComplete(fact.sources) ? "false" : "unknown";
    return [check("architecture", "build", "Architecture", state, `The documented architecture list does not include ${actual}.`, sources)];
  }
  return [check("architecture", "build", "Architecture", "true", `${actual} is ${image ? "reported by the runner" : "your entered local architecture"}.`, sources)];
}

function confirmed(value: boolean | undefined, applicable: boolean): TriState {
  if (!applicable || value === undefined) return "unknown";
  return value ? "true" : "false";
}

function xcodeInstallation(candidate: Candidate, input: ResolverInput, unavailable: string | undefined) {
  const { image, bundle, release } = candidate;
  if (candidate.location === "local") {
    if (candidate.multipleLocalBuilds) {
      return check("installed-xcode", "build", "Xcode installation", "unknown", "Confirm the exact build identifier to distinguish the matching local Xcode releases.");
    }
    if (!release && input.localXcodeInstalled === false && (input.xcodePolicy === "exact" || input.xcodeBuild)) {
      return check("installed-xcode", "build", "Xcode installation", "false", "You checked and found that the requested Xcode is unavailable locally.");
    }
    const requested = release && (input.xcodeBuild ? release.build?.toLowerCase() === input.xcodeBuild.toLowerCase() : compareVersions(release.version, input.xcode) === 0);
    const state = confirmed(input.localXcodeInstalled, Boolean(requested && release && matchesRelease(input, release) === "true"));
    const detail = state === "true" ? "You confirmed the requested Xcode installation."
      : state === "false" ? "You checked and found that the requested Xcode is unavailable locally."
      : "Run xcodebuild -version to confirm the selected local Xcode installation.";
    return check("installed-xcode", "build", "Xcode installation", state, detail);
  }
  const sources = bundle?.sources ?? (image ? [image.inventory] : []);
  if (unavailable) return check("installed-xcode", "build", "Xcode installation", "unknown", unavailable, sources);
  if (bundle?.path) return check("installed-xcode", "build", "Xcode installation", "true", `The released image lists ${bundle.path}.`, sources);
  const absent = !bundle && image?.inventory.completeness === "complete" && !candidate.unresolvedBundles;
  return check("installed-xcode", "build", "Xcode installation", absent ? "false" : "unknown",
    absent ? "The released image inventory does not list an Xcode installation matching the request." : "The released manifest does not confirm a matching Xcode installation path.", sources);
}

function sdkChecks(candidate: Candidate, input: ResolverInput, install: Check, unavailable: string | undefined) {
  const documented = candidate.release?.iosSdk;
  const installed = candidate.bundle?.iosSdk;
  const sourced = [...(documented?.sources ?? []), ...(installed?.sources ?? [])];
  const disagreement = documented && installed && compareVersions(documented.value, installed.value) !== 0;
  const conflict = documented?.conflict || installed?.conflict || disagreement;
  const hosted = candidate.location === "hosted";
  const actual = hosted ? installed?.value : documented?.value;
  const sdk = !conflict && actual && parseVersion(actual) ? actual : undefined;
  const fit = sdk ? versionRequest(sdk, input.iosSdk, input.sdkPolicy) : "unknown";
  let state: TriState = fit;
  let detail = "Run xcodebuild -showsdks for the selected Xcode to verify the iOS SDK.";
  if (conflict) {
    state = "unknown";
    detail = "Sources disagree about the iOS SDK for this Xcode installation.";
  } else if (hosted && unavailable) {
    state = "unknown";
    detail = unavailable;
  } else if (fit === "false") {
    detail = `iOS SDK ${sdk} does not satisfy the ${input.sdkPolicy} request for ${input.iosSdk}.`;
  } else if (fit === "true" && hosted && install.state === "true") {
    detail = `The released manifest lists iOS SDK ${sdk} for this Xcode bundle.`;
  } else if (fit === "true" && !hosted) {
    state = confirmed(input.localSdkInstalled, install.state === "true");
    if (state === "true") detail = `You confirmed iOS SDK ${sdk} in the selected local Xcode.`;
    if (state === "false") detail = `You checked and found that iOS SDK ${sdk} is unavailable in the selected local Xcode.`;
  } else {
    state = "unknown";
  }
  const output = [check("sdk", "build", "iOS SDK", state, detail, sourced.length ? sourced : candidate.bundle?.sources)];
  if (input.deploymentTarget) {
    const apple = intervalCheck("deployment", "build", "iOS deployment target", input.deploymentTarget, candidate.release?.deployment);
    const sdkLimit = input.sdkPolicy === "exact" && input.iosSdk ? input.iosSdk : (hosted && unavailable ? undefined : sdk);
    if (sdkLimit && compareVersions(input.deploymentTarget, sdkLimit) === 1) {
      output.push(check("deployment", "build", "iOS deployment target", "false", `Deployment target ${input.deploymentTarget} is newer than iOS SDK ${sdkLimit}.`, sourced));
    } else output.push(apple);
  }
  return { checks: output, sdk };
}

function simulatorSupport(candidate: Candidate, input: ResolverInput, runtime: string, unavailable: string | undefined) {
  const support = intervalCheck("simulator-support", "test", "Xcode simulator support", runtime, candidate.release?.simulators);
  const exclusion = candidate.release?.simulatorExclusions;
  if (!exclusion || support.state === "false") return support;
  const sources = [...support.sources, ...exclusion.sources];
  if (exclusion.conflict) {
    return check(support.id, support.axis, support.label, "unknown", "Sources disagree about the simulator exclusions.", sources);
  }
  const relevant = exclusion.value.filter((rule) => withinInterval(runtime, rule.runtime) === "true");
  if (!relevant.length) return support;
  const host = candidate.location === "local" ? input.hostMacOS : (unavailable || candidate.image?.hostMacOS.conflict ? undefined : candidate.image?.hostMacOS.value);
  if (!host) return check(support.id, support.axis, support.label, "unknown", "Confirm the macOS version to evaluate Apple’s simulator support exclusion.", sources);
  if (relevant.some((rule) => withinInterval(host, rule.host) === "true")) {
    return check(support.id, support.axis, support.label, "false", `Apple’s support footnote excludes iOS ${runtime} simulators on macOS ${host}.`, sources);
  }
  return { ...support, sources };
}

function testChecks(candidate: Candidate, input: ResolverInput, install: Check, unavailable: string | undefined): Check[] {
  const runtime = input.simulatorRuntime;
  if (!runtime) return [check("simulator", "test", "Exact iOS simulator runtime", "unknown", "Enter the exact iOS simulator runtime to evaluate a test environment.")];
  const support = simulatorSupport(candidate, input, runtime, unavailable);
  const output = [support];
  if (input.deploymentTarget && compareVersions(input.deploymentTarget, runtime) === 1) {
    output.push(check("simulator-deployment", "test", "Simulator deployment target", "false", `iOS runtime ${runtime} is older than deployment target ${input.deploymentTarget}.`));
  }
  if (candidate.location === "local") {
    const installed = confirmed(input.localRuntimeInstalled, install.state === "true");
    const usable = confirmed(input.localSimulatorUsable, install.state === "true" && (installed === "true" || input.localSimulatorUsable === false));
    const runtimeDetail = installed === "true" ? `You confirmed iOS runtime ${runtime} is installed.`
      : installed === "false" ? `You checked and found that iOS runtime ${runtime} is unavailable.`
      : "Run xcrun simctl list runtimes -j with the selected Xcode to confirm installation.";
    const destinationDetail = usable === "true" ? "You confirmed a usable destination for this Xcode and runtime."
      : usable === "false" ? "You checked and found no usable destination for this Xcode and runtime."
      : "Confirm an available simulator destination for the selected Xcode and runtime.";
    output.push(check("simulator-installed", "test", "Simulator runtime installation", installed, runtimeDetail));
    output.push(check("simulator-destination", "test", "Simulator destination", usable, destinationDetail));
    return output;
  }

  const image = candidate.image?.iosRuntimes;
  const bundle = candidate.bundle?.iosRuntimes;
  const inventorySources = candidate.image ? [candidate.image.inventory] : [];
  let imageState = unavailable ? "unknown" as const : membership(runtime, image);
  let bundleState = unavailable ? "unknown" as const : membership(runtime, bundle);
  if (imageState === "false" && bundleState === "true") {
    const sources = [...(image?.sources ?? []), ...(bundle?.sources ?? [])];
    output.push(check("simulator-inventory", "test", "Simulator runtime inventory", "unknown", "The image-wide and Xcode-specific manifests disagree about this runtime.", sources));
    return output;
  }
  if (image?.conflict) bundleState = "unknown";
  const corroboratedByBundle = imageState === "unknown" && bundleState === "true";
  if (corroboratedByBundle) imageState = "true";
  const imageDetail = unavailable ?? (image?.conflict ? "Sources disagree about the image-wide simulator inventory."
    : imageState === "true" ? `The image inventory lists iOS runtime ${runtime}.`
    : imageState === "false" ? `The complete image-wide inventory does not list iOS runtime ${runtime}.`
    : "The image-wide simulator inventory does not confirm this runtime.");
  const bundleDetail = unavailable ?? (bundle?.conflict ? "Sources disagree about the runtime for this Xcode bundle."
    : bundleState === "true" ? `The released manifest lists iOS runtime ${runtime} for this specific Xcode bundle.`
    : bundleState === "false" ? `This Xcode bundle's complete inventory does not list iOS runtime ${runtime}.`
    : imageState === "true" ? "Run the simulator check with this Xcode to confirm it can use the runtime listed on the image."
    : "The inventory does not confirm that this Xcode can use the requested runtime.");
  output.push(check("simulator-image", "test", "Image-wide simulator inventory", imageState,
    corroboratedByBundle ? `The selected Xcode inventory confirms iOS runtime ${runtime} on this image.` : imageDetail,
    corroboratedByBundle ? bundle?.sources : image?.sources ?? inventorySources));
  output.push(check("simulator-bundle", "test", "Runtime in the selected Xcode", bundleState, bundleDetail, bundle?.sources ?? candidate.bundle?.sources ?? inventorySources));
  return output;
}

function workflowEvidence(candidate: Candidate, input: ResolverInput, build: TriState, checks: readonly Check[], sdk: string | undefined): WorkflowEvidence | undefined {
  const { image, bundle, release } = candidate;
  if (build !== "true" || !image || !bundle || !release?.build || !sdk || !bundle.iosSdk
    || !LABEL.test(image.runsOn) || !BUNDLE_PATH.test(bundle.path) || !BUILD_CODE.test(release.build)) return undefined;
  let iosRuntime: string | undefined;
  if (input.intent === "test") {
    // Generating a check for the selected Xcode does not establish that its runtime is usable.
    if (!checks.every(({ id, state }) => state === "true" || (id === "simulator-bundle" && state === "unknown" && !bundle.iosRuntimes))) return undefined;
    iosRuntime = (bundle.iosRuntimes ?? image.iosRuntimes)?.value.find((value) => compareVersions(value, input.simulatorRuntime ?? "") === 0);
    if (!iosRuntime) return undefined;
  }
  return {
    runsOn: image.runsOn, xcodePath: bundle.path, xcodeVersion: release.version, xcodeBuild: release.build,
    iosRuntime, sdk, architecture: image.architecture, imageVersion: image.imageVersion,
  };
}

function assess(candidate: Candidate, input: ResolverInput, latest: ReadonlyMap<string, RunnerImage>, asOf: string): EnvironmentRow {
  const { id, location, release, image, bundle } = candidate;
  const unavailable = location === "hosted" ? inventoryState(image, input, latest, asOf) : undefined;
  const install = xcodeInstallation(candidate, input, unavailable);
  const sdk = sdkChecks(candidate, input, install, unavailable);
  const buildChecks = [releaseCheck(candidate, input), hostCheck(candidate, input, unavailable), ...architectureCheck(candidate, input, unavailable), install, ...sdk.checks];
  const simulatorChecks = testChecks(candidate, input, install, unavailable);
  const build = all(buildChecks.map(({ state }) => state));
  const test = all([build, ...simulatorChecks.map(({ state }) => state)]);
  const verdict = input.intent === "build" ? build : test;
  const recommendation = unavailable ?? (image ? `Snapshot ${image.imageVersion}, released ${image.publishedOn}. A runs-on label can select a newer image.` : undefined);
  return {
    id, location, release, image, bundle, build, test, verdict, recommendation,
    checks: [...buildChecks, ...simulatorChecks], workflow: workflowEvidence(candidate, input, build, simulatorChecks, sdk.sdk),
  };
}

function rowOrder(a: EnvironmentRow, b: EnvironmentRow) {
  const version = a.release && b.release ? compareVersions(a.release.version, b.release.version) ?? 0 : 0;
  return ORDER[a.verdict] - ORDER[b.verdict] || Number(b.location === "local") - Number(a.location === "local") || version;
}

function versionDistance(from: string, to: string): bigint | null {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return null;
  const weight = (parts: number[]) => [0, 1, 2, 3].reduce((total, index) => total * 10_000n + BigInt(parts[index] ?? 0), 0n);
  const delta = weight(a) - weight(b);
  return delta < 0n ? -delta : delta;
}

function alternativesFor(input: ResolverInput, releases: readonly XcodeRelease[], matching: readonly XcodeRelease[], rows: EnvironmentRow[], selected: EnvironmentRow | null, latest: ReadonlyMap<string, RunnerImage>, asOf: string) {
  const alternatives: EnvironmentAlternative[] = [];
  const confirmedLocal = rows.find((row) => row.location === "local" && row.verdict === "true");
  if (input.imageId && confirmedLocal) {
    alternatives.push({ row: confirmedLocal, changes: { imageId: undefined }, why: "Use your confirmed local installation instead of the selected runner." });
  }
  const images = [...latest.values()];
  for (const candidate of candidateBundles(images, releases, matching)) {
    if (!candidate.image || candidate.image.id === input.imageId || candidate.id === selected?.id) continue;
    const changes = { imageId: candidate.image.id };
    const row = assess(candidate, { ...input, ...changes }, latest, asOf);
    if (row.verdict === "true") alternatives.push({ row, changes, why: "Use another documented runner without changing your version requirements." });
  }
  if (selected?.verdict !== "true") {
    for (const candidate of candidateBundles(images, releases, releases)) {
      const { image, release } = candidate;
      if (!image || !release || matchesRelease(input, release) !== "false") continue;
      if (input.channel === "stable" && release.channel !== "stable" || input.channel === "prerelease" && release.channel === "stable") continue;
      const changes = { imageId: image.id, xcode: release.version, xcodeBuild: release.build, xcodePolicy: "exact" as const,
        localXcodeInstalled: undefined, localSdkInstalled: undefined, localRuntimeInstalled: undefined, localSimulatorUsable: undefined };
      const row = assess(candidate, { ...input, ...changes }, latest, asOf);
      if (row.verdict === "true") alternatives.push({ row, changes, why: "Change the Xcode requirement to this documented installation. Other version requirements stay the same." });
    }
  }
  return alternatives.sort((a, b) => {
    const changed = Number(Boolean(a.changes.xcode)) - Number(Boolean(b.changes.xcode));
    if (changed) return changed;
    const first = versionDistance(input.xcode, a.changes.xcode ?? "");
    const second = versionDistance(input.xcode, b.changes.xcode ?? "");
    if (first !== null && second !== null && first !== second) return first < second ? -1 : 1;
    return rowOrder(a.row, b.row);
  }).slice(0, 5);
}

export function resolveEnvironment(input: ResolverInput, catalog: ResolverCatalog, { asOf = new Date().toISOString().slice(0, 10) }: { asOf?: string } = {}): ResolverResult {
  const request: ResolverInput = {
    ...input, xcode: input.xcode.trim(), xcodeBuild: input.xcodeBuild?.trim(), hostMacOS: input.hostMacOS?.trim(),
    iosSdk: input.iosSdk?.trim(), deploymentTarget: input.deploymentTarget?.trim(), simulatorRuntime: input.simulatorRuntime?.trim(),
  };
  const errors = validate(request, catalog);
  if (errors.length) return { errors, rows: [], selected: null, alternatives: [] };
  const releases = sortedReleases(catalog.releases);
  const matching = releases.filter((release) => matchesRelease(request, release) !== "false");
  const latest = latestCurrentImages(catalog.images, asOf);
  const images = request.imageId ? catalog.images.filter(({ id }) => id === request.imageId)
    : request.imageMode === "historical" ? catalog.images : [...latest.values()];
  const candidates: Candidate[] = [];
  const localChecks = [request.localXcodeInstalled, request.localSdkInstalled, request.localRuntimeInstalled, request.localSimulatorUsable];
  if (request.hostMacOS || localChecks.some((value) => typeof value === "boolean")) {
    if (matching.length) candidates.push(...matching.map((release): Candidate => ({
      id: `local-${release.id}`, location: "local", release,
      multipleLocalBuilds: !request.xcodeBuild && matching.filter((item) => compareVersions(item.version, release.version) === 0).length > 1,
    })));
    else candidates.push({ id: "local-unverified", location: "local" });
  }
  candidates.push(...candidateBundles(images, releases, matching));
  if (!candidates.length) candidates.push({ id: "runner-unverified", location: "hosted" });
  const rows = candidates.map((candidate) => assess(candidate, request, latest, asOf)).sort(rowOrder);
  const selected = (request.imageId ? rows.find((row) => row.image?.id === request.imageId) : rows[0]) ?? null;
  return { errors, rows, selected, alternatives: alternativesFor(request, releases, matching, rows, selected, latest, asOf) };
}

export type { ResolverInput, ResolverResult } from "./types.ts";
