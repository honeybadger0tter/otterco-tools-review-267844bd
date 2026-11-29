import assert from "node:assert/strict";
import test from "node:test";
import { LLM_MEMORY_SNAPSHOT, LLM_MEMORY_SNAPSHOT_HISTORY } from "../lib/compute/llm-context-memory/catalog.ts";
import { catalogHash, normalizeModelMetadata, reviewCatalog } from "./compute-llm-memory-catalog-drift.mjs";

const original = LLM_MEMORY_SNAPSHOT_HISTORY.find(({ id }) => id === "llm-memory-2026-11-27-v1");

test("the reviewed catalog is immutable, content-addressed and contains no observations", () => {
  const snapshot = LLM_MEMORY_SNAPSHOT;
  assert.match(snapshot.contentHash, /^[a-f0-9]{64}$/);
  assert.equal(snapshot.contentHash, catalogHash(snapshot));
  assert.notEqual(snapshot.contentHash, catalogHash({ ...snapshot, checkedOn: "2026-11-26" }));
  assert.ok(LLM_MEMORY_SNAPSHOT_HISTORY.includes(snapshot));
  assert.equal(original.contentHash, "0d19fe6a130fe913ff72649797d30e41b74fac918897249e7e34d54a1e8b431d");
  assert.equal(original.contentHash, catalogHash(original));
  assert.deepEqual(snapshot.observations, []);
  assert.ok(Object.isFrozen(LLM_MEMORY_SNAPSHOT_HISTORY));
  assert.ok(Object.isFrozen(snapshot.models[0].artifact.shards[0]));
  assert.ok(Object.isFrozen(snapshot.runtimes[0].evidence[0]));
});

test("the original model pins retain independent tensor and on-disk shard bytes", () => {
  assert.deepEqual(original.models.map((model) => [
    model.id, model.revision, model.artifact.tensorBytes, model.artifact.shards[0].bytes,
  ]), [
    ["llama-3-2-1b-instruct-4bit", "08231374eeacb049a0eade7922910865b8fce912", 695_242_752, 695_283_921],
    ["llama-3-2-1b-instruct-8bit", "d48cdf0a4ea22d893b7c63a99d6a693e24822795", 1_313_116_160, 1_313_157_436],
  ]);
  for (const model of original.models) {
    assert.equal(model.license.id, "llama3.2");
    assert.equal(model.trainedContext, 131_072);
    assert.deepEqual(model.layers, [{ count: 16, kvHeads: 8, keyDim: 64, valueDim: 64 }]);
    assert.equal(model.artifact.shards[0].bytes, model.artifact.tensorBytes + 8 + model.artifact.header.bytes);
    assert.match(model.artifact.header.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(model.artifact.header.storedTensorDtypes, { F16: 259, U32: 113 });
    assert.equal(model.configDtype, "bfloat16");
    assert.ok(model.evidence.every(({ url, revision }) => url.includes(revision) && revision === model.revision));
  }
});

test("the runtime records exact source pins, prefill, cache growth and metric separately", () => {
  const [runtime] = LLM_MEMORY_SNAPSHOT.runtimes;
  assert.equal(runtime.version, "0.32.2");
  assert.equal(runtime.mlxVersion, "0.32.5");
  assert.equal(runtime.prefillStep, 2048);
  assert.equal(runtime.cacheChunkTokens, 256);
  assert.equal(runtime.contextCap, undefined);
  assert.match(runtime.mlxRevision, /^[a-f0-9]{40}$/);
  assert.match(runtime.mlxLmRevision, /^[a-f0-9]{40}$/);
  assert.ok(runtime.evidence.some(({ url }) => url.endsWith("/mlx.core.get_peak_memory.html")));
  assert.ok(runtime.evidence.some(({ url }) => url.endsWith("/mlx/backend/metal/allocator.cpp#L173-L175")));
});

const synthetic = () => ({
  info: { id: "synthetic-model", sha: "a".repeat(40), cardData: { license: "synthetic" } },
  config: {
    model_type: "llama", architectures: ["LlamaForCausalLM"], quantization: { bits: 4, group_size: 64 },
    num_hidden_layers: 1, num_key_value_heads: 2, head_dim: 4, max_position_embeddings: 16, torch_dtype: "bfloat16",
  },
  index: { metadata: { total_size: 100 }, weight_map: { first: "model.safetensors", second: "model.safetensors" } },
  tree: [{ type: "file", path: "model.safetensors", size: 130, lfs: { size: 130, oid: "b".repeat(64) } }],
});

test("normalization deduplicates tensor-to-shard references and rejects incomplete or repeated inventory", () => {
  const metadata = synthetic();
  const normalized = normalizeModelMetadata(metadata);
  assert.equal(normalized.tensorCount, 2);
  assert.equal(normalized.tensorBytes, 100);
  assert.deepEqual(normalized.expectedShardIds, ["model.safetensors"]);
  assert.deepEqual(normalized.shards, [{ id: "model.safetensors", bytes: 130, lfsSha256: "b".repeat(64) }]);
  assert.throws(() => normalizeModelMetadata({ ...metadata, tree: [] }), /Missing or repeated/);
  assert.throws(() => normalizeModelMetadata({ ...metadata, tree: [...metadata.tree, ...metadata.tree] }), /Missing or repeated/);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...metadata.config, sliding_window: 4 } }), /Unsupported architecture/);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...metadata.config, quantization_config: { bits: 8, group_size: 64 } } }), /Conflicting or missing quantization/);
});

