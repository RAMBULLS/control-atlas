import "../../../styles/home-entry.css";
import { renderSignalCover } from '../../shared/signal-cover.mjs';
import { connectSignalCover } from '../../shared/signal-cover-controller';
import { ATLAS_BRAND_SIGNALS, ATLAS_SCOPE_METRICS } from '../../shared/atlas-presentation';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { IconSearch } from "@tabler/icons-react";
import { HOME_SURFACE, homeAreaLabel } from "../../shared/home-surface";
import { HOME_CONTENT } from "../../shared/home-content.mjs";
import { AppLink, type AppNavigate } from "../components/AppLink";
import { connectHomeDisclosure, rememberHomeArea, selectedHomeArea } from "../lib/homeDisclosure";
import { getNavigationKey } from "../lib/routeOrientation";
export function HomePage({ onNavigate, onOpenSearch }: {
  onNavigate: AppNavigate;
  onOpenSearch: () => void;
}) {
  const coverRef=useRef<HTMLDivElement>(null);
  // Own focus and shortcuts before the first visible frame after navigation.
  useLayoutEffect(()=>{
    const container=coverRef.current;
    if(!container)return;
    if(!container.querySelector('[data-signal-cover]'))container.innerHTML=renderSignalCover({metrics:ATLAS_SCOPE_METRICS,signals:ATLAS_BRAND_SIGNALS,sourceDate:globalThis.__SIGNAL_COVER_SOURCE_DATE__});
    return connectSignalCover(container.querySelector<HTMLElement>('[data-signal-cover]'));
  },[]);
  const navigationKey = getNavigationKey();
  const [selection, updateSelection] = useState(() => ({ key: navigationKey, value: selectedHomeArea(navigationKey) }));
  const selected = selection.key === navigationKey ? selection.value : selectedHomeArea(navigationKey);
  const setSelected = (value: string) => {
    rememberHomeArea(navigationKey, value);
    updateSelection({ key: navigationKey, value });
  };
  const topicsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => topicsRef.current ? connectHomeDisclosure(topicsRef.current) : undefined, []);
  const area = HOME_SURFACE.map.areas.find(item => item.id === selected);
  const name = area ? homeAreaLabel(area.name.lines) : undefined;
  return <><div ref={coverRef} dangerouslySetInnerHTML={{__html:renderSignalCover({metrics:ATLAS_SCOPE_METRICS,signals:ATLAS_BRAND_SIGNALS,sourceDate:globalThis.__SIGNAL_COVER_SOURCE_DATE__})}}/><section className="home-entry home-curated" data-visual-identity="universal-front-door" aria-labelledby="home-title">
    <div className="home-wrap">
      <div className="home-heading">
        <h1 id="home-title">{HOME_CONTENT.headlineLead} <span>{HOME_CONTENT.headlineSignal}</span></h1>
        <div>
          <form
            className="home-search"
            role="search"
            aria-label="Search the Library"
            onSubmit={event => {
              event.preventDefault();
              const query = String(new FormData(event.currentTarget).get("query") || "").trim();
              if (query)
                onNavigate("search", { query }, true);
              else
                onOpenSearch();
            }}>
            <IconSearch size={20} aria-hidden="true" /><input
              aria-label="Search Control Atlas"
              name="query"
              placeholder="ID, title or technology"
              type="search" /><button type="submit">Search</button>
          </form>
          <div className="examples">Try <AppLink onNavigate={onNavigate} view="search" patch={{ query: "AC-2" }}>AC-2</AppLink><AppLink onNavigate={onNavigate} view="search" patch={{ query: "MySQL" }}>MySQL</AppLink><AppLink onNavigate={onNavigate} view="commons" patch={{ query: "STIG" }}>STIG tools</AppLink></div>
        </div>
      </div>
      <section className="home-cartography" aria-label="Atlas preview">
        <div className="home-map-stage home-map">
          <svg
            role="group"
            aria-label="Atlas topics"
            viewBox={HOME_SURFACE.map.viewBox}
            preserveAspectRatio="xMidYMid meet">
            <path className="home-map__coast" d={HOME_SURFACE.map.coast} />
            {HOME_SURFACE.map.areas.map(item => <g
              key={item.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected === item.id}
              aria-label={`Select ${homeAreaLabel(item.name.lines)}`}
              onClick={() => setSelected(item.id)}
              onKeyDown={event => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  setSelected(item.id);
                }
              }}
              style={{ "--home-area": `var(${item.token}-on-dark)` } as CSSProperties}>
              <path className={`home-map__area${selected === item.id ? " is-selected" : ""}`} d={item.d} />
              <text className="home-map__name" x={item.name.x} y={item.name.y}>{item.name.lines.map((line, index) => <tspan key={line} x={item.name.x} dy={index ? 34 : 0}>{line}</tspan>)}</text>
            </g>)}
            {HOME_SURFACE.map.landmarks.map(item => <g className="home-map__landmark" key={item.id} aria-hidden="true"><circle className="home-map__point" cx={item.x} cy={item.y} r={6} /><text className="home-map__alias" x={item.x + 16} y={item.y + 8}>{item.alias}</text></g>)}
          </svg>
          <div className="home-map-inspector" aria-live="polite"><div><h2>{name || "Atlas"}</h2><p>{name ? `Explore publications about ${name.toLowerCase()}.` : "Select a topic to explore related publications."}</p></div><AppLink
            aria-label={name ? `Open ${name}` : "Open the Atlas"}
            onNavigate={onNavigate}
            view="atlas-map"
            patch={selected ? { atlasLimb: selected } : {}}>{name ? `Open ${name}` : "Open the Atlas"} →</AppLink><button type="button" onClick={() => setSelected("")} disabled={!selected}>Reset map</button></div>
        </div>
        <details className="home-topic-list" data-home-topics ref={topicsRef}><summary>Browse Atlas topics</summary><nav aria-label="Atlas topics">{HOME_SURFACE.topics.map(topic => <AppLink
          key={topic.id}
          id={`home-topic-${topic.id}`}
          tabIndex={0}
          data-route-return-focus
          onNavigate={onNavigate}
          view="atlas-map"
          patch={{ atlasJourney: topic.id }}>{topic.label}</AppLink>)}</nav></details>
      </section>
      <div className="home-editorial">
        <section aria-labelledby="home-pulse-heading"><div className="home-section-heading"><h2 id="home-pulse-heading">Pulse</h2><AppLink onNavigate={onNavigate} view="pulse">All updates →</AppLink></div>
          {HOME_SURFACE.pulse.changes.length ? <ol className="home-briefing">{HOME_SURFACE.pulse.changes.map(change => <li key={change.id}><time dateTime={change.date}>{change.dateLabel}</time><div><strong>{change.title}</strong><div className="home-briefing-actions"><AppLink onNavigate={onNavigate} view={change.view as any} patch={change.patch as any}>{change.linkLabel}</AppLink>{change.download ? <a href={change.download.href}>{change.download.label}</a> : null}</div></div></li>)}</ol> : <p>{HOME_CONTENT.pulse.quiet}</p>}
        </section>
        <aside className="home-resource-feature"><h2>Resources</h2><p>Checklist viewers, automated checks and practitioner communities.</p><AppLink onNavigate={onNavigate} view="commons">Find your resources →</AppLink></aside>
      </div>
    </div>
  </section></>;
}
