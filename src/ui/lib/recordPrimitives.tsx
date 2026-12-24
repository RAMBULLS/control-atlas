import React, { type ReactNode } from "react";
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
  } finally {
    area.remove();
    if (previousFocus instanceof HTMLElement && document.activeElement !== previousFocus) previousFocus.focus();
  }
}

export async function copyText(value: string) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Clipboard permissions can be denied in otherwise supported browsers.
    }
  }
  return copyTextWithSelection(value);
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
