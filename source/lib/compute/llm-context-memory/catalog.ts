import type { Evidence, MemoryCatalog, ModelArtifact, RuntimeProfile, SupportedModel } from "./types.ts";

const checkedOn = "2026-11-27";
const expandedCheckedOn = "2026-11-28";
const mlxLmRevision = "93e6d4a6447b3080861985947f0820e76fcb957d";
const mlxRevision = "cfc675e9e59cb6ee29a647cf8fe87ef844eff879";
const llamaLicense = "https://dev.meta.ai/llama/llama3_2/license";

export const MLX_PEAK_SOURCE = "https://ml-explore.github.io/mlx/build/html/python/_autosummary/mlx.core.get_peak_memory.html";

function evidence(label: string, url: string, revision: string, scope: string, date = checkedOn): Evidence & { label: string } {
  return { label, url, revision, scope, checkedOn: date };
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
  configuredContext?: number;
  license: { id: string; label: string; url: string };
  artifact: Omit<ModelArtifact, "shards"> & {
    shards: readonly { id: string; bytes: number; lfsSha256: string }[];
    tensorCount?: number;
    header?: { bytes: number; sha256: string; tensorCount: number; storedTensorDtypes: { F16: number; U32: number } };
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

const originalModelPresets = [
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

type IndexedModel = Pick<CatalogModel, "id" | "label" | "repository" | "revision" | "groupSize" | "license" | "trainedContext" | "configuredContext"> & {
  layerCount: number;
  tensorBytes: number;
  tensorCount: number;
  shards: readonly (readonly [id: string, bytes: number, lfsSha256: string])[];
};

function indexedMlxPreset({ layerCount, tensorBytes, tensorCount, shards, ...model }: IndexedModel): CatalogModel {
  const { repository, revision, configuredContext } = model;
  const pinned = `https://huggingface.co/${repository}/blob/${revision}`;
  return {
    ...model,
    quantization: "4bit",
    quantBits: 4,
    configDtype: "bfloat16",
    architecture: "dense-full-attention",
    modality: "text",
    layers: [{ count: layerCount, kvHeads: 8, keyDim: 128, valueDim: 128 }],
    artifact: {
      tensorBytes,
      tensorCount,
      expectedShardIds: shards.map(([id]) => id),
      shards: shards.map(([id, bytes, lfsSha256]) => ({ id, bytes, lfsSha256 })),
    },
    evidence: [
      evidence("Pinned model configuration", `${pinned}/config.json`, revision, "Text architecture, key and value dimensions, and weight quantization.", expandedCheckedOn),
      evidence("Pinned Safetensors index", `${pinned}/model.safetensors.index.json`, revision, "Published serialized tensor bytes and shard assignments.", expandedCheckedOn),
      evidence("Pinned Hugging Face tree metadata", `https://huggingface.co/api/models/${repository}/tree/${revision}?recursive=true`, revision, "Exact on-disk size and content ID for each referenced shard.", expandedCheckedOn),
      evidence("Pinned model card and license label", `${pinned}/README.md`, revision, configuredContext
        ? "Published native 32,768-token context limit. The estimate excludes the separate YaRN extension."
        : "Published model identity and license.", expandedCheckedOn),
    ],
  };
}

const expandedModelPresets = [
  ...originalModelPresets,
  indexedMlxPreset({
    id: "llama-3-2-3b-instruct-4bit",
    label: "Llama 3.2 3B Instruct · 4-bit MLX",
    repository: "mlx-community/Llama-3.2-3B-Instruct-4bit",
    revision: "7f0dc925e0d0afb0322d96f9255cfddf2ba5636e",
    groupSize: 64,
    license: { id: "llama3.2", label: "Llama 3.2 Community License", url: llamaLicense },
    layerCount: 28,
    trainedContext: 131_072,
    tensorBytes: 1_807_423_488,
    tensorCount: 648,
    shards: [
      ["model.safetensors", 1_807_496_278, "d75e1ee0ea653cc5b76191ec934c7c0d568e94d4e47846619f1f4bc715b7b265"],
    ],
  }),
  indexedMlxPreset({
    id: "llama-3-1-8b-instruct-4bit",
    label: "Llama 3.1 8B Instruct · 4-bit MLX",
    repository: "mlx-community/Llama-3.1-8B-Instruct-4bit",
    revision: "90215b22ec18e72f623dde2ea7af4097025160e2",
    groupSize: 64,
    license: { id: "llama3.1", label: "Llama 3.1 Community License", url: "https://www.llama.com/llama3_1/license/" },
    layerCount: 32,
    trainedContext: 131_072,
    tensorBytes: 4_517_404_672,
    tensorCount: 743,
    shards: [
      ["model.safetensors", 4_517_489_037, "192065799d1621df78b68274137974d3258c5dadce9ca71305ed014d997d67c4"],
    ],
  }),
  indexedMlxPreset({
    id: "qwen3-14b-4bit",
    label: "Qwen3 14B · 4-bit MLX",
    repository: "Qwen/Qwen3-14B-MLX-4bit",
    revision: "ba63a5141812f9870287df53341123a71ba41433",
    groupSize: 128,
    license: { id: "apache-2.0", label: "Apache 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" },
    layerCount: 40,
    trainedContext: 32_768,
    configuredContext: 40_960,
    tensorBytes: 7_846_287_360,
    tensorCount: 1_007,
    shards: [
      ["model-00001-of-00002.safetensors", 5_360_593_224, "f2f502ca7604ad6789b124bf9cd7a192fda5a60e6f52b1fe521c3aa4dad598ce"],
      ["model-00002-of-00002.safetensors", 2_485_808_912, "d3758e05e08bcfb5fcd1b76d74758366355c80464398702051ce0388045e898e"],
    ],
  }),
  indexedMlxPreset({
    id: "qwen3-32b-4bit",
    label: "Qwen3 32B · 4-bit MLX",
    repository: "Qwen/Qwen3-32B-MLX-4bit",
    revision: "ceb4c4aad0164033af0c8dd37a0641693d0d6321",
    groupSize: 128,
    license: { id: "apache-2.0", label: "Apache 2.0", url: "https://www.apache.org/licenses/LICENSE-2.0" },
    layerCount: 64,
    trainedContext: 32_768,
    configuredContext: 40_960,
    tensorBytes: 17_405_872_128,
    tensorCount: 1_607,
    shards: [
      ["model-00001-of-00004.safetensors", 5_363_162_698, "c09c797044b3a0481c8718c1e20342580d83e248238b4dfe93dd600c403f599d"],
      ["model-00002-of-00004.safetensors", 5_342_645_855, "fcc830611e03d175a034d04bfdafa433ca218e2574b2c034596a2ea348f5b608"],
      ["model-00003-of-00004.safetensors", 5_368_472_294, "efd53790497af9614d484437dbb6d8303e11ba961c765e859a5ac38a683582eb"],
      ["model-00004-of-00004.safetensors", 1_331_774_591, "61df74f545bc1ebf254dbce58e36b35f03c9bc1bbe722886250ddeedc3b167cf"],
    ],
  }),
  indexedMlxPreset({
    id: "llama-3-3-70b-instruct-4bit",
    label: "Llama 3.3 70B Instruct · 4-bit MLX",
    repository: "mlx-community/Llama-3.3-70B-Instruct-4bit",
    revision: "de2dfaf56839b7d0e834157d2401dee02726874d",
    groupSize: 64,
    license: { id: "llama3.3", label: "Llama 3.3 Community License", url: "https://www.llama.com/llama3_3/license/" },
    layerCount: 80,
    trainedContext: 131_072,
    tensorBytes: 39_688_355_840,
    tensorCount: 1_847,
    shards: [
      ["model-00001-of-00008.safetensors", 5_272_167_770, "461b51eb0c4fa9053c61ff5deadbf279c188d2310cb7286f1b32e272a285de73"],
      ["model-00002-of-00008.safetensors", 5_294_649_694, "c459978d4249ae7f06ad8671c96c76e905603390e2ff0452f358e8517d271209"],
      ["model-00003-of-00008.safetensors", 5_294_649_717, "81e6d2342c9b5c67fb84d4f25aef1662a002c93441e6098d42dcb6ee53c8c7e7"],
      ["model-00004-of-00008.safetensors", 5_294_649_733, "aa51acddaba5e72932832bf41bd3f5deeae06695de89fbbe3a769e2f46bd8e75"],
      ["model-00005-of-00008.safetensors", 5_294_649_717, "c4d93817d2dc082a3fa0ef89c099a4c2e9620101876838ecf18ff795e41ebf00"],
      ["model-00006-of-00008.safetensors", 5_294_649_733, "cb4a7aeb63148ae9a0dff6b948809985199b5a3a6839be0e7f165146bf986add"],
      ["model-00007-of-00008.safetensors", 5_294_649_739, "e8dc0a788d02146246ac39b00ed8d929be3eccb5c7c981e785d617ed482bc346"],
      ["model-00008-of-00008.safetensors", 2_648_501_502, "56044b182a10d0a458f48402e45bb0136348f3f97574c82cf2a49dbbd51d5dcc"],
    ],
  }),
] as const;

type CatalogRuntime = RuntimeProfile & {
  mlxLmRevision: string;
  mlxRevision: string;
  license: "MIT";
  evidence: readonly Evidence[];
};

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

const originalSnapshot = {
  id: "llm-memory-2026-11-27-v1",
  schemaVersion: 1,
  checkedOn,
  models: originalModelPresets,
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

const originalMemorySnapshot = freezeSnapshot({
  ...originalSnapshot,
  contentHash: "0d19fe6a130fe913ff72649797d30e41b74fac918897249e7e34d54a1e8b431d",
});

const expandedRuntime: CatalogRuntime = {
  ...runtime,
  evidence: [
    ...runtime.evidence,
    evidence("Full-attention Qwen3 cache inputs", githubFile("mlx-lm", mlxLmRevision, "mlx_lm/models/qwen3.py#L43-L91"), mlxLmRevision, "Qwen3 constructs fixed-size keys and values for every layer. The dense model uses full attention with a cache.", expandedCheckedOn),
    evidence("Default MLX-LM cache selection", githubFile("mlx-lm", mlxLmRevision, "mlx_lm/models/cache.py#L15-L40"), mlxLmRevision, "Models without a custom cache use a standard KVCache per layer when no maximum KV size is specified.", expandedCheckedOn),
  ],
};

// Keep the original catalog addressable for previously shared plans.
export const LLM_MEMORY_SNAPSHOT = freezeSnapshot({
  ...originalSnapshot,
  id: "llm-memory-2026-11-28-v1",
  checkedOn: expandedCheckedOn,
  models: expandedModelPresets,
  runtimes: [expandedRuntime],
  contentHash: "8afc30472ef6432683bcde6e53fb9d10e4fff2879953fc3b841198dd7c0c0fc4",
});

export const LLM_MEMORY_SNAPSHOT_HISTORY = Object.freeze([LLM_MEMORY_SNAPSHOT, originalMemorySnapshot]);
