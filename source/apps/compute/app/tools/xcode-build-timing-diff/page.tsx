import type { Metadata } from "next";
import { XCODE_TIMING_PATH } from "@/lib/compute/xcode-build-timing-diff/route";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../../seo";
import { ToolShell } from "../ToolShell";
import TimingDiff from "./TimingDiff";
import "./timing.css";

const toolName = "Xcode Build Timing Diff";
const title = toolName + " | OtterCo Compute";
const description = "Compare Xcode task counts and recorded durations, then copy the findings into a pull request.";
const canonical = COMPUTE_ORIGIN + XCODE_TIMING_PATH;
const incrementalGuide = "https://developer.apple.com/documentation/xcode/improving-the-speed-of-incremental-builds";
const timelineGuide = "https://developer.apple.com/videos/play/wwdc2022/110364/";

export function generateMetadata(): Metadata {
  const index = publicComputeIndexing();
  return {
    title, description, alternates: { canonical }, robots: { index, follow: index },
    openGraph: { title, description, url: canonical, type: "website", siteName: "OtterCo Compute" },
  };
}

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication", name: toolName, url: canonical, description,
      applicationCategory: "DeveloperApplication", operatingSystem: "Web browser", isAccessibleForFree: true,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "OtterCo Compute", item: COMPUTE_ORIGIN + "/compute" },
        { "@type": "ListItem", position: 2, name: "Tools", item: COMPUTE_ORIGIN + TOOLS_PATH },
        { "@type": "ListItem", position: 3, name: toolName, item: canonical },
      ],
    },
  ],
};

export default function Page() {
  return <ToolShell className="timing-root" wrapClass="timing-wrap" mainId="timing-main" title={toolName} description={description} structuredData={structuredData}>
      <noscript><p className="timing-panel">Enable JavaScript to read and compare summaries in your browser.</p></noscript>
      <TimingDiff />
      <section className="timing-method tool-guide" id="tool-guide" aria-labelledby="timing-guide-title">
        <h2 id="timing-guide-title">How it works</h2>
        <h3>Capture a summary</h3>
        <ol>
          <li>In Xcode, choose <strong>Product → Perform Action → Build With Timing Summary</strong>. Copy the summary text from the build report.</li>
          <li>From the command line, add <code>-showBuildTimingSummary</code> to your usual build and save the plain text. For example, set your project and scheme locally and run <code>xcodebuild -showBuildTimingSummary build &gt; build-timing.txt 2&gt;&amp;1</code>.</li>
          <li>Include the <strong>Build Timing Summary</strong> heading with the rows. Paste the text or select a UTF-8 file of up to 2 MiB and 2,000 timing rows per run. Select one block if a file contains several.</li>
          <li>For an elapsed comparison, use completed runs, measure both from the same start and end points, and enter those readings separately.</li>
        </ol>
        <p>The tool reads English plain-text summaries. Open <code>.xcresult</code> bundles and <code>.xcactivitylog</code> files in Xcode or extract the summary text first.</p>
        <h3>Compare a follow-up build</h3>
        <p>Change one factor and keep the action, scheme, toolchain, build mode, configuration, destination, hardware, and cache state fixed. Run each condition three times and compare the medians of the measured elapsed times.</p>
        <h3>Sources</h3>
        <p><a href={incrementalGuide}>Apple’s guide to improving incremental builds</a> · <a href={timelineGuide}>Apple’s Build Timeline walkthrough</a></p>
      </section>
  </ToolShell>;
}
