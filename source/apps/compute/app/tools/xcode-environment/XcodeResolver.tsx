"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { XCODE_SNAPSHOT, XCODE_SNAPSHOT_HISTORY } from "@/lib/compute/xcode-environment/catalog";
import { diagnosticCommands, workflowYaml } from "@/lib/compute/xcode-environment/diagnostics";
import { resolverOfferHandoff, resolverOfferMachine, resolverOfferTerms, RESOLVER_OFFER_CHECKED } from "@/lib/compute/xcode-environment/offer";
import { resolveEnvironment } from "@/lib/compute/xcode-environment/resolver";
import { XCODE_ENVIRONMENT_PATH } from "@/lib/compute/xcode-environment/route";
import type { EnvironmentAlternative, ResolverInput, ResolverResult } from "@/lib/compute/xcode-environment/types";
import { SampleData } from "../ToolShell";
import {
  encodeResolverExport, MAX_RESOLVER_IMPORT_BYTES, parseResolverImport, parseResolverShare, prepareResolverShare,
  recomputeResolverShare, resolverCsv, resolverMarkdown, ResolverTransferError, sameResolverSnapshot,
} from "@/lib/compute/xcode-environment/transfer";
import ResolverFields, { Check, Field, Pick, TextField } from "./ResolverFields";
import ResolverResults, { formatReleaseDate } from "./ResolverResults";

const xcodeVersions = [...new Set(XCODE_SNAPSHOT.releases.map(({ version }) => version))];
const sdkVersions = [...new Set(XCODE_SNAPSHOT.releases.flatMap(({ iosSdk }) => iosSdk ? [iosSdk.value] : []))];
const runtimeVersions = [...new Set(XCODE_SNAPSHOT.images.flatMap(({ iosRuntimes }) => iosRuntimes?.value ?? []))];
const images = XCODE_SNAPSHOT.images.map(({ id, runsOn, publishedOn, architecture }) => [id, `${runsOn} · ${formatReleaseDate(publishedOn)} · ${architecture}`] as const);
const buildExampleImage = XCODE_SNAPSHOT.images.find(({ imageVersion }) => imageVersion === "20261118.0550.1");

const blankInput: ResolverInput = {
  xcode: "", xcodePolicy: "exact", channel: "stable", sdkPolicy: "exact", intent: "build", imageMode: "current",
};
const buildExample: ResolverInput = {
  ...blankInput, xcode: "16.4", xcodeBuild: "16F6", iosSdk: "18.5", deploymentTarget: "15.0",
  architecture: "arm64", imageMode: "historical", imageId: buildExampleImage?.id,
};
const simulatorExample: ResolverInput = {
  ...blankInput, intent: "test", xcode: "16.3", xcodeBuild: "16E140", iosSdk: "18.4", deploymentTarget: "15.0",
  simulatorRuntime: "18.4", architecture: "arm64", imageMode: "historical",
};

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function safeMessage(error: unknown, fallback: string) {
  return error instanceof ResolverTransferError ? error.message : fallback;
}

function clearSharedFragment() {
  if (location.hash.startsWith("#xcode=")) history.replaceState(history.state, "", XCODE_ENVIRONMENT_PATH);
}

