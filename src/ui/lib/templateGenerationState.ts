const TEMPLATE_INPUTS = {
  framework: {
    routeKey: "framework",
    label: "Catalog or program",
    emptyLabel: "Select a catalog or program",
    hint: "Which control catalog the template should reference.",
  },
  baseline: {
    routeKey: "baseline",
    label: "Baseline",
    emptyLabel: "Select a baseline",
    hint: "Choose a published baseline or All controls.",
  },
  control_family: {
    routeKey: "controlFamily",
    label: "Control family",
    emptyLabel: "All families",
    hint: "Limit to one control family (e.g. Access Control).",
  },
  selected_controls: { routeKey: "selectedControls", label: "Controls" },
  environment_archetype: {
    routeKey: "environment",
    label: "Environment",
    emptyLabel: "Not selected",
    hint: "Where the system runs (cloud, on-premises, or hybrid).",
  },
} as const;

export type TemplateInputOption = keyof typeof TEMPLATE_INPUTS;

export function templateInputLabel(option: string): string {
  return TEMPLATE_INPUTS[option as TemplateInputOption]?.label || option;
}

type TemplateDefinition = {
  name: string;
  input_options: TemplateInputOption[];
  required_input_options?: TemplateInputOption[];
  supported_formats: string[];
};

type TemplateRouteState = {
  framework?: string;
  baseline?: string;
  controlFamily?: string;
  selectedControls?: string[];
  environment?: string;
  format?: string;
};

type SelectionOptions = Partial<
  Record<TemplateInputOption, ReadonlyArray<string>>
>;

function routeValue(
  routeState: TemplateRouteState,
  option: TemplateInputOption,
): string | string[] {
  return routeState[TEMPLATE_INPUTS[option].routeKey] || (option === "selected_controls" ? [] : "");
}

function hasSelection(value: string | string[]) {
  return Array.isArray(value) ? value.length > 0 : value.trim().length > 0;
}

function snapshotId(value: unknown) {
  const input = JSON.stringify(value);
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `template-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

export function buildTemplateGenerationSnapshot({
  template,
  routeState,
  selectionOptions = {},
}: {
  template: TemplateDefinition;
  routeState: TemplateRouteState;
  selectionOptions?: SelectionOptions;
}) {
  const fields = template.input_options.filter((option) => Object.hasOwn(TEMPLATE_INPUTS, option)).map((option) => {
    const routeSelection = routeValue(routeState, option);
    const allowed = selectionOptions[option];
    // Older environment links used the same choices with varying case.
    const value = option === "environment_archetype" && typeof routeSelection === "string"
      ? allowed?.find((item) => item.toLowerCase() === routeSelection.trim().toLowerCase()) ?? routeSelection
      : routeSelection;
    const required = template.required_input_options?.includes(option) ?? false;
    const invalid = Boolean(allowed && hasSelection(value) &&
      (Array.isArray(value) ? value.some((item) => !allowed.includes(item)) : !allowed.includes(value)));
    return { ...TEMPLATE_INPUTS[option], option, value, required, invalid };
  });
  const selections = Object.fromEntries(fields.map(({ option, value }) => [option, value])) as Record<TemplateInputOption, string | string[]>;
  const missing = fields.filter((field) => field.required && !hasSelection(field.value)).map((field) => field.option);
  const invalid = fields.filter((field) => field.invalid).map((field) => field.option);
  const configurationUnavailable = (template.required_input_options ?? []).some(
    (option) => !Object.hasOwn(selections, option),
  );
  const format = template.supported_formats.includes(routeState.format || "")
    ? routeState.format || template.supported_formats[0]
    : template.supported_formats[0];
  const options = {
    templateType: template.name,
    framework: String(selections.framework || ""),
    baseline:
      selections.baseline === "ALL" ? "" : String(selections.baseline || ""),
    controlFamily: String(selections.control_family || ""),
    environment: String(selections.environment_archetype || ""),
    selectedControls: Array.isArray(selections.selected_controls)
      ? selections.selected_controls
      : [],
    format,
  };
  const identity = {
    template: template.name,
    selections,
    format,
  };
  return {
    id: snapshotId(identity),
    fields,
    selections,
    options,
    validation: {
      valid: !configurationUnavailable && missing.length === 0 && invalid.length === 0,
      configurationUnavailable,
      missing,
      invalid,
    },
  };
}

export function resolveTemplateGenerationState(
  snapshot: ReturnType<typeof buildTemplateGenerationSnapshot>,
  result: {
    preview: unknown | null;
    error?: string;
  },
) {
  const previewAvailable = snapshot.validation.valid && Boolean(result.preview);
  const status = snapshot.validation.configurationUnavailable
    ? "Setup choices for this file are unavailable."
    : snapshot.validation.missing.length
    ? `Choose ${snapshot.validation.missing.map(templateInputLabel).join(" and ")} to enable the download.`
    : snapshot.validation.invalid.length
      ? `Remove invalid inputs: ${snapshot.validation.invalid.map(templateInputLabel).join(", ")}.`
    : result.error || (previewAvailable ? "Preview ready." : "Preview unavailable.");
  return {
    snapshotId: snapshot.id,
    previewAvailable,
    downloadEnabled: previewAvailable,
    status,
  };
}
