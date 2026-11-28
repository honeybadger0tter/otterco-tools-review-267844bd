export type Architecture = "arm64" | "x64";
export type ReleaseChannel = "stable" | "rc" | "beta";
export type VersionPolicy = "exact" | "minimum";
export type TriState = "true" | "false" | "unknown";

export type Evidence = {
  url: string;
  checkedOn: string;
  revision: string;
  scope: string;
  completeness: "complete" | "partial";
};

export type Fact<T> = {
  value: T;
  sources: readonly Evidence[];
  conflict?: boolean;
};

export type VersionInterval = {
  min?: string;
  max?: string;
  maxExclusive?: string;
};

export type XcodeRelease = {
  id: string;
  version: string;
  build?: string;
  channel: ReleaseChannel;
  host?: Fact<readonly VersionInterval[]>;
  iosSdk?: Fact<string>;
  deployment?: Fact<VersionInterval>;
  simulators?: Fact<VersionInterval>;
  simulatorExclusions?: Fact<readonly { host: VersionInterval; runtime: VersionInterval }[]>;
  architectures?: Fact<readonly Architecture[]>;
  identifiers: readonly Evidence[];
};

export type RunnerBundle = {
  releaseId: string;
  path: string;
  sources: readonly Evidence[];
  iosSdk?: Fact<string>;
  iosRuntimes?: Fact<readonly string[]>;
};

export type RunnerImage = {
  id: string;
  imageVersion: string;
  runsOn: string;
  publishedOn: string;
  currentAlias?: boolean;
  architecture: Architecture;
  inventory: Evidence;
  labelSource?: Evidence;
  releaseSource?: Evidence;
  hostMacOS: Fact<string>;
  bundles: readonly RunnerBundle[];
  iosRuntimes?: Fact<readonly string[]>;
};

export type ResolverCatalog = {
  releases: readonly XcodeRelease[];
  images: readonly RunnerImage[];
};

export type ResolverInput = {
  hostMacOS?: string;
  xcode: string;
  xcodeBuild?: string;
  xcodePolicy: VersionPolicy;
  channel: "stable" | "prerelease" | "any";
  iosSdk?: string;
  sdkPolicy: VersionPolicy;
  deploymentTarget?: string;
  intent: "build" | "test";
  simulatorRuntime?: string;
  architecture?: Architecture;
  imageId?: string;
  imageMode?: "current" | "historical";
  localXcodeInstalled?: boolean;
  localSdkInstalled?: boolean;
  localRuntimeInstalled?: boolean;
  localSimulatorUsable?: boolean;
};

export type Check = {
  id: string;
  axis: "build" | "test";
  label: string;
  state: TriState;
  detail: string;
  sources: readonly Evidence[];
};

export type WorkflowEvidence = {
  runsOn: string;
  xcodePath: string;
  xcodeVersion: string;
  xcodeBuild: string;
  iosRuntime?: string;
  sdk: string;
  architecture: Architecture;
  imageVersion: string;
};

export type EnvironmentRow = {
  id: string;
  location: "local" | "hosted";
  release?: XcodeRelease;
  image?: RunnerImage;
  bundle?: RunnerBundle;
  build: TriState;
  test: TriState;
  verdict: TriState;
  checks: readonly Check[];
  recommendation?: string;
  workflow?: WorkflowEvidence;
};

export type EnvironmentAlternative = {
  row: EnvironmentRow;
  changes: Partial<ResolverInput>;
  why: string;
};

export type ResolverResult = {
  errors: string[];
  rows: EnvironmentRow[];
  selected: EnvironmentRow | null;
  alternatives: EnvironmentAlternative[];
};