function CommercialInquiry({ input, result }: { input: ResolverInput; result: ResolverResult }) {
  const [purpose, setPurpose] = useState("");
  const [controlledHost, setControlledHost] = useState(false);
  const [memory, setMemory] = useState("");
  const [term, setTerm] = useState("");
  const [review, setReview] = useState(false);
  const selectedTerm = resolverOfferTerms.find(({ code }) => code === term);
  const unmetLocal = result.rows.some(({ location, verdict }) => location === "local" && verdict === "false");
  const handoff = resolverOfferHandoff({
    simulatorTest: input.intent === "test", validResult: !result.errors.length, unmetLocal, needsControlledHost: controlledHost,
    purpose, architecture: input.architecture, memoryRequired: memory, termCode: term, requestsConfigurationReview: review,
  });
  if (input.intent !== "test" || result.errors.length || input.architecture === "x64" || !resolverOfferTerms.length) return null;
  return <details className="resolver-quiet">
    <summary>Need a dedicated Mac for this project?</summary>
    <div className="resolver-detail">
      <p>Early access is planned for {resolverOfferMachine.launch} on a {resolverOfferMachine.name} with {resolverOfferMachine.memory} of unified memory. OtterCo reviews the start date, macOS version, Xcode build, and simulator for each project.</p>
      <div className="resolver-grid">
        <Pick label="Primary purpose" value={purpose} change={setPurpose} choices={[
          ["", "Choose if relevant"], ["development", "Develop or test iOS software"],
          ["other", "Another purpose, including hosting, inference, or training"],
        ]} />
        <TextField label="Minimum memory (GB)" value={memory} change={setMemory} placeholder="0 if flexible" decimal />
        <Pick label="Full commitment I would pay for" value={term} change={setTerm} choices={[
          ["", "Choose a term"], ...resolverOfferTerms.map(({ code, length, total }) => [code, `${length} · ${total} before tax`] as const),
        ]} />
      </div>
      {selectedTerm && <>
        <p className="resolver-muted">{selectedTerm.paymentTiming} Optional setup is quoted separately.</p>
        <details className="resolver-inset"><summary>Offer date</summary><p>Checked {formatReleaseDate(RESOLVER_OFFER_CHECKED)}.</p></details>
      </>}
      {!unmetLocal && <Check label="I need a dedicated host I can configure" checked={controlledHost} change={setControlledHost} />}
      <div><Check label="I want OtterCo to review my required macOS, Xcode, and simulator configuration" checked={review} change={setReview} /></div>
      {handoff && <div className="resolver-actions">
        <a className="resolver-inquiry-link" href={handoff} rel="noreferrer">Review dedicated Mac terms</a>
      </div>}
    </div>
  </details>;
}

