import { MAX_BENCH_IMPORT_BYTES, parseBenchText, type BenchImportResult } from "./parser.ts";

export type BenchWorkerRequest =
  | { id: number; type: "parse-text"; text: string }
  | { id: number; type: "parse-file"; file: File };

export type BenchWorkerReply = { id: number; result: BenchImportResult };

export async function parseBenchRequest(message: BenchWorkerRequest): Promise<BenchWorkerReply> {
  let result: BenchImportResult;
  if (message.type === "parse-text") {
    result = parseBenchText(message.text);
  } else if (message.file.size > MAX_BENCH_IMPORT_BYTES) {
    result = { status: "error", code: "too-large" };
  } else {
    let bytes: ArrayBuffer;
    try {
      bytes = await message.file.arrayBuffer();
    } catch {
      return { id: message.id, result: { status: "error", code: "unreadable" } };
    }
    if (bytes.byteLength > MAX_BENCH_IMPORT_BYTES) return { id: message.id, result: { status: "error", code: "too-large" } };
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return { id: message.id, result: { status: "error", code: "invalid-utf8" } };
    }
    result = parseBenchText(text);
  }
  return { id: message.id, result };
}

// Keep the handler importable for unit tests without starting a worker.
const worker = globalThis as typeof globalThis & {
  importScripts?: unknown;
  postMessage?: (data: BenchWorkerReply) => void;
  onmessage?: (event: MessageEvent<BenchWorkerRequest>) => void;
};
if ("importScripts" in worker && typeof worker.postMessage === "function") {
  worker.onmessage = (event) => {
    const message = event.data;
    void parseBenchRequest(message).then(
      (reply) => worker.postMessage?.(reply),
      () => worker.postMessage?.({ id: message.id, result: { status: "error", code: "unreadable" } }),
    );
  };
}
