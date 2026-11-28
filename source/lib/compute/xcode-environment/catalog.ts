import type { Architecture, Evidence, Fact, ReleaseChannel, ResolverCatalog, RunnerImage, VersionInterval, XcodeRelease } from "./types.ts";

const checkedOn = "2026-11-27";
const runnerCheckedOn = "2026-11-28";
const appleRequirements = "https://developer.apple.com/xcode/system-requirements/";
const appleRevision = "sha256:273359a2e2982e880033ee66f51e64600306f041158b1f4e2d069f750294b5ea";
const releasesApi = "https://xcodereleases.com/api/all.json";
const releasesApiRevision = "sha256:5a090a0f269bb1a390d0a108685155884fb2acc461b1fdcd9cef2f7300c67e9b";
const githubDocs = "https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job";
const githubDocsRevision = "sha256:1bac14c0f85c657baea2c3dcf6860153c88df02f45f51fab630aadb7b3b19a82";
const runnerRepository = "https://github.com/actions/runner-images";

function evidence(url: string, revision: string, scope: string, completeness: Evidence["completeness"] = "complete", reviewDate = checkedOn): Evidence {
  return { url, revision, scope, completeness, checkedOn: reviewDate };
}

function fact<T>(value: T, ...sources: Evidence[]): Fact<T> {
  return { value, sources };
}

function releaseId(version: string, build: string, channel: ReleaseChannel = "stable") {
  const base = `xcode-${version.replaceAll(".", "-")}-${build.toLowerCase()}`;
  return channel === "stable" ? base : `${base}-${channel}`;
}

const apple16_2Exclusion = fact([{ host: { min: "14", maxExclusive: "15" }, runtime: { min: "15", maxExclusive: "16" } }],
  evidence(`${appleRequirements}#exceptions`, appleRevision, "Apple Xcode 16.2 iOS 15 simulator exception on macOS Sonoma 14.x"));
const apple27Architecture = fact<readonly Architecture[]>(["arm64"], evidence(
  "https://developer.apple.com/documentation/xcode-release-notes/xcode-27-release-notes#Intel-Deprecation",
  "sha256:318463d4d177c63b21d3d101e1b6b0e3d3b0e317d83520162dc645ab3771d8f2",
  "Apple Xcode 27 generation installation architecture",
));

type ReleaseSource = {
  version: string; build: string; date: string; host: VersionInterval; iosSdk: string;
  deployment: VersionInterval; simulatorMin: string; appleRow?: string;
};

type CatalogRelease = XcodeRelease & { releasedOn: string };

