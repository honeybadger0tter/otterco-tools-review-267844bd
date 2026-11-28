import type { Metadata } from "next";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../../seo";
import { XCODE_SNAPSHOT } from "@/lib/compute/xcode-environment/catalog";
import { XCODE_ENVIRONMENT_PATH } from "@/lib/compute/xcode-environment/route";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";
import { ToolShell } from "../ToolShell";
import XcodeResolver from "./XcodeResolver";
import { formatReleaseDate } from "./ResolverResults";
import "./resolver.css";

const toolName = "Xcode Environment Resolver";
const title = `${toolName} | OtterCo Compute`;
const description = "Check your macOS, Xcode, iOS SDK, and simulator against documented GitHub Actions images. See what matches and which settings still need verification.";
const url = COMPUTE_ORIGIN + XCODE_ENVIRONMENT_PATH;

export function generateMetadata(): Metadata {
  const index = publicComputeIndexing();
  return {
    title, description,
    alternates: { canonical: url },
    robots: { index, follow: index },
    openGraph: { type: "website", siteName: "OtterCo Compute", title, description, url },
  };
}

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication", name: toolName, url, description,
      applicationCategory: "DeveloperApplication", operatingSystem: "Web browser", isAccessibleForFree: true,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "OtterCo Compute", item: COMPUTE_ORIGIN + "/compute" },
        { "@type": "ListItem", position: 2, name: "Tools", item: COMPUTE_ORIGIN + TOOLS_PATH },
        { "@type": "ListItem", position: 3, name: toolName, item: url },
      ],
    },
  ],
};

export default function Page() {
  return <ToolShell className="resolver-root" wrapClass="resolver-wrap" mainId="resolver-main" title={toolName}
    description="Check whether your Mac or a GitHub Actions runner can build or test your project." structuredData={structuredData}>
    <noscript><p className="resolver-alert">The resolver requires JavaScript to check your environment.</p></noscript>
    <XcodeResolver />
    <section id="tool-guide" aria-label="Resolver guide">
      <section id="runner-dates" className="resolver-method resolver-worked" aria-labelledby="runner-dates-heading">
        <h2 id="runner-dates-heading">Why the runner date matters</h2>
        <p>Both releases include Xcode 16.3 (16E140) and the iOS 18.4 SDK. The Jan 6 release also lists the iOS 18.4 runtime.</p>
        <ul className="resolver-date-grid" aria-label="Dated runner checks" role="list">
          <li>
            <h3><code>macos-15</code> · Jan 6, 2026</h3>
            <p><strong>SDK documented. Test needs verification.</strong></p>
            <p>Apple supports the iOS version, and the image lists its runtime. The workflow checks whether Xcode 16.3 reports it as available.</p>
          </li>
          <li>
            <h3><code>macos-15</code> · Jan 13, 2026</h3>
            <p><strong>SDK documented. Preinstalled test incompatible.</strong></p>
            <p>The image keeps the iOS 18.4 SDK but drops the simulator runtime.</p>
          </li>
        </ul>
        <p>A separate local check can fail at the host itself. Apple lists macOS 26.1.x as the upper bound for Xcode 16.4, so a local Mac on 26.2 falls outside that range.</p>
        <ul>
          <li><a href="https://developer.apple.com/xcode/system-requirements/" target="_blank" rel="noreferrer">Apple Xcode support and SDKs</a></li>
          <li><a href="https://github.com/actions/runner-images/blob/bacc88e67876e3af190b231788284aa309a06bce/images/macos/macos-15-arm64-Readme.md" target="_blank" rel="noreferrer">January 6 release inventory</a></li>
          <li><a href="https://github.com/actions/runner-images/blob/c7961f86dedb06804e9031ab3f648d49cb56dc6a/images/macos/macos-15-arm64-Readme.md" target="_blank" rel="noreferrer">January 13 release inventory</a></li>
        </ul>
      </section>
      <section id="resolver-method" className="resolver-method" aria-labelledby="method-heading">
        <h2 id="method-heading">How the resolver checks an environment</h2>
        <dl className="resolver-method-grid">
          <div><dt>Host support and release</dt><dd>Apple defines the supported macOS range and any release-specific notes. Check your Mac model for supported macOS upgrades.</dd></div>
          <div><dt>SDK and deployment target</dt><dd>The SDK builds your app. The deployment target is the oldest iOS version the app supports. Check each independently against the selected Xcode.</dd></div>
          <div><dt>Runtime and destination</dt><dd>A simulator needs the exact runtime and a usable destination. An image inventory can list runtimes without proving that a particular Xcode bundle can use them.</dd></div>
          <div><dt>Runner labels and dates</dt><dd>GitHub can update the image behind a label. A released image record describes that dated version. Current label claims need an inventory verified within seven days.</dd></div>
          <div><dt>Read the result</dt><dd>A failed requirement makes an environment incompatible. A documented match requires evidence for every requested condition. Missing or conflicting facts need verification.</dd></div>
          <div><dt>Reproduce the checks</dt><dd>Run the diagnostics on your Mac or CI job. Use your project to verify the build and simulator test.</dd></div>
        </dl>
        <details className="resolver-inset">
          <summary>Sources</summary>
          <p>Runner inventory checked {formatReleaseDate(XCODE_SNAPSHOT.checkedOn)}.</p>
          <ul>{XCODE_SNAPSHOT.attribution.map(({ label, url }) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
        </details>
      </section>
    </section>
  </ToolShell>;
}
