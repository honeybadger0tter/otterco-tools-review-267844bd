import type { Metadata } from "next";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../../seo";
import { MAC_BUY_OR_RENT_PATH } from "@/lib/compute/mac-buy-or-rent/route";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";
import { ToolShell } from "../ToolShell";
import MacPlanner from "./MacPlanner";
import "./planner.css";

const toolName = "Mac Buy-or-Rent Planner";
const title = toolName + " | OtterCo Compute";
const description = "Compare an existing Mac, a new or used purchase, and dedicated Mac rentals. See what meets your requirements, when cash is due, and how resale changes the cost.";
const url = COMPUTE_ORIGIN + MAC_BUY_OR_RENT_PATH;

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
      applicationCategory: "BusinessApplication", operatingSystem: "Web browser", isAccessibleForFree: true,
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
  return <ToolShell className="planner-root" wrapClass="planner-wrap" mainId="planner-main" title={toolName}
    description="Compare a Mac you own, a purchase, and a rental by what fits, what you owe, and when." structuredData={structuredData}>
    <noscript><p className="planner-alert">The planner requires JavaScript.</p></noscript>
    <MacPlanner>
        <dl className="planner-method-grid">
          <div><dt>Check the machine</dt><dd>Each option must meet your access, memory, storage, macOS, configuration, and location requirements. The planner recognizes the catalog’s model names and region labels and matches custom entries by exact wording, ignoring case. A purchase needs a configured remote desktop to meet a remote requirement. Test performance on the configuration your workload needs.</dd></div>
          <div><dt>Compare fixed lease terms</dt><dd>Apple’s macOS license sets a minimum lease period of 24 consecutive hours for permitted developer services. This planner compares rental quotes in whole calendar months. <a href="https://www.apple.com/legal/sla/docs/macOSGoldenGate.pdf#page=6" target="_blank" rel="noreferrer">Apple macOS license, Section 3</a></dd></div>
          <div><dt>Count calendar dates</dt><dd>Dates without a time start at midnight in the project’s time zone. Project end is exclusive for scheduled use. Payments due at that boundary count as paid by project end. Daylight-saving gaps are invalid, and repeated times use the first occurrence. Installments due on the 29th to 31st fall on the last day of a shorter month.</dd></div>
          <div><dt>Read the cash schedule</dt><dd>Full commitment includes every scheduled payment. Net cost includes scheduled costs and any labor you add, minus resale proceeds. If you enter a resale, the schedule also shows the cost of keeping the Mac.</dd></div>
          <div><dt>Compare before-tax costs</dt><dd>Published purchase and rental estimates need a payment date. Check availability and setup before committing to either. Purchases use zero resale proceeds unless you enter a sale. Missing prices, exchange rates, or required non-tax costs leave an option unranked. Each cash schedule line rounds half-up to the smallest currency unit and converts at the rate for its date. Published rates are stale after 30 days and leave the ranking after 60.</dd></div>
          <div><dt>Use measured electricity</dt><dd>Add active watts × active hours and idle watts × idle hours. Divide by 1,000 and multiply by your price per kWh, then round once. The planner places the charge at project end unless you enter a date. Use measurements from one physical Mac.</dd></div>
        </dl>
    </MacPlanner>
  </ToolShell>;
}