const releases: readonly ReleaseSource[] = [
  { version: "16.0", build: "16A242d", date: "2024-09-16", host: { min: "14.5", maxExclusive: "16" }, iosSdk: "18.0", deployment: { min: "15", maxExclusive: "19" }, simulatorMin: "15", appleRow: "16" },
  { version: "16.1", build: "16B40", date: "2024-10-28", host: { min: "14.5", maxExclusive: "16" }, iosSdk: "18.1", deployment: { min: "15", maxExclusive: "19" }, simulatorMin: "15" },
  { version: "16.2", build: "16C5032a", date: "2024-12-11", host: { min: "14.5", maxExclusive: "16" }, iosSdk: "18.2", deployment: { min: "15", maxExclusive: "19" }, simulatorMin: "15" },
  { version: "16.3", build: "16E140", date: "2025-03-31", host: { min: "15.2", maxExclusive: "16" }, iosSdk: "18.4", deployment: { min: "15", maxExclusive: "19" }, simulatorMin: "15" },
  { version: "16.4", build: "16F6", date: "2025-05-27", host: { min: "15.3", maxExclusive: "26.2" }, iosSdk: "18.5", deployment: { min: "15", maxExclusive: "19" }, simulatorMin: "15" },
  { version: "26.0.1", build: "17A400", date: "2025-09-22", host: { min: "15.6", maxExclusive: "27" }, iosSdk: "26.0", deployment: { min: "15", maxExclusive: "27" }, simulatorMin: "15" },
  { version: "26.1.1", build: "17B100", date: "2025-11-11", host: { min: "15.6", maxExclusive: "27" }, iosSdk: "26.1", deployment: { min: "15", max: "26.1" }, simulatorMin: "15" },
  { version: "26.2", build: "17C52", date: "2025-12-12", host: { min: "15.6", maxExclusive: "27" }, iosSdk: "26.2", deployment: { min: "15", max: "26.2" }, simulatorMin: "15" },
  { version: "26.3", build: "17C529", date: "2026-02-26", host: { min: "15.6", maxExclusive: "27" }, iosSdk: "26.2", deployment: { min: "15", max: "26.2" }, simulatorMin: "15" },
  { version: "26.4.1", build: "17E202", date: "2026-04-16", host: { min: "26.2", maxExclusive: "27" }, iosSdk: "26.4", deployment: { min: "15", max: "26.4" }, simulatorMin: "15" },
  { version: "26.5", build: "17F42", date: "2026-05-11", host: { min: "26.2", maxExclusive: "27" }, iosSdk: "26.5", deployment: { min: "15", max: "26.5" }, simulatorMin: "15" },
  { version: "26.6", build: "17F113", date: "2026-06-25", host: { min: "26.2", maxExclusive: "27" }, iosSdk: "26.5", deployment: { min: "15", max: "26.5" }, simulatorMin: "15" },
  { version: "27.0", build: "27A266a", date: "2026-09-14", host: { min: "26.6" }, iosSdk: "27.0", deployment: { min: "15", maxExclusive: "28" }, simulatorMin: "17", appleRow: "27" },
  { version: "27.1", build: "27A9275", date: "2026-10-15", host: { min: "26.6" }, iosSdk: "27.1", deployment: { min: "15", maxExclusive: "28" }, simulatorMin: "17" },
  { version: "27.2", build: "27B52", date: "2026-10-29", host: { min: "26.6" }, iosSdk: "27.2", deployment: { min: "15", maxExclusive: "28" }, simulatorMin: "17" },
];

const candidate: CatalogRelease = {
  id: releaseId("27.2", "27B48", "rc"), version: "27.2", build: "27B48", channel: "rc",
  releasedOn: "2026-10-19",
  identifiers: [evidence(releasesApi, releasesApiRevision, "Xcode 27.2 release candidate 1 identity, October 19, 2026", "partial")],
};

const xcodes = releases.map(({ version, build, date, host, iosSdk, deployment, simulatorMin, appleRow = version }): CatalogRelease => {
  const note = (scope: string) => evidence(appleRequirements, appleRevision, `Apple Xcode ${appleRow} ${scope}`);
  return {
    id: releaseId(version, build), version, build, channel: "stable", releasedOn: date,
    host: fact([host], note("host macOS range")),
    iosSdk: fact(iosSdk, note("included iOS SDK")),
    deployment: fact(deployment, note("iOS deployment-target range")),
    simulators: fact({ min: simulatorMin }, note("iOS Simulator support range")),
    ...(version === "16.2" ? { simulatorExclusions: apple16_2Exclusion } : {}),
    ...(version.startsWith("27.") ? { architectures: apple27Architecture } : {}),
    identifiers: [evidence(releasesApi, releasesApiRevision, `Xcode ${version} release identity (${date})`, "partial")],
  };
});

type RunnerSpec = {
  family: "macos-15-arm64" | "macos-26-arm64" | "xcode-27-arm64";
  runsOn: "macos-15" | "macos-26" | "xcode-27";
  version: string; publishedOn: string; revision: string; host: string;
  reviewDate?: string;
  currentAlias?: false;
  runtimes: readonly string[];
  bundles: readonly (readonly [releaseId: string, path: string, sdk: string])[];
};

