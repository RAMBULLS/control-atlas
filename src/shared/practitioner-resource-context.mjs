/** Reviewed navigation association shared by the existing assessment journey and Resources. */
export const ASSESSMENT_RESOURCE_CONTEXT = Object.freeze({
  id: "task:assessment",
  label: "Assessment preparation",
  resources: [
    { id: "tool-mitre-heimdall", label: "Heimdall Visualizer" },
    { id: "tool-mitre-saf-cli", label: "MITRE SAF CLI" },
    { id: "service-disa-acas", label: "DISA Assured Compliance Assessment Solution (ACAS)" },
  ],
});
/** This links task help. It does not establish procedure implementation or verification. */
export function resourceTaskContext(context) {
  const value = String(context || "");
  return value === ASSESSMENT_RESOURCE_CONTEXT.id || value.split(":")[0] === "nist-800-53a"
    ? ASSESSMENT_RESOURCE_CONTEXT : null;
}
