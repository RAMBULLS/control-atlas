import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createStrictConditionalFetch } from "./lib/strict-conditional-fetch.mjs";
import { assertCommonsHealthUrl } from "./lib/source-url-policy.mjs";

const datasetPath = resolve("data/commons-resource-dataset.json");
const reportJsonPath = resolve("data/commons-health-report.json");
const reportMdPath = resolve("artifacts/commons-health-report.md");
const checkedAt = new Date().toISOString();
const restrictedAccess = new Set(["cac_required", "dod_network_required", "invitation_required", "access_varies"]);
const commonsHealthFetch = createStrictConditionalFetch({ urlPolicy: assertCommonsHealthUrl });

function tier(resource) {
  if (/kev|nvd/i.test(resource.id) || resource.resourceType === "dataset") return "hot";
  if (resource.resourceLane === "open_source" || resource.resourceType === "tool") return "active";
  if (resource.resourceType === "community_forum") return "slow";
  if (resource.resourceLane === "legacy") return "legacy";
  return "normal";
}

async function request(url, method) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    return await commonsHealthFetch(url, {
      method,
      signal: controller.signal,
      headers: {
        "User-Agent": "ControlAtlasResourceHealth/3.0 (+https://github.com/rambulls/control-atlas)",
        ...(method === "GET" ? { Range: "bytes=0-2047" } : {}),
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

export async function check(resource, requestResource = request) {
  const base = { id: resource.id, name: resource.name, canonicalUrl: resource.canonicalUrl, publisher: resource.publisher, tier: tier(resource), checkedAt };
  if (restrictedAccess.has(resource.accessType) ||
      (resource.verificationMethod === "manual_restricted" && resource.publicAccessNotes)) {
    return { ...base, outcome: "manual_expected_access", ok: true, status: null, finalUrl: resource.canonicalUrl, note: resource.publicAccessNotes };
  }
  try {
    let response = await requestResource(resource.canonicalUrl, "HEAD");
    if ([403, 404, 405, 406, 429, 501].includes(response.status)) response = await requestResource(resource.canonicalUrl, "GET");
    const expectedAuth = [401, 403].includes(response.status) && resource.accountRequired;
    const ok = response.ok || expectedAuth;
    return { ...base, outcome: expectedAuth ? "expected_auth_boundary" : ok ? "reachable" : "http_error", ok, status: response.status, finalUrl: response.url || resource.canonicalUrl, note: ok ? null : `HTTP ${response.status}` };
  } catch (error) {
    return { ...base, outcome: error?.code === "SOURCE_URL_POLICY_DENIED" ? "policy_blocked_unknown" : "network_error", ok: false, status: null, finalUrl: resource.canonicalUrl, note: error instanceof Error ? error.message : String(error) };
  }
}

export function summarizeHealth(results, checkedAt) {
  const failures = results.filter(result => !result.ok);
  return { schemaVersion: "3.0", checkedAt, totalResources: results.length,
    passedCount: results.length - failures.length, failedCount: failures.length,
    policyBlockedUnknownCount: results.filter(result => result.outcome === "policy_blocked_unknown").length,
    httpFailureCount: results.filter(result => result.outcome === "http_error").length,
    transportFailureCount: results.filter(result => result.outcome === "network_error").length,
    manualExpectedAccessCount: results.filter(result => result.outcome === "manual_expected_access").length, results };
}

async function main() {
  mkdirSync(resolve("artifacts"), { recursive: true });
  const dataset = JSON.parse(readFileSync(datasetPath, "utf8"));
  const results = [];
  for (let index = 0; index < dataset.resources.length; index += 8) {
    results.push(...await Promise.all(dataset.resources.slice(index, index + 8).map((resource) => check(resource))));
  }
  const failures = results.filter((result) => !result.ok);
  const actionable = failures.filter((result) => result.outcome !== "policy_blocked_unknown");
  const policyBlocked = failures.filter((result) => result.outcome === "policy_blocked_unknown");
  const summary = summarizeHealth(results, checkedAt);
  writeFileSync(reportJsonPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");

  const formatRow = (result) => `| \`${result.id}\` | ${result.status || (result.outcome === "policy_blocked_unknown" ? "Policy blocked · unknown" : "Network")} | ${String(result.note).replaceAll("|", "\\|")} |`;
  const actionableRows = actionable.length ? actionable.map(formatRow).join("\n") : "| _None_ | — | All audited public links responded or met an expected authentication boundary. |";
  const policyRows = policyBlocked.length ? policyBlocked.map(formatRow).join("\n") : "| _None_ | — | No resources were blocked by request policy. |";
  const markdown = `# Resources health report

Checked: ${checkedAt}

- Resources: ${results.length}
- Reachable or expected restricted boundary: ${summary.passedCount}
- Expected manual-access checks: ${summary.manualExpectedAccessCount}
- Actionable HTTP or transport failures: ${actionable.length}
- Availability unknown because request policy denied the destination: ${summary.policyBlockedUnknownCount}
- HTTP failures: ${summary.httpFailureCount}
- Transport failures: ${summary.transportFailureCount}

Restricted CAC, DoD-network, invitation, and variable-access services are recorded as manual expected-access checks. The checker never fabricates a successful response for a fast mode.

## Actionable HTTP and transport failures

| Resource | Status | Observation |
|---|---:|---|
${actionableRows}

## Policy-blocked destinations (availability unknown)

| Resource | Status | Observation |
|---|---:|---|
${policyRows}
`;
  writeFileSync(reportMdPath, markdown, "utf8");
  console.log(`Checked ${results.length} resources: ${summary.passedCount} passed or expected-restricted, ${actionable.length} actionable failures, ${summary.policyBlockedUnknownCount} policy-blocked unknown.`);
  if (process.argv.includes("--strict") && failures.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