const xcodesOnMacos15 = [
  [releaseId("26.1.1", "17B100"), "/Applications/Xcode_26.1.1.app", "26.1"],
  [releaseId("26.0.1", "17A400"), "/Applications/Xcode_26.0.1.app", "26.0"],
  [releaseId("16.4", "16F6"), "/Applications/Xcode_16.4.app", "18.5"],
  [releaseId("16.3", "16E140"), "/Applications/Xcode_16.3.app", "18.4"],
  [releaseId("16.2", "16C5032a"), "/Applications/Xcode_16.2.app", "18.2"],
  [releaseId("16.1", "16B40"), "/Applications/Xcode_16.1.app", "18.1"],
  [releaseId("16.0", "16A242d"), "/Applications/Xcode_16.app", "18.0"],
] as const;
const xcode26_2 = [releaseId("26.2", "17C52"), "/Applications/Xcode_26.2.app", "26.2"] as const;
const xcode26_3 = [releaseId("26.3", "17C529"), "/Applications/Xcode_26.3.app", "26.2"] as const;
const novemberMacos15Bundles = [xcode26_3, xcode26_2, ...xcodesOnMacos15] as const;
const novemberMacos26Bundles = [
  [releaseId("26.6", "17F113"), "/Applications/Xcode_26.6.app", "26.5"],
  [releaseId("26.5", "17F42"), "/Applications/Xcode_26.5.app", "26.5"],
  [releaseId("26.4.1", "17E202"), "/Applications/Xcode_26.4.1.app", "26.4"],
  xcode26_3, xcode26_2, xcodesOnMacos15[0], xcodesOnMacos15[1],
] as const;
const novemberXcode27Bundles = [
  [releaseId("27.2", "27B52"), "/Applications/Xcode_27.2.app", "27.2"],
  [releaseId("27.1", "27A9275"), "/Applications/Xcode_27.1.app", "27.1"],
  [releaseId("27.0", "27A266a"), "/Applications/Xcode_27.app", "27.0"],
] as const;

type CatalogRunner = RunnerImage & { releaseTag: string; labelSource: Evidence; releaseSource: Evidence };

function runner({ family, runsOn, version, publishedOn, revision, host, bundles, runtimes, currentAlias, reviewDate }: RunnerSpec): CatalogRunner {
  const releaseTag = `${family}/${version.slice(0, version.lastIndexOf("."))}`;
  const url = `${runnerRepository}/blob/${revision}/images/macos/${family}-Readme.md`;
  const generator = `${runnerRepository}/blob/${revision}/images/macos/scripts/docs-gen/SoftwareReport.Xcode.psm1#L191-L240`;
  const runnerEvidence = (source: string, scope: string, completeness?: Evidence["completeness"]) =>
    evidence(source, revision, scope, completeness, reviewDate);
  const inventory = runnerEvidence(url, `Published ${family} inventory for image ${version}`);
  return {
    id: `${runsOn}-${version.replaceAll(".", "-")}`, imageVersion: version, runsOn,
    publishedOn, architecture: "arm64", inventory, releaseTag,
    ...(currentAlias === false ? { currentAlias } : {}),
    labelSource: evidence(githubDocs, githubDocsRevision, `Exact GitHub Actions ${runsOn} label and arm64 architecture`),
    releaseSource: runnerEvidence(`${runnerRepository}/releases/tag/${releaseTag}`, `GitHub Actions release for image ${version}`),
    hostMacOS: fact(host, runnerEvidence(url, "Host macOS version on the released image")),
    bundles: bundles.map(([id, path, sdk]) => ({
      releaseId: id, path,
      sources: [runnerEvidence(`${url}#xcode`, "Installed Xcode build and literal bundle path")],
      iosSdk: fact(sdk, runnerEvidence(`${url}#installed-sdks`, "iPhoneOS SDK reported by this Xcode")),
    })),
    iosRuntimes: fact(runtimes,
      runnerEvidence(`${url}#installed-simulators`, "Listed iOS OS versions across the image"),
      runnerEvidence(generator, "Release generator merges simulator inventory across Xcodes", "partial")),
  };
}

