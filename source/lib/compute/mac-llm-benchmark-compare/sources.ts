export const BENCHMARK_PATH = "/tools/mac-llm-benchmark-compare";
export const LLAMA_BENCH_SOURCE_REVISION = "8e23278c7c36f4429fb237467d50e2935a91e655";
export const BENCHMARK_HARNESS_PROTOCOL = "otterco-llama-bench-protocol-v1";
export const BENCHMARK_DEMO_VERSION = "otterco-llama-bench-synthetic-v1";

const upstream = "https://github.com/ggml-org/llama.cpp/blob/" + LLAMA_BENCH_SOURCE_REVISION;
export const LLAMA_BENCH_README = upstream + "/tools/llama-bench/README.md";
export const LLAMA_BENCH_COMPARISON = upstream + "/scripts/compare-llama-bench.py";
export const LLAMA_BENCH_SOURCE = upstream + "/tools/llama-bench/llama-bench.cpp";
