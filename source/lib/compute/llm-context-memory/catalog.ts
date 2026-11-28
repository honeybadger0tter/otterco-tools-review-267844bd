import type { Evidence, MemoryCatalog, ModelArtifact, RuntimeProfile, SupportedModel } from "./types.ts";

const checkedOn = "2026-11-27";
const mlxLmRevision = "93e6d4a6447b3080861985947f0820e76fcb957d";
const mlxRevision = "cfc675e9e59cb6ee29a647cf8fe87ef844eff879";
const llamaLicense = "https://dev.meta.ai/llama/llama3_2/license";

export const MLX_PEAK_SOURCE = "https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.get_peak_memory.html";

function evidence(label: string, url: string, revision: string, scope: string): Evidence & { label: string } {
  return { label, url, revision, scope, checkedOn };
}

type ModelSource = {
  quantBits: 4 | 8;
  revision: string;
  tensorBytes: number;
  shardBytes: number;
  lfsSha256: string;
  headerBytes: number;
  headerSha256: string;
};

type CatalogModel = Omit<SupportedModel, "artifact"> & {
  repository: string;
  quantBits: ModelSource["quantBits"];
  groupSize: number;
  configDtype: string;
  license: { id: string; label: string; url: string };
  artifact: Omit<ModelArtifact, "shards"> & {
    shards: readonly { id: string; bytes: number; lfsSha256: string }[];
    header: { bytes: number; sha256: string; tensorCount: number; storedTensorDtypes: { F16: number; U32: number } };
  };
};

function llamaPreset({ quantBits, revision, tensorBytes, shardBytes, lfsSha256, headerBytes, headerSha256 }: ModelSource): CatalogModel {
  const quantization = `${quantBits}bit`;
  const repository = `mlx-community/Llama-3.2-1B-Instruct-${quantization}`;
  const repositoryUrl = `https://huggingface.co/${repository}`;
  const pinned = `${repositoryUrl}/blob/${revision}`;
  const shard = "model.safetensors";
  return {
    id: `llama-3-2-1b-instruct-${quantization}`,
    label: `Llama 3.2 1B Instruct · ${quantBits}-bit MLX`,
    repository,
    revision,
    quantization,
    quantBits,
    groupSize: 64,
    configDtype: "bfloat16",
    license: { id: "llama3.2", label: "Llama 3.2 Community License", url: llamaLicense },
    architecture: "dense-full-attention",
    modality: "text",
    layers: [{ count: 16, kvHeads: 8, keyDim: 64, valueDim: 64 }],
    trainedContext: 131_072,
    artifact: {
      tensorBytes,
      expectedShardIds: [shard],
      shards: [{ id: shard, bytes: shardBytes, lfsSha256 }],
      header: { bytes: headerBytes, sha256: headerSha256, tensorCount: 372, storedTensorDtypes: { F16: 259, U32: 113 } },
    },
    evidence: [
      evidence("Pinned model configuration", `${pinned}/config.json`, revision, "Published text Llama architecture, context cap and weight quantization. The config dtype describes the upstream model, not measured KV tensors."),
      evidence("Pinned Safetensors index", `${pinned}/model.safetensors.index.json`, revision, "Indexed tensor bytes and exact selected shard. Contiguous tensor offsets were independently checked from bounded header metadata."),
      evidence("Pinned Hugging Face tree metadata", `https://huggingface.co/api/models/${repository}/tree/${revision}?recursive=true`, revision, "Unique on-disk shard size and content ID. Bytes include the file header and are separate from tensor payload."),
      evidence("Pinned model card and license label", `${pinned}/README.md`, revision, "Published model license. This tool retains normalized public facts and contains no model files."),
    ],
  };
}

