"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ScanResult, ParseResult } from "@/lib/compute/xcode-build-timing-diff/parser";
import type { TimingWorkerRequest, TimingWorkerResponse } from "@/lib/compute/xcode-build-timing-diff/worker";
import type { TimingRows } from "@/lib/compute/xcode-build-timing-diff/model";

type Parsed = Extract<ParseResult, { status: "ok" }>;
type Blocks = Extract<ScanResult, { status: "ok" }>["blocks"];
type Failure = Extract<ParseResult | ScanResult, { status: "error" }>["code"] | "worker-failed";
export type TimingRunAttempt =
  | { phase: "idle" | "reading" }
  | { phase: "choose"; blocks: Blocks }
  | { phase: "error"; code: Failure };

export function useTimingRun() {
  const [summary, setSummary] = useState<Parsed | null>(null);
  const [attempt, setAttempt] = useState<TimingRunAttempt>({ phase: "idle" });
  const task = useRef<Worker | null>(null);
  const nextId = useRef(0);
  const terminate = useCallback(() => {
    task.current?.terminate();
    task.current = null;
  }, []);
  useEffect(() => terminate, [terminate]);

  const cancel = useCallback(() => {
    terminate();
    setAttempt({ phase: "idle" });
  }, [terminate]);

  const clear = useCallback(() => {
    cancel();
    setSummary(null);
  }, [cancel]);

  const select = useCallback((blockId: number) => {
    if (!task.current) return;
    setAttempt({ phase: "reading" });
    task.current.postMessage({ type: "select", id: ++nextId.current, blockId } satisfies TimingWorkerRequest);
  }, []);

  function ingest(input: { text: string } | { file: File }, onAccepted?: () => void) {
    terminate();
    setAttempt({ phase: "reading" });
    try {
      const worker = new Worker(new URL("../../../../../lib/compute/xcode-build-timing-diff/worker.ts", import.meta.url));
      task.current = worker;
      worker.onmessage = ({ data }: MessageEvent<TimingWorkerResponse>) => {
        if (worker !== task.current || data.id !== nextId.current || data.type === "cleared") return;
        if (data.result.status === "error") {
          setAttempt({ phase: "error", code: data.result.code });
          terminate();
        } else if (data.type === "scan" && data.result.status === "ok") {
          const { blocks } = data.result;
          if (blocks.length === 1) select(blocks[0].id);
          else setAttempt({ phase: "choose", blocks });
        } else if (data.type === "selection" && data.result.status === "ok") {
          setSummary(data.result);
          setAttempt({ phase: "idle" });
          terminate();
          onAccepted?.();
        }
      };
      const failed = (event: Event) => {
        event.preventDefault();
        if (worker === task.current) {
          setAttempt({ phase: "error", code: "worker-failed" });
          terminate();
        }
      };
      worker.onerror = failed;
      worker.onmessageerror = failed;
      const id = ++nextId.current;
      const request: TimingWorkerRequest = "text" in input ? { type: "scan-text", id, text: input.text } : { type: "scan-file", id, file: input.file };
      worker.postMessage(request);
    } catch {
      terminate();
      setAttempt({ phase: "error", code: "worker-failed" });
    }
  }

  function loadRows(rows: TimingRows) {
    cancel();
    setSummary({ status: "ok", rows, completeness: "complete", warnings: [] });
  }

  function discardSummary() {
    setSummary(null);
  }

  return { summary, attempt, clear, cancel, terminate, ingest, select, loadRows, discardSummary };
}
