import assert from "node:assert/strict";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// Run against the site built for this candidate. Missing output must fail.
const ENTRY_CSS_BUDGET_BYTES = 410_000;

test("every route-scoped stylesheet is actually split out of the entry bundle", () => {
  const assets = readdirSync("dist/site/assets").filter((name) => name.endsWith(".css"));
  const entry = assets.filter((name) => name.startsWith("index-"));
  assert.equal(entry.length, 1, `Expected one entry stylesheet, found ${entry.join(", ")}`);
  assert.ok(
    assets.length > 1,
    "No route stylesheets were emitted; route styles have collapsed back into the entry bundle.",
  );

  const entryBytes = statSync(join("dist/site/assets", entry[0])).size;
  assert.ok(
    entryBytes <= ENTRY_CSS_BUDGET_BYTES,
    `Entry stylesheet is ${entryBytes} bytes, over the ${ENTRY_CSS_BUDGET_BYTES} budget Home pays on first paint. ` +
    "Move route-specific rules into that route's stylesheet, or raise the budget deliberately and say why.",
  );
});
