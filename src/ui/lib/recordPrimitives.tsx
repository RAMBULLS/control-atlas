import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { displayNameFor } from "../../app/display-names.mjs";

function copyTextWithSelection(value: string) {
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  const previousFocus = document.activeElement;
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
    if (previousFocus instanceof HTMLElement && document.activeElement !== previousFocus) previousFocus.focus({ preventScroll: true });
  }
}

export async function copyText(value: string) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // A browser may block the async API while allowing a user-initiated copy.
  }
  return copyTextWithSelection(value);
}

/** Keep a blocked copy visible until the reader retries or leaves this item. */
export function useCopyFeedback(identity: string) {
  const [result, setResult] = useState<{ identity: string; copied: boolean } | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    if (!result?.copied) return;
    const timer = window.setTimeout(() => setResult(null), 1800);
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy(value: string) {
    const request = ++latest.current;
    const copied = await copyText(value);
    if (request === latest.current) setResult({ identity, copied });
  }
  const current = result?.identity === identity ? result : null;
  return { copy, copied: current?.copied === true, failed: current?.copied === false };
}

export function formatRelationshipLabel(edge: any) {
  return displayNameFor("relationship_type", edge.relationship_type);
}

export function Badge(props: {
  children: ReactNode;
  tone?: "default" | "info" | "warning" | "success" | "applicability";
}) {
  return (
    <span className={`badge tone-${props.tone || "default"}`}>
      {props.children}
    </span>
  );
}

export function scrollElementBelowHeader(
  element: HTMLElement,
  behavior: "auto" | "smooth" = "smooth",
) {
  const header = document.querySelector<HTMLElement>(".site-header:not([hidden])");
  const safeOffset = (header?.getBoundingClientRect().height || 0) + 12;
  window.scrollTo({
    behavior,
    top: Math.max(
      0,
      window.scrollY + element.getBoundingClientRect().top - safeOffset,
    ),
  });
}
