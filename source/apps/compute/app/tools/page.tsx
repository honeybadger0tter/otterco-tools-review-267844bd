import type { Metadata } from "next";
import { COMPUTE_TOOLS, TOOLS_PATH } from "@/lib/compute/tool-routes";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../seo";
import { ToolShell } from "./ToolShell";
import "./tools.css";

const title = "Mac Engineering Tools | OtterCo Compute";
const description = "Compare Mac costs, check Xcode environments, plan LLM memory, and compare recorded build timings and llama-bench results.";
const canonical = COMPUTE_ORIGIN + TOOLS_PATH;

const breadcrumbs = {
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    { "@type": "ListItem", position: 1, name: "OtterCo Compute", item: COMPUTE_ORIGIN + "/compute" },
    { "@type": "ListItem", position: 2, name: "Tools", item: canonical },
  ],
};

export function generateMetadata(): Metadata {
  const index = publicComputeIndexing();
  return {
    title,
    description,
    alternates: { canonical },
    robots: { index, follow: index },
    openGraph: { title, description, url: canonical, type: "website", siteName: "OtterCo Compute" },
  };
}

function OutputPreview({ path }: { path: string }) {
  if (path.endsWith("/mac-buy-or-rent")) return <div className="tools-preview tools-preview-cost" aria-hidden="true">
    <span className="tools-preview-context">Six-month example · Assumes $1,000 resale</span>
    <span>Buy after resale</span><i /><b className="tool-number">$4,499</b>
    <span>Rent full term</span><i /><b className="tool-number">$5,394</b>
  </div>;
  if (path.endsWith("/xcode-environment")) return <div className="tools-preview tools-preview-compat" aria-hidden="true">
    <div><span>Build</span><b>✓ Match</b></div><div><span>Simulator</span><b>Needs verification</b></div>
  </div>;
  if (path.endsWith("/llm-context-memory")) return <div className="tools-preview tools-preview-memory" aria-hidden="true">
    <div><span>Context length</span><span>Planning budget</span></div>
    <div className="tools-sweep"><i /><i /><i /><i /><i /></div>
  </div>;
  if (path.endsWith("/xcode-build-timing-diff")) return <div className="tools-preview tools-preview-timing" aria-hidden="true">
    <div><span>CompileC</span><b className="tool-number">+1.0 s</b></div><div><span>SwiftCompile</span><b className="tool-number">−1.0 s</b></div>
  </div>;
  return <div className="tools-preview tools-preview-bench" aria-hidden="true">
    <div><b className="tool-number">20 → 24 <small>tok/s</small></b><span className="tool-number">+20%</span></div>
    <div className="tools-ranges"><i /><i /></div>
  </div>;
}

export default function ToolsPage() {
  return <ToolShell className="tools-index" wrapClass="tools-index-wrap" mainId="tools-main" title="Mac engineering tools"
    description="Plan Mac costs and memory, check Xcode compatibility, or compare timings and benchmarks." index structuredData={breadcrumbs}>
      <ul className="tools-index-list" aria-label="Mac engineering tools" role="list">
        {COMPUTE_TOOLS.map(({ path, name, description }) => {
          const label = path.slice(path.lastIndexOf("/") + 1);
          return <li key={path}>
            <a className="tools-index-link" href={path} aria-labelledby={label} aria-describedby={label + "-description"}>
              <h2 id={label}>{name}</h2>
              <p id={label + "-description"}>{description}</p>
              <span className="tools-index-arrow" aria-hidden="true">→</span>
              <OutputPreview path={path} />
            </a>
          </li>;
        })}
      </ul>
  </ToolShell>;
}
