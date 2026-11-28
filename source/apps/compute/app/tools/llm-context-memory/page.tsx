import type { Metadata } from "next";
import { COMPUTE_ORIGIN, publicComputeIndexing } from "../../seo";
import { LLM_MEMORY_SNAPSHOT } from "@/lib/compute/llm-context-memory/catalog";
import { LLM_MEMORY_PATH } from "@/lib/compute/llm-context-memory/route";
import { TOOLS_PATH } from "@/lib/compute/tool-routes";
import { ToolShell } from "../ToolShell";
import MemoryPlanner from "./MemoryPlanner";
import "./memory.css";

const name = "Mac LLM Memory Planner";
const title = `${name} | OtterCo Compute`;
const description = "Estimate model and KV-cache memory for a local MLX context on Mac. Compare measured whole-run peaks only when the exact conditions match.";
const url = COMPUTE_ORIGIN + LLM_MEMORY_PATH;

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
      "@type": "WebApplication", name, url, description,
      applicationCategory: "DeveloperApplication", operatingSystem: "Web browser", isAccessibleForFree: true,
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "OtterCo Compute", item: COMPUTE_ORIGIN + "/compute/ai" },
        { "@type": "ListItem", position: 2, name: "Tools", item: COMPUTE_ORIGIN + TOOLS_PATH },
        { "@type": "ListItem", position: 3, name, item: url },
      ],
    },
  ],
};

export default function Page() {
  return <ToolShell className="memory-root" wrapClass="memory-wrap" mainId="memory-main" title={name}
    description="Estimate model and cache memory for an MLX preset or your own dense model." structuredData={structuredData}>
    <noscript><p className="memory-alert">The memory planner requires JavaScript to calculate a result.</p></noscript>
    <MemoryPlanner />
    <section id="tool-guide" className="memory-method" aria-labelledby="memory-method-heading">
      <h2 id="memory-method-heading">How it works</h2>
      <dl className="memory-method-grid">
        <div><dt>Model tensors</dt><dd>Use serialized tensor bytes from the exact artifact when verified. Unique shard sizes can supply an on-disk proxy. Quantization labels and parameter counts alone cannot establish loaded memory.</dd></div>
        <div><dt>Logical cache</dt><dd>For each layer, multiply total context tokens by the KV-head count and the bytes per key and value vector. Add the layers. The custom calculation assumes one stream, dense full-attention text, identical KV dimensions in every layer, and FP16 keys and values. Changing the split between prompt and new tokens keeps the logical cache size the same at a fixed context length. Sliding-window and hybrid models need a different calculation.</dd></div>
        <div><dt>Retained allocation</dt><dd>A reviewed cache implementation can reserve extra capacity as the context grows. The estimate shows that separately when the runtime and prefill conditions match. Temporary allocations and allocator behavior during the run still need measurement.</dd></div>
        <div><dt>Planning budget</dt><dd>Subtract your OS and other-app allowance from host capacity. GB uses 1,000,000,000 bytes and GiB uses 1,073,741,824. Custom subtotals combine the entered model storage size with logical cache. Measure whole-run peak to check actual memory use.</dd></div>
        <div id="memory-measurement-method" tabIndex={-1}><dt>Measure a whole-run peak</dt><dd>Use a fresh process for each run. Load the model, process the prompt, and finish generation with your planned settings. For MLX, record <code>mlx.core.get_peak_memory()</code> after the run completes. It measures the peak tracked by the MLX allocator. Keep it separate from the model and cache estimate.</dd></div>
        <div><dt>Match the exact run</dt><dd>To compare the measured peak, match the model revision, quantization, runtime, OS, chip and bin, host capacity, token counts, cache dtype, prefill step, batch, metric, and whole-run scope.</dd></div>
      </dl>
      <h3 className="memory-guide-sources">Sources</h3>
      <p>Catalog checked {new Date(LLM_MEMORY_SNAPSHOT.checkedOn).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}.</p>
      <ul>
        <li><a href="https://huggingface.co/mlx-community/Llama-3.2-1B-Instruct-4bit/blob/08231374eeacb049a0eade7922910865b8fce912/config.json" target="_blank" rel="noreferrer">Llama 3.2 1B 4-bit configuration</a></li>
        <li><a href="https://huggingface.co/mlx-community/Llama-3.2-1B-Instruct-8bit/blob/d48cdf0a4ea22d893b7c63a99d6a693e24822795/config.json" target="_blank" rel="noreferrer">Llama 3.2 1B 8-bit configuration</a></li>
        <li><a href="https://github.com/ml-explore/mlx-lm" target="_blank" rel="noreferrer">MLX-LM source</a></li>
        <li><a href="https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.get_peak_memory.html" target="_blank" rel="noreferrer">MLX peak-memory semantics</a></li>
      </ul>
      <details className="memory-inset tool-disclosure">
        <summary>Artifact and runtime references</summary>
        {[...LLM_MEMORY_SNAPSHOT.models, ...LLM_MEMORY_SNAPSHOT.runtimes].map(({ id, label, evidence }) =>
          <div className="memory-detail" key={id}>
            <strong>{label}</strong>
            <ul>{(evidence ?? []).map((source) => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">
              {"label" in source && typeof source.label === "string" ? source.label : source.scope}
            </a></li>)}</ul>
          </div>)}
      </details>
    </section>
  </ToolShell>;
}
