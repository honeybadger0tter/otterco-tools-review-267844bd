import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { LLM_MEMORY_SNAPSHOT } from "../lib/compute/llm-context-memory/catalog.ts";

const hf = "https://huggingface.co";
const github = "https://api.github.com/repos/ml-explore";
const rawGithub = "https://raw.githubusercontent.com/ml-explore";
const modelRepositories = new Set([
  "mlx-community/Llama-3.2-1B-Instruct-4bit",
  "mlx-community/Llama-3.2-1B-Instruct-8bit",
  "mlx-community/Llama-3.2-3B-Instruct-4bit",
  "mlx-community/Llama-3.1-8B-Instruct-4bit",
  "mlx-community/Llama-3.3-70B-Instruct-4bit",
  "Qwen/Qwen3-14B-MLX-4bit",
  "Qwen/Qwen3-32B-MLX-4bit",
]);
const architectures = new Map([
  ["llama", "LlamaForCausalLM"],
  ["qwen3", "Qwen3ForCausalLM"],
]);
const code = [
  ["mlx-lm", "mlx_lm/models/llama.py", "dfb656511e6740781cd0563f7994a78b3404c199b9aebaa2fbca28a19e280891"],
  ["mlx-lm", "mlx_lm/models/qwen3.py", "7e29b7055d8e526a0ede6e2740a3038ad24d0cef6a1abb446c411d3fbd0efa2d"],
  ["mlx-lm", "mlx_lm/models/cache.py", "c96cb169fd5e0ec4584a162dd61dc62ab08ccdca03a9850f8a491ce6809145e6"],
  ["mlx-lm", "mlx_lm/generate.py", "9d46803799f99d6fc7c35fff2d4357c79b1a25ae98cc63efeaaebeb50a7b5f33"],
  ["mlx-lm", "pyproject.toml", "b270e956785f7ac4a11cf69c8b2f67a65eeb66c770a642cf04412396d5f8bc22"],
  ["mlx", "python/src/memory.cpp", "3ecb0d07fa97c220419c8f6c2019ace301abedb8fc9eacc629fd3d00f6809c5f"],
  ["mlx", "mlx/backend/metal/allocator.cpp", "a4311f65b4568d2a5fee40fd4943c47900cc988091e54f76a9188e72a05767da"],
];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function catalogHash(snapshot) {
  const payload = { ...snapshot };
  delete payload.contentHash;
  return sha256(JSON.stringify(payload));
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0;
}

export function normalizeModelMetadata({ info, config, index, tree }) {
  const architecture = architectures.get(config.model_type);
  const qwenWindowDisabled = config.model_type === "qwen3" && config.use_sliding_window === false;
  const sliding = config.use_sliding_window === true
    || (config.sliding_window != null && !qwenWindowDisabled);
  if (!architecture || config.architectures?.length !== 1 || config.architectures[0] !== architecture
    || sliding || config.layer_types != null || config.vision_config != null || config.num_experts != null
    || config.num_local_experts != null) {
    throw new Error("Unsupported architecture in the reviewed configuration");
  }
  const canInferHeadDim = config.model_type === "llama" && positiveInteger(config.hidden_size) && positiveInteger(config.num_attention_heads);
  const headDim = config.head_dim ?? (canInferHeadDim ? config.hidden_size / config.num_attention_heads : null);
  if (![config.num_hidden_layers, config.num_key_value_heads, headDim].every(positiveInteger)) {
    throw new Error("Missing or invalid KV dimensions in the reviewed configuration");
  }
  const quantization = config.quantization;
  const alias = config.quantization_config;
  if (!quantization || (alias && (alias.bits !== quantization.bits || alias.group_size !== quantization.group_size))) {
    throw new Error("Conflicting or missing quantization in the reviewed configuration");
  }
  const expectedShardIds = [...new Set(Object.values(index.weight_map ?? {}))].sort();
  if (!expectedShardIds.length || !expectedShardIds.every((id) => /^model(?:-\d{5}-of-\d{5})?\.safetensors$/.test(id))) {
    throw new Error("Missing or invalid selected Safetensors shards");
  }
  const tensorBytes = index.metadata?.total_size;
  if (!positiveInteger(tensorBytes)) throw new Error("Missing or invalid indexed tensor bytes");
  const shards = expectedShardIds.map((id) => {
    const matches = tree.filter(({ path }) => path === id);
    if (matches.length !== 1) throw new Error("Missing or repeated selected shard in pinned inventory");
    const item = matches[0];
    if (item.type !== "file" || item.size !== item.lfs?.size || !positiveInteger(item.size)
      || !/^[a-f0-9]{64}$/.test(item.lfs.oid)) throw new Error("Unverified bytes or content ID in pinned shard inventory");
    return { id, bytes: item.size, lfsSha256: item.lfs.oid };
  });
  return {
    repository: info.id,
    revision: info.sha,
    licenseId: info.cardData?.license,
    quantBits: quantization.bits,
    groupSize: quantization.group_size,
    configDtype: config.torch_dtype,
    configuredContext: config.max_position_embeddings,
    layers: [{ count: config.num_hidden_layers, kvHeads: config.num_key_value_heads, keyDim: headDim, valueDim: headDim }],
    tensorCount: Object.keys(index.weight_map).length,
    tensorBytes,
    expectedShardIds,
    shards,
  };
}

