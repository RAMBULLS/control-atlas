import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { IconShieldCheck, IconAdjustments, IconLayersIntersect, IconEye, IconRadar, IconCompass, IconLock, IconBooks, IconApps, IconPlayerPause, IconPlayerPlay } from "@tabler/icons-react";
import { LIBRARY_COLLECTIONS, evolveEntranceLayout, libraryEntranceDestination } from "../../shared/library-entrance.mjs";
import { CategoryButtons } from "./CategoryButtons";
import type { ViewState } from "../lib/viewState";
import { AppLink, type AppNavigate } from "./AppLink";
import { getNavigationKey, restoreSavedRouteFocus } from "../lib/routeOrientation";
import { matchingLibraryReferenceDestinations } from "../lib/searchDestinations.mjs";
const icons = [IconAdjustments, IconShieldCheck, IconLayersIntersect, IconEye, IconRadar, IconCompass, IconLock, IconBooks];
const termTones: Record<string, string> = { publication: 'var(--ca-text)', family: 'color-mix(in srgb, var(--ca-text-muted) 40%, var(--lsm-relay))', technology: 'var(--lsm-relay)', topic: 'var(--ca-area-assessment)', item: 'color-mix(in srgb, var(--lsm-orange) 45%, var(--ca-text))' };
const accents = ['var(--lsm-relay)', 'var(--ca-area-compliance)', 'var(--lsm-orange)', 'var(--ca-area-assessment)', 'var(--ca-area-risk)', 'var(--ca-area-architecture)', 'var(--ca-area-threats-defense)', 'var(--ca-text-muted)'];
function termTone(term: { category: string; weight?: number; emphasis?: string }) {
  if (term.emphasis === 'primary') return 'var(--ca-text)';
  if (term.category !== 'publication') return termTones[term.category] || 'var(--ca-text-muted)';
  const weight = Number.isFinite(term.weight) ? term.weight! : .85;
  const bone = Math.round(45 + Math.max(0, Math.min(1, (weight - 1.1) / .25)) * 55);
  return `color-mix(in srgb, var(--ca-text) ${bone}%, var(--lsm-relay))`;
}
const rememberedLayouts = new Map<number, {width:number; height:number; turn:number; terms:any[]; measure:any; pending?:{turn:number; terms:any[]}}>();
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
  const [paused, setPaused] = useState(false), [reduced, setReduced] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const [touched, setTouched] = useState<string | null>(null);
  const engaged = Boolean(hovered || focused || touched);
  const publisherReferences = matchingLibraryReferenceDestinations(state.query, globalThis.__LIBRARY_REFERENCE_DESTINATIONS__ ?? []);
  const referenceQuery = state.query.trim().toLowerCase();
  const navigationKey = typeof window === "undefined" ? -1 : getNavigationKey();
  const [rotation, setRotation] = useState(() => ({ key: navigationKey, ...arrivalFor(navigationKey) }));
  const arrival = rotation.key === navigationKey ? rotation : arrivalFor(navigationKey);
  const turn = arrival.seed + arrival.turn;
  const [leaving, setLeaving] = useState('');
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [fontsLoaded, setFontsLoaded] = useState(() => typeof document === 'undefined' || !document.fonts || document.fonts.status === 'loaded');
  const fieldRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (fontsLoaded || typeof document === 'undefined' || !document.fonts?.ready) return;
    let active = true;
    document.fonts.ready.then(() => {
      if (!active) return;
      rememberedLayouts.delete(navigationKey);
      setFontsLoaded(true);
    });
    return () => { active = false; };
  }, [fontsLoaded, navigationKey]);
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
    setLeaving('');
    if (paused || engaged || reduced || hidden || category)
      return;
    let replacement = 0;
    const timer = window.setInterval(() => {
      const previous = arrivalFor(navigationKey);
      const layout = rememberedLayouts.get(navigationKey);
      if (!layout) return;
      const nextTurn = previous.seed + previous.turn + 1;
      const planned = evolveEntranceLayout(projection?.terms || [], layout.terms, nextTurn, layout.width, layout.height, layout.measure);
      const replacementIds = new Set(planned.map(term => term.identity));
      const departing = layout.terms.find(term => !replacementIds.has(term.identity));
      if (!departing) return;
      layout.pending = {turn:nextTurn,terms:planned};
      setLeaving(departing.identity);
      replacement = window.setTimeout(() => {
        const next = { seed: previous.seed, turn: previous.turn + 1 };
        rememberedTurns.set(navigationKey, next);
        setRotation({ key: navigationKey, ...next });
        setLeaving('');
      }, 900);
    }, 5000);
    return () => { window.clearInterval(timer); window.clearTimeout(replacement); const layout=rememberedLayouts.get(navigationKey); if(layout) delete layout.pending; };
  }, [paused, engaged, reduced, hidden, category, navigationKey, turn, projection]);
  const inventory = useMemo(() => new Set((projection?.terms || []).map((term:any) => term.identity)), [projection]);
  const terms = useMemo(() => {
    if (!size.width || typeof document === "undefined") return [];
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
    const styles = fieldRef.current ? getComputedStyle(fieldRef.current) : null;
    const family = styles?.getPropertyValue('--ca-font-display') || 'Oswald';
    const mono = styles?.getPropertyValue('--ca-font-mono') || 'monospace';
    const prior = rememberedLayouts.get(navigationKey);
    const retained = prior && prior.width === size.width && prior.height === size.height && prior.terms.every(term => inventory.has(term.identity)) ? prior.terms : [];
    if (retained.length && prior?.turn === turn) return retained;
    const measure = (label: string, fontSize: number, category: string) => {
      if (!context)
        return label.length * fontSize * .55;
      context.font = `500 ${fontSize}px ${category === "item" ? mono : family}`;
      // Account for cross-engine shaping differences between 2D canvas measureText
      // and DOM text layout (e.g., Firefox HarfBuzz kerning) to prevent surprise wraps.
      return context.measureText(label).width * 1.06 + 4;
    };
    const packed = prior?.pending?.turn === turn ? prior.pending.terms : evolveEntranceLayout(projection?.terms || [], retained, turn, size.width, size.height, measure);
    rememberedLayouts.set(navigationKey, {width:size.width,height:size.height,turn,terms:packed,measure});
    return packed;
  }, [projection, turn, size.width, size.height, navigationKey, inventory, fontsLoaded]);
  // The measured links commit after the directory and route-ready marker.
  // Retry only through the shared cancellation guard, so a late fit cannot steal focus.
  useEffect(() => {
    const frame = requestAnimationFrame(restoreSavedRouteFocus);
    return () => cancelAnimationFrame(frame);
  }, [terms, navigationKey]);
  const groups = useMemo(() => {
    const known = new Set(LIBRARY_COLLECTIONS.flatMap((g: any) => g.ids));
    return LIBRARY_COLLECTIONS.map((g: any) => ({ ...g, catalogs: [...g.ids.map((id: string) => catalogs.find(c => c.id === id)).filter(Boolean), ...(g.id === 'references' ? catalogs.filter(c => !known.has(c.id) || ['fips-199', 'nist-800-53b'].includes(c.id)) : [])] })).map((g: any) => ({ ...g, catalogs: g.id !== 'references' || !referenceQuery ? g.catalogs : g.catalogs.filter((c: any) => matchingLibraryReferenceDestinations(referenceQuery, [{ name: c.name, href: c.id }]).length > 0 || (/^fisma(?: references?)?$/.test(referenceQuery) && ['fips-199', 'nist-800-53b'].includes(c.id))) })).filter((g: any) => (!category || category === g.id) && (g.catalogs.length || (g.id === 'references' && (references.length || publisherReferences.length))));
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
      data-paused={paused || reduced}
      data-engaged={engaged}>
      <svg
        className="library-orbits"
        viewBox="0 0 1100 320"
        preserveAspectRatio="none"
        aria-hidden="true"><ellipse cx="550" cy="160" rx="475" ry="125" /><ellipse cx="550" cy="160" rx="330" ry="145" transform="rotate(-9 550 160)" /><path
          d="M35 240Q410 28 1065 112M110 60Q760 302 1060 264M550 137v46m-23-23h46M40 160h18m984 0h18" />
        <path className="library-passing-trace" d="M125 232 320 74 560 180 790 92 1010 210" />
        <g className="library-field-points"><circle cx="125" cy="232" r="2" /><circle cx="320" cy="74" r="2" /><circle cx="560" cy="180" r="2.5" /><circle cx="790" cy="92" r="2" /><circle cx="1010" cy="210" r="2" /></g>
        <path className="library-orbit-warm" d="M75 205Q140 152 235 123" /></svg>
      <p className="visually-hidden">Terms open Library content. The lines are decorative and do not represent mappings.</p>
      {terms.map((term: any) => {
        const destination = libraryEntranceDestination(term, catalogs);
        const phase = [...term.identity].reduce((hash, character) => (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0, 0);
        return <AppLink
        key={term.identity}
        id={'library-term-' + encodeURIComponent(term.identity)}
        data-route-return-focus
        className="library-star"
        data-term-category={term.category}
        data-emphasis={term.emphasis || "discovery"}
        data-leaving={leaving === term.identity}
        data-single-line={term.singleLine}
        data-engaged={hovered === term.identity || focused === term.identity || touched === term.identity}
        onPointerEnter={event => { if (event.pointerType !== 'touch') setHovered(term.identity); }}
        onPointerLeave={() => setHovered(current => current === term.identity ? null : current)}
        onFocus={() => setFocused(term.identity)}
        onBlur={() => setFocused(current => current === term.identity ? null : current)}
        onPointerDown={event => { if (event.pointerType === 'touch') setTouched(term.identity); }}
        onPointerUp={() => setTouched(null)}
        onPointerCancel={() => setTouched(null)}
        aria-label={term.context}
        title={term.context}
        onNavigate={onNavigate}
        view={destination.view}
        patch={destination.patch}
        style={{ left: term.x, top: term.y, width: term.w, height: term.h, '--term-size': term.fontSize + 'px', '--term-delay': (-(phase % 170) / 10) + 's', '--term-period': (8 + phase % 60 / 10) + 's', '--term-sway-x': (size.width < 600 ? 8 : 10 + phase % 5) + 'px', '--term-sway-y': (size.width < 600 ? 7 : 9 + phase % 3) + 'px', '--term-brightness': .84 + phase % 17 / 100, '--term-tone': termTone(term), '--term-family': term.category === 'item' ? 'var(--ca-font-mono)' : 'var(--ca-font-display)' } as CSSProperties}><span className="library-star-drift"><span className="library-star-name">{term.label}</span></span></AppLink>; })}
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
            aria-label={catalog.name}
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
