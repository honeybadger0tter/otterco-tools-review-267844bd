"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BenchImportResult } from "@/lib/compute/mac-llm-benchmark-compare/parser";
import type { BenchWorkerReply, BenchWorkerRequest } from "@/lib/compute/mac-llm-benchmark-compare/worker";

type AcceptedImport = Extract<BenchImportResult, { status: "ok" }>;
type ImportAttempt = { phase: "idle" | "loading" | "unavailable" } | { phase: "rejected"; result: BenchImportResult };

export function useBenchImport() {
  const [accepted, setAccepted] = useState<AcceptedImport | null>(null);
  const [attempt, setAttempt] = useState<ImportAttempt>({ phase: "idle" });
  const active = useRef<Worker | null>(null);
  const requestId = useRef(0);
  const terminate = useCallback(() => {
    active.current?.terminate();
    active.current = null;
  }, []);
  const cancel = useCallback(() => {
    terminate();
    setAttempt({ phase: "idle" });
  }, [terminate]);
  const clear = useCallback(() => {
    cancel();
    setAccepted(null);
  }, [cancel]);
  useEffect(() => terminate, [terminate]);

  function read(input: { text: string } | { file: File }, onAccepted: () => void) {
    terminate();
    setAttempt({ phase: "loading" });
    try {
      const worker = new Worker(new URL("../../../../../lib/compute/mac-llm-benchmark-compare/worker.ts", import.meta.url));
      active.current = worker;
      worker.onmessage = ({ data }: MessageEvent<BenchWorkerReply>) => {
        if (active.current !== worker || data.id !== requestId.current) return;
        terminate();
        const result = data.result;
        if (result.status === "ok" && result.rows.length > 0) {
          setAccepted(result);
          setAttempt({ phase: "idle" });
          onAccepted();
        } else {
          setAttempt({ phase: "rejected", result });
        }
      };
      const unavailable = (event: Event) => {
        event.preventDefault();
        if (active.current !== worker) return;
        terminate();
        setAttempt({ phase: "unavailable" });
      };
      worker.onerror = unavailable;
      worker.onmessageerror = unavailable;
      const id = ++requestId.current;
      const message: BenchWorkerRequest = "text" in input ? { id, type: "parse-text", text: input.text } : { id, type: "parse-file", file: input.file };
      worker.postMessage(message);
    } catch {
      terminate();
      setAttempt({ phase: "unavailable" });
    }
  }

  return { accepted, attempt, read, cancel, clear, terminate };
}
