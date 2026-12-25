import { useEffect, useState } from "react";
import { IconLink, IconApps, IconDatabase, IconDeviceMobile, IconDeviceDesktop, IconCode, IconNetwork, IconFileText, IconCompass, IconCloud, IconTool } from "@tabler/icons-react";
import { pulseEventTopic, pulseLegacyScopeLabel } from "../../shared/pulse-topics.mjs";
import { SITE_COPY } from "../../shared/site-copy.mjs";
import { restoreSavedRouteFocus } from "../lib/routeOrientation";
import { CategoryButtons } from "../components/CategoryButtons";
import { AppLink, type AppNavigate } from "../components/AppLink";
import { MissionPage, MissionPageHeader } from "../lib/pagePrimitives";
import type { ViewState } from "../lib/viewState";
type BriefingEvent = {
  id: string;
  date: string;
  date_kind: string;
  title: string;
  summary: string;
  category: string;
  topic?: string;
  subject: {
    kind: string;
    id: string;
    name: string;
  };
  destination: {
    view: ViewState["view"];
    patch: Partial<ViewState>;
    label: string;
    href: string;
  };
  download?: {
    href: string;
    label: string;
  };
  benchmark_targets?: Array<{ view: ViewState["view"]; patch: Partial<ViewState>; label: string }>;
};
type Briefing = {
  schema_version: string;
  briefing: BriefingEvent[];
  briefing_history?: {
    earliest_retained_date: string | null;
    latest_retained_date: string | null;
    omitted_eligible_updates: number;
    complete_publisher_history: false;
  };
};
const dateLabel = (day: string) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
let cachedBriefing: Briefing | null = null;
function technologyIcon(category: string) {
  const Icon = category === "Databases" ? IconDatabase : category === "Mobility" ? IconDeviceMobile
    : category === "Operating systems" ? IconDeviceDesktop
      : category === "Control Atlas" ? IconCompass : category === "Networks" ? IconNetwork
        : category === "Applications" ? IconCode : category === "Cloud" ? IconCloud
          : category === "Tools" ? IconTool : IconFileText;
  return <Icon size={17} aria-hidden="true" />;
}
export function PulsePage({ state, onNavigate }: {
  state: Extract<ViewState, {
    view: "pulse";
  }>;
  onNavigate: AppNavigate;
}) {
  const [data, setData] = useState<Briefing | null>(cachedBriefing);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (cachedBriefing && !attempt)
      return;
    const controller = new AbortController();
    setFailed(false);
    fetch("./data/generated/pulse.json", { signal: controller.signal })
      .then(response => {
        if (!response.ok)
          throw new Error("Pulse unavailable");
        return response.json();
      })
      .then(value => {
        if (value.schema_version !== "1.0" || !Array.isArray(value.briefing))
          throw new Error("Pulse unavailable");
        if (!controller.signal.aborted) {
          cachedBriefing = value;
          setData(value);
        }
      }).catch(() => {
        if (!controller.signal.aborted)
          setFailed(true);
      });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    if (!data)
      return;
    const frame = requestAnimationFrame(restoreSavedRouteFocus);
    return () => cancelAnimationFrame(frame);
  }, [data, state]);
  return <PulseBriefingView state={state} onNavigate={onNavigate} data={data} failed={failed} onRetry={() => setAttempt(value => value + 1)} />;
}

