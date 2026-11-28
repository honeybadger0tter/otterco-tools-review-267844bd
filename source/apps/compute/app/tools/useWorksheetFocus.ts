"use client";

import { useLayoutEffect, useRef, type RefObject } from "react";

type FocusRequest =
  | { input: "A" | "B" }
  | { origin: Element | null; waitForPair: boolean };

export function useWorksheetFocus(
  fieldA: RefObject<HTMLTextAreaElement | null>,
  fieldB: RefObject<HTMLTextAreaElement | null>,
  pairReady = false,
) {
  const result = useRef<HTMLHeadingElement>(null);
  const pending = useRef<FocusRequest | null>(null);

  useLayoutEffect(() => {
    const request = pending.current;
    if (!request) return;
    if ("input" in request) {
      const field = (request.input === "A" ? fieldA : fieldB).current;
      if (!field) return;
      pending.current = null;
      field.focus();
      return;
    }
    const heading = result.current;
    if (!heading || request.waitForPair && !pairReady) return;
    pending.current = null;
    const active = document.activeElement;
    if (active !== request.origin && active !== document.body && active !== heading) return;
    heading.focus({ preventScroll: true });
    heading.closest(".tool-result-card")?.scrollIntoView({ block: "start" });
  });

  return {
    result,
    focusInput(side: "A" | "B") {
      pending.current = { input: side };
    },
    showResult(origin = document.activeElement, waitForPair = false) {
      pending.current = { origin, waitForPair };
    },
  };
}