const modelPresets = [
  llamaPreset({
    quantBits: 4,
    revision: "08231374eeacb049a0eade7922910865b8fce912",
    tensorBytes: 695_242_752,
    shardBytes: 695_283_921,
    lfsSha256: "35e396644bca888eec399f9c0f843ec7fa78b8f8c5e06841661be62b4edf96dd",
    headerBytes: 41_161,
    headerSha256: "552bcf531db90d92bd7d193ef26f6713cdb3affeecdb3c405370beef174f3d33",
  }),
  llamaPreset({
    quantBits: 8,
    revision: "d48cdf0a4ea22d893b7c63a99d6a693e24822795",
    tensorBytes: 1_313_116_160,
    shardBytes: 1_313_157_436,
    lfsSha256: "cd3582a78766654e3e2107e3b4d51d9cb18e6754b659bfb44a34328ef9d7fa52",
    headerBytes: 41_268,
    headerSha256: "f96f92c0513d2eb74c05a4115b2acb792cee6755386addf7b4a511e688030288",
  }),
] as const;

type CatalogRuntime = RuntimeProfile & { mlxLmRevision: string; mlxRevision: string; license: "MIT" };

function githubFile(project: "mlx-lm" | "mlx", revision: string, file: string) {
  return `https://github.com/ml-explore/${project}/blob/${revision}/${file}`;
}

const runtime: CatalogRuntime = {
  id: "mlx-lm-0-32-2-mlx-0-32-5",
  label: "MLX-LM 0.32.2 · MLX 0.32.5",
  version: "0.32.2",
  mlxVersion: "0.32.5",
  mlxLmRevision,
  mlxRevision,
  license: "MIT",
  prefillStep: 2048,
  cacheChunkTokens: 256,
  evidence: [
    evidence("MLX-LM release", "https://github.com/ml-explore/mlx-lm/releases/tag/v0.32.2", mlxLmRevision, "Reviewed release identity and Python cache implementation."),
    evidence("Full-attention Llama cache selection", githubFile("mlx-lm", mlxLmRevision, "mlx_lm/models/llama.py#L266-L274"), mlxLmRevision, "The pinned Llama implementation selects KVCache for layers without sliding attention."),
    evidence("KVCache allocation", githubFile("mlx-lm", mlxLmRevision, "mlx_lm/models/cache.py#L339-L369"), mlxLmRevision, "Allocates in steps of 256 and uses the dtype of incoming key and value arrays. The capacity estimate excludes allocation overlap during growth."),
    evidence("Single-stream generation schedule", githubFile("mlx-lm", mlxLmRevision, "mlx_lm/generate.py#L431-L482"), mlxLmRevision, "Consumes all but the last prompt token in prefill chunks, then processes one token at a time on the ordinary generation path. No early stop, speculation, prefix reuse or KV packing is assumed in the calculation."),
    evidence("MLX peak metric", MLX_PEAK_SOURCE, mlxRevision, "MLX reports the peak tracked memory since process start or reset in bytes. It is not total physical RAM, process RSS or a free-memory reading."),
    evidence("MLX Metal peak accounting", githubFile("mlx", mlxRevision, "mlx/backend/metal/allocator.cpp#L173-L175"), mlxRevision, "The Metal allocator updates its peak from its own active allocated bytes."),
    evidence("MLX license", githubFile("mlx", mlxRevision, "LICENSE"), mlxRevision, "MIT. The planner stores normalized behavior and links rather than a copy of the source."),
    evidence("MLX-LM license", githubFile("mlx-lm", mlxLmRevision, "LICENSE"), mlxLmRevision, "MIT. The planner stores normalized behavior and links rather than a copy of the source."),
  ],
};

const snapshot = {
  id: "llm-memory-2026-11-27-v1",
  schemaVersion: 1,
  checkedOn,
  models: modelPresets,
  runtimes: [runtime],
  observations: [],
} satisfies MemoryCatalog & Record<string, unknown>;

function freezeSnapshot<T>(value: T): Readonly<T> {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freezeSnapshot);
    Object.freeze(value);
  }
  return value;
}

// Add reviewed revisions to the history without changing established snapshot IDs.
export const LLM_MEMORY_SNAPSHOT = freezeSnapshot({
  ...snapshot,
  contentHash: "0d19fe6a130fe913ff72649797d30e41b74fac918897249e7e34d54a1e8b431d",
});

export const LLM_MEMORY_SNAPSHOT_HISTORY = Object.freeze([LLM_MEMORY_SNAPSHOT]);
