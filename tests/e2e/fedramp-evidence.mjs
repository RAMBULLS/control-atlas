import { readFileSync } from "node:fs";

export function currentFedrampRules() {
  const catalog = JSON.parse(readFileSync("data/fedramp-2026-catalog.json", "utf8"));
  return catalog.records.filter(record => record.type === "rule" && record.status !== "historical");
}

// Exercise every publisher list, plus both sides of optional-text handling.
// The fixed v33 examples live in the offline transition tests.
export function fedrampRuleExamples() {
  const rules = currentFedrampRules();
  const examples = rules.filter(rule => rule.metadata?.following_information_bullets?.length);
  if (!examples.some(rule => rule.discussion)) examples.push(rules.find(rule => rule.discussion));
  const plain = rules.find(rule => !rule.metadata?.following_information_bullets?.length && !rule.discussion);
  if (plain) examples.push(plain);
  return examples;
}