test("normalization derives missing Llama dimensions and keeps the explicit dense Qwen3 dimensions", () => {
  const metadata = synthetic();
  const inferred = { ...metadata.config, head_dim: undefined, hidden_size: 32, num_attention_heads: 8 };
  assert.deepEqual(normalizeModelMetadata({ ...metadata, config: inferred }).layers,
    [{ count: 1, kvHeads: 2, keyDim: 4, valueDim: 4 }]);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...inferred, hidden_size: 33 } }), /invalid KV dimensions/);

  const qwen = {
    ...inferred, model_type: "qwen3", architectures: ["Qwen3ForCausalLM"], use_sliding_window: false, sliding_window: 4096,
    hidden_size: 5120, num_attention_heads: 64, head_dim: 128, max_position_embeddings: 40_960,
  };
  const normalized = normalizeModelMetadata({ ...metadata, config: qwen });
  assert.equal(normalized.configuredContext, 40_960);
  assert.deepEqual(normalized.layers, [{ count: 1, kvHeads: 2, keyDim: 128, valueDim: 128 }]);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...qwen, use_sliding_window: true } }), /Unsupported architecture/);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...qwen, layer_types: ["sliding_attention"] } }), /Unsupported architecture/);
  assert.throws(() => normalizeModelMetadata({ ...metadata, config: { ...qwen, num_experts: 128 } }), /Unsupported architecture/);
});

test("the drift reader reports a quantization mismatch without requesting a weight file", async () => {
  const [model] = original.models;
  const metadata = synthetic();
  const snapshot = { ...LLM_MEMORY_SNAPSHOT, models: [model], runtimes: [] };
  snapshot.contentHash = catalogHash(snapshot);
  const urls = [];
  const result = await reviewCatalog({ snapshot, read: async (url) => {
    urls.push(url);
    if (url.includes("/revision/")) return metadata.info;
    if (url.includes("/tree/")) return metadata.tree;
    if (url.includes("expand")) return { sha: model.revision };
    if (url.endsWith("/config.json")) return { ...metadata.config, quantization: { bits: 8, group_size: 64 } };
    if (url.endsWith("/model.safetensors.index.json")) return metadata.index;
    throw new Error("Unexpected source endpoint");
  } });
  assert.ok(result.differences.some(({ field, reviewed, observed }) => field === "quantBits" && reviewed === 4 && observed === 8));
  assert.equal(urls.length, 5);
  assert.ok(urls.every((url) => !url.includes("/resolve/") && !url.endsWith(".safetensors")));
  assert.equal(result.includedWeightPayloadBytes, 0);
});
