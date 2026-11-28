import { z } from "zod";
import type { EnvironmentRow, Evidence, ResolverCatalog, ResolverInput, ResolverResult, TriState } from "./types.ts";
import { compareVersions, parseVersion } from "./versions.ts";

export const MAX_RESOLVER_IMPORT_BYTES = 24 * 1024;

const fragmentPrefix = "#xcode=";
const maxFragmentLength = 1_500;
const invalidShare = "This share link is invalid. Ask for a new one or start a new comparison.";
const invalidImport = "Import failed. Choose a version 1 Xcode resolver JSON file under 24 KiB.";

export class ResolverTransferError extends Error {
  override name = "ResolverTransferError";
}

const snapshotIdentity = z.object({
  id: z.string().min(1).max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

export type SnapshotIdentity = z.infer<typeof snapshotIdentity>;
export type ResolverSnapshot = ResolverCatalog & SnapshotIdentity;

const releaseVersion = z.string().trim().max(19).refine((value) => parseVersion(value) !== null);
const buildId = z.string().trim().max(12).regex(/^\d{2,3}[A-Za-z]\d{1,7}[A-Za-z]?$/);
const imageId = z.string().min(1).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
const policy = z.enum(["exact", "minimum"]);
const channel = z.enum(["stable", "prerelease", "any"]);
const architecture = z.enum(["arm64", "x64"]);
const intent = z.enum(["build", "test"]);
const imageMode = z.enum(["current", "historical"]);
const draftVersion = z.union([releaseVersion, z.literal("")]);

const localInput = z.object({
  hostMacOS: draftVersion.optional(),
  xcode: draftVersion,
  xcodeBuild: z.union([buildId, z.literal("")]).optional(),
  xcodePolicy: policy,
  channel,
  iosSdk: draftVersion.optional(),
  sdkPolicy: policy,
  deploymentTarget: draftVersion.optional(),
  intent,
  simulatorRuntime: draftVersion.optional(),
  architecture: architecture.optional(),
  imageId: z.union([imageId, z.literal("")]).optional(),
  imageMode: imageMode.optional(),
  localXcodeInstalled: z.boolean().optional(),
  localSdkInstalled: z.boolean().optional(),
  localRuntimeInstalled: z.boolean().optional(),
  localSimulatorUsable: z.boolean().optional(),
}).strict();

const worksheetSchema = z.object({
  format: z.literal("otterco-xcode-environment"), version: z.literal(1), snapshot: snapshotIdentity, input: localInput,
}).strict();

const shareConstraints = z.object({
  xcode: releaseVersion,
  xcodeBuild: buildId.optional(),
  xcodePolicy: policy,
  channel,
  iosSdk: releaseVersion.optional(),
  sdkPolicy: policy,
  deploymentTarget: releaseVersion.optional(),
  intent,
  simulatorRuntime: releaseVersion.optional(),
  architecture: architecture.optional(),
  imageId: imageId.optional(),
  imageMode: imageMode.optional(),
}).strict();

const shareSchema = z.object({ version: z.literal(1), snapshot: snapshotIdentity, constraints: shareConstraints }).strict();
export type ResolverSharePayload = z.infer<typeof shareSchema>;

const fieldNames = new Map([
  ["hostMacOS", "local macOS version"], ["xcode", "Xcode version"], ["xcodeBuild", "Apple build ID"],
  ["xcodePolicy", "Xcode version policy"], ["channel", "release channel"], ["iosSdk", "iOS SDK version"],
  ["sdkPolicy", "SDK version policy"], ["deploymentTarget", "iOS deployment target"],
  ["intent", "build or simulator test choice"], ["simulatorRuntime", "iOS simulator runtime"],
  ["architecture", "architecture"], ["imageId", "runner image"], ["imageMode", "runner image mode"],
]);

function fieldName(error: z.ZodError) {
  const name = error.issues[0]?.path.at(-1);
  return typeof name === "string" ? fieldNames.get(name) : undefined;
}

function identity({ id, contentHash }: SnapshotIdentity) {
  return { id, contentHash };
}

function withinFileLimit(value: string) {
  return value.length <= MAX_RESOLVER_IMPORT_BYTES && new TextEncoder().encode(value).length <= MAX_RESOLVER_IMPORT_BYTES;
}

export function encodeResolverExport(input: ResolverInput, snapshot: SnapshotIdentity) {
  const worksheet = worksheetSchema.safeParse({ format: "otterco-xcode-environment", version: 1, snapshot: identity(snapshot), input });
  if (!worksheet.success) {
    const field = fieldName(worksheet.error);
    throw new ResolverTransferError(field ? `Export failed. Check the ${field}.` : "Export failed. Check the resolver settings.");
  }
  const encoded = JSON.stringify(worksheet.data, null, 2);
  if (!withinFileLimit(encoded)) throw new ResolverTransferError("Export failed. The file exceeds 24 KiB.");
  return encoded;
}

export function parseResolverImport(json: string): { input: ResolverInput; snapshot: SnapshotIdentity } {
  if (!withinFileLimit(json)) throw new ResolverTransferError(invalidImport);
  let value: unknown;
  try { value = JSON.parse(json); } catch { throw new ResolverTransferError(invalidImport); }
  const worksheet = worksheetSchema.safeParse(value);
  if (!worksheet.success) {
    const field = fieldName(worksheet.error);
    throw new ResolverTransferError(field ? `Import failed. Check the ${field} in the resolver file.` : invalidImport);
  }
  return { input: worksheet.data.input, snapshot: worksheet.data.snapshot };
}

export function sameResolverSnapshot(left: SnapshotIdentity, right: SnapshotIdentity) {
  return left.id === right.id && left.contentHash === right.contentHash;
}

function publicVersion(value: string, candidates: readonly (string | undefined)[]) {
  return candidates.find((candidate) => Boolean(candidate && compareVersions(value, candidate) === 0));
}

function publicConstraints(constraints: ResolverSharePayload["constraints"], snapshot: ResolverSnapshot) {
  const { releases, images } = snapshot;
  const match = releases.find((release) => compareVersions(release.version, constraints.xcode) === 0 &&
    (!constraints.xcodeBuild || release.build?.toLowerCase() === constraints.xcodeBuild.toLowerCase()));
  if (!match) return { missing: "Xcode version and build" };
  const publicSdks = releases.flatMap(({ iosSdk }) => iosSdk && !iosSdk.conflict ? [iosSdk.value] : [])
    .concat(images.flatMap(({ bundles }) => bundles.flatMap(({ iosSdk }) => iosSdk && !iosSdk.conflict ? [iosSdk.value] : [])));
  const iosSdk = constraints.iosSdk && publicVersion(constraints.iosSdk, publicSdks);
  if (constraints.iosSdk && !iosSdk) return { missing: "iOS SDK version" };
  const deploymentVersions = releases.flatMap(({ deployment }) => deployment && !deployment.conflict
    ? [deployment.value.min, deployment.value.max, deployment.value.maxExclusive] : []);
  const deploymentTarget = constraints.deploymentTarget && publicVersion(constraints.deploymentTarget, [...deploymentVersions, ...publicSdks]);
  if (constraints.deploymentTarget && !deploymentTarget) return { missing: "iOS deployment target" };
  const simulatorVersions = releases.flatMap(({ simulators }) => simulators && !simulators.conflict
    ? [simulators.value.min, simulators.value.max, simulators.value.maxExclusive] : []);
  const installedRuntimes = images.flatMap(({ iosRuntimes, bundles }) => [
    ...(iosRuntimes && !iosRuntimes.conflict ? iosRuntimes.value : []),
    ...bundles.flatMap(({ iosRuntimes: bundleRuntimes }) => bundleRuntimes && !bundleRuntimes.conflict ? bundleRuntimes.value : []),
  ]);
  const simulatorRuntime = constraints.simulatorRuntime && publicVersion(constraints.simulatorRuntime, [...simulatorVersions, ...installedRuntimes]);
  if (constraints.simulatorRuntime && !simulatorRuntime) return { missing: "iOS simulator runtime" };
  if (constraints.imageId && !images.some((image) => image.id === constraints.imageId)) return { missing: "runner image" };
  return { constraints: {
    ...constraints, xcode: match.version, xcodeBuild: constraints.xcodeBuild ? match.build : undefined,
    iosSdk, deploymentTarget, simulatorRuntime,
  } };
}

function pack(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function prepareResolverShare(input: ResolverInput, snapshot: ResolverSnapshot) {
  const inputBuild = input.xcodeBuild?.trim();
  const release = inputBuild && snapshot.releases.find(({ build }) => build?.toLowerCase() === inputBuild.toLowerCase());
  const parsed = shareSchema.safeParse({ version: 1, snapshot: identity(snapshot), constraints: {
    xcode: input.xcode.trim() || (release ? release.version : ""), xcodeBuild: inputBuild || undefined, xcodePolicy: input.xcodePolicy, channel: input.channel,
    iosSdk: input.iosSdk || undefined, sdkPolicy: input.sdkPolicy, deploymentTarget: input.deploymentTarget || undefined,
    intent: input.intent, simulatorRuntime: input.simulatorRuntime || undefined, architecture: input.architecture,
    imageId: input.imageId || undefined, imageMode: input.imageMode,
  } });
  if (!parsed.success) throw new ResolverTransferError(`Check the ${fieldName(parsed.error) ?? "resolver settings"} before previewing a share link.`);
  const reviewed = publicConstraints(parsed.data.constraints, snapshot);
  if (!reviewed.constraints) throw new ResolverTransferError(`Choose a catalogued ${reviewed.missing} to share, or export a local resolver file.`);
  const payload = { ...parsed.data, constraints: reviewed.constraints };
  const fragment = fragmentPrefix + pack(new TextEncoder().encode(JSON.stringify(payload)));
  if (fragment.length > maxFragmentLength) throw new ResolverTransferError("Too much to fit in a link. Export a file instead.");
  return { payload, fragment };
}

function unpackShare(fragment: string) {
  try {
    if (!fragment.startsWith(fragmentPrefix) || fragment.length > maxFragmentLength) throw new Error();
    const encoded = fragment.slice(fragmentPrefix.length);
    if (!/^[a-zA-Z0-9_-]+$/.test(encoded)) throw new Error();
    const bytes = Uint8Array.from(atob(encoded.replaceAll("-", "+").replaceAll("_", "/")), (character) => character.charCodeAt(0));
    if (pack(bytes) !== encoded) throw new Error();
    const parsed = shareSchema.safeParse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    if (!parsed.success) throw new Error();
    return parsed.data;
  } catch {
    throw new ResolverTransferError(invalidShare);
  }
}

export function parseResolverShare(fragment: string, current: ResolverSnapshot, history: readonly ResolverSnapshot[] = []) {
  const payload = unpackShare(fragment);
  const matchesCurrent = sameResolverSnapshot(payload.snapshot, current);
  const original = matchesCurrent ? current : history.find((entry) => sameResolverSnapshot(payload.snapshot, entry));
  const canRecompute = Boolean(publicConstraints(payload.constraints, current).constraints);
  if (original && !publicConstraints(payload.constraints, original).constraints) throw new ResolverTransferError(invalidShare);
  const state = {
    snapshot: payload.snapshot,
    status: matchesCurrent ? "current" as const : original ? "different" as const : "unavailable" as const,
  };
  return canRecompute ? { ...state, payload, canRecompute: true as const }
    : { ...state, payload: original ? payload : null, canRecompute: false as const };
}

export function recomputeResolverShare(payload: ResolverSharePayload, snapshot: ResolverSnapshot): ResolverInput {
  const parsed = shareSchema.safeParse(payload);
  const reviewed = parsed.success && publicConstraints(parsed.data.constraints, snapshot);
  if (!reviewed || !reviewed.constraints) {
    throw new ResolverTransferError("Some shared options are unavailable in this catalog. Start a new comparison to choose alternatives.");
  }
  return reviewed.constraints;
}

const verdictNames: Record<TriState, string> = {
  true: "Documented environment match", false: "Incompatible", unknown: "Needs verification",
};

function rowName(row: EnvironmentRow) {
  const location = row.location === "local" ? "Local Mac" : row.image ? `${row.image.runsOn} (${row.image.imageVersion})` : "Hosted image";
  return row.release ? `${location} · Xcode ${row.release.version}${row.release.build ? ` (${row.release.build})` : ""}` : location;
}

function csvText(value: string) {
  const formula = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+@-]/u.test(value) || /^[\t\r\n]/.test(value);
  return `"${(formula ? `'${value}` : value).replaceAll('"', '""')}"`;
}

function evidenceText({ url, revision, checkedOn, scope, completeness }: Evidence) {
  return `${url} · revision ${revision} · checked ${checkedOn} · ${scope} · ${completeness} coverage`;
}

export function resolverCsv(result: ResolverResult, snapshot: SnapshotIdentity) {
  const heading = "snapshot,content_hash,option,verdict,build,test,axis,condition,state,detail,sources";
  const records = result.rows.flatMap((row) => row.checks.map((check) => [
    snapshot.id, snapshot.contentHash, rowName(row), verdictNames[row.verdict], row.build, row.test, check.axis,
    check.label, check.state, check.detail, check.sources.map(evidenceText).join(" | "),
  ]));
  const errors = result.errors.map((error) => [snapshot.id, snapshot.contentHash, "", "", "", "", "", "Validation", "false", error, ""]);
  return [heading, ...[...records, ...errors].map((record) => record.map(csvText).join(","))].join("\r\n") + "\r\n";
}

function markdownText(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]|~]/g, "\\$&");
}

export function resolverMarkdown(result: ResolverResult, snapshot: SnapshotIdentity) {
  const lines = ["# Xcode environment resolution", "", `Snapshot ${markdownText(snapshot.id)} with SHA-256 ${markdownText(snapshot.contentHash)}.`, ""];
  for (const error of result.errors) lines.push(`- ${markdownText(error)}`);
  for (const row of result.rows) {
    lines.push(`## ${markdownText(rowName(row))}`, "", verdictNames[row.verdict], "",
      "| Axis | Condition | Status | Evidence |", "| --- | --- | --- | --- |");
    for (const check of row.checks) {
      const sourceText = check.sources.map(evidenceText).join(" · ");
      const evidence = [check.detail, sourceText].filter(Boolean).join(" · ");
      lines.push(`| ${check.axis} | ${markdownText(check.label)} | ${verdictNames[check.state]} | ${markdownText(evidence)} |`);
    }
    lines.push("");
  }
  return lines.join("\n") + "\n";
}
