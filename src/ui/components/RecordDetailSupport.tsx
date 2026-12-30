import { IconChevronRight } from "@tabler/icons-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { scrollElementBelowHeader } from "../lib/recordPrimitives";

type RelatedRecordTrail = {
  recordId: string;
  openGroups: string[];
  openEvidence: string[];
  originEdge: string;
};

export function rememberRelatedRecord(link: HTMLAnchorElement, originEdge: string) {
  const section = link.closest<HTMLElement>("[data-record-return-id]");
  const recordId = section?.dataset.recordReturnId;
  if (!section || !recordId) return;
  const trail: RelatedRecordTrail = {
    recordId,
    openGroups: Array.from(section.querySelectorAll<HTMLElement>("details[open][data-record-connection-group]"),
      (group) => group.dataset.recordConnectionGroup || ""),
    openEvidence: Array.from(section.querySelectorAll<HTMLElement>("[data-record-connection-id]:has(.relationship-source-evidence[open])"),
      (row) => row.dataset.recordConnectionId || ""),
    originEdge,
  };
  window.history.replaceState({ ...window.history.state, relatedRecordTrail: trail }, "");
}

export function restoreRelatedRecord(section: HTMLElement | null) {
  const trail: RelatedRecordTrail | undefined = window.history.state?.relatedRecordTrail;
  if (!section || !trail || section.dataset.recordReturnId !== trail.recordId) return;

  for (const group of section.querySelectorAll<HTMLDetailsElement>("details[data-record-connection-group]")) {
    group.open = trail.openGroups.includes(group.dataset.recordConnectionGroup || "");
  }
  let origin: HTMLAnchorElement | null = null;
  for (const row of section.querySelectorAll<HTMLElement>("[data-record-connection-id]")) {
    const edge = row.dataset.recordConnectionId;
    const evidence = row.querySelector<HTMLDetailsElement>(".relationship-source-evidence");
    if (evidence) evidence.open = trail.openEvidence.includes(edge || "");
    if (edge === trail.originEdge) origin = row.querySelector<HTMLAnchorElement>("a");
  }
  // Let route orientation restore the saved scroll position before ensuring
  // the link is visible. A record's relationships can arrive after that step.
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    if (!origin?.isConnected || section.closest("[inert]")) return;
    if (document.activeElement !== document.body && document.activeElement !== document.getElementById("workspace")) return;
    const headerBottom = document.querySelector(".site-header")?.getBoundingClientRect().bottom || 0;
    const bounds = origin.getBoundingClientRect();
    if (bounds.top < headerBottom || bounds.bottom > window.innerHeight) scrollElementBelowHeader(origin, "auto");
    origin.focus({ preventScroll: true });
  }));
}

/** Native details owns user toggles; breakpoint changes set the initial layout state. */
export function RecordRailSection(props: {
  id: string;
  title: string;
  icon: ReactNode;
  children: ReactNode;
  expandedOnDesktop?: boolean;
}) {
  const headingId = useId();
  const element = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 900px)");
    const sync = () => {
      const details = element.current;
      if (!details) return;
      const shouldOpen = Boolean(props.expandedOnDesktop) && !media.matches;
      if (!shouldOpen && details.contains(document.activeElement)) {
        details.querySelector<HTMLElement>("summary")?.focus();
      }
      // Do not mirror native toggle events into React state: delayed toggle
      // events can otherwise undo a rapid keyboard or breakpoint transition.
      details.open = shouldOpen;
    };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [props.expandedOnDesktop]);

  return (
    <details
      aria-labelledby={headingId}
      className="ca-record-rail"
      data-rail-section={props.id}
      open={props.expandedOnDesktop}
      ref={element}
    >
      <summary className="ca-record-rail__heading">
        <span aria-hidden="true" className="ca-record-rail__icon">{props.icon}</span>
        <h2 id={headingId}>{props.title}</h2>
        <IconChevronRight aria-hidden="true" className="ca-record-rail__chevron" size={18} />
      </summary>
      <div className="ca-record-rail__body">{props.children}</div>
    </details>
  );
}

/** A scroll action must not replace the hash used by the application's router. */
export function scrollToRecordSection(targetId: string): boolean {
  const target = document.getElementById(targetId);
  if (!target) return false;
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus({ preventScroll: true });
  target.scrollIntoView({
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    block: "start",
  });
  return true;
}

export function RecordJumpButton(props: {
  targetId: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      className={props.className || "ca-record-rail__jump"}
      onClick={() => scrollToRecordSection(props.targetId)}
      type="button"
    >
      {props.children}
    </button>
  );
}

export function RecordSectionNavigation(props: {
  items: Array<{ id: string; label: string }>;
}) {
  const [active, setActive] = useState("");
  const key = props.items.map((item) => item.id).join("|");

  useEffect(() => {
    const ids = key.split("|").filter(Boolean);
    setActive(ids[0] || "");
    const observer = new IntersectionObserver((entries) => {
      // The desktop overview sits beside the text and may remain sticky.
      // It is a jump destination, not the current reading position.
      const visible = entries.filter((entry) => entry.isIntersecting &&
        (entry.target.id !== "section-overview" || window.matchMedia("(max-width: 900px)").matches));
      if (visible.length) setActive(visible[0].target.id);
    }, { rootMargin: "-10% 0px -65% 0px", threshold: 0 });
    for (const id of ids) {
      const target = document.getElementById(id);
      if (target) observer.observe(target);
    }
    return () => observer.disconnect();
  }, [key]);

  if (props.items.length < 2) return null;
  return (
    <nav aria-label="Record sections" className="record-section-nav ca-record-section-nav">
      {props.items.map((item) => (
        <button
          aria-current={active === item.id ? "location" : undefined}
          className="ca-record-section-nav__item"
          key={item.id}
          onClick={() => {
            if (scrollToRecordSection(item.id)) setActive(item.id);
          }}
          type="button"
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}
