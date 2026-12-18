import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { IconShieldCheck, IconAdjustments, IconLayersIntersect, IconEye, IconRadar, IconCompass, IconLock, IconBooks, IconApps, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { LIBRARY_COLLECTIONS, packEntranceTerms } from "../../shared/library-entrance.mjs";
import { CategoryButtons } from "./CategoryButtons";
import type { ViewState } from "../lib/viewState";
import { AppLink, type AppNavigate } from "./AppLink";
import { getNavigationKey, restoreSavedRouteFocus } from "../lib/routeOrientation";
import { matchingLibraryReferenceDestinations } from "../lib/searchDestinations.mjs";
const icons = [IconAdjustments, IconShieldCheck, IconLayersIntersect, IconEye, IconRadar, IconCompass, IconLock, IconBooks];
const accents = ['var(--lsm-relay)', 'var(--ca-area-compliance)', 'var(--lsm-orange)', 'var(--ca-area-assessment)', 'var(--ca-area-risk)', 'var(--ca-area-architecture)', 'var(--ca-area-threats-defense)', 'var(--ca-text-muted)'];
const rememberedTurns = new Map<number, { seed: number; turn: number }>();
function arrivalFor(key: number) {
  let arrival = rememberedTurns.get(key);
  if (!arrival) {
    arrival = { seed: Math.floor(Math.random() * 0x7fffffff), turn: 0 };
    rememberedTurns.set(key, arrival);
  }
  return arrival;
}
declare global {
  var __LIBRARY_REFERENCE_DESTINATIONS__: Array<{
    name: string;
    href: string;
  }> | undefined;
}
type Props = {
  catalogs: Array<any>;
  projection: any;
  category: string;
  hidden: boolean;
  state: Extract<ViewState, {
    view: "search";
  }>;
  references: Array<{
    id: string;
    name: string;
  }>;
  onNavigate: AppNavigate;
};
export function LibraryEntrance({ catalogs, projection, category, hidden, state, references, onNavigate }: Props) {
  const [paused, setPaused] = useState(false), [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false), [reduced, setReduced] = useState(true);
  const engaged = hovered || focused;
  const publisherReferences = matchingLibraryReferenceDestinations(state.query, globalThis.__LIBRARY_REFERENCE_DESTINATIONS__ ?? []);
  const referenceQuery = state.query.trim().toLowerCase();
  const navigationKey = typeof window === "undefined" ? -1 : getNavigationKey();
  const [rotation, setRotation] = useState(() => ({ key: navigationKey, ...arrivalFor(navigationKey) }));
  const arrival = rotation.key === navigationKey ? rotation : arrivalFor(navigationKey);
  const turn = arrival.seed + arrival.turn;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const fieldRef = useRef<HTMLElement>(null);
  useEffect(() => { const media = window.matchMedia('(prefers-reduced-motion: reduce)'), update = () => setReduced(media.matches); update(); media.addEventListener('change', update); return () => media.removeEventListener('change', update); }, []);
  useEffect(() => {
    const element = fieldRef.current;
    if (!element)
      return;
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hidden, category, projection?.terms?.length]);
  useEffect(() => {
    if (paused || engaged || reduced || hidden || category)
      return;
    const timer = window.setInterval(() => {
      const previous = arrivalFor(navigationKey);
      const next = { seed: previous.seed, turn: previous.turn + 1 };
      rememberedTurns.set(navigationKey, next);
      setRotation({ key: navigationKey, ...next });
    }, 18000);
    return () => window.clearInterval(timer);
  }, [paused, engaged, reduced, hidden, category, navigationKey, turn]);
  const terms = useMemo(() => {
    if (!size.width || typeof document === "undefined") return [];
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    const family = fieldRef.current ? getComputedStyle(fieldRef.current).getPropertyValue('--ca-font-display') : 'Oswald';
    return packEntranceTerms(projection?.terms || [], turn, size.width, size.height, (label: string, fontSize: number) => {
      if (!context)
        return label.length * fontSize * .55;
      context.font = `500 ${fontSize}px ${family}`;
      return context.measureText(label).width;
    });
  }, [projection, turn, size.width, size.height]);
  // The measured links commit after the directory and route-ready marker.
  // Retry only through the shared cancellation guard, so a late fit cannot steal focus.
  useEffect(() => {
    const frame = requestAnimationFrame(restoreSavedRouteFocus);
    return () => cancelAnimationFrame(frame);
  }, [terms, navigationKey]);
  const groups = useMemo(() => {
    const known = new Set(LIBRARY_COLLECTIONS.flatMap((g: any) => g.ids));
    return LIBRARY_COLLECTIONS.map((g: any) => ({ ...g, catalogs: [...g.ids.map((id: string) => catalogs.find(c => c.id === id)).filter(Boolean), ...(g.id === 'references' ? catalogs.filter(c => !known.has(c.id) || ['fips-199', 'nist-800-53b'].includes(c.id)) : [])] })).map((g: any) => ({ ...g, catalogs: g.id !== 'references' || !referenceQuery ? g.catalogs : g.catalogs.filter((c: any) => c.name.toLowerCase().includes(referenceQuery) || (/^fisma(?: references?)?$/.test(referenceQuery) && ['fips-199', 'nist-800-53b'].includes(c.id))) })).filter((g: any) => (!category || category === g.id) && (g.catalogs.length || (g.id === 'references' && (references.length || publisherReferences.length))));
  }, [catalogs, category, referenceQuery, references.length, publisherReferences.length]);
  return <>
    <CategoryButtons
      label="Library categories"
      selected={category}
      onNavigate={onNavigate}
      items={[
        { value: '', label: 'All', view: 'search', patch: { ...state, collection: '' }, icon: <IconApps size={17} aria-hidden="true" />, id: 'library-category-all' },
        ...LIBRARY_COLLECTIONS.map((g: any, i: number) => { const Icon = icons[i]; return { value: g.id, label: g.name, view: 'search' as const, patch: { ...state, collection: g.id }, id: 'library-category-' + g.id, icon: <Icon size={17} aria-hidden="true" /> }; })
      ]} />
    {!hidden && !category && projection?.terms?.length > 0 ? <section
      ref={fieldRef}
      className="library-constellation"
      aria-label="Explore Library terms"
      data-paused={paused || engaged || reduced}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={e => {
        if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
          setFocused(false);
      }}
      onTouchStart={e => {
        if (!(e.target instanceof Element) || !e.target.closest('.library-motion-control'))
          setPaused(true);
      }}>
      <svg
        className="library-orbits"
        viewBox="0 0 1100 320"
        preserveAspectRatio="none"
        aria-hidden="true"><ellipse cx="550" cy="160" rx="475" ry="125" /><ellipse cx="550" cy="160" rx="330" ry="145" transform="rotate(-9 550 160)" /><path
          d="M35 240Q410 28 1065 112M110 60Q760 302 1060 264M550 137v46m-23-23h46M40 160h18m984 0h18" /><path className="library-orbit-warm" d="M75 205Q140 152 235 123" /></svg>
      <p className="visually-hidden">Terms open Library content. The lines are decorative and do not represent mappings.</p>
      {terms.map((term: any, i: number) => <AppLink
        key={term.identity}
        id={'library-term-' + encodeURIComponent(term.identity)}
        data-route-return-focus
        className="library-star"
        aria-label={term.context}
        title={term.context}
        onNavigate={onNavigate}
        view={term.view}
        patch={term.patch}
        style={{ left: term.x, top: term.y, width: term.w, height: term.h, '--term-size': term.fontSize + 'px', '--term-delay': (i * -2.3) + 's' } as CSSProperties}><span>{term.label}</span></AppLink>)}
      <button
        className="library-motion-control"
        type="button"
        onClick={() => setPaused(p => !p)}
        aria-pressed={paused}
        disabled={reduced}>
        {paused || reduced ? <IconPlayerPlay size={16} aria-hidden="true" /> : <IconPlayerPause size={16} aria-hidden="true" />}{reduced ? 'Motion off' : paused ? 'Resume motion' : 'Pause motion'}</button>
    </section> : null}
    {hidden && category !== 'references' && state.query.trim() && publisherReferences.length ? <nav aria-label="Matching references" className="workspace-result-groups">
      {publisherReferences.map(reference => <a key={reference.href} href={reference.href}
        id={'library-reference-result-' + encodeURIComponent(reference.href)} data-route-return-focus className="workspace-result-group">
        {reference.name}<small>Publisher website</small>
      </a>)}
    </nav> : null}
    {(!hidden || category === 'references') ? <nav aria-label="Publications" className="library-directory">{groups.map((group: any) => {
      const index = LIBRARY_COLLECTIONS.findIndex((g: any) => g.id === group.id), Icon = icons[index];
      return <section
        className={'library-collection collection-' + group.id}
        key={group.id}
        style={{ '--entrance-accent': accents[index] } as CSSProperties}>
        <h2><Icon size={26} aria-hidden="true" />{group.heading}</h2>
        {group.catalogs.map((catalog: any) => {
          const cover = ['disa-stig', 'nist-800-53', 'csf-2'].includes(catalog.id);
          return <AppLink
            key={catalog.id}
            id={'library-publication-' + group.id + '-' + catalog.id}
            data-route-return-focus
            className={'library-publication' + (cover ? ' library-publication-cover' : '')}
            data-publication-card={catalog.id}
            aria-label={catalog.officialTitle || catalog.name}
            title={catalog.officialTitle || catalog.name}
            onNavigate={onNavigate}
            view="catalog-detail"
            patch={{ catalog: catalog.id }}>
            {cover ? <svg viewBox="0 0 380 150" aria-hidden="true" focusable="false">{catalog.id === 'disa-stig' ? <g><path
              d="m200-30 155 89-89 155-155-89z m8 24 122 70-70 122-122-70z m8 24 90 52-52 90-90-52z m8 24 57 33-33 57-57-33z" /><path d="m246 60 20 11-11 20-20-11z" className="cover-warm" /></g> : catalog.id === 'nist-800-53' ? <g><circle cx="260" cy="75" r="110" /><circle cx="260" cy="75" r="90" /><circle cx="260" cy="75" r="65" /><circle cx="260" cy="75" r="40" /><path d="M260-40v230M145 75h230M180-5l160 160M180 155 340-5" /><path className="cover-warm" d="M190-10A110 110 0 0 1 350 12" /></g> : <g><path
                d="m260-30 110 63v100l-110 63-110-63V33z m0 23 88 51v78l-88 51-88-51V44z m0 24 66 38v56l-66 38-66-38V55z M150 33l110 63 110-63M260-30v226M150 133l110-37 110 37" /><path className="cover-warm" d="m260 67 26 15v30l-26 15-26-15V82z" /></g>}</svg> : null}
            <strong>{catalog.name}</strong>
          </AppLink>;
        })}
        {group.id === 'references' ? publisherReferences.map(reference => <a
          key={reference.href}
          id={'library-publisher-reference-' + encodeURIComponent(reference.href)}
          data-route-return-focus
          className="library-publication"
          href={reference.href}><strong>{reference.name} ↗</strong><small>Publisher website</small></a>) : null}
        {group.id === 'references' ? references.map(reference => <AppLink
          key={reference.id}
          id={'library-reference-' + reference.id}
          data-route-return-focus
          className="library-publication"
          onNavigate={onNavigate}
          view="commons-detail"
          patch={{ id: reference.id }}><strong>{reference.name}</strong><small>Resource</small></AppLink>) : null}
      </section>;
    })}</nav> : null}
  </>;
}