function compare(differences, record, field, expected, observed) {
  if (JSON.stringify(expected) !== JSON.stringify(observed)) {
    differences.push({ record, field, reviewed: expected ?? null, observed: observed ?? null });
  }
}

async function readMetadata(url, type = "json") {
  // All call sites use an allowlisted metadata or source-code endpoint. No weight URL is opened.
  const response = await fetch(url, {
    headers: { "User-Agent": "OtterCo read-only LLM catalog review" },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok || !response.body) throw new Error(`Metadata source failed (${response.status}): ${url}`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024 * 1024) {
      await reader.cancel();
      throw new Error("Metadata source exceeded one MiB");
    }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  return type === "bytes" ? bytes : JSON.parse(bytes.toString("utf8"));
}

async function checkModel(model, read) {
  const { repository, revision } = model;
  if (!modelRepositories.has(repository) || !/^[a-f0-9]{40}$/.test(revision)) {
    throw new Error("Unexpected public model or revision");
  }
  const api = `${hf}/api/models/${repository}`;
  const files = `${hf}/${repository}/raw/${revision}`;
  const [info, config, index, tree, latest] = await Promise.all([
    read(`${api}/revision/${revision}`), read(`${files}/config.json`), read(`${files}/model.safetensors.index.json`),
    read(`${api}/tree/${revision}?recursive=true`), read(`${api}?expand[]=sha`),
  ]);
  const observations = normalizeModelMetadata({ info, config, index, tree });
  const { artifact } = model;
  const expected = {
    ...model,
    licenseId: model.license.id,
    ...artifact,
    configuredContext: model.configuredContext ?? model.trainedContext,
    tensorCount: artifact.tensorCount ?? artifact.header?.tensorCount,
  };
  const differences = [];
  for (const field of Object.keys(observations)) compare(differences, model.id, field, expected[field], observations[field]);
  if (config.model_type === "qwen3") {
    const card = await read(`${files}/README.md`, "bytes");
    const nativeContext = /^- Context Length: ([\d,]+) natively\b/m.exec(card.toString("utf8"));
    compare(differences, model.id, "native context on the pinned model card", model.trainedContext,
      nativeContext ? Number(nativeContext[1].replaceAll(",", "")) : undefined);
  }
  const [shard] = observations.shards;
  if (artifact.header && observations.shards.length === 1) {
    compare(differences, model.id, "header bytes inferred from verified file and tensor sizes", artifact.header.bytes,
      shard.bytes - observations.tensorBytes - 8);
  }
  const candidate = latest.sha !== revision ? { preset: model.id, pinned: revision, candidate: latest.sha ?? null } : null;
  return { differences, candidate };
}

async function checkRuntime(runtime, read) {
  const revisions = { "mlx-lm": runtime.mlxLmRevision, mlx: runtime.mlxRevision };
  const versions = { "mlx-lm": runtime.version, mlx: runtime.mlxVersion };
  if (!Object.values(revisions).every((revision) => /^[a-f0-9]{40}$/.test(revision))
    || !Object.values(versions).every((version) => /^\d+\.\d+\.\d+$/.test(version))) throw new Error("Invalid runtime pin");
  const tagged = await Promise.all(Object.keys(versions).map(async (project) => {
    const tag = `v${versions[project]}`;
    const [revision, latest] = await Promise.all([read(`${github}/${project}/commits/${tag}`), read(`${github}/${project}/releases/latest`)]);
    return { project, tag, revision: revision.sha, latest: latest.tag_name };
  }));
  const hashes = await Promise.all(code.map(async ([project, file, expected]) => {
    const observed = sha256(await read(`${rawGithub}/${project}/${revisions[project]}/${file}`, "bytes"));
    return { field: `${project}/${file} SHA-256`, expected, observed };
  }));
  const differences = [];
  for (const row of tagged) compare(differences, runtime.id, `tag ${row.project}/${row.tag}`, revisions[row.project], row.revision);
  for (const row of hashes) compare(differences, runtime.id, row.field, row.expected, row.observed);
  const candidates = tagged.filter(({ tag, latest }) => tag !== latest).map(({ project, tag, latest }) => ({ project, pinned: tag, candidate: latest }));
  return { differences, candidates };
}

export async function reviewCatalog({ snapshot = LLM_MEMORY_SNAPSHOT, read = readMetadata } = {}) {
  const [models, runtimes] = await Promise.all([
    Promise.all(snapshot.models.map((model) => checkModel(model, read))),
    Promise.all(snapshot.runtimes.map((runtime) => checkRuntime(runtime, read))),
  ]);
  const differences = [...models.flatMap((model) => model.differences), ...runtimes.flatMap((runtime) => runtime.differences)];
  compare(differences, snapshot.id, "snapshot SHA-256", snapshot.contentHash, catalogHash(snapshot));
  return {
    snapshot: snapshot.id,
    differences,
    sourceCandidates: [...models.flatMap(({ candidate }) => candidate ? [candidate] : []), ...runtimes.flatMap((runtime) => runtime.candidates)],
    includedWeightPayloadBytes: 0,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await reviewCatalog();
    console.log(JSON.stringify(result, null, 2));
    if (result.differences.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
