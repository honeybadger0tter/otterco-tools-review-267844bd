import { LLM_MEMORY_PATH } from "./llm-context-memory/route";
import { MAC_BUY_OR_RENT_PATH } from "./mac-buy-or-rent/route";
import { BENCHMARK_PATH } from "./mac-llm-benchmark-compare/sources";
import { XCODE_TIMING_PATH } from "./xcode-build-timing-diff/route";
import { XCODE_ENVIRONMENT_PATH } from "./xcode-environment/route";

export const TOOLS_PATH = "/tools";

export const COMPUTE_TOOLS = [
  {
    path: MAC_BUY_OR_RENT_PATH,
    name: "Mac Buy-or-Rent Planner",
    description: "Compare ownership, purchase, and rental costs and payment dates.",
  },
  {
    path: XCODE_ENVIRONMENT_PATH,
    name: "Xcode Environment Resolver",
    description: "Check which Xcode, macOS, and simulator combinations fit your project.",
  },
  {
    path: LLM_MEMORY_PATH,
    name: "Mac LLM Memory Planner",
    description: "Estimate memory across context lengths and compare a measured peak.",
  },
  {
    path: XCODE_TIMING_PATH,
    name: "Xcode Build Timing Diff",
    description: "See which build operations changed and copy a pull request report.",
  },
  {
    path: BENCHMARK_PATH,
    name: "Mac LLM Benchmark Comparator",
    description: "Compare llama-bench runs and check which settings changed.",
  },
] as const;

export const COMPUTE_TOOL_PATHS = [TOOLS_PATH, ...COMPUTE_TOOLS.map(({ path }) => path)];
const toolPaths = new Set<string>(COMPUTE_TOOL_PATHS);

export function isComputeToolPath(pathname: string) {
  return toolPaths.has(pathname);
}

export function computeToolUsesWorker(pathname: string) {
  return pathname === XCODE_TIMING_PATH || pathname === BENCHMARK_PATH;
}
