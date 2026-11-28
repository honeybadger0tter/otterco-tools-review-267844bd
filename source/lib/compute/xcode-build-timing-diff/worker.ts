import { MAX_TIMING_BYTES, prepareTimingInput } from "./parser.ts";
import type { ParseResult, ScanResult, TimingError } from "./parser.ts";

export type TimingWorkerRequest =
  | { id: number; type: "scan-text"; text: string }
  | { id: number; type: "scan-file"; file: File }
  | { id: number; type: "select"; blockId: number }
  | { id: number; type: "clear" };

export type TimingWorkerResponse =
  | { id: number; type: "scan"; result: ScanResult }
  | { id: number; type: "selection"; result: ParseResult }
  | { id: number; type: "cleared" };

async function readFile(file: File): Promise<string | TimingError> {
  if (file.size > MAX_TIMING_BYTES) return { status: "error", code: "too-large" };
  let data: ArrayBuffer;
  try {
    data = await file.arrayBuffer();
  } catch {
    return { status: "error", code: "unreadable" };
  }
  if (data.byteLength > MAX_TIMING_BYTES) return { status: "error", code: "too-large" };
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return { status: "error", code: "invalid-utf8" };
  }
}

export function createTimingWorkerSession(send: (response: TimingWorkerResponse) => void) {
  let revision = 0;
  let prepared: ReturnType<typeof prepareTimingInput> | undefined;

  return async (request: TimingWorkerRequest) => {
    const { id, type } = request;
    if (type === "clear") {
      revision++;
      prepared = undefined;
      send({ id, type: "cleared" });
      return;
    }
    if (type === "select") {
      const result = prepared?.select(request.blockId) ?? { status: "error", code: "invalid-selection" } as const;
      if (result.status !== "error" || result.code !== "invalid-selection") prepared = undefined;
      send({ id, type: "selection", result });
      return;
    }

    const requestRevision = ++revision;
    prepared = undefined;
    const input = type === "scan-text" ? request.text : await readFile(request.file);
    if (requestRevision !== revision) return;
    if (typeof input !== "string") {
      send({ id, type: "scan", result: input });
      return;
    }
    const data = prepareTimingInput(input);
    if (data.scan.status === "ok") prepared = data;
    send({ id, type: "scan", result: data.scan });
  };
}

// The webpack entry is a dedicated browser worker. Importing the same module for tests has no side effects.
if (typeof document === "undefined" && typeof globalThis.addEventListener === "function" && typeof globalThis.postMessage === "function") {
  const handle = createTimingWorkerSession((response) => globalThis.postMessage(response));
  globalThis.addEventListener("message", (event: MessageEvent<TimingWorkerRequest>) => { void handle(event.data); });
}
