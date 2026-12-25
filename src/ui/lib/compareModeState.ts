import type { CompareCrosswalk, ViewState } from "./viewState";

export type CompareModeId =
  | "frameworks"
  | "implementation"
  | "content"
  | "baselines"
  | "item-mapping";

type CompareState = Extract<ViewState, { view: "matrix" }>;

export const COMPARE_MODES = Object.freeze([
  {
    id: "frameworks",
    label: "Frameworks",
    outcome: "Explore published mappings across two frameworks.",
    crosswalk: "relationships",
    // "mappingSource" is deliberately absent here: it is never a mandatory
    // user choice. resolveMappingSource below decides, from the pair's real
    // evidence, whether it auto-selects (exactly one source), defaults to
    // "all" (multiple sources, no filter chosen), or blocks readiness (zero
    // sources, or a stale value that no longer resolves). See T3.6/T3.7.
    required: ["source", "target"],
  },
  {
    id: "implementation",
    label: "Implementation",
    outcome: "Compare published component support for controls.",
    crosswalk: "relationships",
    required: ["source", "target"],
  },
  {
    id: "item-mapping",
    label: "Specific item",
    outcome: "Trace published mappings from a single control, requirement, or rule.",
    crosswalk: "relationships",
    required: ["source", "items", "target"],
  },
  {
    id: "baselines",
    label: "Baselines",
    outcome: "See which controls each baseline selects.",
    crosswalk: "relationships",
    required: ["source", "target"],
  },
  {
    id: "content",
    label: "Content & revisions",
    outcome: "See what was added, removed, or changed between editions.",
    crosswalk: "relationships",
    required: ["source", "target"],
  },
] as const);

export type CompareStep = {
  id: string;
  label: string;
  description?: string;
};

// "Compare with" names the reader's job; "Target" was crosswalk-schema jargon.
export const COMPARE_MODE_STEPS: Record<CompareModeId, readonly CompareStep[]> = {
  content: [
    { id: "source", label: "Publication A" },
    { id: "target", label: "Publication B" },
    { id: "results", label: "Results" },
  ],
  baselines: [
    { id: "source", label: "Baseline A" },
    { id: "target", label: "Baseline B" },
    { id: "results", label: "Results" },
  ],
  frameworks: [
    { id: "source", label: "Source", description: "Choose a framework" },
    { id: "target", label: "Compare with", description: "Choose a connected framework" },
    { id: "results", label: "Results", description: "Review published mappings" },
  ],
  implementation: [
    { id: "source", label: "Source", description: "Choose a publication" },
    { id: "target", label: "Compare with", description: "Choose published component mappings" },
    { id: "results", label: "Results", description: "Review implementation support" },
  ],
  "item-mapping": [
    { id: "item", label: "Item", description: "Choose a publication and exact item" },
    { id: "target", label: "Compare with", description: "Choose a mapped framework" },
    { id: "results", label: "Results", description: "Review published mappings" },
  ],
};

export function getCompareSteps(modeId: CompareModeId): readonly CompareStep[] {
  return COMPARE_MODE_STEPS[modeId] || [];
}

// The results step needs an explicit run: choosing the target in the page sets `compareRun`,
// while a link that only names a source and target waits for the reader to ask, because
// showing results loads only that published pair.
export function getCompareCurrentStep(
  modeId: CompareModeId,
  state: CompareState,
): number {
  switch (modeId) {
    case "content":
    case "baselines":
    case "implementation":
    case "frameworks":
      if (state.compareRun === "true" && state.source && state.target) return 3;
      if (state.source) return 2;
      return 1;
    case "item-mapping":
      if (
        state.compareRun === "true" &&
        state.source &&
        state.items &&
        state.target
      ) return 3;
      if (state.source && state.items) return 2;
      return 1;
    default:
      return 1;
  }
}

export type CompareEmptyKind = "none" | "search" | "filter" | null;

