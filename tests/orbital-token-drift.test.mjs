import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const orbitalPackage = JSON.parse(
  readFileSync("node_modules/orbital-archive-no-01/package.json", "utf8"),
);
const projectPackage = JSON.parse(readFileSync("package.json", "utf8"));
const upstream = JSON.parse(
  readFileSync("node_modules/orbital-archive-no-01/tokens/tokens.json", "utf8"),
);
const tokens = readFileSync("styles/tokens.css", "utf8");
const designGuide = readFileSync("docs/design/design-system.md", "utf8");
const recordStyles = readFileSync("styles/record-detail.css", "utf8");

const PALETTE = {
  orbit: "--lsm-orbit",
  graphite: "--lsm-graphite",
  slate: "--lsm-slate",
  alloy: "--lsm-alloy",
  gridline: "--lsm-grid-line",
  dust: "--lsm-dust",
  bone: "--lsm-bone",
  teal: "--lsm-teal",
  gold: "--lsm-gold",
  orange: "--lsm-orange",
  signal: "--lsm-signal",
  rust: "--lsm-rust",
  fault: "--lsm-fault",
};

test("Control Atlas pins the official Orbital v1.8.0 release", () => {
  assert.equal(orbitalPackage.name, "orbital-archive-no-01");
  assert.equal(orbitalPackage.version, "1.8.0");
  assert.equal(designGuide.match(/Orbital Archive No\. 01 v([\d.]+)/)?.[1], orbitalPackage.version);
  assert.match(
    projectPackage.dependencies["orbital-archive-no-01"],
    /\/v1\.8\.0\.tar\.gz$/,
  );
});

test("Control Atlas palette aliases resolve to official Orbital variables", () => {
  for (const [key, alias] of Object.entries(PALETTE)) {
    assert.ok(upstream.color.palette[key], `Orbital palette missing ${key}`);
    assert.match(
      tokens,
      new RegExp(`${alias}:\\s*var\\(--lsm-color-palette-${key}\\)`),
      `${alias} must resolve to Orbital color.palette.${key}`,
    );
  }
});

test("relay stays a documented Control Atlas data-only extension", () => {
  assert.match(tokens, /--lsm-relay:\s*#54bcd9/i);
  assert.equal(upstream.color.palette.relay?.$value, "{color.palette.teal}");
});

test("shared spacing, typography, controls and layout keep their governed values", () => {
  const expected = {
    "--ca-space-4": "var(--lsm-space-4)",
    "--ca-font-display": "var(--lsm-font-display)",
    "--ca-font-body": "var(--lsm-font-sans)",
    "--ca-text-base": "var(--lsm-font-size-body)",
    "--ca-touch-target": "2.75rem",
    "--ca-control-md": "2.5rem",
    "--ca-grid-gutter": "var(--ca-space-6)",
    "--ca-facet-rail-width": "17.5rem",
    "--ca-record-rail-min": "260px",
    "--ca-record-rail-max": "300px",
    "--ca-breakpoint-mobile": "40rem",
    "--ca-breakpoint-desktop": "64rem",
    "--ca-header-safe-offset": "calc(var(--ca-header-height) + var(--ca-space-4))",
    "--ca-focus": "var(--ca-accent)",
  };
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(tokens.match(new RegExp(`${name}:\\s*([^;]+);`))?.[1].trim(), value, name);
  }
  assert.match(recordStyles, /minmax\(var\(--ca-record-rail-min\), var\(--ca-record-rail-max\)\)/);
  assert.match(recordStyles, /top:\s*var\(--ca-header-safe-offset\)/);
});
