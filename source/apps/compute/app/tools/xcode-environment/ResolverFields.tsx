import { useId, type ReactNode } from "react";
import type { ResolverInput } from "@/lib/compute/xcode-environment/types";

type Choice = readonly [string, string];

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="resolver-field"><span>{label}</span>{children}</label>;
}

export function TextField({ label, value, change, placeholder, list, decimal = false }: {
  label: string;
  value?: string;
  change: (value: string) => void;
  placeholder?: string;
  list?: string;
  decimal?: boolean;
}) {
  return <Field label={label}>
    <input autoComplete="off" spellCheck={false} maxLength={32} inputMode={decimal ? "decimal" : "text"}
      list={list} value={value ?? ""} placeholder={placeholder} onChange={(event) => change(event.target.value)} />
  </Field>;
}

export function Pick({ label, value, choices, change }: {
  label: string;
  value: string;
  choices: readonly Choice[];
  change: (value: string) => void;
}) {
  return <Field label={label}><select value={value} onChange={(event) => change(event.target.value)}>
    {!choices.some(([key]) => key === value) && <option value={value}>{value}</option>}
    {choices.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></Field>;
}

export function Check({ label, checked, change }: { label: string; checked: boolean; change: (checked: boolean) => void }) {
  return <label className="resolver-check">
    <input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} />{label}
  </label>;
}

const POLICY = [["exact", "Exact version"], ["minimum", "Minimum version"]] as const;

function LocalObservation({ label, value, change }: {
  label: string;
  value?: boolean;
  change: (value: boolean | undefined) => void;
}) {
  return <Pick label={label} value={value === undefined ? "" : String(value)} change={(value) => change(value ? value === "true" : undefined)}
    choices={[["", "Not checked"], ["true", "Confirmed on this Mac"], ["false", "Checked and unavailable"]]} />;
}