// Why a result list is empty, so the wording never blames a filter for a pair that has no
// published mappings, and never says the frameworks are unrelated.
export function compareEmptyKind(input: {
  pairRows: number;
  visibleRows: number;
  searching: boolean;
}): CompareEmptyKind {
  if (input.visibleRows > 0) return null;
  if (input.pairRows === 0) return "none";
  return input.searching ? "search" : "filter";
}

export function compareModeForState(state: CompareState) {
  return (
    COMPARE_MODES.find((mode) => mode.id === state.intent) ||
    COMPARE_MODES.find((mode) => mode.crosswalk === state.crosswalk) ||
    COMPARE_MODES.find((mode) => mode.crosswalk === (state as any).workbench) ||
    COMPARE_MODES.find((mode) => mode.id === (state as any).workbench) ||
    COMPARE_MODES.find((mode) => mode.id === "frameworks")!
  );
}

export function activateCompareMode(modeId: CompareModeId): Partial<CompareState> {
  const mode = COMPARE_MODES.find((entry) => entry.id === modeId);
  if (!mode) return { crosswalk: "intent", intent: "", compareRun: "" };
  return {
    crosswalk: mode.crosswalk as CompareCrosswalk,
    intent: mode.id,
    source: "",
    target: "",
    items: "",
    mappingSource: "",
    chainCatalog: "",
    chainBenchmark: "",
    chainItem: "",
    baselineA: "",
    baselineB: "",
    baselineGroup: "",
    compareRun: "",
  };
}

// Atlas contains structural routes too. 53B selects individual controls, so
// the reader must choose baseline records before there is anything to run.
export function atlasComparison(source: string, target: string) {
  if ([source, target].includes("nist-800-53b") && [source, target].includes("nist-800-53")) {
    return { label: "Compare SP 800-53B baselines", patch: activateCompareMode("baselines") };
  }
  return {
    label: null,
    patch: { ...activateCompareMode("frameworks"), source, target, compareRun: "true" } as Partial<CompareState>,
  };
}

const MODES_WITH_MAPPING_SOURCE = new Set(["frameworks", "implementation", "item-mapping"]);

export type MappingSourceResolution =
  // No mapping source has any evidence for this pair yet (scope incomplete,
  // or — for a stale deep link — the pair no longer has one at all).
  | { status: "none" }
  // Exactly one source: never a user decision, resolved automatically.
  | { status: "auto"; value: string }
  // Multiple sources, no filter chosen: show every published mapping.
  | { status: "all" }
  // Multiple sources, a valid filter chosen: narrow to that one source.
  | { status: "filtered"; value: string }
  // A mappingSource value is set but is not one of the pair's real sources
  // (stale deep link) — never silently treated as ready.
  | { status: "invalid" };

export function resolveMappingSource(
  eligibleMappingSources: readonly string[],
  currentValue: string,
): MappingSourceResolution {
  if (!eligibleMappingSources.length) return { status: "none" };
  if (currentValue && !eligibleMappingSources.includes(currentValue)) return { status: "invalid" };
  if (eligibleMappingSources.length === 1) {
    return { status: "auto", value: eligibleMappingSources[0] };
  }
  if (!currentValue) return { status: "all" };
  if (!eligibleMappingSources.includes(currentValue)) return { status: "invalid" };
  return { status: "filtered", value: currentValue };
}

export function nextMissingCompareInput(
  state: CompareState,
  eligibleMappingSources?: readonly string[],
): string {
  const mode = compareModeForState(state);
  if (!mode) return "comparison type";
  for (const field of mode.required) {
    if (!state[field]) return field;
  }
  if (MODES_WITH_MAPPING_SOURCE.has(mode.id) && eligibleMappingSources) {
    const resolution = resolveMappingSource(
      eligibleMappingSources,
      state.mappingSource,
    );
    if (resolution.status === "none") {
      return "a published mapping between these publications";
    }
    if (resolution.status === "invalid") {
      return "a valid published mapping source";
    }
  }
  return "";
}

export function compareConfigurationReady(
  state: CompareState,
  eligibleMappingSources?: readonly string[],
): boolean {
  return nextMissingCompareInput(state, eligibleMappingSources) === "";
}