export default function XcodeResolver() {
  const [input, setInput] = useState<ResolverInput>(blankInput);
  const [resolved, setResolved] = useState(false);
  const [source, setSource] = useState<"blank" | "sample" | "own">("blank");
  const [notice, setNotice] = useState("");
  const [issue, setIssue] = useState("");
  const [share, setShare] = useState<ReturnType<typeof prepareResolverShare> | null>(null);
  const [incoming, setIncoming] = useState<ReturnType<typeof parseResolverShare> | null>(null);
  const [manualCopy, setManualCopy] = useState<{ label: string; content: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exampleButton = useRef<HTMLButtonElement>(null);
  const resultFrame = useRef<number | undefined>(undefined);
  const revision = useRef(0);

  const result = useMemo(() => resolved ? resolveEnvironment(input, XCODE_SNAPSHOT) : null, [input, resolved]);
  const candidate = result?.selected?.workflow ? result.selected : input.imageId ? undefined : result?.rows.find(({ workflow }) => workflow);
  const yaml = candidate ? workflowYaml(input, XCODE_SNAPSHOT, candidate.id) : null;
  const diagnostics = diagnosticCommands();

  function update(patch: Partial<ResolverInput>) {
    revision.current++;
    // Selecting a task on an empty form leaves its corresponding example available.
    if (source !== "blank" || Object.keys(patch).some((key) => key !== "intent")) setSource("own");
    setInput((previous) => ({ ...previous, ...patch }));
    setShare(null);
    setManualCopy(null);
    setIssue("");
    setNotice("");
  }

  function replace(next: ResolverInput, nextSource: typeof source) {
    if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    revision.current++;
    setInput(next);
    setResolved(false);
    setSource(nextSource);
    setShare(null);
    setIncoming(null);
    setManualCopy(null);
    setIssue("");
    setNotice("");
    clearSharedFragment();
  }

  useEffect(() => {
    function readFragment() {
      if (!location.hash.startsWith("#xcode=")) return;
      revision.current++;
      try {
        setIncoming(parseResolverShare(location.hash, XCODE_SNAPSHOT, XCODE_SNAPSHOT_HISTORY));
        setIssue("");
      } catch (error) {
        setIncoming(null);
        setIssue(safeMessage(error, "This resolver link is invalid. Ask for a new link or start a new check."));
      }
    }
    const initial = setTimeout(readFragment, 0);
    window.addEventListener("hashchange", readFragment);
    return () => {
      clearTimeout(initial);
      window.removeEventListener("hashchange", readFragment);
      if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    };
  }, []);

  function resolve() {
    setResolved(true);
    if (resultFrame.current !== undefined) cancelAnimationFrame(resultFrame.current);
    const requested = revision.current;
    const origin = document.activeElement;
    resultFrame.current = requestAnimationFrame(() => {
      resultFrame.current = undefined;
      const target = heading.current;
      if (!target || requested !== revision.current) return;
      const active = document.activeElement;
      if (active !== origin && active !== document.body && active !== target) return;
      const compact = matchMedia("(width < 60rem)").matches;
      target.focus({ preventScroll: true });
      target.scrollIntoView({
        block: compact ? "start" : "nearest",
        behavior: compact && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "instant",
      });
    });
  }

  function reset() {
    replace(blankInput, "blank");
    requestAnimationFrame(() => exampleButton.current?.focus());
  }

  function applyAlternative(alternative: EnvironmentAlternative) {
    update(alternative.changes);
    setNotice("Alternative selected. The results reflect the changes above.");
    resolve();
  }

  async function importFile(file?: File) {
    if (!file) return;
    const requested = ++revision.current;
    try {
      if (file.size > MAX_RESOLVER_IMPORT_BYTES) throw new ResolverTransferError("Import failed. Choose a resolver JSON file under 24 KiB.");
      const imported = parseResolverImport(await file.text());
      if (requested !== revision.current) return;
      replace(imported.input, "own");
      setNotice(sameResolverSnapshot(imported.snapshot, XCODE_SNAPSHOT)
        ? "Resolver settings imported. Select Resolve environment to check them."
        : "Resolver settings imported from a different catalog. Select Resolve environment to recompute against the current snapshot.");
    } catch (error) {
      if (requested === revision.current) setIssue(safeMessage(error, "Import failed. Choose a version 1 resolver JSON file."));
    }
  }

  async function copy(label: string, content: string) {
    setIssue("");
    try {
      await navigator.clipboard.writeText(content);
      setManualCopy(null);
      setNotice(`${label} copied.`);
    } catch {
      setManualCopy({ label, content });
      setNotice("Clipboard access was blocked. Select the text below to copy it.");
    }
  }

  const verification = yaml && candidate?.image && candidate.workflow && <div className="resolver-verification">
    <div className="resolver-actions">
      {candidate.id !== result?.selected?.id && <p id="resolver-verification-runner" className="resolver-muted">
        Workflow runner <code>{candidate.workflow.runsOn}</code> · Released <time dateTime={candidate.image.publishedOn}>{formatReleaseDate(candidate.image.publishedOn)}</time>
      </p>}
      <button type="button" className="resolver-button resolver-primary"
        aria-describedby={candidate.id === result?.selected?.id ? "resolver-verdict-runner" : "resolver-verification-runner"}
        onClick={() => void copy("Verification workflow", yaml)}>Copy verification workflow</button>
    </div>
    <details className="resolver-inset tool-disclosure">
      <summary>Workflow instructions and YAML</summary>
      <p>The workflow checks the exact image, Xcode build, and SDK{candidate.workflow.iosRuntime ? ", then checks whether that Xcode reports the simulator runtime as available" : ""}. It stops if GitHub assigns a different image version.</p>
      <p>Save the YAML as <code>.github/workflows/verify-xcode.yml</code> on your default branch, then run it from the Actions tab.</p>
      <pre className="resolver-code">{yaml}</pre>
    </details>
  </div>;

  const utilities = <>
    {notice && <p className="resolver-feedback" role="status">{notice}</p>}
    {issue && <p role="alert" className="resolver-alert">{issue}</p>}
    {manualCopy && <Field label={manualCopy.label}><textarea readOnly value={manualCopy.content} /></Field>}
    {result && !result.errors.length && result.rows.length > 0 && <details className="resolver-files resolver-quiet tool-export">
      <summary>Export</summary>
      <div className="resolver-detail">
        <p className="resolver-muted">Downloads can include machine settings. Share links contain the settings shown in the preview.</p>
        <div className="resolver-actions">
          <button type="button" className="resolver-button" onClick={() => {
            try { download("xcode-environment.json", encodeResolverExport(input, XCODE_SNAPSHOT), "application/json"); }
            catch (error) { setIssue(safeMessage(error, "Export failed. Check the resolver settings.")); }
          }}>Download JSON</button>
          <button type="button" className="resolver-button"
            onClick={() => download("xcode-environment.csv", resolverCsv(result, XCODE_SNAPSHOT), "text/csv;charset=utf-8")}>Download CSV</button>
          <button type="button" className="resolver-button"
            onClick={() => download("xcode-environment.md", resolverMarkdown(result, XCODE_SNAPSHOT), "text/markdown;charset=utf-8")}>Download Markdown</button>
          <button type="button" className="resolver-button" onClick={() => {
            try { setShare(prepareResolverShare(input, XCODE_SNAPSHOT)); setIssue(""); }
            catch (error) { setShare(null); setIssue(safeMessage(error, "Use reviewed catalog values to create a share link.")); }
          }}>Preview share link</button>
        </div>
        {share && <div className="resolver-inset">
          <h3>Share preview</h3>
          <p>These settings are visible to recipients.</p>
          <pre className="resolver-code">{JSON.stringify(share.payload, null, 2)}</pre>
          <button type="button" className="resolver-button" onClick={() => void copy("Share link", location.origin + XCODE_ENVIRONMENT_PATH + share.fragment)}>Copy share link</button>
          <Field label="Share link"><input readOnly value={typeof window === "undefined" ? share.fragment : location.origin + XCODE_ENVIRONMENT_PATH + share.fragment} /></Field>
        </div>}
      </div>
    </details>}
    <details className="resolver-quiet tool-disclosure">
      <summary>Diagnostic script</summary>
      <div className="resolver-detail">
        <p>Run these commands on your Mac or CI job to check the active toolchain and installed runtimes.</p>
        <pre className="resolver-code">{diagnostics}</pre>
        <button type="button" className="resolver-button" onClick={() => void copy("Diagnostics", diagnostics)}>Copy diagnostics</button>
      </div>
    </details>
  </>;

  return <div className="resolver-interactive">
    {incoming && <section className="resolver-verdict" aria-label="Shared settings">
      <h2>Shared settings</h2>
      <p>{incoming.status === "current" ? "This link uses the current catalog. Review the settings before applying them."
        : incoming.canRecompute ? "This link uses a different catalog. You can check its settings against the current snapshot."
        : "This link references a snapshot or setting that the current catalog cannot resolve."}</p>
      {incoming.payload && <pre className="resolver-code">{JSON.stringify(incoming.payload, null, 2)}</pre>}
      <div className="resolver-actions">
        {incoming.canRecompute && incoming.payload && <button type="button" className="resolver-button" onClick={() => {
          try {
            if (!incoming.payload) return;
            replace(recomputeResolverShare(incoming.payload, XCODE_SNAPSHOT), "own");
            setNotice("Shared settings applied. Local installation details were omitted from the link.");
            resolve();
          } catch (error) { setIssue(safeMessage(error, "The current catalog cannot apply these shared settings.")); }
        }}>{incoming.status === "current" ? "Apply shared settings" : "Recompute with current catalog"}</button>}
        <button type="button" className="resolver-button resolver-secondary" onClick={() => { setIncoming(null); clearSharedFragment(); }}>Dismiss shared settings</button>
      </div>
    </section>}
    <div className="resolver-workspace" data-results={Boolean(result)}>
      <div>
        <ResolverFields input={input} update={update} images={images} xcodeVersions={xcodeVersions} sdkVersions={sdkVersions} runtimeVersions={runtimeVersions}
          onResolve={resolve} actions={<div className="resolver-actions">
            <button type="submit" className="resolver-button resolver-primary">Resolve environment</button>
            {source === "blank" && !incoming && <button type="button" ref={exampleButton} className="resolver-button tool-example-button" onClick={() => {
              replace(input.intent === "build" ? buildExample : simulatorExample, "sample");
              resolve();
            }}>Try an example</button>}
            {source === "own" && <button type="button" className="resolver-button tool-reset-button" onClick={reset}>Reset</button>}
          </div>} />
        <p className="tool-local-note">Processed in your browser</p>
        <details className="resolver-quiet">
          <summary>Import saved settings</summary>
          <div className="resolver-detail">
            <Field label="Import resolver JSON"><input type="file" accept=".json,application/json" onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              void importFile(file);
            }} /></Field>
          </div>
        </details>
      </div>
      {result ? <section className="resolver-comparison" aria-labelledby="resolver-results-heading">
        <div className="resolver-result-header">
          <h2 id="resolver-results-heading" ref={heading} tabIndex={-1}>Environment results</h2>
          {source === "sample" && <SampleData onClear={reset} />}
        </div>
        <ResolverResults result={result} intent={input.intent} applyAlternative={applyAlternative} verification={verification} utilities={utilities} />
        <CommercialInquiry input={input} result={result} />
      </section> : utilities}
    </div>
  </div>;
}
