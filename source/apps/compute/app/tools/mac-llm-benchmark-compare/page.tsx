import type { Metadata } from "next";
import {
  BENCHMARK_PATH, LLAMA_BENCH_COMPARISON, LLAMA_BENCH_README, LLAMA_BENCH_SOURCE,
} from "@/lib/compute/mac-llm-benchmark-compare/sources";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../../seo";
import { ToolShell } from "../ToolShell";
import BenchmarkComparator from "./BenchmarkComparator";
import "./benchmark.css";

const toolName = "Mac LLM Benchmark Comparator";
const title = toolName + " | OtterCo Compute";
const description = "Compare llama-bench throughput, check which run settings changed, and copy the result for an issue.";
const canonical = COMPUTE_ORIGIN + BENCHMARK_PATH;
const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebApplication", name: toolName, url: canonical, description,
      applicationCategory: "DeveloperApplication", operatingSystem: "Web browser", isAccessibleForFree: true },
    { "@type": "BreadcrumbList", itemListElement: [
      { "@type": "ListItem", position: 1, name: "OtterCo Compute", item: COMPUTE_ORIGIN + "/compute/ai" },
      { "@type": "ListItem", position: 2, name: "Tools", item: COMPUTE_ORIGIN + TOOLS_PATH },
      { "@type": "ListItem", position: 3, name: toolName, item: canonical },
    ] },
  ],
};

export function generateMetadata(): Metadata {
  const index = publicComputeIndexing();
  return {
    title, description, alternates: { canonical }, robots: { index, follow: index },
    openGraph: { title, description, url: canonical, type: "website", siteName: "OtterCo Compute" },
  };
}

export default function Page() {
  return <ToolShell className="bench-root" wrapClass="bench-wrap" mainId="benchmark-main" title={toolName} description={description} structuredData={structuredData}>
      <noscript><p className="bench-panel">Enable JavaScript to read your benchmark files locally.</p></noscript>
      <BenchmarkComparator />
      <section id="tool-guide" className="bench-method tool-guide" aria-labelledby="benchmark-guide-title">
        <h2 id="benchmark-guide-title">How it works</h2>
        <h3>Compare the same workload</h3>
        <ul>
          <li><strong>Prompt processing (PP)</strong> and <strong>token generation (TG)</strong> have separate workloads. Combined tests report aggregate token throughput. Depth is the context prefilled before timing.</li>
          <li>With individual <code>samples_ts</code>, the comparator shows median tokens per second and the observed minimum–maximum. Summary-only records retain the upstream mean and standard deviation. A percentage change requires the same statistic for both runs.</li>
          <li>Establishing statistical significance requires more evidence than the observed range.</li>
          <li>For this tool, token throughput describes the selected benchmark only. Time to first token, request latency, output quality, and memory each require separate measurements.</li>
        </ul>
        <h3>Capture a matched run</h3>
        <ol>
          <li>On your Mac, choose a small artifact that fits. Record its SHA-256, revision, and quantization, plus the llama.cpp build, active backend, chip/bin, unified memory, and macOS version.</li>
          <li>Choose one factor to vary. On the same Mac, compare two builds or change one runtime setting. For a hardware comparison, hold the runtime build, OS, model, and run settings fixed. Record cache and power conditions.</li>
          <li>Record exact prompt, generation, and context depth with the same offload, attention, KV types, thread, batch, and microbatch settings unless one is the tested factor. Use the default priority and zero extra delay. For warm runs, discard at least one warmup. Capture at least five timed repeats per condition and document how you established the cache state.</li>
          <li>Save <code>llama-bench</code> JSON or JSONL output and keep the individual samples. Use the same named memory metric and units if reporting peaks.</li>
        </ol>
        <h3>Sources</h3>
        <p className="bench-links"><a href={LLAMA_BENCH_README}>Pinned llama-bench guide</a><a href={LLAMA_BENCH_COMPARISON}>Upstream comparison script</a><a href={LLAMA_BENCH_SOURCE}>Output and timing source</a></p>
      </section>
  </ToolShell>;
}