export default function ResolverFields({ input, update, images, xcodeVersions, sdkVersions, runtimeVersions, actions, onResolve }: {
  input: ResolverInput;
  update: (patch: Partial<ResolverInput>) => void;
  images: readonly Choice[];
  xcodeVersions: readonly string[];
  sdkVersions: readonly string[];
  runtimeVersions: readonly string[];
  actions: ReactNode;
  onResolve: () => void;
}) {
  const intentGroup = useId();
  const sdk = <TextField label="iOS SDK version (optional)" value={input.iosSdk} list="resolver-sdk-versions" decimal
    change={(iosSdk) => update({ iosSdk: iosSdk || undefined, localSdkInstalled: undefined })} />;
  return <form className="resolver-setup" onSubmit={(event) => { event.preventDefault(); onResolve(); }}>
    <datalist id="resolver-xcode-versions">{xcodeVersions.map((version) => <option key={version} value={version} />)}</datalist>
    <datalist id="resolver-sdk-versions">{sdkVersions.map((version) => <option key={version} value={version} />)}</datalist>
    <datalist id="resolver-runtime-versions">{runtimeVersions.map((version) => <option key={version} value={version} />)}</datalist>
    <fieldset className="resolver-intent">
      <legend>What do you need to run?</legend>
      <label><input name={intentGroup} type="radio" checked={input.intent === "build"} onChange={() => update({ intent: "build" })} />Build</label>
      <label><input name={intentGroup} type="radio" checked={input.intent === "test"} onChange={() => update({ intent: "test" })} />Simulator test</label>
    </fieldset>
    <div className="resolver-primary-fields">
      <TextField label="Xcode version" value={input.xcode} list="resolver-xcode-versions"
        change={(xcode) => update({ xcode, xcodeBuild: undefined, localXcodeInstalled: undefined, localSdkInstalled: undefined, localSimulatorUsable: undefined })} />
      {input.intent === "test" ? <TextField label="Exact iOS simulator runtime" value={input.simulatorRuntime} list="resolver-runtime-versions" decimal
        change={(simulatorRuntime) => update({ simulatorRuntime: simulatorRuntime || undefined, localRuntimeInstalled: undefined, localSimulatorUsable: undefined })} /> : sdk}
    </div>
    {actions}
    <details className="resolver-local-settings resolver-inset tool-disclosure">
      <summary>Check my Mac</summary>
      <div className="resolver-detail">
        <TextField label="Local macOS version" value={input.hostMacOS} decimal change={(hostMacOS) =>
          update({ hostMacOS: hostMacOS || undefined, localXcodeInstalled: undefined, localSdkInstalled: undefined, localRuntimeInstalled: undefined, localSimulatorUsable: undefined })} />
        <p className="resolver-muted">Enter a point version such as 15.6.1, then select Resolve environment.</p>
        <details className="resolver-inset">
          <summary>What is installed on this Mac?</summary>
          <div className="resolver-grid">
            <LocalObservation label="Selected Xcode installed" value={input.localXcodeInstalled} change={(localXcodeInstalled) => update({ localXcodeInstalled })} />
            <LocalObservation label="Selected iOS SDK installed" value={input.localSdkInstalled} change={(localSdkInstalled) => update({ localSdkInstalled })} />
            {input.intent === "test" && <>
              <LocalObservation label="Exact runtime installed" value={input.localRuntimeInstalled} change={(localRuntimeInstalled) => update({ localRuntimeInstalled })} />
              <LocalObservation label="Simulator destination usable" value={input.localSimulatorUsable} change={(localSimulatorUsable) => update({ localSimulatorUsable })} />
            </>}
          </div>
        </details>
      </div>
    </details>
    <details className="resolver-advanced resolver-inset tool-disclosure">
      <summary>More Xcode and runner settings</summary>
      <div className="resolver-advanced-grid">
        <section aria-labelledby="resolver-xcode-settings">
          <h3 id="resolver-xcode-settings">Xcode and deployment</h3>
          <div className="resolver-grid">
            <Pick label="Xcode version policy" value={input.xcodePolicy} choices={POLICY}
              change={(xcodePolicy) => update({ xcodePolicy: xcodePolicy as ResolverInput["xcodePolicy"], xcodeBuild: undefined, localXcodeInstalled: undefined, localSdkInstalled: undefined, localSimulatorUsable: undefined })} />
            {input.xcodePolicy === "exact" && <TextField label="Apple build ID (optional)" value={input.xcodeBuild}
              change={(xcodeBuild) => update({ xcodeBuild: xcodeBuild || undefined, localXcodeInstalled: undefined, localSdkInstalled: undefined, localSimulatorUsable: undefined })} />}
            <Pick label="Release channel" value={input.channel}
              choices={[["stable", "Stable only"], ["prerelease", "Prerelease only (beta or RC)"], ["any", "Stable and prerelease"]]}
              change={(channel) => update({ channel: channel as ResolverInput["channel"], localXcodeInstalled: undefined, localSdkInstalled: undefined, localSimulatorUsable: undefined })} />
            {input.intent === "test" && sdk}
            <Pick label="SDK version policy" value={input.sdkPolicy} choices={POLICY}
              change={(sdkPolicy) => update({ sdkPolicy: sdkPolicy as ResolverInput["sdkPolicy"], localSdkInstalled: undefined })} />
            <TextField label="iOS deployment target" value={input.deploymentTarget} decimal
              change={(deploymentTarget) => update({ deploymentTarget: deploymentTarget || undefined })} />
            <Pick label="Local or required runner architecture" value={input.architecture ?? ""} choices={[["", "Unspecified"], ["arm64", "Apple silicon (arm64)"], ["x64", "Intel (x64)"]]}
              change={(architecture) => update({ architecture: (architecture || undefined) as ResolverInput["architecture"] })} />
          </div>
        </section>
        <section aria-labelledby="resolver-ci-heading">
          <h3 id="resolver-ci-heading">GitHub Actions</h3>
          <Pick label="Hosted image" value={input.imageId ?? ""} choices={[["", input.imageMode === "historical" ? "All listed images" : "Latest per runner label"], ...images]}
            change={(imageId) => update({ imageId: imageId || undefined })} />
          <Pick label="Inventory view" value={input.imageMode ?? "current"} choices={[["current", "Latest reviewed releases"], ["historical", "Historical releases"]]}
            change={(imageMode) => update({ imageMode: imageMode as ResolverInput["imageMode"] })} />
          <p className="resolver-muted">Runner labels change over time. Use the release date to tell images apart.</p>
        </section>
      </div>
    </details>
  </form>;
}