export function PulseBriefingView({ state, onNavigate, data, failed, onRetry }: {
  state: Extract<ViewState, { view: "pulse" }>;
  onNavigate: AppNavigate;
  data: Briefing | null;
  failed: boolean;
  onRetry: () => void;
}) {
  const events = data?.briefing ?? [];
  const categories = [...new Set(events.map(event => pulseEventTopic(event)))].sort();
  const legacyScope = Boolean(state.category && !categories.includes(state.category) &&
    events.some(event => event.category === state.category));
  const matches = events.filter(event => (!state.category ||
    (legacyScope ? event.category === state.category : pulseEventTopic(event) === state.category)) &&
    (!state.event || event.id === state.event));
  const page = Math.max(1, Math.min(Math.ceil(matches.length / 40) || 1, Number(state.page) || 1));
  const visible = matches.slice(0, page * 40);
  const dates = [...new Set(visible.map(event => event.date))];
  return <MissionPage className="pulse-page" maxWidth="workspace">
    <MissionPageHeader primary title="Pulse" summary={SITE_COPY.routes.pulse.purpose} />
    <CategoryButtons
      label="Pulse categories"
      selected={state.event ? "event:" + state.event : state.category}
      onNavigate={onNavigate}
      items={[{ value: "", label: "All", view: "pulse", icon: <IconApps size={17} aria-hidden="true" /> },
      ...categories.map(category => ({ value: category, label: category, view: "pulse" as const, patch: { category }, icon: technologyIcon(category), id: "pulse-category-" + encodeURIComponent(category) })),
      ...(legacyScope ? [{ value: state.category, label: `${pulseLegacyScopeLabel(state.category)} only`, view: "pulse" as const,
        patch: { category: state.category }, icon: technologyIcon(pulseEventTopic(matches[0])),
        id: "pulse-category-" + encodeURIComponent(state.category) }] : [])]} />
    {failed ? <section role="alert"><h2>Pulse could not load</h2><button type="button" onClick={onRetry}>Try again</button><AppLink onNavigate={onNavigate} view="sources">Open Sources</AppLink></section>
      : !data ? <p role="status">Loading Pulse…</p>
        : !matches.length ? <section><h2>{state.event ? "This update is not in the retained history" : state.category ? `No ${state.category} updates in this period` : "No updates in this period"}</h2><AppLink onNavigate={onNavigate} view="pulse">Show all updates</AppLink></section>
          : <div className="pulse-dates">{dates.map(day => <section className="pulse-date" key={day} aria-label={dateLabel(day)}>
            <h2><time dateTime={day}>{dateLabel(day)}</time></h2>
            <ul>{visible.filter(event => event.date === day).map(event => <li key={event.id} id={`pulse-${event.id}`}>
              <h3>{event.title}</h3>
              {event.summary ? <p>{event.summary}</p> : null}
              <div className="pulse-links">
                {!(state.event === event.id && (event.benchmark_targets?.length || 0) > 1)
                  ? <AppLink onNavigate={onNavigate} view={event.destination.view} patch={event.destination.patch}>{event.destination.label}</AppLink> : null}
                {event.download ? <a href={event.download.href}>{event.download.label}</a> : null}
                <AppLink
                  onNavigate={onNavigate}
                  view="pulse"
                  patch={{ event: event.id }}
                  aria-label={`Link to ${event.title}`}><IconLink aria-hidden="true" size={17} /></AppLink>
              </div>
              {state.event === event.id && (event.benchmark_targets?.length || 0) > 1 ? <section aria-label="Included guides">
                <h4>Included guides</h4>
                <ul>{event.benchmark_targets!.map(target => <li key={JSON.stringify(target.patch)}>
                  <AppLink onNavigate={onNavigate} view={target.view} patch={target.patch}>{target.label}</AppLink>
                </li>)}</ul>
              </section> : null}
            </li>)}</ul>
          </section>)}</div>}
    {visible.length < matches.length ? <nav aria-label="Pulse history" className="pulse-history-navigation">
      <AppLink key={page} onNavigate={onNavigate} view="pulse" patch={{ category: state.category, page: String(page + 1) }}>Show earlier updates</AppLink>
    </nav> : null}
    {data?.briefing_history && data.briefing_history.omitted_eligible_updates > 0 ? <p className="pulse-history-boundary">
      Retained updates dated {dateLabel(data.briefing_history.earliest_retained_date!)} to {dateLabel(data.briefing_history.latest_retained_date!)}.
      {" "}<AppLink onNavigate={onNavigate} view="sources">Browse original publications</AppLink>
    </p> : null}
  </MissionPage>;
}
