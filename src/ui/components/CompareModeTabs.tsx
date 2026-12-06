import { useId } from "react";
import { COMPARE_MODES, type CompareModeId } from "../lib/compareModeState";

export function CompareModeTabs({ mode, onChange, showOutcomes }: {
  mode: CompareModeId;
  onChange: (mode: CompareModeId) => void;
  showOutcomes: boolean;
}) {
  const id = useId();
  return (
    <div aria-label="Comparison mode" className={`compare-mode-tabs${showOutcomes ? " compare-mode-tabs--detailed" : ""}`} role="tablist">
      {COMPARE_MODES.map((entry) => {
        const outcomeId = `${id}-${entry.id}`;
        return (
          <button
            aria-describedby={outcomeId}
            aria-label={entry.label}
            aria-selected={mode === entry.id}
            className="compare-mode-tab"
            key={entry.id}
            onClick={() => onChange(entry.id)}
            role="tab"
            title={showOutcomes ? undefined : entry.outcome}
            type="button"
          >
            <span>{entry.label}</span>
            <span className={showOutcomes ? "compare-mode-outcome" : "visually-hidden"} id={outcomeId}>{entry.outcome}</span>
          </button>
        );
      })}
    </div>
  );
}