const images = [
  runner({
    family: "macos-15-arm64", runsOn: "macos-15", version: "20261118.0550.1", publishedOn: "2026-11-18",
    revision: "186066b10e735549f10370f053c1891445b20e96", host: "15.8.2",
    bundles: novemberMacos15Bundles, runtimes: ["18.5", "18.6", "26.0.1", "26.1", "26.2"],
  }),
  runner({
    family: "macos-26-arm64", runsOn: "macos-26", version: "20261117.0516.1", publishedOn: "2026-11-18",
    revision: "6ae22b7fe1e9897ad8220e69f154a603cbd4b0ab", host: "26.7.2",
    bundles: novemberMacos26Bundles, runtimes: ["26.2", "26.4.1", "26.5"],
  }),
  runner({
    family: "xcode-27-arm64", runsOn: "xcode-27", version: "20261104.0337.1", publishedOn: "2026-11-04",
    revision: "a640aa125f7f4977939dcbd1fd671226a992813d", host: "27.0.1",
    bundles: novemberXcode27Bundles, runtimes: ["27.0", "27.1", "27.2"],
  }),
  runner({
    family: "macos-15-arm64", runsOn: "macos-15", version: "20260112.0107.1", publishedOn: "2026-01-13",
    revision: "c7961f86dedb06804e9031ab3f648d49cb56dc6a", host: "15.7.3",
    currentAlias: false,
    bundles: [xcode26_2, ...xcodesOnMacos15], runtimes: ["18.5", "18.6", "26.0.1", "26.1", "26.2"],
  }),
  runner({
    family: "macos-15-arm64", runsOn: "macos-15", version: "20260105.0094.1", publishedOn: "2026-01-06",
    revision: "bacc88e67876e3af190b231788284aa309a06bce", host: "15.7.3",
    currentAlias: false,
    bundles: xcodesOnMacos15, runtimes: ["18.4", "18.5", "18.6", "26.0.1", "26.1"],
  }),
];

const snapshot = {
  id: "xcode-2026-11-27-v1",
  schemaVersion: 1,
  checkedOn,
  releases: [...xcodes, candidate],
  images,
  changeHistory: [
    evidence(`${runnerRepository}/issues/12541`, "2025-07-08", "GitHub runner policy update for retaining recent Xcode platform sets", "partial"),
    evidence(`${runnerRepository}/issues/13392`, "2025-12-05", "GitHub announcement of January 2026 iOS 18.4 runtime removal", "partial"),
    evidence(`${runnerRepository}/issues/13560`, "2026-01-21", "Reported macos-15 storyboard failure and maintainer confirmation of a runtime removal", "partial"),
  ],
  attribution: [
    { label: "Apple Xcode compatibility facts", url: appleRequirements },
    { label: "Xcode Releases identity feed", url: "https://xcodereleases.com/api/" },
    { label: "GitHub runner image manifest repository (MIT)", url: `${runnerRepository}/blob/main/LICENSE` },
  ],
} satisfies ResolverCatalog & Record<string, unknown>;

function freezeSnapshot<T>(value: T): Readonly<T> {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

const november27Snapshot = freezeSnapshot({
  ...snapshot,
  contentHash: "0bf1fe0b46d80cb0439ab9b1ea5b411ca7d751f4643012c618fdb4b48c167a7e",
});

const november28Images = [
  runner({
    family: "macos-15-arm64", runsOn: "macos-15", version: "20261123.0558.1", publishedOn: "2026-11-24",
    revision: "b52ff4a36c8bd9663b4940b46c89b2089c3cdcc7", host: "15.8.2", reviewDate: runnerCheckedOn,
    bundles: novemberMacos15Bundles, runtimes: ["18.5", "18.6", "26.0.1", "26.1", "26.2"],
  }),
  runner({
    family: "macos-26-arm64", runsOn: "macos-26", version: "20261123.0526.1", publishedOn: "2026-11-23",
    revision: "6b127a4b8097744b1e1ecdae65ff148212d4923d", host: "26.7.2", reviewDate: runnerCheckedOn,
    bundles: novemberMacos26Bundles, runtimes: ["26.2", "26.4.1", "26.5"],
  }),
  runner({
    family: "xcode-27-arm64", runsOn: "xcode-27", version: "20261123.0387.2", publishedOn: "2026-11-24",
    revision: "47e4e47888c992309cee867799c417dbb89598f6", host: "27.0.1", reviewDate: runnerCheckedOn,
    bundles: novemberXcode27Bundles, runtimes: ["27.0", "27.1", "27.2"],
  }),
];

export const XCODE_SNAPSHOT = freezeSnapshot({
  ...snapshot,
  id: "xcode-2026-11-28-v1",
  checkedOn: runnerCheckedOn,
  images: [...november28Images, ...images],
  contentHash: "17dce7cb3e82ae16fe6a1a240e84d9489f9095044c8a265476d21a0092cdd480",
});

// Keep earlier reviewed evidence available to exact-snapshot imports and shares.
export const XCODE_SNAPSHOT_HISTORY = Object.freeze([XCODE_SNAPSHOT, november27Snapshot]);
