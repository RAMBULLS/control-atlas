import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTemplateGenerationSnapshot,
  resolveTemplateGenerationState,
  type TemplateInputOption,
} from "../../src/ui/lib/templateGenerationState";

const template = {
  name: "security_plan_starter",
  input_options: ["framework", "baseline"],
  required_input_options: ["baseline"],
  supported_formats: ["docx"],
};

test("an unselected required baseline fails closed without choosing Moderate", () => {
  const snapshot = buildTemplateGenerationSnapshot({
    template,
    routeState: { framework: "nist-800-53", baseline: "", format: "docx" },
  });

  assert.equal(snapshot.options.baseline, "");
  assert.equal(snapshot.validation.valid, false);
  assert.deepEqual(snapshot.validation.missing, ["baseline"]);
  assert.deepEqual(snapshot.fields.map(({ label, required }) => ({ label, required })), [
    { label: "Catalog or program", required: false },
    { label: "Baseline", required: true },
  ]);
});

test("an optional omitted baseline remains omitted", () => {
  const snapshot = buildTemplateGenerationSnapshot({
    template: { ...template, required_input_options: [] },
    routeState: { framework: "nist-800-53", baseline: "", format: "docx" },
  });

  assert.equal(snapshot.options.baseline, "");
  assert.equal(snapshot.validation.valid, true);
});

test("an invalid baseline fails closed instead of producing a preview or download", () => {
  const snapshot = buildTemplateGenerationSnapshot({
    template,
    routeState: {
      framework: "nist-800-53",
      baseline: "NOT-A-PUBLISHED-BASELINE",
      format: "docx",
    },
    selectionOptions: {
      framework: ["nist-800-53", "fedramp-rev5"],
      baseline: ["ALL", "LOW", "MODERATE", "HIGH"],
    },
  });
  const state = resolveTemplateGenerationState(snapshot, {
    preview: { doc: { title: "must not be exposed" } },
  });

  assert.equal(snapshot.validation.valid, false);
  assert.deepEqual(snapshot.validation.invalid, ["baseline"]);
  assert.equal(snapshot.fields.find((field) => field.option === "baseline")?.invalid, true);
  assert.equal(state.previewAvailable, false);
  assert.equal(state.downloadEnabled, false);
  assert.match(state.status, /invalid inputs: baseline/i);
});

test("preview, status, and download share one validated snapshot state", () => {
  const snapshot = buildTemplateGenerationSnapshot({
    template,
    routeState: {
      framework: "nist-800-53",
      baseline: "MODERATE",
      format: "docx",
    },
  });
  const ready = resolveTemplateGenerationState(snapshot, {
    preview: { doc: { title: "Preview" } },
  });
  assert.equal(ready.previewAvailable, true);
  assert.equal(ready.downloadEnabled, true);
  assert.equal(ready.snapshotId, snapshot.id);

  const failed = resolveTemplateGenerationState(snapshot, {
    preview: null,
    error: "generation failed",
  });
  assert.equal(failed.previewAvailable, false);
  assert.equal(failed.downloadEnabled, false);
  assert.equal(failed.snapshotId, snapshot.id);
  assert.match(failed.status, /generation failed/i);
});

test("unknown optional fields are ignored, and an unavailable required field blocks generation", () => {
  const unknown = "legacy_field" as TemplateInputOption;
  const routeState = { framework: "nist-800-53", baseline: "ALL" };
  const optional = { ...template, input_options: ["framework", "baseline", unknown] as TemplateInputOption[] };
  const available = buildTemplateGenerationSnapshot({ template: optional, routeState });
  assert.equal(available.validation.valid, true);
  assert.deepEqual(available.fields.map((field) => field.option), ["framework", "baseline"]);

  const blocked = buildTemplateGenerationSnapshot({
    template: { ...optional, required_input_options: [unknown] },
    routeState,
  });
  assert.equal(blocked.validation.configurationUnavailable, true);
  assert.equal(resolveTemplateGenerationState(blocked, { preview: {} }).downloadEnabled, false);
});

test("equivalent legacy environment labels resolve to a choice offered by the form", () => {
  const environmentTemplate = {
    ...template,
    input_options: ["environment_archetype"] as TemplateInputOption[],
    required_input_options: [],
  };
  const snapshot = buildTemplateGenerationSnapshot({
    template: environmentTemplate,
    routeState: { environment: " cloud saas " },
    selectionOptions: { environment_archetype: ["Cloud SaaS", "Hybrid"] },
  });
  assert.equal(snapshot.options.environment, "Cloud SaaS");
  assert.equal(snapshot.fields[0].value, "Cloud SaaS");
  assert.equal(snapshot.validation.valid, true);
});
